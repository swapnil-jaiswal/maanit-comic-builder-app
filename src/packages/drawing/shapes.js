/**
 * Pure point generators for the shape tools (plan item 2.6).
 *
 * Every function takes the drag from `a` to `b` and returns points in the
 * 0 to 1000 space of a saved drawing, exactly like `ellipsePoints` in
 * geometry.js. Closed shapes put their first point again at the end, so a
 * fill can tell they are closed. Nothing here touches the DOM, so it is
 * tested directly in Vitest (test/packages/drawing-shapes.test.js).
 *
 * Points are always inside the box the child dragged, because the shape is
 * stretched into that box. A drag with no width, height or length cannot
 * make a shape, so it returns no points.
 */

import { round1 } from './geometry.js';

/** A star's inner corners sit this far out, as a share of its tips. */
const STAR_INNER = 0.5;
/** Straight pieces along a heart, plus the closing point. */
const HEART_STEPS = 60;
/** Polygon sides the child can pick. */
const POLYGON_SIDES = [5, 6, 8];
/** How far the outer speed lines lean away from the drag. */
const FAN = 0.6;
/** A flat drag's fan opens into a band this share of its length, each side. */
const FLAT_BAND = 0.25;
/** The ring of starts around the drag start, as a share of the drag length. */
const RING = 0.02;
/** A side thinner than this share of the drag length counts as flat. */
const FLAT_SHARE = 0.02;

/**
 * @typedef {{ x: number, y: number }} Pt
 * @typedef {{ minX: number, maxX: number, minY: number, maxY: number, w: number, h: number, cx: number, cy: number }} Box
 */

/**
 * The box between the drag start and its end.
 * @param {Pt} a @param {Pt} b
 * @returns {Box}
 */
function boxOf(a, b) {
  const minX = Math.min(a.x, b.x);
  const maxX = Math.max(a.x, b.x);
  const minY = Math.min(a.y, b.y);
  const maxY = Math.max(a.y, b.y);
  return { minX, maxX, minY, maxY, w: maxX - minX, h: maxY - minY, cx: (minX + maxX) / 2, cy: (minY + maxY) / 2 };
}

/**
 * A closed shape needs a box with area; a straight drag has none.
 * @param {Box} box
 * @returns {boolean}
 */
function hasArea(box) {
  return box.w > 0 && box.h > 0;
}

/**
 * Clamp a value into a range and round it the way the format stores it.
 * @param {number} v @param {number} lo @param {number} hi
 * @returns {number}
 */
function fit(v, lo, hi) {
  return round1(Math.max(lo, Math.min(hi, v)));
}

/**
 * How far a point may travel along a unit direction before it leaves the box.
 * @param {number} x @param {number} y @param {number} dx @param {number} dy
 * @param {Box} box
 * @returns {number}
 */
function room(x, y, dx, dy, box) {
  let t = Infinity;
  if (dx > 1e-9) t = Math.min(t, (box.maxX - x) / dx);
  else if (dx < -1e-9) t = Math.min(t, (box.minX - x) / dx);
  if (dy > 1e-9) t = Math.min(t, (box.maxY - y) / dy);
  else if (dy < -1e-9) t = Math.min(t, (box.minY - y) / dy);
  if (!Number.isFinite(t)) return 0;
  return Math.max(0, t);
}

/**
 * A star with `points` tips: tips and inner corners alternate around the
 * box, so a 5 point star has 10 points and then its first one again.
 * @param {Pt} a @param {Pt} b
 * @param {number} [points] number of tips, 5 by default
 * @returns {number[]} flat points, closed, empty when the drag has no area
 */
export function starPoints(a, b, points = 5) {
  const box = boxOf(a, b);
  if (!hasArea(box)) return [];
  const tips = Math.max(3, Math.round(points) || 5);
  const out = [];
  const rx = box.w / 2;
  const ry = box.h / 2;
  for (let i = 0; i < tips * 2; i += 1) {
    const angle = -Math.PI / 2 + (i * Math.PI) / tips;
    const r = i % 2 === 0 ? 1 : STAR_INNER;
    out.push(fit(box.cx + Math.cos(angle) * rx * r, box.minX, box.maxX));
    out.push(fit(box.cy + Math.sin(angle) * ry * r, box.minY, box.maxY));
  }
  out.push(out[0], out[1]);
  return out;
}

/**
 * A heart, stretched into the drag box with its tip at the bottom. The
 * shape is sampled, then scaled so it fills the box exactly.
 * @param {Pt} a @param {Pt} b
 * @returns {number[]} flat points, closed, empty when the drag has no area
 */
export function heartPoints(a, b) {
  const box = boxOf(a, b);
  if (!hasArea(box)) return [];
  /** @type {number[]} the sampled curve */
  const raw = [];
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (let i = 0; i < HEART_STEPS; i += 1) {
    const t = (i / HEART_STEPS) * Math.PI * 2;
    const s = Math.sin(t);
    const x = 16 * s * s * s;
    const y = 13 * Math.cos(t) - 5 * Math.cos(2 * t) - 2 * Math.cos(3 * t) - Math.cos(4 * t);
    raw.push(x, y);
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }
  const spanX = maxX - minX || 1;
  const spanY = maxY - minY || 1;
  const out = [];
  for (let i = 0; i < raw.length; i += 2) {
    // The curve's lowest maths y is the tip, which belongs at the bottom.
    const u = (raw[i] - minX) / spanX;
    const v = (maxY - raw[i + 1]) / spanY;
    out.push(fit(box.minX + u * box.w, box.minX, box.maxX), fit(box.minY + v * box.h, box.minY, box.maxY));
  }
  out.push(out[0], out[1]);
  return out;
}

/**
 * An arrow whose shaft points from the drag start to its end, with the head
 * at the end: one closed outline of 7 points and the closing one. The
 * outline is shrunk about the box centre if a thin drag would push it past
 * the box, so a child always gets the whole arrow.
 *
 * Thickness comes from the drag's own length, not only from the drag box: a
 * straight sideways drag is a box of no height, and an arrow taken from that
 * box alone would have no width at all. On a flat side the arrow is allowed
 * to sit half a thickness outside the drag box for the same reason; anything
 * with room of its own keeps every point inside it.
 * @param {Pt} a @param {Pt} b
 * @returns {number[]} flat points, closed, empty when the drag has no length
 */
export function arrowPoints(a, b) {
  const box = boxOf(a, b);
  const len = Math.hypot(b.x - a.x, b.y - a.y);
  if (!(len > 0)) return [];
  const ux = (b.x - a.x) / len;
  const uy = (b.y - a.y) / len;
  const px = -uy;
  const py = ux;
  const thin = Math.max(Math.min(box.w, box.h), len * 0.12);
  const shaft = thin * 0.18;
  const head = thin * 0.42;
  const headLen = len * 0.38;
  const baseX = b.x - ux * headLen;
  const baseY = b.y - uy * headLen;
  /** @type {number[][]} tail, shaft end, head corners, tip, back down the other side */
  const outline = [
    [a.x + px * shaft, a.y + py * shaft],
    [baseX + px * shaft, baseY + py * shaft],
    [baseX + px * head, baseY + py * head],
    [b.x, b.y],
    [baseX - px * head, baseY - py * head],
    [baseX - px * shaft, baseY - py * shaft],
    [a.x - px * shaft, a.y - py * shaft],
  ];
  // A drag with no width or no height has no room on that side for a line, so
  // it lends the arrow half a thickness there. Half is more than the head's
  // 0.42 of a thickness, so the head never gets cut off.
  const roomX = box.w > 0 ? 0 : thin / 2;
  const roomY = box.h > 0 ? 0 : thin / 2;
  // Shrink about the box centre, but never grow: that keeps the head shape.
  let farX = 0;
  let farY = 0;
  for (const [x, y] of outline) {
    farX = Math.max(farX, Math.abs(x - box.cx));
    farY = Math.max(farY, Math.abs(y - box.cy));
  }
  const scale = Math.min(
    1,
    farX > 0 ? (box.w / 2 + roomX) / farX : 1,
    farY > 0 ? (box.h / 2 + roomY) / farY : 1,
  );
  const out = [];
  for (const [x, y] of outline) {
    out.push(fit(box.cx + (x - box.cx) * scale, box.minX - roomX, box.maxX + roomX));
    out.push(fit(box.cy + (y - box.cy) * scale, box.minY - roomY, box.maxY + roomY));
  }
  out.push(out[0], out[1]);
  return out;
}

/**
 * A triangle that fills the drag box, point up.
 * @param {Pt} a @param {Pt} b
 * @returns {number[]} flat points, closed, empty when the drag has no area
 */
export function trianglePoints(a, b) {
  const box = boxOf(a, b);
  if (!hasArea(box)) return [];
  const out = [round1(box.cx), round1(box.minY), round1(box.maxX), round1(box.maxY), round1(box.minX), round1(box.maxY)];
  out.push(out[0], out[1]);
  return out;
}

/**
 * A regular polygon drawn inside the drag box: a point up for 5 sides, flat
 * top and bottom for 6 and 8. Side counts other than 5, 6 or 8 become the
 * nearest of those.
 * @param {Pt} a @param {Pt} b
 * @param {number} [sides] 5, 6 or 8
 * @returns {number[]} flat points, closed, empty when the drag has no area
 */
export function polygonPoints(a, b, sides = 6) {
  const box = boxOf(a, b);
  if (!hasArea(box)) return [];
  const wanted = Math.round(sides) || 6;
  let n = POLYGON_SIDES[0];
  for (const option of POLYGON_SIDES) if (Math.abs(option - wanted) < Math.abs(n - wanted)) n = option;
  // A flat side along the bottom reads as "sitting", a point up as "pointing".
  const start = n % 2 === 0 ? Math.PI / 2 - Math.PI / n : -Math.PI / 2;
  const out = [];
  for (let i = 0; i < n; i += 1) {
    const angle = start + (i * Math.PI * 2) / n;
    out.push(fit(box.cx + Math.cos(angle) * (box.w / 2), box.minX, box.maxX));
    out.push(fit(box.cy + Math.sin(angle) * (box.h / 2), box.minY, box.maxY));
  }
  out.push(out[0], out[1]);
  return out;
}

/**
 * Speed lines: `count` straight two point strokes that fan out from near the
 * drag start towards its end, so the child sees the motion in the drag. Each
 * line starts on a small ring and runs forward from where it starts until it
 * meets the edge of the drag box, so the fan fills the box and never leaves
 * it; the outer lines end up shorter than the middle one.
 *
 * A drag straight across the page makes a box with no thickness across it,
 * and a fan there has nowhere to open: every line would come back on the same
 * flat line. Such a drag lends the fan a band of its own, a share of the
 * drag's length to each side, the way a flat drag lends an arrow a thickness
 * (see arrowPoints). The band is only added on the flat side and only across
 * the drag, so no line runs off either end of the drag.
 * @param {Pt} a @param {Pt} b
 * @param {number} [count] 6 to 10 lines, 8 by default
 * @returns {number[][]} one flat [x1, y1, x2, y2] per line, empty when the drag has no length
 */
export function speedLines(a, b, count = 8) {
  const len = Math.hypot(b.x - a.x, b.y - a.y);
  if (!(len > 0)) return [];
  const box = boxOf(a, b);
  const n = Math.max(6, Math.min(10, Math.round(count) || 8));
  const ux = (b.x - a.x) / len;
  const uy = (b.y - a.y) / len;
  const px = -uy;
  const py = ux;
  // A thin side has no room for the fan, so the fan gets a band outside the
  // box there. The band is measured across the drag, which on a straight drag
  // is the axis that side runs along.
  const flatX = box.w < len * FLAT_SHARE;
  const flatY = box.h < len * FLAT_SHARE;
  const band = len * FLAT_BAND;
  /** The room the fan may use: the drag box, widened across a flat side. */
  const frame = {
    minX: box.minX - (flatX ? band : 0),
    maxX: box.maxX + (flatX ? band : 0),
    minY: box.minY - (flatY ? band : 0),
    maxY: box.maxY + (flatY ? band : 0),
  };
  // The lines leave a small ring just inside the start, not one exact point,
  // so the fan reads as motion and not as a starburst. A corner itself has no
  // room sideways, which is why the ring starts a little way along the drag.
  const startX = a.x + ux * len * 0.08;
  const startY = a.y + uy * len * 0.08;
  const aside = Math.min(room(startX, startY, px, py, frame), room(startX, startY, -px, -py, frame));
  const ring = Math.min(flatX || flatY ? len * RING : Math.min(box.w, box.h) * 0.08, aside);
  /** @type {number[][]} */
  const out = [];
  for (let i = 0; i < n; i += 1) {
    const share = (i / (n - 1) - 0.5) * 2;
    // Lean away from the drag by up to FAN, so the fan opens towards b.
    const dx = ux + px * share * FAN;
    const dy = uy + py * share * FAN;
    const length = Math.hypot(dx, dy) || 1;
    const vx = dx / length;
    const vy = dy / length;
    // The line's own place on the ring, and its end measured from there: a
    // fan whose ends came off the drag's start would fold back on itself.
    const fromX = startX + px * share * ring;
    const fromY = startY + py * share * ring;
    const reach = room(fromX, fromY, vx, vy, frame);
    out.push([
      fit(fromX, frame.minX, frame.maxX),
      fit(fromY, frame.minY, frame.maxY),
      fit(fromX + vx * reach, frame.minX, frame.maxX),
      fit(fromY + vy * reach, frame.minY, frame.maxY),
    ]);
  }
  return out;
}
