/**
 * The My cast backup: one file holding a `.cast` file for every item, and the
 * merge that puts them back (plan B9).
 *
 * A backup is a zip of the very `.cast` files a child can hand over one at a
 * time, plus a small `manifest.json` that says what the file is and how many
 * items it holds. Nothing in it is new to the app: an item is written with
 * writeCastFile() and read back with readCastFile(), so a picture that arrives
 * inside a backup is checked exactly as strictly as one that arrives on its
 * own — its type, its size and its hash, before it is stored.
 *
 * Restoring never deletes and never overwrites. An item whose id is not here is
 * added; one that is here and holds the same name, poses and pictures is
 * counted as the same; one whose id is here but whose content differs is kept
 * as well, under a second id with "(from backup)" on its name, because a newer
 * pose on this device must never be thrown away by an older file. An item that
 * is here but sitting in the bin is taken back out of it and counted as put
 * back, and a store that cannot say whether an item is here counts it as failed
 * rather than as absent. A `.cast` file inside that cannot be opened at all is
 * counted and stepped over, so one damaged item never costs the rest, and "My
 * cast is full" stops the restore at once rather than leaving the child reading
 * a list of errors.
 *
 * No picture goes into a backup, or comes out of one into My cast, with the
 * place it was shot in still on it: the bytes are cleaned with the app's own
 * stripper (src/core/stripLocation.js) and the item is renamed to the hash they
 * have once they are clean.
 *
 * The bytes are read in two passes (the manifest first, then one item at a
 * time) so a large backup is never unpacked into memory all at once: a 120 MB
 * file on a phone would otherwise hold itself twice before the first item is
 * even checked.
 */
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import {
  discardCastPicturesWrittenBy, readCastFile, releaseCastPictures, writeCastFile,
} from './castFile.js';
import { CastFullError } from '../core/castStore.js';
import { keepBothCopy } from '../format/cast.js';
import { hashBlob } from '../core/assets.js';
import { hasLocation, stripLocation } from '../core/stripLocation.js';

/** The extension a backup file carries: "my-cast-2026-12-08.mycast". */
export const CAST_BACKUP_EXT = '.mycast';

/**
 * The most bytes a backup may hold, both to write and to open. My cast itself
 * is capped at 50 MB of pictures, so this is room for the zip envelope and for
 * the same pictures sitting twice; a backup bigger than this is either not ours
 * or too big for the phone it landed on.
 */
export const MAX_CAST_BACKUP_BYTES = 120 * 1024 * 1024;

/** What the manifest says the file is, so a stranger's zip is never restored. */
export const CAST_BACKUP_APP = 'comic-studio-cast-backup';

/** The manifest shape this version reads and writes. */
export const CAST_BACKUP_VERSION = 1;

/** The one JSON entry that is not an item. */
const MANIFEST = 'manifest.json';

/** An item inside the bundle: `items/<castId>.cast`, ids are safe letters only. */
const ITEM_ENTRY = /^items\/[A-Za-z0-9_-]+\.cast$/;

/** Said when the file is not one of ours. */
const NOT_BACKUP = 'This is not a My cast backup file.';

/** Said when the file is past the size budget. */
const TOO_BIG = 'This My cast backup file is too big to open.';

/** Said when My cast cannot be written as one file at all. */
const TOO_MUCH = 'My cast is too big to save as one file.';

/** Said when one item cannot become a `.cast` file and says nothing of its own. */
const ITEM_FAILED = "I couldn't make the My cast file. Try again.";

/** Why a copy taken from a backup says so in its name. */
const FROM_BACKUP = 'from backup';

/**
 * A backup that cannot be made or opened, worded for the child who pressed the
 * button. Kept apart from the browser's own errors (a full disk, a blocked
 * store), which are never worth showing as they are.
 */
export class CastBackupError extends Error {
  /** @param {string} message */
  constructor(message) {
    super(message);
    this.name = 'CastBackupError';
  }
}

/** Words a backup file is named with: "my-cast-YYYY-MM-DD.mycast". */
export function castBackupFileName(now = new Date()) {
  const when = now instanceof Date && Number.isFinite(now.getTime()) ? now : new Date();
  const pad = (n) => String(n).padStart(2, '0');
  const day = `${when.getFullYear()}-${pad(when.getMonth() + 1)}-${pad(when.getDate())}`;
  return `my-cast-${day}${CAST_BACKUP_EXT}`;
}

/**
 * The item as it may sit in a file: the store's own stamps (and the size the
 * store counts towards the 50 MB budget) are taken off, so a `.cast` file made
 * by a backup holds what a `.cast` file handed over on its own holds.
 * @param {object} item
 * @returns {object}
 */
function fileSafe(item) {
  const copy = { ...item };
  delete copy.bytes;
  delete copy.binnedAt;
  delete copy.removedAt;
  return copy;
}

/**
 * An item ready for a backup file, with any picture's location data taken out.
 *
 * A backup is a file that leaves the device — it is mailed, put on a stick, left
 * in a folder — so a picture that still carries the place it was shot in must
 * never be written into one. A photo added to My cast by an older version can
 * hold one, so every picture is looked at here, before it is hashed: the clean
 * bytes are named by their own hash and the item is pointed at the new name.
 *
 * Nothing in My cast is rewritten: a picture that was already clean is written
 * as it is, under the name it already has, and a cleaned one is put in the file
 * only. The pictures the store holds are left exactly as they were.
 * @param {object} item an item as a file may hold it (fileSafe)
 * @param {{ get: (hash: string) => Promise<Blob | null> }} assets
 * @returns {Promise<{ item: object, pictures: Map<string, Blob> }>} the item to
 *   write, and the clean bytes under the hash they now have
 */
async function withoutPlaces(item, assets) {
  /** @type {Map<string, Blob>} the clean bytes, under the name they now have */
  const pictures = new Map();
  /** @type {Map<string, string>} the name in the store, then the clean name */
  const swaps = new Map();
  for (const [hash, entry] of Object.entries(item.assets || {})) {
    const blob = await assets.get(hash);
    // A picture that is not in the store is writeCastFile()'s to say, in its
    // own words, so it is left to that.
    if (!blob) continue;
    const mime = entry && entry.mime ? entry.mime : blob.type;
    const bytes = new Uint8Array(await blob.arrayBuffer());
    let clean;
    try {
      if (!hasLocation(bytes, mime)) continue;
      clean = new Blob([stripLocation(bytes, mime)], { type: mime });
    } catch (e) {
      // A picture that cannot be walked cannot be cleaned, and one that cannot
      // be cleaned must not be written into a file that leaves the device.
      throw new Error('This item has a picture that cannot be read.', { cause: e });
    }
    const name = await hashBlob(clean);
    pictures.set(name, clean);
    if (name !== hash) swaps.set(hash, name);
  }
  if (!swaps.size) return { item, pictures };
  const copy = { ...item, assets: {} };
  for (const [hash, entry] of Object.entries(item.assets)) copy.assets[swaps.get(hash) || hash] = entry;
  if (typeof item.hash === 'string') copy.hash = swaps.get(item.hash) || item.hash;
  if (Array.isArray(item.poses)) {
    copy.poses = item.poses.map((pose) => ({ ...pose, hash: swaps.get(pose.hash) || pose.hash }));
  }
  return { item: copy, pictures };
}

/**
 * Every name in the zip that is worth a look, without unpacking any of it.
 *
 * The declared sizes are checked here, before a single byte is inflated: a zip
 * is free to say an entry is small and then hold far more, so readCastFile()
 * counts what really came out as well. A file past either budget is reported
 * as too big rather than as damaged.
 * @param {Uint8Array} bytes
 * @returns {string[]} the entry names, in the order the zip holds them
 */
function entryNames(bytes) {
  /** @type {string[]} */
  const names = [];
  let total = 0;
  try {
    unzipSync(bytes, {
      filter: (file) => {
        if (file.name !== MANIFEST && !ITEM_ENTRY.test(file.name)) return false;
        total += file.originalSize;
        if (file.originalSize > MAX_CAST_BACKUP_BYTES || total > MAX_CAST_BACKUP_BYTES) {
          throw new CastBackupError(TOO_BIG);
        }
        names.push(file.name);
        // Nothing is unpacked in this pass: the names are all it is for.
        return false;
      },
    });
  } catch (e) {
    if (e instanceof CastBackupError) throw e;
    throw new CastBackupError(NOT_BACKUP);
  }
  return names;
}

/**
 * One entry's bytes, inflated on its own so a backup never sits in memory
 * twice.
 * @param {Uint8Array} bytes
 * @param {string} name
 * @returns {Uint8Array | null} the entry, or null when the zip does not hold it
 */
function entryBytes(bytes, name) {
  const kept = unzipSync(bytes, { filter: (file) => file.name === name });
  return kept[name] || null;
}

/**
 * The manifest as the zip holds it, or null when it is missing or not JSON.
 * @param {Uint8Array} bytes
 * @returns {any | null}
 */
function readManifest(bytes) {
  let raw;
  try {
    raw = entryBytes(bytes, MANIFEST);
  } catch {
    return null;
  }
  if (!raw) return null;
  try {
    return JSON.parse(strFromU8(raw));
  } catch {
    return null;
  }
}

/**
 * Is this the manifest of one of our backups? The app name and the version are
 * what make a zip a backup: a comic, a photo album or a folder somebody zipped
 * by hand is refused before any of its pictures are looked at.
 * @param {any} manifest
 * @returns {boolean}
 */
function isOurManifest(manifest) {
  return Boolean(manifest) && typeof manifest === 'object' &&
    manifest.app === CAST_BACKUP_APP && Number(manifest.version) === CAST_BACKUP_VERSION;
}

/**
 * The bytes a row counts towards the 50 MB budget: the pictures this item
 * really holds. The pictures were just stored by readCastFile(), so the store
 * can give each one its size.
 * @param {object} item
 * @param {{ get?: (hash: string) => Promise<Blob | null> }} assets
 * @returns {Promise<number>}
 */
async function pictureBytes(item, assets) {
  let total = 0;
  for (const hash of Object.keys(item.assets || {})) {
    let size;
    try {
      const blob = typeof assets.get === 'function' ? await assets.get(hash) : null;
      size = blob ? Number(blob.size) : 0;
    } catch {
      size = 0;
    }
    if (Number.isFinite(size) && size > 0) total += size;
  }
  return total;
}

/** A character's poses, as the list a comparison walks. */
function posesOf(item) {
  return Array.isArray(item && item.poses) ? item.poses : [];
}

/**
 * Do these two items hold the same thing? The id, the kind, the name, the pose
 * names and every picture hash have to agree; the times do not, because a
 * backup that was restored once is stamped again and is still the same item.
 * @param {object} a
 * @param {object} b
 * @returns {boolean}
 */
function sameItem(a, b) {
  if (!a || !b) return false;
  if (a.kind !== b.kind) return false;
  if (String(a.name) !== String(b.name)) return false;
  const here = Object.keys(a.assets || {}).sort().join(',');
  const came = Object.keys(b.assets || {}).sort().join(',');
  if (here !== came) return false;
  if (a.kind === 'character') {
    const mine = posesOf(a);
    const theirs = posesOf(b);
    if (mine.length !== theirs.length) return false;
    for (let i = 0; i < mine.length; i += 1) {
      const one = mine[i] || {};
      const two = theirs[i] || {};
      if (String(one.name) !== String(two.name)) return false;
      if (String(one.hash) !== String(two.hash)) return false;
      // A pose without a scale and a pose with the same scale are the same
      // pose; `Number(undefined)` is NaN, which is never equal to itself.
      const oneScale = one.scale === undefined || one.scale === null ? null : Number(one.scale);
      const twoScale = two.scale === undefined || two.scale === null ? null : Number(two.scale);
      if (oneScale !== twoScale) return false;
    }
    return true;
  }
  return String(a.hash) === String(b.hash);
}

/** Was this the store saying there is no room? */
function isFull(error) {
  return error instanceof CastFullError ||
    Boolean(error) && /** @type {any} */ (error).name === 'CastFullError';
}

/**
 * Is this row in the bin? An item the child binned, and one a Drive sync marked
 * removed on another device, both carry a stamp; My cast shows neither.
 * @param {object} row
 * @returns {boolean}
 */
function isInBin(row) {
  return Boolean(row && (row.binnedAt || row.removedAt));
}

/**
 * Take a row out of the bin, stamps and all.
 *
 * The store's own restore() is used when it is there: it checks the room in the
 * same turn that clears the stamps, so an item that cannot come back stays in
 * the bin where the child can see it. A store built without it (a stand-in in a
 * test) is written through put(), which clears the same two stamps.
 * @param {object} castStore
 * @param {object} row the row that is in the bin
 * @returns {Promise<void>}
 */
async function takeOutOfBin(castStore, row) {
  if (typeof castStore.restore === 'function') {
    await castStore.restore(row.castId);
    return;
  }
  await castStore.put(row, { takeOutOfBin: true, clearRemoved: true });
}

/**
 * Make the backup file: one `.cast` per item My cast shows (binned items are
 * not in it), a manifest, and nothing else.
 *
 * Every item goes through writeCastFile(), so the same rules apply as when a
 * child hands one item over: a picture that is missing from the store, or an
 * item too big to be a file (50 MB of pictures), stops the backup with that
 * item's own words rather than quietly leaving the item out — a backup that
 * says "My cast" and then misses a character is worse than no backup. Every
 * picture is also cleaned of the place it was taken before it is written: the
 * file leaves the device, so nothing of where a photo was shot goes with it.
 * @param {object} stores
 * @param {{ list: () => Promise<object[]> }} stores.castStore
 * @param {{ get: (hash: string) => Promise<Blob | null> }} stores.assets
 * @returns {Promise<Blob>}
 * @throws {CastBackupError} when My cast cannot be held in one file
 */
export async function writeCastBackup({ castStore, assets }) {
  const items = await castStore.list();
  /** @type {Record<string, [Uint8Array, { level: 0 }]>} */
  const files = {};
  // A little room for each zip entry's name and header, so the budget is about
  // the file the child gets rather than a float of it.
  let total = 0;
  for (const item of items) {
    let blob;
    try {
      // A picture that still carries the place it was shot in is cleaned
      // before the file is made: the writer is handed the clean bytes under the
      // name they have, and the store itself for everything already clean.
      const clean = await withoutPlaces(fileSafe(item), assets);
      blob = await writeCastFile(clean.item, {
        getBytes: async (hash) => {
          const cleaned = clean.pictures.get(hash);
          return cleaned ? cleaned.arrayBuffer() : assets.getBytes(hash);
        },
      });
    } catch (e) {
      // The `.cast` writer's own words are already written for a child ("A
      // picture in this cast item is missing…", "This item has too many
      // pictures to save as a file."), so they are kept: an item that cannot be
      // a file must stop the backup, not be left out of it.
      const words = e instanceof Error && typeof e.message === 'string' && e.message ? e.message : ITEM_FAILED;
      throw new CastBackupError(words);
    }
    const bytes = new Uint8Array(await blob.arrayBuffer());
    total += bytes.length + 256;
    if (total > MAX_CAST_BACKUP_BYTES) throw new CastBackupError(TOO_MUCH);
    files[`items/${item.castId}.cast`] = [bytes, { level: 0 }];
  }
  const manifest = { app: CAST_BACKUP_APP, version: CAST_BACKUP_VERSION, count: items.length };
  files[MANIFEST] = [strToU8(JSON.stringify(manifest)), { level: 0 }];
  // The `.cast` files are already zips of already-compressed pictures: the
  // bundle stores them as they are instead of compressing them a second time.
  return new Blob([zipSync(files, { level: 0 })], { type: 'application/zip' });
}

/**
 * Put a backup file back into My cast, merging by castId.
 *
 * @param {{ size: number, arrayBuffer: () => Promise<ArrayBuffer> }} blob the chosen file
 * @param {object} stores
 * @param {{ get: (castId: string) => Promise<object | null>, put: (item: object, options?: { bytes?: number }) => Promise<object> }} stores.castStore
 * @param {{ get: (hash: string) => Promise<Blob | null>, put: Function }} stores.assets
 * @param {object} [stores.comicsStore] My comics (saved ones and the bin): what
 *   a refused item's pictures are asked against before they are swept
 * @param {object | null} [stores.comic] the comic that is open, if any
 * @returns {Promise<{ added: number, same: number, keptBoth: number, failed: number }>}
 *   how many items were added, already here, kept as both, and could not be read
 * @throws {CastBackupError} when the file is not a backup, is too big, or My cast
 *   cannot be written as one file
 * @throws {CastFullError} when a limit stops the restore; the counts so far
 *   ride on it as `partial`
 */
export async function readCastBackup(blob, { castStore, assets, comicsStore = null, comic = null }) {
  /** @type {{ added: number, same: number, keptBoth: number, failed: number }} */
  const report = { added: 0, same: 0, keptBoth: 0, failed: 0 };
  if (!blob || typeof blob.arrayBuffer !== 'function' || !Number.isFinite(Number(blob.size))) {
    throw new CastBackupError(NOT_BACKUP);
  }
  if (!(Number(blob.size) <= MAX_CAST_BACKUP_BYTES)) throw new CastBackupError(TOO_BIG);
  const bytes = new Uint8Array(await blob.arrayBuffer());
  const names = entryNames(bytes);
  if (!names.includes(MANIFEST) || !isOurManifest(readManifest(bytes))) {
    throw new CastBackupError(NOT_BACKUP);
  }

  for (const name of names) {
    if (!ITEM_ENTRY.test(name)) continue;
    // One item at a time: a broken one costs itself and nothing else, and
    // readCastFile() checks every picture of an item before storing any of it,
    // so a refused item leaves no orphan pictures behind.
    let item;
    try {
      const raw = entryBytes(bytes, name);
      if (!raw) throw new Error('That item is missing from the file.');
      item = await readCastFile(new Blob([raw], { type: 'application/zip' }), assets, { store: comicsStore, comic });
    } catch {
      report.failed += 1;
      continue;
    }
    let local;
    try {
      local = await castStore.get(item.castId);
    } catch {
      // A store that cannot answer has NOT said the item is not here. Adding
      // the copy from the file would replace a newer one this device cannot
      // see, which is the one thing a restore must never do: the item counts as
      // failed, the pictures this read wrote go back out, and the rest go on.
      try {
        await discardCastPicturesWrittenBy(assets, comicsStore, item, comic);
      } catch {
        // The sweep could not answer, and it is not the reason this item failed.
      }
      report.failed += 1;
      continue;
    }
    try {
      if (!local) {
        await castStore.put(item, { bytes: await pictureBytes(item, assets) });
        // The row names the pictures now, so the read's claim has done its job.
        releaseCastPictures(item);
        report.added += 1;
      } else if (sameItem(local, item)) {
        if (isInBin(local)) {
          // The store hands back binned items too, so "already there" would
          // leave the child's item in the bin, where My cast never shows it.
          // The file asked for the item to be here, so it is taken back out and
          // counted as put back.
          await takeOutOfBin(castStore, local);
          releaseCastPictures(item);
          report.added += 1;
        } else {
          // Nothing is written: the copy already here names these pictures, so
          // only the read's claim has to be let go.
          releaseCastPictures(item);
          report.same += 1;
        }
      } else {
        // The item on this device may be newer; both are kept. The copy names
        // the same pictures, so again only the claim is released.
        const copy = keepBothCopy(item, FROM_BACKUP);
        await castStore.put(copy, { bytes: await pictureBytes(copy, assets) });
        releaseCastPictures(item);
        report.keptBoth += 1;
      }
    } catch (e) {
      // Nothing was kept, so the pictures this read wrote go back out with it
      // (through the guard, so a comic or My cast that wants one keeps it).
      try {
        await discardCastPicturesWrittenBy(assets, comicsStore, item, comic);
      } catch {
        // The sweep could not answer, and it is not the reason the item failed.
      }
      if (isFull(e)) {
        /** @type {any} */ (e).partial = report;
        throw e;
      }
      report.failed += 1;
    }
  }
  return report;
}
