/**
 * Fill for the drawing tool (wave 18, piece 18): plan 2.6, "🪣 Fill".
 *
 * A fill is a colour written on a stroke whose ends meet. Nothing is drawn
 * over the pixels: the stroke is closed when its last point is within 20 of
 * its first (the same distance src/format/look.js uses, so the app never
 * writes a fill the format would refuse), and the renderer paints the inside
 * of that closed path under the line.
 *
 * Which stroke a tap means is decided here too: the topmost closed stroke
 * that contains the point, even-odd, as the renderer fills it. All of this is
 * pure, so Vitest covers it in node (test/packages/drawing-fill.test.js).
 */
import { LIMITS } from '../../format/comic.js';
import { LOOK_LIMITS } from '../../format/look.js';
import { fromBox } from './geometry.js';
import { pointCount, unturn } from './session.js';

/** How near a stroke's ends must be to count as closed, in its 0..1000 box. */
export const CLOSE_TOL = LOOK_LIMITS.closeDistance;

/** A colour the format accepts, written the way the app stores it. */
const HEX = /^#[0-9a-f]{6}$/i;

/**
 * Is a stroke closed? True when it has at least two points, all numbers, and
 * its last point lies within `tol` of its first.
 * @param {number[]} points flat [x, y, ...] array
 * @param {number} [tol] distance in the stroke's own units, default 20
 * @returns {boolean}
 */
export function isClosed(points, tol = CLOSE_TOL) {
  if (!Array.isArray(points) || points.length < 4 || points.length % 2 !== 0) return false;
  for (let i = 0; i < points.length; i += 1) {
    if (typeof points[i] !== 'number' || !Number.isFinite(points[i])) return false;
  }
  const n = points.length;
  const dx = points[n - 2] - points[0];
  const dy = points[n - 1] - points[1];
  return dx * dx + dy * dy <= tol * tol;
}

/**
 * The same stroke with its last point made to sit exactly on its first, so it
 * is closed by hand. A gap of any size is closed, not only one the format
 * refuses: a stroke merely within CLOSE_TOL still has a gap, and a later box
 * change renormalises its points, which can stretch that gap past the
 * tolerance. A fill that was allowed on it would then be an open stroke with
 * a colour, which the format refuses to open again.
 * A stroke that already ends exactly on its first point comes back unchanged.
 * @param {number[]} points
 * @returns {number[]} a new flat array
 */
export function closeStroke(points) {
  const out = points.slice();
  const n = out.length;
  if (n < 4) return out;
  // Add the closing piece rather than moving the last point, so the line the
  // child drew stays where they drew it.
  if (out[n - 2] === out[0] && out[n - 1] === out[1]) return out;
  out.push(out[0], out[1]);
  return out;
}

/**
 * Is the point inside the stroke's closed path? Even-odd ray casting, the
 * rule the canvas fills with (a scribble that crosses itself leaves holes).
 * The path is treated as closed whether or not its ends meet.
 * @param {number[]} points flat [x, y, ...] array
 * @param {number} x
 * @param {number} y
 * @returns {boolean}
 */
export function isInside(points, x, y) {
  const n = Math.floor(points.length / 2);
  if (n < 3) return false;
  let inside = false;
  for (let i = 0, j = n - 1; i < n; j = i, i += 1) {
    const xi = points[i * 2];
    const yi = points[i * 2 + 1];
    const xj = points[j * 2];
    const yj = points[j * 2 + 1];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/**
 * The strokes of a drawing in page units, in the frame the eraser uses, so a
 * turned or flipped drawing answers for the ink the child sees.
 * @param {object} object a drawing object
 * @returns {{ color: string, width: number, points: number[] }[]}
 */
function strokesOnPage(object) {
  if (!object || !Array.isArray(object.strokes)) return [];
  return fromBox(object.strokes, object);
}

/**
 * Which closed stroke a tap lands in: the topmost one, even-odd, or -1 when
 * the tap is on empty space or on a line that never closed.
 *
 * "Closed" is decided on the stroke's own 0 to 1000 points, the way planFill
 * and the format decide it (src/format/look.js), and the tap is tested inside
 * the page points. Deciding it on the page points instead would stretch the
 * 20 unit tolerance with the drawing: on a big drawing a shape that planFill
 * fills would be refused here, and on a small one a shape planFill refuses
 * would be picked.
 * @param {{ x: number, y: number, w: number, h: number, strokes: object[], rotation?: number, flipX?: boolean, flipY?: boolean }} object
 * @param {{ x: number, y: number }} pagePoint
 * @param {number} [tol] distance that still counts as closed, stroke box units
 * @returns {number} the stroke's index, -1 when none
 */
export function strokeUnder(object, pagePoint, tol = CLOSE_TOL) {
  if (!pagePoint || !object || !Array.isArray(object.strokes)) return -1;
  const strokes = strokesOnPage(object);
  const turn = unturn(object, [pagePoint.x, pagePoint.y]);
  for (let i = strokes.length - 1; i >= 0; i -= 1) {
    const stored = object.strokes[i];
    if (!stored || !isClosed(stored.points, tol)) continue;
    if (isInside(strokes[i].points, turn[0], turn[1])) return i;
  }
  return -1;
}

/**
 * The patch that fills one stroke, ready for edits.updateObject (so one tap
 * is one undo step and the byte budget sees the whole change at once).
 *
 * The stroke is closed exactly on its first point before the colour goes on.
 * The format would accept a gap of up to 20 units, but a later erase or a new
 * stroke remakes the drawing's box and renormalises its points, so a gap that
 * was small can grow past the tolerance and leave a filled open stroke, which
 * is a comic the app refuses to open again.
 * @param {{ strokes: object[] }} object the drawing being filled
 * @param {number} index the stroke to fill
 * @param {string} hex '#rrggbb'
 * @returns {{ ok: true, patch: { strokes: object[] } } | { ok: false, reason: string }}
 */
export function planFill(object, index, hex) {
  const strokes = object && Array.isArray(object.strokes) ? object.strokes : null;
  if (!strokes) return { ok: false, reason: 'There is no drawing to fill here.' };
  if (!Number.isInteger(index) || index < 0 || index >= strokes.length) {
    return { ok: false, reason: 'That shape is not there any more. Tap it again.' };
  }
  const stroke = strokes[index];
  if (!stroke || !isClosed(stroke.points)) {
    return { ok: false, reason: 'Fill works inside a closed shape. Join the line up, then tap again.' };
  }
  if (typeof hex !== 'string' || !HEX.test(hex)) {
    return { ok: false, reason: 'That colour cannot be used. Pick another one.' };
  }
  const points = closeStroke(stroke.points);
  // Closing costs one point when the ends did not already meet: it must still
  // fit, or the fill would put the drawing past the format's point limit.
  if (pointCount(strokes) + (points.length - stroke.points.length) / 2 > LIMITS.maxPointsPerDrawing) {
    return { ok: false, reason: 'This drawing is full. Press ✅ Done and start a new one.' };
  }
  const next = strokes.slice();
  next[index] = { ...stroke, points, fill: hex.toLowerCase() };
  return { ok: true, patch: { strokes: next } };
}
