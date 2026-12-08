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
 * the name it was stored under. Only the entry filter differs: this file keeps
 * `cast.json`, never `comic.json`.
 */
import { zipSync, unzipSync, strToU8, strFromU8 } from 'fflate';
import { hashBlob } from '../core/assets.js';
import { utf8Length } from '../core/sizeBudget.js';
import { validateCastItem } from '../format/cast.js';
import {
  MAX_IMAGE_BYTES,
  MAX_JSON_BYTES,
  MAX_UNPACKED_BYTES,
  declaredSizesLied,
  readZipEnd,
} from './comicFile.js';
import { pictureSignature, pictureSize, sizeAllowed } from '../packages/images/files.js';

/** The one JSON entry a `.cast` file holds, in place of comic.json. */
export const CAST_JSON = 'cast.json';
/**
 * The biggest `.cast` file we will open. Smaller than a comic's 60 MB: a cast
 * item is one character's pictures, not a whole comic, and the whole of My
 * cast has to fit a 50 MB budget anyway.
 */
export const MAX_CAST_FILE_BYTES = 16 * 1024 * 1024;
/** Shown for anything that is not one of our files. */
const NOT_CAST = 'This is not a My cast file.';
/** Shown for a file whose bytes are past a budget. */
const TOO_BIG = 'This file is too big to open.';

const EXT = { 'image/png': 'png', 'image/jpeg': 'jpg' };
const IMAGE_NAME = /^images\/[0-9a-f]{64}\.(png|jpg)$/;

/** A file or picture that is past a budget, kept apart from a damaged one. */
class CastTooBig extends Error {}

/**
 * Read the zip's end record, worded for My cast.
 *
 * readZipEnd() is the comic reader's own guard and says "comic file"; its
 * TooBig class is not exported, so it is recognised by name here rather than
 * by its message. If a build ever renames it, a zip bomb is still refused —
 * only the wording falls back to "not a My cast file".
 * @param {Uint8Array} bytes
 */
function readCastZipEnd(bytes) {
  try {
    readZipEnd(bytes);
  } catch (e) {
    if (e && e.constructor && e.constructor.name === 'TooBig') throw new CastTooBig();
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

/** The item as it may sit in a file: the store's own stamps are taken off. */
function fileSafe(item) {
  if (!item || typeof item !== 'object' || Array.isArray(item)) return item;
  const copy = { ...item };
  delete copy.binnedAt;
  delete copy.removedAt;
  return copy;
}

/** A valid zip mtime from the item's updatedAt, or a fixed fallback for a broken date. */
function castDate(iso) {
  const when = new Date(iso);
  return Number.isFinite(when.getTime()) ? when : new Date(Date.UTC(2026, 0, 1));
}

/**
 * Write a `.cast` file: cast.json plus `images/<hash>.<png|jpg>`, the pictures
 * stored rather than zipped again (they are already compressed).
 *
 * Every entry takes its mtime from the item's updatedAt and the pictures go in
 * hash order, so the same item always gives the same bytes. That makes a
 * resumed Drive upload safe to compare by size.
 * @param {object} item
 * @param {{ get: (hash: string) => Promise<Blob | null> }} assets
 * @returns {Promise<Blob>}
 */
export async function writeCastFile(item, assets) {
  const kept = fileSafe(item);
  const json = JSON.stringify(kept);
  if (utf8Length(json) > MAX_JSON_BYTES) {
    throw new Error('This cast item has too many poses to save as a file.');
  }
  const mtime = castDate(kept.updatedAt);
  const files = { [CAST_JSON]: strToU8(json) };
  for (const hash of Object.keys(kept.assets || {}).sort()) {
    const entry = kept.assets[hash];
    const blob = await assets.get(hash);
    if (!blob) throw new Error('A picture in this cast item is missing, so the file cannot be made.');
    files[`images/${hash}.${EXT[entry.mime]}`] = [new Uint8Array(await blob.arrayBuffer()), { level: 0 }];
  }
  return new Blob([zipSync(files, { level: 6, mtime })], { type: 'application/zip' });
}

/**
 * Read a `.cast` file, check it and put its pictures in the store.
 * @param {{ size: number, arrayBuffer: () => Promise<ArrayBuffer> }} file
 * @param {{ has?: Function, put: (blob: Blob, size: { width: number, height: number }) => Promise<object> }} assets
 * @returns {Promise<object>} the item, ready for the My cast store
 */
export async function readCastFile(file, assets) {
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
    if ((await hashBlob(blob)) !== hash) throw new Error('A picture in this My cast file is damaged.');
    await assets.put(blob, size);
  }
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
