/**
 * Comic format v4: looks and sounds (plan section 1).
 *
 * Version 4 adds only OPTIONAL fields, every one of them absent when it holds
 * its default, so an old comic validates as before and its byte count does not
 * move. The rules live here (not in comic.js) the way flipbook rules live in
 * flipbook.js: comic.js calls validateLook, validateJoins and validateFill.
 *
 * Bubble, caption and sound-word fields:
 *   bold?, italic?          true or false
 *   outlineColor?           #rrggbb, the colour drawn around each letter
 *   outlineWidth?           0 to 12, the width of that outline
 *   borderWidth?            bubble and caption only, 0 to 16, the box line
 *   box?                    caption and the narrator bubble only
 *   art?, fill2?, sound?    sound words only
 *   joinId?, tailBend?      bubbles only
 */

/** The sounds the app can synthesise (src/packages/sounds/synth.js). */
export const SOUND_IDS = Object.freeze([
  'boom', 'zap', 'crash', 'pow', 'whoosh', 'splat', 'ding', 'boing', 'zoom', 'pop',
]);

/** The shape drawn behind a sound word. */
export const SFX_ARTS = Object.freeze(['plain', 'burst', 'zap', 'crash', 'splat', 'cloud']);

/** The paper a caption or a story box is drawn on. */
export const BOX_SHAPES = Object.freeze(['square', 'rounded', 'torn']);

/** The bubble styles version 4 adds after the first three. */
export const NEW_BUBBLE_STYLES = Object.freeze(['whisper', 'scream', 'robot', 'narrator']);

/** Limits for the new fields, kept in one place like the flipbook limits. */
export const LOOK_LIMITS = Object.freeze({
  maxJoinId: 40,
  maxJoined: 4,
  maxOutlineWidth: 12,
  maxBorderWidth: 16,
  /**
   * A drawing stroke counts as closed when its last point is this near its
   * first point, in the stroke's own 0..1000 box. The fill tool uses the same
   * distance, so the app never writes a fill the format refuses.
   */
  closeDistance: 20,
});

const COLOR_RE = /^#[0-9a-fA-F]{6}$/;
const JOIN_ID_RE = /^[a-z0-9_-]{1,40}$/;

/**
 * Check the look-and-sound fields of one text object against format 4. Fields
 * that are absent are defaults and are never reported; a field that is present
 * is checked even when an earlier one is wrong, so one reply lists them all.
 * @param {object} o a bubble, caption or sound word from a page
 * @param {string} q its path, e.g. "pages[0].objects[3]"
 * @param {(path: string, msg: string) => void} err collects one problem
 */
export function validateLook(o, q, err) {
  if (!isObj(o)) return;
  const type = o.type;
  if (type !== 'bubble' && type !== 'caption' && type !== 'sfx') return;

  checkBool(o.bold, `${q}.bold`, err);
  checkBool(o.italic, `${q}.italic`, err);
  if (o.outlineColor !== undefined) checkColor(o.outlineColor, `${q}.outlineColor`, err);
  if (o.outlineWidth !== undefined && !(isNum(o.outlineWidth) &&
      o.outlineWidth >= 0 && o.outlineWidth <= LOOK_LIMITS.maxOutlineWidth)) {
    err(`${q}.outlineWidth`, `must be 0 to ${LOOK_LIMITS.maxOutlineWidth}`);
  }

  // A box line belongs to a box: a bubble or a caption, not a sound word.
  if (o.borderWidth !== undefined) {
    if (type === 'sfx') err(`${q}.borderWidth`, 'only a bubble or a caption has a box line');
    else if (!(isNum(o.borderWidth) && o.borderWidth >= 0 && o.borderWidth <= LOOK_LIMITS.maxBorderWidth)) {
      err(`${q}.borderWidth`, `must be 0 to ${LOOK_LIMITS.maxBorderWidth}`);
    }
  }

  // A caption and a story box (a narrator bubble) can sit on paper. A box shape
  // left on any other bubble is ignored, not refused: changing a story box to
  // Speech leaves `box` behind, and refusing it would make the next open call
  // the whole comic damaged. Only a sound word may never carry one at all.
  if (o.box !== undefined) {
    if (type === 'caption' || (type === 'bubble' && o.style === 'narrator')) {
      if (!BOX_SHAPES.includes(o.box)) err(`${q}.box`, `must be ${BOX_SHAPES.join(', ')}`);
    } else if (type === 'sfx') {
      err(`${q}.box`, 'only a caption or a story box has a box shape');
    }
  }

  // Sound-word fields.
  if (o.art !== undefined) {
    if (type !== 'sfx') err(`${q}.art`, 'only a sound word has art');
    else if (!SFX_ARTS.includes(o.art)) err(`${q}.art`, `must be ${SFX_ARTS.join(', ')}`);
  }
  if (o.fill2 !== undefined) {
    if (type !== 'sfx') err(`${q}.fill2`, 'only a sound word has a second fill');
    else checkColor(o.fill2, `${q}.fill2`, err);
  }
  if (o.sound !== undefined) {
    if (type !== 'sfx') err(`${q}.sound`, 'only a sound word has a sound');
    else if (!SOUND_IDS.includes(o.sound)) err(`${q}.sound`, `must be one of ${SOUND_IDS.join(', ')}`);
  }

  // Bubble-only fields.
  if (o.joinId !== undefined && type !== 'bubble') err(`${q}.joinId`, 'only a bubble can be joined');
  if (o.tailBend !== undefined) {
    if (type !== 'bubble') err(`${q}.tailBend`, 'only a bubble has a tail');
    else if (!(isNum(o.tailBend) && o.tailBend >= -1 && o.tailBend <= 1)) {
      err(`${q}.tailBend`, 'must be -1 to 1');
    }
  }
}

/**
 * Check the join groups of one page: each joinId names 2 to 4 bubbles, and
 * every object that carries one is a bubble with a plain id. The id syntax is
 * checked here rather than in validateLook so a broken group is reported once.
 *
 * A group of one, or of more than four, is simply not a join: the bubbles are
 * drawn apart. It is never an error, because ordinary edits leave one behind —
 * deleting a bubble of a pair, duplicating one, pasting one onto another page —
 * and a comic the app itself wrote must always open again.
 * @param {object} page
 * @param {string} q the page's path, e.g. "pages[0]"
 * @param {(path: string, msg: string) => void} err collects one problem
 */
export function validateJoins(page, q, err) {
  if (!isObj(page) || !Array.isArray(page.objects)) return;
  page.objects.forEach((o, j) => {
    if (!isObj(o) || o.joinId === undefined) return;
    const p = `${q}.objects[${j}].joinId`;
    if (typeof o.joinId !== 'string' || !JOIN_ID_RE.test(o.joinId)) {
      return err(p, `must be 1 to ${LOOK_LIMITS.maxJoinId} letters, numbers, - or _`);
    }
    if (o.type !== 'bubble') return err(p, 'only a bubble can be joined');
  });
}

/**
 * Check the fill of one drawing stroke: a colour, and only on a closed stroke,
 * because an open line has no inside to paint.
 * @param {object} stroke one entry of a drawing's `strokes`
 * @param {string} r its path, e.g. "pages[0].objects[2].strokes[0]"
 * @param {(path: string, msg: string) => void} err collects one problem
 */
export function validateFill(stroke, r, err) {
  if (!isObj(stroke) || stroke.fill === undefined) return;
  checkColor(stroke.fill, `${r}.fill`, err);
  if (!isClosed(stroke.points)) err(`${r}.fill`, 'only a closed stroke can be filled');
}

/**
 * A stroke is closed when it has at least two points and its last point is
 * within LOOK_LIMITS.closeDistance of its first.
 * @param {unknown} points a flat array of x, y numbers
 * @returns {boolean}
 */
export function isClosed(points) {
  if (!Array.isArray(points) || points.length < 4 || points.length % 2 !== 0) return false;
  if (!points.every(isNum)) return false;
  const n = points.length;
  const dx = points[n - 2] - points[0];
  const dy = points[n - 1] - points[1];
  return dx * dx + dy * dy <= LOOK_LIMITS.closeDistance * LOOK_LIMITS.closeDistance;
}

function isObj(v) {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}
function isNum(v) {
  return typeof v === 'number' && Number.isFinite(v);
}
function checkBool(v, path, err) {
  if (v !== undefined && typeof v !== 'boolean') err(path, 'must be true or false');
}
function checkColor(v, path, err) {
  if (typeof v !== 'string' || !COLOR_RE.test(v)) err(path, 'must be #rrggbb');
}
