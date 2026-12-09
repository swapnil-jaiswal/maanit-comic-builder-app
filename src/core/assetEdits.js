/**
 * The command that adds a picture entry to `comic.assets` (docs/FORMAT.md
 * section 2, "A tool never changes the comic directly").
 *
 * Undo removes the entry only when nothing else still shows that picture, so
 * a collage of copies of one photo cannot lose its bytes when one copy is
 * undone.
 */
import { LIMITS, SHELF_TAGS, pictureHash } from '../format/comic.js';
import { keyInsertDelta, guardGrowth, chargeGrowth, jsonBytes } from '../core/sizeBudget.js';

/**
 * Is this picture wanted? Either an object on a page shows it, a character
 * pose uses it, or it is kept in 🧺 My stuff. A shelved picture is wanted even
 * when nothing on the page shows it, so saving, undo and pruning leave it
 * alone (plan section 3a, lead step L4).
 * @param {object} comic
 * @param {string} hash
 * @returns {boolean}
 */
export function assetInUse(comic, hash) {
  const kept = comic.assets && Object.prototype.hasOwnProperty.call(comic.assets, hash) ? comic.assets[hash] : null;
  if (kept && SHELF_TAGS.includes(kept.shelf)) return true;
  for (const character of comic.characters || []) {
    if (Array.isArray(character.poses) && character.poses.some((pose) => pose.hash === hash)) return true;
  }
  for (const page of comic.pages) {
    for (const object of page.objects) {
      if (pictureHash(object) === hash) return true; // an image, or a picture sticker
      // A flipbook's actor is a real object too, so the picture a picture
      // sticker actor shows must not be cleaned away (format v5 and v6).
      if (object.type === 'flipbook' && Array.isArray(object.actors) &&
          object.actors.some((actor) => actor && pictureHash(actor.obj) === hash)) return true;
    }
  }
  return false;
}

/**
 * @param {object} comic
 * @param {{ hash: string, mime: string, width: number, height: number }} entry
 * @param {string} [label]
 * @returns {{ label: string, kind: string, assetHash: string, do: () => void, undo: () => void }}
 */
export function addAssetCommand(comic, entry, label = 'add picture') {
  const hash = entry && entry.hash;
  if (typeof hash !== 'string' || !hash) throw new Error('A picture entry needs a hash.');
  /** true when the comic already knew this picture before the command ran */
  let alreadyThere = false;
  /** The exact compact-JSON bytes this command's last do() added. */
  let delta = 0;
  return {
    label,
    kind: 'addAsset',
    assetHash: hash,
    do() {
      alreadyThere = Object.prototype.hasOwnProperty.call(comic.assets, hash);
      if (alreadyThere) return; // the same bytes twice: one entry is enough
      if (Object.keys(comic.assets).length >= LIMITS.maxAssets) {
        throw new Error(`A comic can hold up to ${LIMITS.maxAssets} pictures.`);
      }
      const stored = { hash, mime: entry.mime, width: entry.width, height: entry.height };
      delta = keyInsertDelta(comic.assets, hash, stored);
      guardGrowth(comic, delta);
      comic.assets[hash] = stored;
      chargeGrowth(comic, delta);
      comic.updatedAt = new Date().toISOString();
    },
    undo() {
      if (alreadyThere) return; // it was in the comic before this command
      if (assetInUse(comic, hash)) return; // something still shows it
      delete comic.assets[hash];
      chargeGrowth(comic, -delta);
      comic.updatedAt = new Date().toISOString();
    },
  };
}

/**
 * The command that takes a picture entry out of `comic.assets` again — for a
 * pose that was removed, whose picture nothing else shows. Its undo puts the
 * very same entry back, so one Ctrl+Z restores the character and the bytes.
 * @param {object} comic
 * @param {string} hash
 * @param {string} [label]
 * @returns {{ label: string, kind: string, assetHash: string, do: () => void, undo: () => void }}
 */
export function removeAssetCommand(comic, hash, label = 'remove picture') {
  if (typeof hash !== 'string' || !hash) throw new Error('A picture entry needs a hash.');
  /** The entry as it was, kept for undo. */
  let entry = null;
  /** The exact compact-JSON bytes this command's last do() took away (negative). */
  let delta = 0;
  return {
    label,
    kind: 'removeAsset',
    assetHash: hash,
    do() {
      entry = Object.prototype.hasOwnProperty.call(comic.assets, hash) ? comic.assets[hash] : null;
      if (!entry) return;
      // The bytes this one key holds: the whole assets object, less itself.
      const without = { ...comic.assets };
      delete without[hash];
      delta = jsonBytes(without) - jsonBytes(comic.assets);
      delete comic.assets[hash];
      chargeGrowth(comic, delta);
      comic.updatedAt = new Date().toISOString();
    },
    undo() {
      if (!entry) return;
      comic.assets[hash] = entry;
      chargeGrowth(comic, -delta);
      entry = null; // a redo reads the entry again
      comic.updatedAt = new Date().toISOString();
    },
  };
}
