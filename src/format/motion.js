/**
 * Format 7: character turns and the Read-only motion fields.
 * Every field is optional and absent at its default, so an untouched comic saves
 * byte for byte as before. Only preset NAMES are stored, never a moving position.
 */

/** The moves, in tile order after "No move". */
export const MOVES = Object.freeze(['bob', 'wiggle', 'breathe', 'sway', 'spin', 'float', 'shake']);
/** Moves that loop gently while the panel is shown; the rest play once (and again on a tap). */
export const LOOPING_MOVES = Object.freeze(['bob', 'wiggle', 'breathe', 'sway', 'float']);
export const MOVE_SPEEDS = Object.freeze(['slow', 'fast']);
export const SLIDE_FROM = Object.freeze(['left', 'right', 'top', 'bottom']);
export const CAMERAS = Object.freeze(['zoom']);
export const REVEALS = Object.freeze(['panels']);
/** The object fields this module checks, in save order. */
export const MOTION_KEYS = Object.freeze(['move', 'moveSpeed', 'slideFrom', 'camera']);
/** Object types that may carry `move` (never a flipbook: it has its own playback). */
export const MOVE_TYPES = Object.freeze(['character', 'sticker', 'image', 'sfx', 'bubble', 'caption', 'drawing']);
/** Object types that may carry `slideFrom`. */
export const SLIDE_TYPES = Object.freeze(['character', 'sticker', 'image']);
/** Object types that may carry `camera` (a background picture). */
export const CAMERA_TYPES = Object.freeze(['image']);
/** Character turns (F1): 15 degree steps, 45 degrees (3 presses) each way. */
export const CHARACTER_TURN_STEP = 15;
export const CHARACTER_TURN_LIMIT = 45;
/**
 * The sticker's limit, in this table so turnLimitFor is the one place that says
 * how far each kind may turn. It equals STICKER_TURN_LIMIT in comic.js; naming
 * that constant here would be a cycle, because comic.js imports this module.
 */
const STICKER_LIMIT = 60;

/**
 * How far an object of this type may turn with turnY/tipX: 60 (STICKER_TURN_LIMIT)
 * for 'sticker', CHARACTER_TURN_LIMIT for 'character', 0 for every other type.
 * @param {string} type
 * @returns {number}
 */
export function turnLimitFor(type) {
  if (type === 'character') return CHARACTER_TURN_LIMIT;
  if (type === 'sticker') return STICKER_LIMIT;
  return 0;
}

/**
 * Check move / moveSpeed / slideFrom / camera on one object (absent = fine).
 * Errors err(path, message): unknown value -> 'unknown move' / 'unknown speed' /
 * 'unknown side' / 'unknown camera'; type not allowed -> 'this object cannot <field>';
 * moveSpeed without move -> 'needs a move'.
 * @param {object} o
 * @param {string} q the object's path
 * @param {(path: string, msg: string) => void} err
 */
export function validateMotion(o, q, err) {
  if (!o || typeof o !== 'object') return;
  const type = o.type;
  if (o.move !== undefined) {
    if (!MOVE_TYPES.includes(type)) err(`${q}.move`, 'this object cannot move');
    else if (!MOVES.includes(o.move)) err(`${q}.move`, 'unknown move');
  }
  if (o.moveSpeed !== undefined) {
    // A speed with nothing to speed up is a leftover, not a move.
    if (o.move === undefined) err(`${q}.moveSpeed`, 'needs a move');
    else if (!MOVE_SPEEDS.includes(o.moveSpeed)) err(`${q}.moveSpeed`, 'unknown speed');
  }
  if (o.slideFrom !== undefined) {
    if (!SLIDE_TYPES.includes(type)) err(`${q}.slideFrom`, 'this object cannot slideFrom');
    else if (!SLIDE_FROM.includes(o.slideFrom)) err(`${q}.slideFrom`, 'unknown side');
  }
  if (o.camera !== undefined) {
    if (!CAMERA_TYPES.includes(type)) err(`${q}.camera`, 'this object cannot camera');
    else if (!CAMERAS.includes(o.camera)) err(`${q}.camera`, 'unknown camera');
  }
}

/**
 * Check a page's optional `reveal` ('panels'); absent = fine, else 'unknown reveal'.
 * @param {object} pg
 * @param {string} p the page's path
 * @param {(path: string, msg: string) => void} err
 */
export function validatePageReveal(pg, p, err) {
  if (!pg || typeof pg !== 'object') return;
  if (pg.reveal === undefined) return;
  if (!REVEALS.includes(pg.reveal)) err(`${p}.reveal`, 'unknown reveal');
}
