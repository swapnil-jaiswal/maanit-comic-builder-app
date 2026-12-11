/**
 * Scene continuity in the comic file (owner: C1). FORMAT_VERSION stays 6: both
 * fields are OPTIONAL and checked only when present, like the 🧺 shelf fields
 * (an old comic validates unchanged; no migration).
 *
 *   assets[hash].scene = { at, words?, mode?, choice?, continued?, camera?, photo? }
 *   comic.artLook      = { style?, light? }
 *
 * `scene.at` and `chatgpt.savedAt` are read by ONE date-time rule, ISO_DATE_TIME
 * in chatgpt.js (seconds optional), so the two fields cannot drift apart.
 */

/** The one date-time rule of the comic file (chatgpt.js owns it): the same
 * regex reads `chatgpt.savedAt` and `scene.at`, with seconds optional. */
import { ISO_DATE_TIME } from './chatgpt.js';

/** The three ways a new scene follows the last one. */
export const CONTINUE_CHOICES = Object.freeze(['moment', 'newTime', 'newPlace']);
/** Longest saved request words (request.js MAX_REQUEST). */
export const MAX_SCENE_WORDS = 1500;
/** request.js CAMERAS keys. */
export const SCENE_CAMERAS = Object.freeze(['eye', 'above', 'close', 'far']);
/** request.js STYLE_WORDS keys. */
export const LOOK_STYLES = Object.freeze(['cartoon', 'modern', 'blocky', 'blockworld']);
/** request.js LIGHTS keys. */
export const LOOK_LIGHTS = Object.freeze(['day', 'sunset', 'night', 'cave']);

/**
 * Check one asset's optional `scene` field. Reports through err (path, msg):
 * not an object; `at` missing or not an ISO time (the shared ISO_DATE_TIME:
 * seconds optional); `words` not a string or
 * longer than MAX_SCENE_WORDS; `mode` not 'scene'|'panel'; `choice` not in
 * CONTINUE_CHOICES; `continued` / `photo` not boolean; `camera` not in
 * SCENE_CAMERAS. Unknown extra keys are ignored (forward compatible).
 * @param {unknown} scene the value of assets[hash].scene (caller skips undefined)
 * @param {string} path e.g. 'assets.0123456789ab.scene'; errors use `${path}.at` etc.
 * @param {(path: string, msg: string) => void} err
 * @returns {void}
 */
export function validateScene(scene, path, err) {
  if (!isObj(scene)) return err(path, 'must be an object');
  if (typeof scene.at !== 'string' || !ISO_DATE_TIME.test(scene.at) || Number.isNaN(Date.parse(scene.at))) {
    err(`${path}.at`, 'must be an ISO date and time');
  }
  if (scene.words !== undefined && (typeof scene.words !== 'string' || scene.words.length > MAX_SCENE_WORDS)) {
    err(`${path}.words`, `must be text of at most ${MAX_SCENE_WORDS} letters`);
  }
  if (scene.mode !== undefined && scene.mode !== 'scene' && scene.mode !== 'panel') {
    err(`${path}.mode`, 'must be scene or panel');
  }
  if (scene.choice !== undefined && !CONTINUE_CHOICES.includes(scene.choice)) {
    err(`${path}.choice`, `must be ${CONTINUE_CHOICES.join(', ')}`);
  }
  if (scene.continued !== undefined && typeof scene.continued !== 'boolean') err(`${path}.continued`, 'must be true or false');
  if (scene.camera !== undefined && !SCENE_CAMERAS.includes(scene.camera)) {
    err(`${path}.camera`, `must be ${SCENE_CAMERAS.join(', ')}`);
  }
  if (scene.photo !== undefined && typeof scene.photo !== 'boolean') err(`${path}.photo`, 'must be true or false');
}

/**
 * Check the comic's optional `artLook`. Reports: not an object ('artLook');
 * `style` not in LOOK_STYLES ('artLook.style'); `light` not in LOOK_LIGHTS
 * ('artLook.light'). Unknown keys ignored.
 * @param {unknown} look the value of comic.artLook (caller skips undefined)
 * @param {(path: string, msg: string) => void} err
 * @returns {void}
 */
export function validateArtLook(look, err) {
  if (!isObj(look)) return err('artLook', 'must be an object');
  if (look.style !== undefined && !LOOK_STYLES.includes(look.style)) {
    err('artLook.style', `must be ${LOOK_STYLES.join(', ')}`);
  }
  if (look.light !== undefined && !LOOK_LIGHTS.includes(look.light)) {
    err('artLook.light', `must be ${LOOK_LIGHTS.join(', ')}`);
  }
}

function isObj(v) { return typeof v === 'object' && v !== null && !Array.isArray(v); }
