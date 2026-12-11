/**
 * Which scene a new one follows, read from the comic file (owner: C3). Pure.
 */

import { STYLE_WORDS, LIGHTS } from '../request.js';

/**
 * @typedef {object} Scene  the optional assets[hash].scene field
 * @property {string} at  ISO time the background came in
 * @property {string} [words]  the request words that made it (provenance)
 * @property {'scene'|'panel'} [mode]
 * @property {'moment'|'newTime'|'newPlace'} [choice]
 * @property {boolean} [continued]  made as a continuation (the 🔗 mark)
 * @property {'eye'|'above'|'close'|'far'} [camera]
 * @property {boolean} [photo]  a photo: never sent automatically
 */

/** The one plain line shown under an unticked box for a photo (decision 5). */
export const PHOTO_REASON = 'The last scene is a photo, so it is not copied unless you tick the box.';

/**
 * The last background pasted anywhere in this comic: the asset with the
 * latest valid scene.at that an image object on some page still shows
 * (object.type === 'image' && object.assetHash === hash).
 * Ties: the later key in Object.keys(comic.assets). Never throws on a valid comic.
 * @param {object} comic
 * @returns {{ hash: string, scene: Scene, entry: object } | null} null when none
 */
export function lastScene(comic) {
  const assets = comic && comic.assets && typeof comic.assets === 'object' ? comic.assets : {};
  const shown = new Set();
  for (const page of (comic && comic.pages) || []) {
    for (const object of (page && page.objects) || []) {
      if (object && object.type === 'image' && typeof object.assetHash === 'string') shown.add(object.assetHash);
    }
  }
  let best = null;
  let bestTime = -Infinity;
  for (const hash of Object.keys(assets)) {
    const entry = assets[hash];
    const scene = entry && entry.scene;
    if (!scene || typeof scene !== 'object' || typeof scene.at !== 'string') continue;
    const time = Date.parse(scene.at);
    if (Number.isNaN(time) || !shown.has(hash)) continue;
    if (time >= bestTime) { // a tie goes to the later key
      best = { hash, scene, entry };
      bestTime = time;
    }
  }
  return best;
}

/**
 * How the "Continue from the last scene" box starts.
 * - last null: { show: false, ticked: false, reason: null }     (decision 6)
 * - last.scene.photo: { show: true, ticked: false, reason: PHOTO_REASON } (decision 5)
 * - otherwise: { show: true, ticked: true, reason: null }
 * @param {{ scene: Scene } | null} last from lastScene
 * @returns {{ show: boolean, ticked: boolean, reason: string | null }}
 */
export function continueBox(last) {
  if (!last) return { show: false, ticked: false, reason: null };
  if (last.scene && last.scene.photo) return { show: true, ticked: false, reason: PHOTO_REASON };
  return { show: true, ticked: true, reason: null };
}

/**
 * The scene field for a background that just came in.
 * Always { at: new Date(now).toISOString() }; plus words, mode, choice,
 * continued, camera copied from pending when given (null/undefined keys left
 * out; continued only when true); plus photo: true when photo.
 * @param {{ pending?: import('./pending.js').Pending | null, photo?: boolean, now?: number }} input
 * @returns {Scene}
 */
export function sceneFields(input) {
  const { pending = null, photo = false, now = Date.now() } = input || {};
  const scene = { at: new Date(now).toISOString() };
  if (pending) {
    if (pending.words != null) scene.words = pending.words;
    if (pending.mode != null) scene.mode = pending.mode;
    if (pending.choice != null) scene.choice = pending.choice;
    if (pending.continued === true) scene.continued = true;
    if (pending.camera != null) scene.camera = pending.camera;
  }
  if (photo) scene.photo = true;
  return scene;
}

/**
 * The comic look to save from the dialog's choices; unknown values dropped.
 * @param {{ style?: string, light?: string }} choices
 * @returns {{ style?: string, light?: string } | null} null when nothing known
 */
export function artLookFrom(choices) {
  const has = (table, key) => typeof key === 'string' && Object.prototype.hasOwnProperty.call(table, key);
  const look = {};
  if (choices && has(STYLE_WORDS, choices.style)) look.style = choices.style;
  if (choices && has(LIGHTS, choices.light)) look.light = choices.light;
  return Object.keys(look).length ? look : null;
}
