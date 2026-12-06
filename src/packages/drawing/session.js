/**
 * Pure "what should the comic say" logic for the drawing package (plan C1).
 *
 * The drawing tool keeps its strokes in page units while it works and only
 * converts them to a drawing object's 0 to 1000 box when it saves. These
 * helpers do the converting, count the points against the format limits
 * (docs/FORMAT.md section 1) and say which strokes an eraser rub removes.
 * No DOM, no Fabric.js, so Vitest can test them in node.
 */
import { LIMITS } from '../../format/comic.js';
import { bounds, fromBox, round1, strokesHit, toBox, withPoints } from './geometry.js';
import { MIRROR_CENTRE, mirrorStroke } from './symmetry.js';

/**
 * Eraser sizes in page units (plan 2.6: the bar offers S, M and L, never a
 * number field). The child picks a name; these are what it means.
 */
export const ERASER_SIZES = Object.freeze({ S: 12, M: 24, L: 48 });

/**
 * A radius for the eraser from a size name or a number. An unknown name gets
 * the medium rub, so a missing setting never erases nothing.
 * @param {number | string} size 'S', 'M', 'L' or a radius in page units
 * @returns {number} radius in page units
 */
export function eraserRadius(size) {
  if (typeof size === 'number' && Number.isFinite(size) && size > 0) return size;
  const key = typeof size === 'string' ? size.toUpperCase() : '';
  return ERASER_SIZES[key] || ERASER_SIZES.M;
}

/**
 * A drawing object's strokes in page units.
 * @param {{ x: number, y: number, w: number, h: number, strokes: object[] }} object
 * @returns {{ color: string, width: number, points: number[] }[]}
 */
export function pageStrokes(object) {
  if (!object || !Array.isArray(object.strokes)) return [];
  return fromBox(object.strokes, object);
}

/**
 * How many points a set of strokes holds (each point is an x and a y).
 * @param {{ points: number[] }[]} strokes
 * @returns {number}
 */
export function pointCount(strokes) {
  let total = 0;
  for (const stroke of strokes) total += stroke.points.length / 2;
  return total;
}

/**
 * Where the mirror line is for a stroke being added, in page units: the
 * middle of the drawing's box now, so ink on one side comes back on the
 * other. A brand new drawing has no box yet, so the middle of the drawing
 * area is used. It must never be the new stroke's own middle: the copy would
 * land back on the line the child just drew, and the axis would jump as soon
 * as a second stroke made a real box.
 * @param {object | null} object the drawing being added to
 * @param {number} [centre] the middle of the drawing area, page units
 * @returns {number} an x in page units
 */
function mirrorLine(object, centre) {
  if (object && Number.isFinite(object.w) && object.w > 0 && Number.isFinite(object.x)) {
    return object.x + object.w / 2;
  }
  return Number.isFinite(centre) ? centre : MIRROR_CENTRE;
}

/**
 * The new strokes array and box after adding one stroke, or the reason it
 * cannot be added. Every stroke is converted back from page units, so the
 * ink already on the page never moves when the box grows.
 *
 * With `mirror`, the stroke and its left-right copy are added together, in
 * the same plan: one undo step, and the format's point limit is counted for
 * both (plan 2.6 says a mirrored line costs its points twice). The copy is
 * flipped about the drawing's own middle, or about `centre` (the drawing
 * area's middle, page units) while the drawing is still new.
 * @param {{ x: number, y: number, w: number, h: number, strokes: object[] } | null} object
 *   the drawing being added to, or null for a new one
 * @param {{ color: string, width: number, points: number[] }} stroke in page units
 * @param {{ mirror?: boolean, centre?: number }} [options]
 * @returns {{ ok: true, box: object, strokes: object[], added: number } | { ok: false, reason: string }}
 */
export function planStroke(object, stroke, options = {}) {
  const strokes = pageStrokes(object);
  // The new stroke keeps everything it was given (a fill, and anything else
  // the tool put on it), with its own copy of the points.
  const own = withPoints(stroke, stroke.points.slice());
  const next = [...strokes, own];
  if (options && options.mirror) {
    if (own.points.length < 2) return { ok: false, reason: 'That line was too short. Try again with a bigger movement.' };
    next.push(mirrorStroke(own, mirrorLine(object, options.centre)));
  }
  if (next.length > LIMITS.maxStrokesPerDrawing) {
    return { ok: false, reason: `A drawing can hold ${LIMITS.maxStrokesPerDrawing} lines. Press ✅ Done and start a new one.` };
  }
  if (pointCount(next) > LIMITS.maxPointsPerDrawing) {
    return { ok: false, reason: 'This drawing is full. Press ✅ Done and start a new one.' };
  }
  const box = bounds(next);
  if (!box) return { ok: false, reason: 'That line was too short. Try again with a bigger movement.' };
  return { ok: true, box, strokes: toBox(next, box), added: next.length - strokes.length };
}

/**
 * Move page points into a drawing's own unturned frame, so they line up
 * with pageStrokes() even when the drawing is turned or flipped. The canvas
 * core turns an object about its top-left corner (x, y) and flips it inside
 * its own box (src/canvas/page.js, Fabric.js origin left/top).
 * @param {{ x: number, y: number, w: number, h: number, rotation?: number, flipX?: boolean, flipY?: boolean }} object
 * @param {number[]} points flat page points
 * @returns {number[]}
 */
export function unturn(object, points) {
  const angle = ((Number(object.rotation) || 0) * Math.PI) / 180;
  if (!angle && !object.flipX && !object.flipY) return points;
  const cos = Math.cos(-angle);
  const sin = Math.sin(-angle);
  const out = new Array(points.length);
  for (let i = 0; i + 1 < points.length; i += 2) {
    const dx = points[i] - object.x;
    const dy = points[i + 1] - object.y;
    let lx = dx * cos - dy * sin;
    let ly = dx * sin + dy * cos;
    if (object.flipX) lx = object.w - lx;
    if (object.flipY) ly = object.h - ly;
    out[i] = object.x + lx;
    out[i + 1] = object.y + ly;
  }
  return out;
}

/**
 * Where a smaller box must go so the ink left in it stays exactly where it
 * was on a turned or flipped drawing. `box` is in the unturned frame that
 * pageStrokes() uses; the answer is the box's real top-left on the page.
 * @param {{ x: number, y: number, w: number, h: number, rotation?: number, flipX?: boolean, flipY?: boolean }} object
 * @param {{ x: number, y: number, w: number, h: number }} box
 */
export function placeBox(object, box) {
  const angle = ((Number(object.rotation) || 0) * Math.PI) / 180;
  if (!angle && !object.flipX && !object.flipY) return box;
  const relX = box.x - object.x;
  const relY = box.y - object.y;
  // A flip mirrors inside the box, so the kept ink sits at the other end.
  const offX = object.flipX ? object.w - relX - box.w : relX;
  const offY = object.flipY ? object.h - relY - box.h : relY;
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  return {
    x: round1(object.x + offX * cos - offY * sin),
    y: round1(object.y + offX * sin + offY * cos),
    w: box.w,
    h: box.h,
  };
}

/**
 * Rub strokes out of a drawing.
 * @param {{ x: number, y: number, w: number, h: number, strokes: object[] }} object
 * @param {number[]} eraserPoints the eraser's path, page units
 * @param {number | string} radius eraser radius in page units, or 'S', 'M', 'L'
 * @returns {{ changed: false } | { changed: true, empty: true, removed: number }
 *   | { changed: true, empty: false, removed: number, box: object, strokes: object[] }}
 */
export function planErase(object, eraserPoints, radius) {
  const strokes = pageStrokes(object);
  const reach = eraserRadius(radius);
  const hits = strokesHit(strokes, unturn(object, eraserPoints), reach);
  if (hits.length === 0) return { changed: false };
  const kept = strokes.filter((_stroke, i) => !hits.includes(i));
  if (kept.length === 0) return { changed: true, empty: true, removed: hits.length };
  const box = bounds(kept);
  return { changed: true, empty: false, removed: hits.length, box: placeBox(object, box), strokes: toBox(kept, box) };
}

/**
 * The topmost drawing on a page that the eraser touches, so a rub with no
 * drawing of its own still works on what the child sees on top.
 * @param {{ objects: object[] }} page
 * @param {number[]} eraserPoints page units
 * @param {number | string} radius page units, or 'S', 'M', 'L'
 * @returns {object | null}
 */
export function topmostDrawing(page, eraserPoints, radius) {
  const objects = page && Array.isArray(page.objects) ? page.objects : [];
  const reach = eraserRadius(radius);
  for (let i = objects.length - 1; i >= 0; i -= 1) {
    const object = objects[i];
    if (object.type !== 'drawing' || object.locked) continue;
    if (strokesHit(pageStrokes(object), unturn(object, eraserPoints), reach).length > 0) return object;
  }
  return null;
}
