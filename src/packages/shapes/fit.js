/**
 * "Balanced and readable": where an object of a re-flowed panel goes (change
 * shape follow-up, hermes/convert/piece-fit.txt).
 *
 * When a hand-arranged page re-flows, patch 1 gave every panel a new cell but
 * still contain-fitted each object by the letterbox of its old panel into that
 * cell: min(cellW / panelW, cellH / panelH). A tall narrow panel that becomes a
 * short wide cell was therefore scaled by its short side alone, and a
 * starburst's words came out unreadable (hermes/convert/shot-reflow.png).
 *
 * This file answers the same question for a re-flowed panel instead:
 *
 * - The scale is the area ratio sqrt((cellW * cellH) / (panelW * panelH)), so
 *   an object keeps its share of the panel's area rather than its share of the
 *   shorter side. It is reduced only when it really has to be: until the
 *   object's turned box (bounds.js rotatedBounds, bubble tail included) fits
 *   inside the cell. Uniform, never stretched.
 * - The box centre keeps its fractional place inside the panel, mapped into
 *   the cell. convert.js then nudges the box back inside the cell when that
 *   fraction would leave part of it outside.
 *
 * Template conversions and objects that span the page are not re-flowed, and
 * never come here: they keep the contain-fit of convert.js exactly as before.
 *
 * Pure, page units, no DOM.
 */

import { rotatedBounds, roundBox } from './bounds.js';

/** A font this big or bigger before the change is never left below this (piece brief). */
export const READABLE_FONT_SIZE = 18;

/** A zero measurement is treated as this, so a broken file cannot divide by zero. */
const EPS = 1e-6;
/**
 * Spare room the fit cap keeps, in page units, before the rounding of a box and
 * its tail. Both are rounded to one decimal (up to 0.05 each way), and a turned
 * box turns that rounding into its own outline, so the cap pays 0.1 per axis
 * plus the turned tenth (capMargin below).
 */
const ROUND_SLACK = 0.1;

/**
 * How many times the cap is re-measured after rounding has regrown the box.
 * A box is stored to one decimal; a very thin object (a 3 x 1000 drawing) has
 * the longer side re-derived from the rounded shorter one (roundBox inward,
 * which keeps the proportions), so one round can turn a box that fits into one
 * that does not.
 * Three rounds is enough to settle every case the sweep covers.
 */
const ROUND_TRIES = 3;

/** @typedef {{ x: number, y: number, w: number, h: number }} Box */

/**
 * @param {unknown} v
 * @returns {number} the number, or 0 for anything that is not a finite number
 */
function num(v) {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}

/**
 * @param {number} v
 * @returns {number} the length, never zero
 */
function length(v) {
  const n = Math.abs(num(v));
  return n > EPS ? n : EPS;
}

/**
 * The area ratio of one panel into one cell: the uniform scale that keeps the
 * object's share of the panel's area. The geometric mean of the two letterbox
 * sides, so it is 1 when the cell is the panel's size and never stretches.
 * @param {Box} panel  the panel the object was in
 * @param {Box} cell  the cell the panel became
 * @returns {number}
 */
export function areaScale(panel, cell) {
  const s = Math.sqrt(
    (length(cell.w) * length(cell.h)) / (length(panel.w) * length(panel.h)),
  );
  return Number.isFinite(s) && s > 0 ? s : 1;
}

/**
 * How much spare room the fit cap keeps on each side of the cell, in page units.
 * A box and its tail are stored to one decimal, so each can grow by 0.05 on
 * each axis; a turned box turns that into its own outline (|cos| + |sin|).
 * @param {object} object
 * @returns {number}
 */
function capMargin(object) {
  const rad = (num(object && object.rotation) * Math.PI) / 180;
  return ROUND_SLACK * (1 + Math.abs(Math.cos(rad)) + Math.abs(Math.sin(rad)));
}

/**
 * The outline an object really covers once its scaled box is stored to one
 * decimal, the way convert.js will store it in a cell: roundBox inward first
 * (it re-derives the longer side from the rounded shorter one), then the turned
 * box with the rounded tail.
 * Measured at the origin: only the size matters here, not where it lands.
 * @param {Box & { rotation?: number, tail?: { x: number, y: number } }} object
 * @param {number} s
 * @returns {Box}
 */
function roundedOutline(object, s) {
  const box = roundBox({
    x: 0,
    y: 0,
    w: Math.abs(num(object && object.w)) * s,
    h: Math.abs(num(object && object.h)) * s,
  }, { inward: true });
  const rawTail = object && object.tail;
  const tail = rawTail && typeof rawTail === 'object'
    ? { x: round1(num(rawTail.x) * s), y: round1(num(rawTail.y) * s) }
    : null;
  return rotatedBounds({ ...box, rotation: num(object && object.rotation), tail });
}

/**
 * Where an object of a re-flowed panel goes. `{ s, ox, oy }` maps its stored
 * box the way convert.js already maps every object: x' = ox + x * s.
 * @param {Box & { rotation?: number, tail?: { x: number, y: number } }} object  the object as it was
 * @param {Box} panel  the panel it belonged to
 * @param {Box} cell  the cell that panel became
 * @returns {{ s: number, ox: number, oy: number }}
 */
export function reflowFit(object, panel, cell) {
  // The area ratio, cut down only until the turned box (tail included) fits
  // inside the cell. Scaling by s scales that box by s, so the cap is exact.
  // The cap keeps a margin spare: a box that fills the cell exactly would
  // overflow it once its own size and tail are rounded to one decimal.
  const bounds = rotatedBounds(object);
  const margin = capMargin(object);
  const cellW = length(cell.w);
  const cellH = length(cell.h);
  let s = Math.min(
    areaScale(panel, cell),
    (cellW - margin) / length(bounds.w),
    (cellH - margin) / length(bounds.h),
  );
  if (!(Number.isFinite(s) && s > 0)) s = 1;
  // Rounding can regrow the box: a very thin object (3 x 1000 at -40 degrees)
  // has the longer side re-derived from the rounded shorter one, so the box
  // that fitted before rounding no longer does. Measure the outline as it will be stored
  // and repeat the cap until it fits (roundBox can only grow a box by a tenth
  // per round, so this settles at once in practice).
  for (let i = 0; i < ROUND_TRIES; i += 1) {
    const rounded = roundedOutline(object, s);
    const k = Math.min(1,
      Math.max(1e-3, (cellW - margin)) / length(rounded.w),
      Math.max(1e-3, (cellH - margin)) / length(rounded.h));
    if (!(k < 1 - 1e-9)) break;
    s *= k;
  }
  const scale = s;

  const w = Math.abs(num(object && object.w));
  const h = Math.abs(num(object && object.h));
  const cx = num(object && object.x) + w / 2;
  const cy = num(object && object.y) + h / 2;
  const panelW = length(panel && panel.w);
  const panelH = length(panel && panel.h);
  // The object's centre keeps its fractional place inside the panel, so a
  // character in the middle of a panel does not jump to a corner when the
  // panel becomes a cell of another shape.
  const fx = (cx - num(panel && panel.x)) / panelW;
  const fy = (cy - num(panel && panel.y)) / panelH;
  const toX = num(cell && cell.x) + fx * length(cell && cell.w);
  const toY = num(cell && cell.y) + fy * length(cell && cell.h);

  return {
    s: scale,
    ox: toX - (w * scale) / 2 - num(object && object.x) * scale,
    oy: toY - (h * scale) / 2 - num(object && object.y) * scale,
  };
}

/**
 * @param {number} v
 * @returns {number} v rounded to one decimal
 */
function round1(v) {
  return Math.round(v * 10) / 10;
}
