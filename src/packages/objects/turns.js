/**
 * The F1 helpers the object bar needs, next to ops.js (owner A2).
 *
 * A character turns like a sticker, but with its own, smaller limit: 15 degree
 * steps, 45 degrees (3 presses) each way, against a sticker's 60. The turn is
 * a paper-cutout tilt, so `turnY` and `tipX` are absent when the character is
 * flat - the same rule ops.js keeps for stickers, so an untouched character
 * saves exactly as it did.
 *
 * Everything here is plain data in, plain data out (docs/FORMAT.md), so it can
 * be unit-tested in Node. A locked object answers null (and canTurn false)
 * everywhere: a locked character never changes.
 *
 * The format-side twin of turnLimitFor lives in src/format/motion.js; this
 * module keeps its own copy so the object bar works even before that module is
 * loaded (it never imports the format's stub).
 */
import { STICKER_TURN_LIMIT } from '../../format/comic.js';

/** The hint line under the Turn pad for characters (exact words). */
export const CHARACTER_TURN_HINT = 'Like tilting a paper cutout.';
export const LIE_DOWN_LABEL = 'Lie down';

/** How much one press of Turn or Tip changes a character, in degrees. */
export const CHARACTER_TURN_STEP = 15;
/** How far a character may turn with turnY/tipX, in degrees. */
export const CHARACTER_TURN_LIMIT = 45;

/** The object types that may turn with turnY/tipX. */
const TURN_TYPES = new Set(['sticker', 'character']);

/**
 * How far an object of this type may turn with turnY/tipX: 60 for a sticker,
 * 45 for a character (F1), 0 for every other type.
 * @param {string} type
 * @returns {number}
 */
export function turnLimitFor(type) {
  if (type === 'character') return CHARACTER_TURN_LIMIT;
  if (type === 'sticker') return STICKER_TURN_LIMIT;
  return 0;
}

/**
 * @param {object} object
 * @returns {boolean} true for an unlocked sticker or character
 */
export function canTurn(object) {
  if (!object || typeof object !== 'object') return false;
  if (object.locked) return false;
  return TURN_TYPES.has(object.type);
}

/**
 * "Flat again": takes turnY and tipX off ({ turnY: undefined, tipX: undefined }),
 * or null when already flat or locked. Never writes 0.
 * @param {object} object
 * @returns {object | null}
 */
export function flatPatch(object) {
  if (!canTurn(object)) return null;
  const turned = (Number(object.turnY) || 0) !== 0 || (Number(object.tipX) || 0) !== 0;
  if (!turned) return null;
  return { turnY: undefined, tipX: undefined };
}

/**
 * "Lie down" (characters only): a quarter turn in the page plane. rotation
 * becomes 90 when it is not 90, else 0. null for a non-character or a locked one.
 * The box (x, y, w, h) is never changed.
 * @param {object} object
 * @returns {object | null}
 */
export function lieDownPatch(object) {
  if (!canTurn(object) || object.type !== 'character') return null;
  return { rotation: Number(object.rotation) === 90 ? 0 : 90 };
}
