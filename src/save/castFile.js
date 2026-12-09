/**
 * The `.cast` file: one saved cast item as a zip (comic format v1 cast).
 *
 * It is the `.comic` container with `cast.json` in place of `comic.json`, so a
 * backup of My cast is a bundle of these files and the envelope a child's
 * picture travels in is one they already know how to hand over.
 *
 * Everything the `.comic` reader does to stay safe is done here as well: the
 * zip's end record is read before anything is unpacked, every entry has a
 * declared size budget, the bytes that really came out are counted, and each
 * picture is checked to be the PNG or JPEG its entry says it is and to hash to
 * the name it was stored under, and then the place a photo was taken is taken
 * out of it before it is stored (src/core/stripLocation.js), so a file from a
 * phone never puts a GPS spot into My cast. Only the entry filter differs: this
 * file keeps `cast.json`, never `comic.json`.
 *
 * The pictures of a read are held and swept with the same care, and that care
 * only works when the caller says what to look in: callers must pass
 * `{ store, comic }` to readCastFile() for the protections it is described as
 * having — `store` is My comics (saved ones and the bin) and `comic` is the
 * comic that is open, if any — and `{ assets }` to CastStore, in the core
 * module of the same name. Wave 2 wires them up in the app.
 */
import { zipSync, unzipSync, strToU8, strFromU8 } from 'fflate';
import { hashBlob } from '../core/assets.js';
import { claimHashes, discardHashes } from '../core/castGuard.js';
import { assetInUse } from '../core/assetEdits.js';
import { utf8Length } from '../core/sizeBudget.js';
import { validateCastItem } from '../format/cast.js';
import { hasLocation, stripLocation } from '../core/stripLocation.js';
import {
  MAX_IMAGE_BYTES,
  MAX_JSON_BYTES,
  MAX_UNPACKED_BYTES,
  TooBig,
  declaredSizesLied,
  picturesStillUsed,
  readZipEnd,
} from './comicFile.js';
import { pictureSignature, pictureSize, sizeAllowed } from '../packages/images/files.js';

/** The one JSON entry a `.cast` file holds, in place of comic.json. */
export const CAST_JSON = 'cast.json';
/**
 * The biggest `.cast` file we will write or open: the 50 MB an item may take in
 * the store, plus 2 MB of zip and JSON allowance, so an item the store would
 * keep is never refused as a file, and the whole of My cast fits the budget it
 * is measured against.
 */
export const MAX_CAST_FILE_BYTES = 52 * 1024 * 1024;
/** Shown for anything that is not one of our files. */
const NOT_CAST = 'This is not a My cast file.';
/** Shown for a file whose bytes are past a budget. */
const TOO_BIG = 'This file is too big to open.';
/** Shown for an item whose pictures will not fit a file. */
const TOO_BIG_TO_WRITE = 'This item has too many pictures to save as a file.';
/**
 * The keys a `.cast` file holds, and nothing else: the store's own bookkeeping
 * (`bytes`, `binnedAt`, `removedAt`) belongs to this device, and a file from
 * another version must not carry a key the reader would act on.
 */
const FILE_KEYS = ['version', 'castId', 'kind', 'name', 'poses', 'hash', 'width', 'height', 'assets', 'createdAt', 'updatedAt'];

const EXT = { 'image/png': 'png', 'image/jpeg': 'jpg' };
const IMAGE_NAME = /^images\/[0-9a-f]{64}\.(png|jpg)$/;

/** A file or picture that is past a budget, kept apart from a damaged one. */
class CastTooBig extends Error {}

/**
 * Read the zip's end record, worded for My cast.
 *
 * readZipEnd() is the comic reader's own guard, and its TooBig is recognised
 * by class (comicFile.js exports it for exactly this) rather than by name, so
 * a build that renames it still refuses a zip bomb with the right words.
 * @param {Uint8Array} bytes
 */
function readCastZipEnd(bytes) {
  try {
    readZipEnd(bytes);
  } catch (e) {
    if (e instanceof TooBig) throw new CastTooBig();
    throw new Error(NOT_CAST, { cause: e });
  }
}

/**
 * Pick the zip entries worth unpacking: cast.json and the hash-named pictures,
 * nothing else. Entries past a budget make the whole file fail.
 * @param {Map<string, number>} [declared] filled with each kept entry's declared size
 * @returns {(file: { name: string, originalSize: number }) => boolean}
 */
function castEntryFilter(declared) {
  let total = 0;
  return (file) => {
    const isJson = file.name === CAST_JSON;
    if (!isJson && !IMAGE_NAME.test(file.name)) return false;
    const limit = isJson ? MAX_JSON_BYTES : MAX_IMAGE_BYTES;
    total += file.originalSize;
    if (file.originalSize > limit || total > MAX_UNPACKED_BYTES) throw new CastTooBig();
    if (declared) declared.set(file.name, file.originalSize);
    return true;
  };
}

/**
 * Are the bytes that really came out of the zip past their budgets? The sizes
 * a zip declares can lie, so they are never the last word.
 * @param {Record<string, Uint8Array>} entries
 * @returns {boolean}
 */
function castUnpackedTooBig(entries) {
  let total = 0;
  for (const [name, data] of Object.entries(entries)) {
    if (data.length > (name === CAST_JSON ? MAX_JSON_BYTES : MAX_IMAGE_BYTES)) return true;
    total += data.length;
    if (total > MAX_UNPACKED_BYTES) return true;
  }
  return false;
}

/**
 * The item as it may sit in a file: built from the keys a file holds, so the
 * store's own bookkeeping and any unknown key are never written.
 */
function fileSafe(item) {
  if (!item || typeof item !== 'object' || Array.isArray(item)) return item;
  const out = {};
  for (const key of FILE_KEYS) {
    if (item[key] !== undefined && item[key] !== null) out[key] = item[key];
  }
  return out;
}

/** The first date a zip can hold: 1980-01-01, in this device's own day. */
const ZIP_EPOCH = new Date(1980, 0, 1);

/**
 * The picture with any location data taken out, as a Blob with the type it came
 * in with. Null when there is nothing to take out.
 *
 * A picture read from a file was checked to be the PNG or JPEG it says it is a
 * moment ago, so bytes the stripper cannot walk are a damaged file rather than
 * a picture with a place in it.
 * @param {Blob} blob
 * @param {string} mime
 * @returns {Promise<{ hash: string, blob: Blob } | null>}
 */
async function withoutPlace(blob, mime) {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let clean;
  try {
    if (!hasLocation(bytes, mime)) return null;
    clean = stripLocation(bytes, mime);
  } catch (e) {
    throw new Error('This My cast file is damaged.', { cause: e });
  }
  const stripped = new Blob([clean], { type: mime });
  return { hash: await hashBlob(stripped), blob: stripped };
}

/**
 * Point an item at the names its clean pictures have. Only the names change:
 * the sizes and types a picture was declared with stay as they were.
 * @param {object} item
 * @param {Map<string, string>} swaps the name in the file, then the clean name
 */
function renamePictures(item, swaps) {
  const assets = {};
  for (const [hash, entry] of Object.entries(item.assets)) assets[swaps.get(hash) || hash] = entry;
  item.assets = assets;
  if (typeof item.hash === 'string') item.hash = swaps.get(item.hash) || item.hash;
  if (Array.isArray(item.poses)) {
    item.poses = item.poses.map((pose) => ({ ...pose, hash: swaps.get(pose.hash) || pose.hash }));
  }
}

/** A valid zip mtime from the item's updatedAt, never before 1980. */
function castDate(iso) {
  const when = new Date(iso);
  const time = Number.isFinite(when.getTime()) ? when : new Date(Date.UTC(2026, 0, 1));
  // A zip counts days from 1980: an earlier date is written as garbage (or
  // refused by the reader), so a clock that is wrong is clamped, not copied.
  return time.getTime() < ZIP_EPOCH.getTime() ? new Date(ZIP_EPOCH.getTime()) : time;
}

/**
 * Write a `.cast` file: cast.json plus `images/<hash>.<png|jpg>`, the pictures
 * stored rather than zipped again (they are already compressed).
 *
 * Every entry takes its mtime from the item's updatedAt and the pictures go in
 * hash order, so the same item always gives the same bytes. That makes a
 * resumed Drive upload safe to compare by size.
 * @param {object} item
 * @param {{ getBytes: (hash: string) => Promise<ArrayBuffer | null> }} assets
 * @param {{ maxBytes?: number }} [options] the size the file may reach
 * @returns {Promise<Blob>}
 * @throws {Error} when the zip comes out past the budget
 */
export async function writeCastFile(item, assets, { maxBytes = MAX_CAST_FILE_BYTES } = {}) {
  const kept = fileSafe(item);
  const json = JSON.stringify(kept);
  if (utf8Length(json) > MAX_JSON_BYTES) {
    throw new Error('This cast item has too many poses to save as a file.');
  }
  const mtime = castDate(kept.updatedAt);
  const files = { [CAST_JSON]: strToU8(json) };
  for (const hash of Object.keys(kept.assets || {}).sort()) {
    const entry = kept.assets[hash];
    const bytes = await assets.getBytes(hash);
    if (!bytes) throw new Error('A picture in this cast item is missing, so the file cannot be made.');
    files[`images/${hash}.${EXT[entry.mime]}`] = [new Uint8Array(bytes), { level: 0 }];
  }
  const zipped = zipSync(files, { level: 6, mtime });
  // The reader's cap and the writer's cap are the same number, so this file
  // would be one this app could not open again.
  if (zipped.length > maxBytes) throw new Error(TOO_BIG_TO_WRITE);
  return new Blob([zipped], { type: 'application/zip' });
}

/**
 * Which picture bytes each read put into the store itself, so an item that is
 * then not kept (the child answers "Not now", or the store is full) can take
 * them away again without touching bytes that were already there. A WeakMap: an
 * item that is saved normally leaves nothing behind. The same idea as
 * picturesWrittenBy() in ./comicFile.js.
 * @type {WeakMap<object, string[]>}
 */
const writtenByRead = new WeakMap();

/**
 * The claim each read took on the item's pictures, held next to the record of
 * what it wrote: readCastFile() holds the hashes before its first write and
 * hands the release to this map, so the caller that keeps the item — or the
 * sweep that takes the bytes back — can let go of it.
 * @type {WeakMap<object, (options?: { graceMs?: number }) => void>}
 */
const claimOfRead = new WeakMap();

/**
 * The picture bytes this read of a file wrote into the store (empty for an
 * item that was not read from a file).
 * @param {object} item
 * @returns {string[]} hashes
 */
export function castPicturesWrittenBy(item) {
  return writtenByRead.get(item) || [];
}

/**
 * The release of the claim this read took on the item's pictures, or null. The
 * claim keeps a sweep in another tab (and one in this tab) from taking the
 * bytes while the caller decides whether it keeps the item.
 * @param {object} item
 * @returns {((options?: { graceMs?: number }) => void) | null}
 */
export function castPicturesClaim(item) {
  return claimOfRead.get(item) || null;
}

/**
 * Let go of the claim a read took on the item's pictures. Call it once the item
 * is saved in My cast (the stored row now names the pictures, so the sweep sees
 * them there) or once the item has been refused and swept. Calling it twice, or
 * for an item that was not read from a file, does nothing.
 * @param {object} item
 * @returns {boolean} true when a claim was let go
 */
export function releaseCastPictures(item) {
  const release = claimOfRead.get(item);
  if (!release) return false;
  claimOfRead.delete(item);
  release({ graceMs: 0 });
  return true;
}

/**
 * Take away the picture bytes this read wrote, for an item that is not kept.
 *
 * Each hash goes through the guard (src/core/castGuard.js) in one run under the
 * pictures lock: bytes a comic or My cast wants, or one a save is taking right
 * now, stay where they are. A saved or binned comic counts here as well as the
 * comic that is open, which the caller passes in — a cast item's pictures are
 * shared with comics exactly like a comic's own.
 * @param {{ has?: Function, delete: Function } | null} assets
 * @param {{ list?: Function, load?: Function, binList?: Function } | null} store
 * @param {object} item
 * @param {object | null} [comic] the comic that is open, if any
 * @returns {Promise<string[]>} the hashes that were deleted
 */
export async function discardCastPicturesWrittenBy(assets, store, item, comic = null) {
  // The read's own claim would block the sweep it is asking for, and an item
  // whose pictures were all already in the store has no record — but it took
  // the claim all the same, so the release must sit above every early return.
  releaseCastPictures(item);
  const hashes = writtenByRead.get(item);
  if (!hashes || !hashes.length) return [];
  if (!assets || typeof assets.delete !== 'function') return [];
  const gone = await discardHashes(assets, hashes, {
    // Every comic in My comics and in the bin, with no comic skipped: this
    // item is not one of them.
    used: () => picturesStillUsed(store, null),
    // The comic that is open, asked per hash: it may show one without holding
    // an entry for it (a pose, a picture on a page).
    holds: comic ? (hash) => assetInUse(comic, hash) : null,
    onDeleted: (hash) => {
      const at = hashes.indexOf(hash);
      if (at >= 0) hashes.splice(at, 1);
    },
  });
  return gone;
}

/**
 * Read a `.cast` file, check it and put its pictures in the store.
 *
 * Every picture is checked before the first one is stored: a file whose fourth
 * picture is damaged, or is not the picture it says it is, must not leave the
 * first three behind in the store. The hashes it did write are kept so a
 * caller that then refuses the item can sweep them.
 *
 * The item's pictures are CLAIMED before the first one is written, and the
 * release is held next to that record: read castPicturesClaim(item) and call
 * releaseCastPictures(item) — or just call discardCastPicturesWrittenBy() for
 * an item that is refused, which releases it — once the caller has kept the
 * item in My cast. A caller that keeps the item and never lets go only makes
 * its own tab hold those pictures longer than it needs to.
 * @param {{ size: number, arrayBuffer: () => Promise<ArrayBuffer> }} file
 * @param {{ has?: Function, put: (blob: Blob, size: { width: number, height: number }) => Promise<object> }} assets
 * @param {{ store?: { list?: Function, load?: Function, binList?: Function } | null,
 *   comic?: object | null }} [options]
 *   `store` is My comics and `comic` is the comic that is open, if any: a write
 *   that fails part-way takes back only the pictures nothing else wants, exactly
 *   as discardCastPicturesWrittenBy() does for a refused item
 * @returns {Promise<object>} the item, ready for the My cast store
 */
export async function readCastFile(file, assets, { store = null, comic = null } = {}) {
  if (!file || !(Number(file.size) <= MAX_CAST_FILE_BYTES)) throw new Error(TOO_BIG);
  const bytes = new Uint8Array(await file.arrayBuffer());
  /** @type {Map<string, number>} */
  const declared = new Map();
  let entries;
  try {
    readCastZipEnd(bytes);
    entries = unzipSync(bytes, { filter: castEntryFilter(declared) });
  } catch (e) {
    if (e instanceof CastTooBig) throw new Error(TOO_BIG, { cause: e });
    if (e instanceof Error && e.message === NOT_CAST) throw e;
    throw new Error(NOT_CAST, { cause: e });
  }
  // A zip that did not hold as much as it said is lying about its own sizes.
  const lied = declaredSizesLied(entries, declared);
  if (lied === 'too-big') throw new Error(TOO_BIG);
  if (lied === 'damaged') throw new Error('This My cast file is damaged.');
  if (castUnpackedTooBig(entries)) throw new Error(TOO_BIG);
  if (!entries[CAST_JSON]) throw new Error(NOT_CAST);

  let item;
  try {
    item = JSON.parse(strFromU8(entries[CAST_JSON]));
  } catch {
    throw new Error('This My cast file is damaged.');
  }
  // The bin stamps belong to the store on this device, never to a file.
  const kept = fileSafe(item);
  if (validateCastItem(kept).length) throw new Error('This My cast file is damaged.');

  /** @type {{ hash: string, blob: Blob, size: { width: number, height: number } }[]} */
  const checked = [];
  /** @type {Map<string, string>} the name in the file, then the name the clean bytes have */
  const swaps = new Map();
  for (const [hash, entry] of Object.entries(kept.assets)) {
    const pic = entries[`images/${hash}.${EXT[entry.mime]}`];
    if (!pic) throw new Error('A picture is missing from this My cast file.');
    // Check the real bytes before they are hashed or stored.
    const kind = pictureSignature(pic);
    if (!kind) throw new Error('That picture is not a PNG or JPEG.');
    if (kind !== entry.mime) throw new Error('This My cast file is damaged.');
    const size = pictureSize(pic);
    if (!size) throw new Error('That picture could not be read.');
    if (!sizeAllowed(size)) throw new Error('That picture has too many pixels for this laptop.');
    // The size in cast.json must be the size of the pixels, or a huge picture
    // could hide behind a declared 100 x 100.
    if (size.width !== entry.width || size.height !== entry.height) {
      throw new Error('A picture in this My cast file is the wrong size.');
    }
    const blob = new Blob([pic], { type: entry.mime });
    // The name the file gives a picture is the hash of the bytes it holds, so
    // they are checked as they came out of the zip, before anything is taken
    // out of them.
    if ((await hashBlob(blob)) !== hash) throw new Error('A picture in this My cast file is damaged.');
    // A picture can still carry the place it was taken: a phone writes it into
    // the first bytes, and a `.cast` file was not always made by this version.
    // My cast never keeps a place, so the bytes are cleaned before they are
    // hashed and stored, and the item is pointed at the name they now have.
    const clean = await withoutPlace(blob, entry.mime);
    if (!clean) {
      checked.push({ hash, blob, size });
      continue;
    }
    if (clean.hash !== hash) swaps.set(hash, clean.hash);
    // The size recorded is the one the CLEAN bytes have, not the one the file
    // declared: it is this picture, as it is about to be stored, that the
    // store's own record is made from.
    const cleanSize = pictureSize(new Uint8Array(await clean.blob.arrayBuffer())) || size;
    checked.push({ hash: clean.hash, blob: clean.blob, size: cleanSize });
  }
  // Only the item's names change: what it holds is the same picture, cleaned.
  if (swaps.size) renamePictures(kept, swaps);
  // Every picture is good: only now is anything written. The pictures are held
  // before the first one goes in, so a sweep that answered "nothing wants this"
  // a moment ago cannot take them while they are written.
  const release = claimHashes(Object.keys(kept.assets));
  claimOfRead.set(kept, release);
  /** @type {string[]} */
  const wrote = [];
  try {
    for (const { hash, blob, size } of checked) {
      // Bytes for this picture were already in the store: this read did not put
      // them there, so a refused item must leave them alone.
      const already = typeof assets.has === 'function' ? await assets.has(hash) : false;
      await assets.put(blob, size);
      if (!already) wrote.push(hash);
    }
  } catch (e) {
    // A write part-way through leaves the pictures before it in the store, and
    // this item will never be kept: sweep the ones this read wrote (through the
    // guard, so a comic or My cast that wants one keeps it) and give the error
    // back. The claim goes first, or the sweep it asks for would find it.
    releaseCastPictures(kept);
    try {
      // A saved or binned comic counts here as well as the comic that is open:
      // a cast item's pictures are shared with comics exactly like a comic's
      // own, so the sweep asks the same questions a refused item's does.
      await discardHashes(assets, wrote, {
        used: () => picturesStillUsed(store, null),
        holds: comic ? (hash) => assetInUse(comic, hash) : null,
      });
    } catch {
      // The sweep could not answer, and it is not the reason the read failed:
      // the write's own error is the one the child is told about.
    }
    throw e;
  }
  if (wrote.length) writtenByRead.set(kept, wrote);
  return kept;
}

/**
 * A safe file name from the item's name: "Zap the Cat!" becomes
 * "zap-the-cat.cast", and a name with nothing usable in it becomes
 * "cast-item.cast" rather than an empty name.
 * @param {{ name?: string }} item
 * @returns {string}
 */
export function castFileName(item) {
  const base = String((item && item.name) || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
    .replace(/-+$/, '');
  return `${base || 'cast-item'}.cast`;
}
