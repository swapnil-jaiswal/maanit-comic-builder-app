/**
 * Pure geometry for the drawing package (plan item C1).
 *
 * A stroke is `{ color, width, points }` and `points` is a flat array
 * `[x1, y1, x2, y2, ...]`. A stroke may also carry a `fill` (a colour for the
 * inside of a closed shape) and any other field the tool puts on it; toBox()
 * and fromBox() keep those as they are, so moving ink never changes it.
 * "Page units" are the comic's own coordinates
 * (docs/FORMAT.md section 1). A saved drawing keeps its points 0 to 1000
 * across its own box, so a drawing stretches when the box is resized; use
 * toBox() and fromBox() to move between the two.
 *
 * Nothing here touches the DOM, Fabric.js or the comic, so it is tested
 * directly in Vitest (test/packages/drawing-geometry.test.js).
 */

/** Dropped points closer than this to the previous one (in the same units). */
const MIN_GAP = 1;
/** Empty space kept around the ink, so a box is easy to grab. */
const PAD = 4;
/** A drawing's box is never smaller than this, or the handles overlap. */
const MIN_SIDE = 20;

/**
 * Round to one decimal place, the precision the comic format keeps.
 * @param {number} n
 * @returns {number}
 */
export function round1(n) {
  return Math.round(n * 10) / 10;
}

/**
 * Shorten a freehand line: drop points closer than 1 unit to the previous
 * one, then run Ramer-Douglas-Peucker. The first and last points always stay,
 * so a stroke still starts and ends where the child drew it.
 * @param {number[]} points flat [x, y, ...] array
 * @param {number} tolerance biggest distance a dropped point may be from the line
 * @returns {number[]} a new flat array
 */
export function simplify(points, tolerance) {
  const clean = dedupe(points);
  const n = clean.length / 2;
  if (n < 3) return clean;
  // Keep the child's real last point even if it landed next to the one before.
  const lastX = points[points.length - 2];
  const lastY = points[points.length - 1];
  clean[clean.length - 2] = lastX;
  clean[clean.length - 1] = lastY;
  return rdp(clean, Math.max(0, tolerance));
}

/**
 * Drop points that sit closer than MIN_GAP to the one kept just before them.
 * @param {number[]} points
 * @returns {number[]}
 */
function dedupe(points) {
  if (points.length < 4) return points.slice();
  const out = [points[0], points[1]];
  for (let i = 2; i < points.length; i += 2) {
    const dx = points[i] - out[out.length - 2];
    const dy = points[i + 1] - out[out.length - 1];
    if (dx * dx + dy * dy >= MIN_GAP * MIN_GAP) out.push(points[i], points[i + 1]);
  }
  return out;
}

/**
 * Ramer-Douglas-Peucker, iteratively (a 2000 point scribble would make deep
 * recursion on the old laptop).
 * @param {number[]} points already deduped
 * @param {number} tolerance
 */
function rdp(points, tolerance) {
  const n = points.length / 2;
  const keep = new Uint8Array(n);
  keep[0] = 1;
  keep[n - 1] = 1;
  /** @type {number[][]} pairs of point indexes still to check */
  const todo = [[0, n - 1]];
  while (todo.length) {
    const [a, b] = todo.pop();
    const ax = points[a * 2];
    const ay = points[a * 2 + 1];
    const bx = points[b * 2];
    const by = points[b * 2 + 1];
    let far = -1;
    let at = -1;
    for (let i = a + 1; i < b; i += 1) {
      const d = segmentDistance(points[i * 2], points[i * 2 + 1], ax, ay, bx, by);
      if (d > far) {
        far = d;
        at = i;
      }
    }
    if (at !== -1 && far > tolerance) {
      keep[at] = 1;
      todo.push([a, at], [at, b]);
    }
  }
  const out = [];
  for (let i = 0; i < n; i += 1) if (keep[i]) out.push(points[i * 2], points[i * 2 + 1]);
  return out;
}

/**
 * Distance from a point to a line segment.
 * @param {number} px @param {number} py
 * @param {number} ax @param {number} ay @param {number} bx @param {number} by
 * @returns {number}
 */
export function segmentDistance(px, py, ax, ay, bx, by) {
  const dx = bx - ax;
  const dy = by - ay;
  const len = dx * dx + dy * dy;
  const t = len === 0 ? 0 : Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len));
  const cx = ax + t * dx;
  const cy = ay + t * dy;
  return Math.hypot(px - cx, py - cy);
}

/**
 * The box that holds every point of every stroke, with room for the widest
 * stroke and for the handles. Callers work in page units.
 * @param {{ width: number, points: number[] }[]} strokes strokes in page units
 * @returns {{ x: number, y: number, w: number, h: number } | null} null when there is no point
 */
export function bounds(strokes) {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let widest = 0;
  for (const stroke of strokes) {
    const points = stroke.points;
    for (let i = 0; i + 1 < points.length; i += 2) {
      if (points[i] < minX) minX = points[i];
      if (points[i] > maxX) maxX = points[i];
      if (points[i + 1] < minY) minY = points[i + 1];
      if (points[i + 1] > maxY) maxY = points[i + 1];
    }
    if (stroke.width > widest) widest = stroke.width;
  }
  if (!Number.isFinite(minX)) return null;
  const pad = widest / 2 + PAD;
  const x = round1(minX - pad);
  const y = round1(minY - pad);
  return {
    x,
    y,
    w: round1(Math.max(MIN_SIDE, maxX + pad - x)),
    h: round1(Math.max(MIN_SIDE, maxY + pad - y)),
  };
}

/**
 * The same stroke with new points. Everything else the stroke says - the fill
 * a child picked, and any other field the tool puts on a line - comes along,
 * so converting or copying a stroke never quietly changes what it means.
 * @param {{ color: string, width: number, points: number[], fill?: string }} stroke
 * @param {number[]} points
 * @returns {{ color: string, width: number, points: number[], fill?: string }}
 */
export function withPoints(stroke, points) {
  const out = { ...stroke, points };
  // The format drops a default fill; a stroke without one stays without one.
  if (stroke.fill === undefined) delete out.fill;
  return out;
}

/**
 * Page units to the 0 to 1000 space of a drawing's own box.
 * @param {{ color: string, width: number, points: number[] }[]} strokes
 * @param {{ x: number, y: number, w: number, h: number }} box
 * @returns {{ color: string, width: number, points: number[] }[]}
 */
export function toBox(strokes, box) {
  const w = Math.max(1, box.w);
  const h = Math.max(1, box.h);
  return strokes.map((stroke) => withPoints(stroke, stroke.points.map((v, i) => {
    const unit = i % 2 === 0 ? w : h;
    const origin = i % 2 === 0 ? box.x : box.y;
    return Math.max(0, Math.min(1000, round1(((v - origin) * 1000) / unit)));
  })));
}

/**
 * The 0 to 1000 space of a drawing's box back to page units.
 * @param {{ color: string, width: number, points: number[] }[]} strokes
 * @param {{ x: number, y: number, w: number, h: number }} box
 */
export function fromBox(strokes, box) {
  return strokes.map((stroke) => withPoints(stroke, stroke.points.map((v, i) => {
    const unit = i % 2 === 0 ? box.w : box.h;
    const origin = i % 2 === 0 ? box.x : box.y;
    return round1(origin + (v * unit) / 1000);
  })));
}

/**
 * A straight line from the drag start to its end.
 * @param {{ x: number, y: number }} a @param {{ x: number, y: number }} b
 * @returns {number[]}
 */
export function linePoints(a, b) {
  return [a.x, a.y, b.x, b.y];
}

/**
 * A rectangle that goes back to its start, so it is closed and has 5 points.
 * @param {{ x: number, y: number }} a @param {{ x: number, y: number }} b
 * @returns {number[]}
 */
export function rectPoints(a, b) {
  return [a.x, a.y, b.x, a.y, b.x, b.y, a.x, b.y, a.x, a.y];
}

/**
 * A closed ellipse that fits the box between the drag start and its end.
 * @param {{ x: number, y: number }} a @param {{ x: number, y: number }} b
 * @param {number} [segments] straight pieces around the ellipse
 * @returns {number[]}
 */
export function ellipsePoints(a, b, segments = 32) {
  const steps = Math.max(6, Math.round(segments));
  const cx = (a.x + b.x) / 2;
  const cy = (a.y + b.y) / 2;
  const rx = Math.abs(b.x - a.x) / 2;
  const ry = Math.abs(b.y - a.y) / 2;
  const out = [];
  for (let i = 0; i <= steps; i += 1) {
    const angle = (i / steps) * Math.PI * 2;
    out.push(round1(cx + Math.cos(angle) * rx), round1(cy + Math.sin(angle) * ry));
  }
  return out;
}

/**
 * The shortest distance between two line segments (0 when they cross).
 * @param {number} ax @param {number} ay @param {number} bx @param {number} by first segment
 * @param {number} cx @param {number} cy @param {number} dx @param {number} dy second segment
 * @returns {number}
 */
export function segmentsDistance(ax, ay, bx, by, cx, cy, dx, dy) {
  const d1 = cross(cx, cy, dx, dy, ax, ay);
  const d2 = cross(cx, cy, dx, dy, bx, by);
  const d3 = cross(ax, ay, bx, by, cx, cy);
  const d4 = cross(ax, ay, bx, by, dx, dy);
  if (((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))) return 0;
  return Math.min(
    segmentDistance(ax, ay, cx, cy, dx, dy),
    segmentDistance(bx, by, cx, cy, dx, dy),
    segmentDistance(cx, cy, ax, ay, bx, by),
    segmentDistance(dx, dy, ax, ay, bx, by),
  );
}

/** Which side of the line a to b the point p is on (the 2D cross product). */
function cross(ax, ay, bx, by, px, py) {
  return (bx - ax) * (py - ay) - (by - ay) * (px - ax);
}

/**
 * Which strokes a rub of the eraser touches: a stroke is hit when any piece
 * of the eraser's path comes within `radius` plus half the stroke's width of
 * any piece of the stroke. Whole pieces are compared, not only their end
 * points, so a quick rub that jumps across a thin line still catches it.
 * @param {{ width: number, points: number[] }[]} strokes strokes in page units
 * @param {number[]} eraserPoints the eraser's path, page units
 * @param {number} radius eraser radius in page units
 * @returns {number[]} stroke indexes, lowest first
 */
export function strokesHit(strokes, eraserPoints, radius) {
  const hits = [];
  if (eraserPoints.length < 2) return hits;
  // A single click is a path of one point: compare it as a zero-length piece.
  const path = eraserPoints.length >= 4 ? eraserPoints : [eraserPoints[0], eraserPoints[1], eraserPoints[0], eraserPoints[1]];
  for (let s = 0; s < strokes.length; s += 1) {
    const stroke = strokes[s];
    const reach = radius + stroke.width / 2;
    const points = stroke.points.length === 2 ? [stroke.points[0], stroke.points[1], stroke.points[0], stroke.points[1]] : stroke.points;
    outer: for (let e = 0; e + 3 < path.length; e += 2) {
      for (let i = 0; i + 3 < points.length; i += 2) {
        const d = segmentsDistance(path[e], path[e + 1], path[e + 2], path[e + 3], points[i], points[i + 1], points[i + 2], points[i + 3]);
        if (d <= reach) {
          hits.push(s);
          break outer;
        }
      }
    }
  }
  return hits;
}

/** The smallest box a drawing may have, in page units. */
export const MIN_BOX_SIDE = MIN_SIDE;
