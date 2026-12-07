/**
 * The `.comic` backup file: a zip of comic.json plus its images (plan B5).
 * Used to move a comic between laptops and as a safety copy.
 */
import { zipSync, unzipSync, strToU8, strFromU8 } from 'fflate';
import { hashBlob } from '../core/assets.js';
import { LIMITS, migrateComic, validateComic } from '../format/comic.js';
import { pictureSignature, pictureSize, sizeAllowed } from '../packages/images/files.js';
import { recount, utf8Length } from '../core/sizeBudget.js';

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

class TooBig extends Error {}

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
 * @returns {(file: { name: string, originalSize: number }) => boolean}
 */
export function entryFilter() {
  let total = 0;
  return (file) => {
    const isJson = file.name === 'comic.json';
    if (!isJson && !IMAGE_NAME.test(file.name)) return false;
    const limit = isJson ? MAX_JSON_BYTES : MAX_IMAGE_BYTES;
    total += file.originalSize;
    if (file.originalSize > limit || total > MAX_UNPACKED_BYTES) throw new TooBig();
    return true;
  };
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
 * Read a .comic file, check it and put its images in the store.
 * @param {Blob} file
 * @param {import('../core/assets.js').AssetStore} assets
 * @returns {Promise<object>} the comic, ready for editor.loadComic()
 */
export async function readComicFile(file, assets) {
  if (file.size > MAX_FILE_BYTES) throw new Error('This file is too big to open.');
  const bytes = new Uint8Array(await file.arrayBuffer());
  let entries;
  try {
    // The end record is read first: a 98-byte file that claims billions of
    // entries is refused before any of it is unpacked.
    readZipEnd(bytes);
    entries = unzipSync(bytes, { filter: entryFilter() });
  } catch (e) {
    if (e instanceof TooBig) throw new Error('This file is too big to open.', { cause: e });
    if (e instanceof Error && e.message === 'This is not a comic file.') throw e;
    throw new Error('This is not a comic file.', { cause: e });
  }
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
  for (const [hash, entry] of Object.entries(comic.assets)) {
    const bytes = entries[`images/${hash}.${EXT[entry.mime]}`];
    if (!bytes) throw new Error('A picture is missing from this comic file.');
    // Check the real bytes before they are hashed or stored: a file named
    // .png that is really text never reaches a decoder.
    const kind = pictureSignature(bytes);
    if (!kind) throw new Error('That picture is not a PNG or JPEG.');
    if (kind !== entry.mime) throw new Error('This comic file is damaged.');
    const size = pictureSize(bytes);
    if (!size) throw new Error('That picture could not be read.');
    if (!sizeAllowed(size)) throw new Error('That picture has too many pixels for this laptop.');
    // The size in comic.json must be the size of the pixels, or a 30000 x
    // 30000 picture could hide behind a declared 100 x 100.
    if (size.width !== entry.width || size.height !== entry.height) {
      throw new Error('A picture in this comic file is the wrong size.');
    }
    const blob = new Blob([bytes], { type: entry.mime });
    if ((await hashBlob(blob)) !== hash) throw new Error('A picture in this comic file is damaged.');
    await assets.put(blob, size);
  }
  return comic;
}

/** A safe file name from the comic title. */
export function comicFileName(comic) {
  const base = String(comic.title || 'comic').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'comic';
  return `${base.slice(0, 40)}.comic`;
}
