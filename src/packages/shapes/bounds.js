/**
 * The boxes a conversion has to reason about (page shapes piece 4, plan C6).
 *
 * Every object is stored as a box plus a rotation that turns it about its
 * top-left corner (the corner Fabric.js uses), so the space an object really
 * covers is the turned outline, not the box. A bubble tail also sticks out of
 * its bubble. Both matter when a page changes shape: an object that was on
 * screen must not become invisible on the new page, and 40 page units of a
 * turned sticker are worth more than 40 units of a flat one.
 *
 * Pure functions, page units, no DOM.
 */

/** The smallest side a converted object may have, in page units (plan rule 5). */
const MIN_SIZE = 0.1;
/** How much of an object must stay on the page, in page units (plan rule 4). */
const MIN_VISIBLE = 40;

/** @typedef {{ x: number, y: number, w: number, h: number }} Box */
/** @typedef {{ x: number, y: number, w: number, h: number, rotation?: number, tail?: { x: number, y: number } }} Boxed */

/**
 * @param {unknown} v
 * @returns {number} the number, or 0 for anything that is not a finite number
 */
function num(v) {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}

/**
 * The axis-aligned box an object covers, turning about its top-left corner.
 * A flip does not change the box (it mirrors the drawing inside it), and a
 * bubble tail is included as the extra point it is, because a tail that hangs
 * below the bubble is part of what the child drew.
 * @param {Boxed} object
 * @returns {Box}
 */
export function rotatedBounds(object) {
  const x = num(object && object.x);
  const y = num(object && object.y);
  const w = num(object && object.w);
  const h = num(object && object.h);
  const degrees = num(object && object.rotation);
  const points = [[0, 0], [w, 0], [w, h], [0, h]];
  const tail = object && object.tail;
  if (tail && typeof tail === 'object') {
    const tx = num(tail.x);
    const ty = num(tail.y);
    if (tx !== 0 || ty !== 0) points.push([tx, ty]);
  }
  const rad = (degrees * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const [px, py] of points) {
    const gx = x + px * cos - py * sin;
    const gy = y + px * sin + py * cos;
    if (gx < minX) minX = gx;
    if (gy < minY) minY = gy;
    if (gx > maxX) maxX = gx;
    if (gy > maxY) maxY = gy;
  }
  if (!Number.isFinite(minX) || !Number.isFinite(minY)) return { x, y, w, h };
  return { x: minX, y: minY, w: maxX - minX, h: maxY - minY };
}

/**
 * The shift an object needs so that at least min(40, w, h) units of its turned
 * box (tail included) are on the page on each axis. When too little is on the
 * page the object is pulled in from the nearest side, which is the shortest
 * move that brings it back: pulling it further out can never help.
 *
 * @param {Boxed} object
 * @param {{ width: number, height: number }} pageSize
 * @param {number} [minVisible]
 * @returns {{ dx: number, dy: number }} the move to add to x and y; 0 when fine
 */
export function visibleShift(object, pageSize, minVisible = MIN_VISIBLE) {
  const bounds = rotatedBounds(object);
  const need = Math.min(minVisible, Math.abs(num(object.w)), Math.abs(num(object.h)));
  return {
    dx: axisShift(bounds.x, bounds.w, pageSize.width, need),
    dy: axisShift(bounds.y, bounds.h, pageSize.height, need),
  };
}

/**
 * @param {number} start  left edge of the box on this axis
 * @param {number} size  length of the box on this axis
 * @param {number} limit  the page size on this axis
 * @param {number} need  units that must be on the page
 * @returns {number} the move on this axis
 */
function axisShift(start, size, limit, need) {
  if (!(limit > 0) || !(need > 0)) return 0;
  const visible = Math.min(start + size, limit) - Math.max(start, 0);
  if (visible >= need - 1e-6) return 0;
  // Only the moves that bring an edge that is off the page back to the page
  // count: pulling a box that is already inside would move it for nothing.
  const fromLeft = start < 0 ? -start : 0;
  const fromRight = start + size > limit ? limit - (start + size) : 0;
  if (fromLeft && fromRight) {
    return Math.abs(fromLeft) <= Math.abs(fromRight) ? fromLeft : fromRight;
  }
  return fromLeft || fromRight;
}

/**
 * Round a box the way plan rule 5 asks: one decimal, never smaller than 0.1,
 * and when rounding would distort the shape by more than 1% the height is
 * taken from the rounded width so the shape keeps its proportions.
 * @param {Box} box
 * @returns {Box}
 */
export function roundBox(box) {
  const x = round1(num(box.x));
  const y = round1(num(box.y));
  const w = Math.max(MIN_SIZE, round1(num(box.w)));
  let h = Math.max(MIN_SIZE, round1(num(box.h)));
  const rawW = Math.abs(num(box.w));
  const rawH = Math.abs(num(box.h));
  if (rawW > 0 && rawH > 0 && h > 0) {
    const before = rawW / rawH;
    if (Math.abs(w / h / before - 1) > 0.01) {
      h = round1((w * rawH) / rawW);
      if (!(h >= MIN_SIZE)) h = MIN_SIZE;
    }
  }
  return { x, y, w, h };
}

/**
 * @param {number} v
 * @returns {number} v rounded to one decimal
 */
function round1(v) {
  return Math.round(v * 10) / 10;
}
