/**
 * Undoable edits for continuity (owner: C3). Same shape as core/assetEdits.js:
 * { label, kind, do(), undo() }, run inside the caller's editor.stack.transaction.
 */

import { patchDelta, guardGrowth, chargeGrowth } from '../../../core/sizeBudget.js';

const has = (object, key) => Object.prototype.hasOwnProperty.call(object, key);

/**
 * Set assets[hash].scene (a copy). undo() restores the earlier value exactly
 * (deletes the key when it was absent).
 * @param {object} comic
 * @param {string} hash
 * @param {import('./scenes.js').Scene} scene
 * @returns {{ label: 'remember scene', kind: 'setScene', do: () => void, undo: () => void }}
 * @throws {Error} 'That picture is not in this comic.' from do() when assets[hash] is missing
 */
export function setSceneCommand(comic, hash, scene) {
  let had = false;
  let before;
  let delta = 0;
  return {
    label: 'remember scene',
    kind: 'setScene',
    do() {
      const entry = comic.assets && has(comic.assets, hash) ? comic.assets[hash] : null;
      if (!entry) throw new Error('That picture is not in this comic.');
      had = has(entry, 'scene');
      before = entry.scene;
      const next = { ...scene };
      delta = patchDelta(entry, { scene: next });
      guardGrowth(comic, delta);
      entry.scene = next;
      chargeGrowth(comic, delta);
      comic.updatedAt = new Date().toISOString();
    },
    undo() {
      const entry = comic.assets && has(comic.assets, hash) ? comic.assets[hash] : null;
      if (!entry) return;
      if (had) entry.scene = before;
      else delete entry.scene;
      chargeGrowth(comic, -delta);
      comic.updatedAt = new Date().toISOString();
    },
  };
}

/**
 * Set (or with null, remove) comic.artLook (a copy). undo() restores exactly.
 * @param {object} comic
 * @param {{ style?: string, light?: string } | null} look
 * @returns {{ label: 'comic look', kind: 'setArtLook', do: () => void, undo: () => void }}
 */
export function setArtLookCommand(comic, look) {
  let had = false;
  let before;
  let delta = 0;
  return {
    label: 'comic look',
    kind: 'setArtLook',
    do() {
      had = has(comic, 'artLook');
      before = comic.artLook;
      const next = look ? { ...look } : undefined;
      delta = patchDelta(comic, { artLook: next });
      guardGrowth(comic, delta);
      if (next) comic.artLook = next;
      else delete comic.artLook;
      chargeGrowth(comic, delta);
      comic.updatedAt = new Date().toISOString();
    },
    undo() {
      if (had) comic.artLook = before;
      else delete comic.artLook;
      chargeGrowth(comic, -delta);
      comic.updatedAt = new Date().toISOString();
    },
  };
}
