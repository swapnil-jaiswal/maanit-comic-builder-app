/**
 * The `.comic` backup file: a zip of comic.json plus its images (plan B5).
 * Used to move a comic between laptops and as a safety copy.
 */
import { zipSync, unzipSync, strToU8, strFromU8 } from 'fflate';
import { hashBlob } from '../core/assets.js';
import { LIMITS, migrateComic, validateComic } from '../format/comic.js';
import { pictureSignature, pictureSize, sizeAllowed } from '../packages/images/files.js';
import { recount, utf8Length } from '../core/sizeBudget.js';
import { discardHashes } from '../core/castGuard.js';

/** Biggest .comic file we will open (protects the 32-bit laptop). */
export const MAX_FILE_BYTES = 60 * 1024 * 1024;
/** Limits on what may come out of the zip, so a tiny file cannot unpack to gigabytes. */
export const MAX_JSON_BYTES = 8 * 1024 * 1024;
export const MAX_IMAGE_BYTES = 12 * 1024 * 1024;
export const MAX_UNPACKED_BYTES = 160 * 1024 * 1024;
/**
 * The most zip entries a real comic needs: one per picture plus comic.json,
 * with room to spare. A file claiming more is refused before it is unpacked.
 */
export const MAX_ENTRIES = LIMITS.maxAssets + 100;

const IMAGE_NAME = /^images\/[0-9a-f]{64}\.(png|jpg)$/;

/** A file or picture that is past a budget, kept apart from a damaged one. */
export class TooBig extends Error {}

/** Bytes in a zip's end records, within the last 64 KB of any zip. */
const EOCD_SIGNATURE = 0x06054b50;
const ZIP64_EOCD_SIGNATURE = 0x06064b50;
const ZIP64_LOCATOR_SIGNATURE = 0x07064b50;

/**
 * Read the zip's end record before unpacking anything, so a tiny file that
 * claims billions of entries is refused at once. Zip64 is refused as well:
 * no comic is that big, and the 32-bit reader is not asked to trust it.
 * @param {Uint8Array} bytes
 * @returns {{ entries: number }} the declared entry count
 * @throws {TooBig} for a zip64 file or one with too many entries
 * @throws {Error} when there is no zip end record at all
 */
export function readZipEnd(bytes) {
  const u16 = (o) => bytes[o] | (bytes[o + 1] << 8);
  const u32 = (o) => ((bytes[o] | (bytes[o + 1] << 8) | (bytes[o + 2] << 16) | (bytes[o + 3] << 24)) >>> 0);
  const has = (o, signature) =>
    bytes[o] === (signature & 0xff) && bytes[o + 1] === ((signature >>> 8) & 0xff) &&
    bytes[o + 2] === ((signature >>> 16) & 0xff) && bytes[o + 3] === ((signature >>> 24) & 0xff);

  let eocd = -1;
  const stop = Math.max(0, bytes.length - 22 - 0xffff);
  for (let i = bytes.length - 22; i >= stop; i -= 1) {
    if (has(i, EOCD_SIGNATURE)) { eocd = i; break; }
  }
  if (eocd < 0) {
    // A zip64 end record with no ordinary one is not something we can read.
    for (let i = Math.max(0, bytes.length - 22 - 0xffff); i <= bytes.length - 4; i += 1) {
      if (has(i, ZIP64_EOCD_SIGNATURE)) throw new TooBig();
    }
    throw new Error('This is not a comic file.');
  }
  const disk = u16(eocd + 4);
  const cdDisk = u16(eocd + 6);
  const countHere = u16(eocd + 8);
  const entries = u16(eocd + 10);
  const cdSize = u32(eocd + 12);
  const cdOffset = u32(eocd + 16);
  // A zip64 locator sits right before the end record; the 0xffff and
  // 0xffffffff values are its "see the zip64 record" sentinels.
  const zip64 = (eocd >= 20 && has(eocd - 20, ZIP64_LOCATOR_SIGNATURE)) ||
    disk === 0xffff || cdDisk === 0xffff || countHere === 0xffff || entries === 0xffff ||
    cdSize === 0xffffffff || cdOffset === 0xffffffff;
  if (zip64 || disk !== 0 || cdDisk !== 0 || countHere !== entries || entries > MAX_ENTRIES) {
    throw new TooBig();
  }
  if (entries === 0) throw new Error('This is not a comic file.');
  return { entries };
}

/**
 * Pick the zip entries worth unpacking. Anything else is skipped unread;
 * entries that are too big make the whole file fail.
 *
 * The sizes here are the ones the zip *declares*, and a zip can lie about
 * them, so each one is remembered and checked against the bytes that really
 * came out (finding 5).
 * @param {Map<string, number>} [declared] filled with each kept entry's declared size
 * @returns {(file: { name: string, originalSize: number }) => boolean}
 */
export function entryFilter(declared) {
  let total = 0;
  return (file) => {
    const isJson = file.name === 'comic.json';
    if (!isJson && !IMAGE_NAME.test(file.name)) return false;
    const limit = isJson ? MAX_JSON_BYTES : MAX_IMAGE_BYTES;
    total += file.originalSize;
    if (file.originalSize > limit || total > MAX_UNPACKED_BYTES) throw new TooBig();
    if (declared) declared.set(file.name, file.originalSize);
    return true;
  };
}

/**
 * Did the zip tell the truth about how big each entry is? A zip that declares
 * 396 bytes but holds 32 MB is not a comic whatever else it says, so it is
 * refused before anything is parsed or stored (finding 5). Refusing here, on
 * the bytes that really came out, is also what an unpacker that inflates past
 * the declared size (and so past the budgets above) is caught by.
 * @param {Record<string, Uint8Array>} entries
 * @param {Map<string, number>} declared
 * @returns {'too-big' | 'damaged' | null}
 */
export function declaredSizesLied(entries, declared) {
  for (const [name, data] of Object.entries(entries)) {
    const said = declared.get(name);
    if (said === undefined) continue;
    if (data.length > said) return 'too-big';
    if (data.length < said) return 'damaged';
  }
  return null;
}

/**
 * The real bytes that came out of the zip, not the sizes the zip declares.
 * @param {Record<string, Uint8Array>} entries
 * @returns {boolean} true when any entry or the total passes its budget
 */
export function unpackedTooBig(entries) {
  let total = 0;
  for (const [name, data] of Object.entries(entries)) {
    const limit = name === 'comic.json' ? MAX_JSON_BYTES : MAX_IMAGE_BYTES;
    if (data.length > limit) return true;
    total += data.length;
    if (total > MAX_UNPACKED_BYTES) return true;
  }
  return false;
}

const EXT = { 'image/png': 'png', 'image/jpeg': 'jpg' };

/**
 * @param {object} comic
 * @param {import('../core/assets.js').AssetStore} assets
 * @returns {Promise<Blob>}
 */
export async function writeComicFile(comic, assets) {
  // Recount exactly, so the check is about the file, not a stale running total.
  recount(comic);
  const json = JSON.stringify(comic); // compact: no indentation (plan 6.3)
  if (utf8Length(json) > MAX_JSON_BYTES) {
    throw new Error('This comic is too big to save as a file. Delete a page or some frames and try again.');
  }
  // Every entry takes its mtime from comic.updatedAt and the pictures go in a
  // fixed order, so the same comic always gives the same bytes. That makes a
  // resumed Drive upload safe to compare by size.
  const mtime = comicDate(comic.updatedAt);
  const files = { 'comic.json': strToU8(json) };
  for (const hash of Object.keys(comic.assets).sort()) {
    const entry = comic.assets[hash];
    const blob = await assets.get(hash);
    if (!blob) throw new Error('A picture in this comic is missing, so the file cannot be made.');
    // Images are already compressed, so store them without zipping again.
    files[`images/${hash}.${EXT[entry.mime]}`] = [new Uint8Array(await blob.arrayBuffer()), { level: 0 }];
  }
  return new Blob([zipSync(files, { level: 6, mtime })], { type: 'application/zip' });
}

/** A valid zip mtime from the comic's updatedAt, or a fixed fallback for a broken date. */
function comicDate(iso) {
  const when = new Date(iso);
  return Number.isFinite(when.getTime()) ? when : new Date(Date.UTC(2026, 0, 1));
}

/**
 * Which picture bytes each read put into the store itself, so a file that is
 * then not opened (the child answers "Not now") can take them away again
 * without touching bytes that were already there (finding 6). A WeakMap: a
 * comic that is opened normally leaves nothing behind.
 * @type {WeakMap<object, string[]>}
 */
const writtenByRead = new WeakMap();

/**
 * The picture bytes this read of a file wrote into the store (empty for a
 * comic that was not read from a file).
 * @param {object} comic
 * @returns {string[]} hashes
 */
export function picturesWrittenBy(comic) {
  return writtenByRead.get(comic) || [];
}

/**
 * Take away the picture bytes this read wrote, for a file the child decided
 * not to open. Bytes are stored once per hash and shared by every comic that
 * shows them, so a hash is deleted only when no other saved comic shows it and
 * 🧺 My cast does not hold it — and only when this read was the one that put it
 * there (finding 6). The whole sweep is one run under the pictures lock, with
 * the comics read once (src/core/castGuard.js).
 * @param {{ has?: Function, delete?: Function }} assets
 * @param {{ list?: Function, load?: Function, binList?: Function } | null} store
 * @param {object} comic
 * @returns {Promise<string[]>} the hashes that were deleted
 */
export async function discardPicturesWrittenBy(assets, store, comic) {
  const hashes = writtenByRead.get(comic);
  if (!hashes || !hashes.length) return [];
  if (!assets || typeof assets.delete !== 'function') return [];
  const gone = await discardHashes(assets, hashes, {
    // Every comic is asked first and My cast LAST, so the cast answer is the
    // freshest one there is when the bytes go.
    used: () => picturesStillUsed(store, comic.id),
    // The hashes that were not taken away stay owned by this read: a hash
    // skipped because a save was holding it is retried, and a hash a comic
    // shows is not "forgotten" either, so a later sweep still knows about it.
    onDeleted: (hash) => {
      const at = hashes.indexOf(hash);
      if (at >= 0) hashes.splice(at, 1);
    },
  });
  return gone;
}

/**
 * Every picture hash any other comic still shows, in My comics and in the bin
 * (a binned comic keeps all of its bytes until its 30 days are up).
 * @param {{ list?: Function, load?: Function, binList?: Function } | null} store
 * @param {string | null} exceptId the comic being opened, which is not saved
 *   yet; null when the caller has no comic of its own to skip
 * @returns {Promise<Set<string>>}
 */
export async function picturesStillUsed(store, exceptId = null) {
  const used = new Set();
  if (!store || typeof store.load !== 'function') return used;
  const rows = [];
  if (typeof store.list === 'function') rows.push(...(await store.list()));
  if (typeof store.binList === 'function') rows.push(...(await store.binList()));
  for (const row of rows) {
    if (!row || row.id === exceptId) continue;
    const other = await store.load(row.id);
    if (other && other.assets) for (const hash of Object.keys(other.assets)) used.add(hash);
  }
  return used;
}

/**
 * Read a .comic file, check it and put its images in the store.
 * @param {Blob} file
 * @param {import('../core/assets.js').AssetStore} assets
 * @returns {Promise<object>} the comic, ready for editor.loadComic()
 */
export async function readComicFile(file, assets) {
  if (file.size > MAX_FILE_BYTES) throw new Error('This file is too big to open.');
  const bytes = new Uint8Array(await file.arrayBuffer());
  /** @type {Map<string, number>} */
  const declared = new Map();
  let entries;
  try {
    // The end record is read first: a 98-byte file that claims billions of
    // entries is refused before any of it is unpacked.
    readZipEnd(bytes);
    entries = unzipSync(bytes, { filter: entryFilter(declared) });
  } catch (e) {
    if (e instanceof TooBig) throw new Error('This file is too big to open.', { cause: e });
    if (e instanceof Error && e.message === 'This is not a comic file.') throw e;
    throw new Error('This is not a comic file.', { cause: e });
  }
  // A zip that did not hold as much as it said is lying about its own sizes.
  const lied = declaredSizesLied(entries, declared);
  if (lied === 'too-big') throw new Error('This file is too big to open.');
  if (lied === 'damaged') throw new Error('This comic file is damaged.');
  // Declared sizes can lie; count the bytes that really came out.
  if (unpackedTooBig(entries)) throw new Error('This file is too big to open.');
  if (!entries['comic.json']) throw new Error('This is not a comic file.');
  let comic;
  try {
    comic = JSON.parse(strFromU8(entries['comic.json']));
  } catch {
    throw new Error('This comic file is damaged.');
  }
  migrateComic(comic);
  const result = validateComic(comic);
  if (!result.ok) throw new Error('This comic file is damaged.');
  /** @type {string[]} */
  const wrote = [];
  for (const [hash, entry] of Object.entries(comic.assets)) {
    const pic = entries[`images/${hash}.${EXT[entry.mime]}`];
    if (!pic) throw new Error('A picture is missing from this comic file.');
    // Check the real bytes before they are hashed or stored: a file named
    // .png that is really text never reaches a decoder.
    const kind = pictureSignature(pic);
    if (!kind) throw new Error('That picture is not a PNG or JPEG.');
    if (kind !== entry.mime) throw new Error('This comic file is damaged.');
    const size = pictureSize(pic);
    if (!size) throw new Error('That picture could not be read.');
    if (!sizeAllowed(size)) throw new Error('That picture has too many pixels for this laptop.');
    // The size in comic.json must be the size of the pixels, or a 30000 x
    // 30000 picture could hide behind a declared 100 x 100.
    if (size.width !== entry.width || size.height !== entry.height) {
      throw new Error('A picture in this comic file is the wrong size.');
    }
    const blob = new Blob([pic], { type: entry.mime });
    if ((await hashBlob(blob)) !== hash) throw new Error('A picture in this comic file is damaged.');
    // Bytes for this picture were already in the store: this read did not put
    // them there, so an answer of "not now" must leave them alone.
    const already = typeof assets.has === 'function' ? await assets.has(hash) : false;
    await assets.put(blob, size);
    if (!already) wrote.push(hash);
  }
  if (wrote.length) writtenByRead.set(comic, wrote);
  return comic;
}

/** A safe file name from the comic title. */
export function comicFileName(comic) {
  const base = String(comic.title || 'comic').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'comic';
  return `${base.slice(0, 40)}.comic`;
}
