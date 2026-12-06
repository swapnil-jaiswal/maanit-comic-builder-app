/**
 * The `.comic` backup file: a zip of comic.json plus its images (plan B5).
 * Used to move a comic between laptops and as a safety copy.
 */
import { zipSync, unzipSync, strToU8, strFromU8 } from 'fflate';
import { hashBlob } from '../core/assets.js';
import { migrateComic, validateComic } from '../format/comic.js';
import { recount, utf8Length } from '../core/sizeBudget.js';

/** Biggest .comic file we will open (protects the 32-bit laptop). */
export const MAX_FILE_BYTES = 60 * 1024 * 1024;
/** Limits on what may come out of the zip, so a tiny file cannot unpack to gigabytes. */
export const MAX_JSON_BYTES = 8 * 1024 * 1024;
export const MAX_IMAGE_BYTES = 12 * 1024 * 1024;
export const MAX_UNPACKED_BYTES = 160 * 1024 * 1024;

const IMAGE_NAME = /^images\/[0-9a-f]{64}\.(png|jpg)$/;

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

class TooBig extends Error {}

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
  let entries;
  try {
    entries = unzipSync(new Uint8Array(await file.arrayBuffer()), { filter: entryFilter() });
  } catch (e) {
    if (e instanceof TooBig) throw new Error('This file is too big to open.', { cause: e });
    throw new Error('This is not a comic file.', { cause: e });
  }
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
    const blob = new Blob([bytes], { type: entry.mime });
    if ((await hashBlob(blob)) !== hash) throw new Error('A picture in this comic file is damaged.');
    await assets.put(blob, { width: entry.width, height: entry.height });
  }
  return comic;
}

/** A safe file name from the comic title. */
export function comicFileName(comic) {
  const base = String(comic.title || 'comic').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'comic';
  return `${base.slice(0, 40)}.comic`;
}
