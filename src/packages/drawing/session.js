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
import { bounds, fromBox, strokesHit, toBox } from './geometry.js';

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
 * The new strokes array and box after adding one stroke, or the reason it
 * cannot be added. Every stroke is converted back from page units, so the
 * ink already on the page never moves when the box grows.
 * @param {{ x: number, y: number, w: number, h: number, strokes: object[] } | null} object
 *   the drawing being added to, or null for a new one
 * @param {{ color: string, width: number, points: number[] }} stroke in page units
 * @returns {{ ok: true, box: object, strokes: object[] } | { ok: false, reason: string }}
 */
export function planStroke(object, stroke) {
  const strokes = pageStrokes(object);
  const next = [...strokes, { color: stroke.color, width: stroke.width, points: stroke.points.slice() }];
  if (next.length > LIMITS.maxStrokesPerDrawing) {
    return { ok: false, reason: `A drawing can hold ${LIMITS.maxStrokesPerDrawing} lines. Press ✅ Done and start a new one.` };
  }
  if (pointCount(next) > LIMITS.maxPointsPerDrawing) {
    return { ok: false, reason: `This drawing is full. Press ✅ Done and start a new one.` };
  }
  const box = bounds(next);
  if (!box) return { ok: false, reason: 'That line was too short. Try again with a bigger movement.' };
  return { ok: true, box, strokes: toBox(next, box) };
}

/**
 * Rub strokes out of a drawing.
 * @param {{ x: number, y: number, w: number, h: number, strokes: object[] }} object
 * @param {number[]} eraserPoints the eraser's path, page units
 * @param {number} radius eraser radius, page units
 * @returns {{ changed: false } | { changed: true, empty: true, removed: number }
 *   | { changed: true, empty: false, removed: number, box: object, strokes: object[] }}
 */
export function planErase(object, eraserPoints, radius) {
  const strokes = pageStrokes(object);
  const hits = strokesHit(strokes, eraserPoints, radius);
  if (hits.length === 0) return { changed: false };
  const kept = strokes.filter((_stroke, i) => !hits.includes(i));
  if (kept.length === 0) return { changed: true, empty: true, removed: hits.length };
  const box = bounds(kept);
  return { changed: true, empty: false, removed: hits.length, box, strokes: toBox(kept, box) };
}

/**
 * The topmost drawing on a page that the eraser touches, so a rub with no
 * drawing of its own still works on what the child sees on top.
 * @param {{ objects: object[] }} page
 * @param {number[]} eraserPoints page units
 * @param {number} radius page units
 * @returns {object | null}
 */
export function topmostDrawing(page, eraserPoints, radius) {
  const objects = page && Array.isArray(page.objects) ? page.objects : [];
  for (let i = objects.length - 1; i >= 0; i -= 1) {
    const object = objects[i];
    if (object.type !== 'drawing') continue;
    if (strokesHit(pageStrokes(object), eraserPoints, radius).length > 0) return object;
  }
  return null;
}
