/**
 * Recognising a panel colour, and the box one fills, without any side effect.
 *
 * A panel colour is an ordinary locked drawing holding filled, closed
 * rectangles (see colour.js). Several files have to tell one apart from what
 * the child drew — the objects bar leaves it out of Select all, the shell hint
 * does not count it as work, the page canvas refuses to let it be picked, and
 * a page-shape change refits it — and none of them should have to load the
 * popover to do it.
 *
 * This module is that judgement on its own: no DOM, no editor, no tool
 * registry, nothing that runs when it is imported. colour.js is the only
 * place that registers the tool, so a failure there can no longer stop another
 * package (or src/main.js itself) from importing the recognition.
 */

/**
 * How far the fill is pulled in from the panel's frame, in page units. The
 * frame line is 8 wide and centred on the frame, so 4 of it sits inside the
 * panel; 6 clears that with a pixel to spare at 100% zoom, and the fill's own
 * 4-unit edge line (COLOUR_STROKE_WIDTH) closes the gap, so no white sliver
 * shows.
 */
export const COLOUR_INSET = 6;

/** The edge line's width. It is the same colour as the fill, so it only
 * squares the corner off: the fill reads as one solid flat colour. */
export const COLOUR_STROKE_WIDTH = 4;

/**
 * The smallest panel, in page units, that can hold a colour: the fill needs a
 * unit of its own plus half of its 4-wide edge line on each side. A smaller
 * panel is refused in plain words rather than given a box the format would
 * later call damaged.
 */
export const MIN_PANEL_SIDE = 4;

/** The smallest fill box, in page units: a saved w or h must stay positive. */
export const MIN_COLOUR_SIZE = 1;

/**
 * The panel's box for a fill: the frame pulled in by COLOUR_INSET all round.
 *
 * A small panel shrinks the inset on the side that needs it, so w and h are
 * always at least MIN_COLOUR_SIZE. A zero-size box saves happily but the next
 * open calls the whole comic damaged, so this must never return one.
 * @param {{ x: number, y: number, w: number, h: number }} panel
 * @returns {{ x: number, y: number, w: number, h: number }}
 */
export function panelBox(panel) {
  const w = Number(panel.w) || 0;
  const h = Number(panel.h) || 0;
  const inset = Math.max(0, Math.min(
    COLOUR_INSET,
    (w - MIN_COLOUR_SIZE) / 2,
    (h - MIN_COLOUR_SIZE) / 2,
  ));
  return {
    x: Number(panel.x) + inset,
    y: Number(panel.y) + inset,
    w: Math.max(MIN_COLOUR_SIZE, w - inset * 2),
    h: Math.max(MIN_COLOUR_SIZE, h - inset * 2),
  };
}

/**
 * Is this panel too small to hold a colour at all? Said in plain words by the
 * popover, and checked before anything changes.
 * @param {{ w: number, h: number }} panel
 * @returns {boolean}
 */
export function panelTooSmall(panel) {
  return !(Number(panel.w) >= MIN_PANEL_SIDE && Number(panel.h) >= MIN_PANEL_SIDE);
}

const HEX = /^#[0-9a-f]{6}$/;

/** Points that are the plain full box, top to bottom. */
const FULL_BOX = [0, 0, 1000, 0, 1000, 1000, 0, 1000, 0, 0];
/** Points of the sky and the ground halves, sky first. */
const SKY_BOX = [0, 0, 1000, 0, 1000, 700, 0, 700, 0, 0];
const GROUND_BOX = [0, 700, 1000, 700, 1000, 1000, 0, 1000, 0, 700];

/** @param {number[]} points @param {number[]} want */
function samePoints(points, want) {
  if (!Array.isArray(points) || points.length !== want.length) return false;
  for (let i = 0; i < want.length; i += 1) if (points[i] !== want[i]) return false;
  return true;
}

/** One stroke of ours: a filled, closed box in the stroke's own shape. */
function isOurBand(stroke, want) {
  return Boolean(stroke) && typeof stroke === 'object' &&
    typeof stroke.fill === 'string' && HEX.test(stroke.fill) &&
    stroke.color === stroke.fill &&
    stroke.width === COLOUR_STROKE_WIDTH &&
    samePoints(stroke.points, want);
}

/**
 * Is this object a panel colour (rather than anything the child drew)? It must
 * be a locked drawing tied to a panel, holding exactly the strokes colour.js
 * makes: one full-box rectangle, or a sky rectangle over a ground one. A
 * drawing the child made and locked is never shaped like that, so Select all
 * can skip ours and nothing else.
 * @param {object} object
 * @returns {boolean}
 */
export function isPanelColour(object) {
  if (!object || object.type !== 'drawing' || object.locked !== true) return false;
  if (typeof object.panelId !== 'string' || object.panelId === '') return false;
  const strokes = Array.isArray(object.strokes) ? object.strokes : [];
  if (strokes.length === 1) return isOurBand(strokes[0], FULL_BOX);
  if (strokes.length === 2) return isOurBand(strokes[0], SKY_BOX) && isOurBand(strokes[1], GROUND_BOX);
  return false;
}
