/**
 * Bubble shapes: pure path geometry for speech, thought and shout bubbles.
 *
 * No DOM and no Fabric.js in this file, so it can be unit tested in Node.
 * A shape is drawn inside the box (0, 0)-(w, h) in page units; the tail may
 * point outside the box. `bubblePath` returns SVG path data, which is what
 * `fabric.Path` takes.
 *
 * @typedef {{ x: number, y: number }} Point
 */

/** Round to 2 decimals and never return -0, so paths stay short and clean. */
function n(value) {
  const r = Math.round(value * 100) / 100;
  return Object.is(r, -0) ? 0 : r;
}

/** One point as path data ("x y"). @param {Point} p */
function pt(p) {
  return `${n(p.x)} ${n(p.y)}`;
}

/** @param {Point[]} points */
function polygonPath(points) {
  let d = `M ${pt(points[0])}`;
  for (let i = 1; i < points.length; i++) d += ` L ${pt(points[i])}`;
  return `${d} Z`;
}

/**
 * A smooth curve through the points (Catmull-Rom turned into cubic Béziers).
 * The curve is open: it starts at points[0] and ends at the last point.
 * @param {Point[]} points
 */
function curveThrough(points) {
  const last = points.length - 1;
  let d = '';
  for (let i = 0; i < last; i++) {
    const p0 = points[i === 0 ? 0 : i - 1];
    const p1 = points[i];
    const p2 = points[i + 1];
    const p3 = points[i + 2 > last ? last : i + 2];
    const c1 = { x: p1.x + (p2.x - p0.x) / 6, y: p1.y + (p2.y - p0.y) / 6 };
    const c2 = { x: p2.x - (p3.x - p1.x) / 6, y: p2.y - (p3.y - p1.y) / 6 };
    d += ` C ${pt(c1)} ${pt(c2)} ${pt(p2)}`;
  }
  return d;
}

/** @param {number} v @param {number} lo @param {number} hi */
function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

/**
 * How far a bend of 1 pushes the middle of the tail sideways, in page units.
 * The tip itself never moves (see tailBend).
 */
const TAIL_BEND = 40;

/**
 * The sideways push a bend asks a tail to make, or null when the tail must stay
 * straight. The push is along the line perpendicular to the one from the box's
 * middle to the tail tip, so a positive bend always curls round the same way.
 *
 * It is never more than 40% of that line's length: a tail only a few units from
 * the outline would otherwise fold over itself.
 * @param {unknown} bend -1 to 1; 0 (and anything unusable) means "straight"
 * @param {Point} tail the tip, unbent
 * @param {number} w @param {number} h
 * @returns {{ amount: number, ux: number, uy: number } | null} the push in page
 *   units and the unit vector it acts along, or null for a straight tail
 */
function tailBend(bend, tail, w, h) {
  const raw = clamp(Number.isFinite(bend) ? bend : 0, -1, 1);
  if (raw === 0) return null;
  const dx = tail.x - w / 2;
  const dy = tail.y - h / 2;
  const len = Math.hypot(dx, dy);
  if (len < 0.001) return null;
  // A perpendicular to the centre-to-tip line: turning it the same way every
  // time is what makes bend 1 and bend -1 mirror images, whichever side of the
  // box the tail leaves from.
  return { amount: raw * Math.min(TAIL_BEND, len * 0.4), ux: -dy / len, uy: dx / len };
}

/**
 * One side of a tail as a cubic Bézier that bows sideways. Both ends stay
 * exactly where the straight side's ends were, so the tip does not move and the
 * side still meets the bubble's outline; only the curve it draws changes.
 *
 * The push grows toward the tip (a quarter of it at the first control point,
 * all of it at the second), so the side leaves the bubble's edge close to the
 * angle it used to have and curls as it nears the tip - a bent finger rather
 * than a ribbon that doubles back over the outline.
 * @param {Point} from @param {Point} to
 * @param {{ amount: number, ux: number, uy: number }} bend
 * @returns {string} path data, "C ... ... to"
 */
function curvedSide(from, to, bend) {
  const dx = (to.x - from.x) / 3;
  const dy = (to.y - from.y) / 3;
  const pushX = bend.ux * bend.amount;
  const pushY = bend.uy * bend.amount;
  const c1 = { x: from.x + dx + pushX / 4, y: from.y + dy + pushY / 4 };
  const c2 = { x: from.x + dx * 2 + pushX, y: from.y + dy * 2 + pushY };
  return `C ${pt(c1)} ${pt(c2)} ${pt(to)}`;
}

/**
 * A closed polygon whose two sides that meet at `points[tipIndex]` are bowed
 * sideways: that point is an end of both curves, so the tip itself does not
 * move and a bent tail still touches the speaker's mouth.
 * @param {Point[]} points @param {number} tipIndex
 * @param {{ amount: number, ux: number, uy: number }} bend
 * @returns {string} path data
 */
function bentPolygon(points, tipIndex, bend) {
  const n = points.length;
  let d = `M ${pt(points[0])}`;
  for (let i = 0; i < n; i++) {
    const next = (i + 1) % n;
    const meetsTip = i === tipIndex || next === tipIndex;
    d += meetsTip ? ` ${curvedSide(points[i], points[next], bend)}` : ` L ${pt(points[next])}`;
  }
  return `${d} Z`;
}

/**
 * A point along the line from `from` to `to`, bowed sideways by the same bend
 * at its middle. The two ends themselves are never moved.
 * @param {Point} from @param {Point} to @param {number} t 0 at from, 1 at to
 * @param {{ amount: number, ux: number, uy: number } | null} bend
 * @returns {Point}
 */
function bowPoint(from, to, t, bend) {
  const x = from.x + (to.x - from.x) * t;
  const y = from.y + (to.y - from.y) * t;
  if (!bend) return { x, y };
  // A quadratic curve through the middle: 2t(1-t) peaks at 0.5, so the halfway
  // point moves by half the push and the ends by none.
  const sway = 2 * t * (1 - t) * bend.amount;
  return { x: x + bend.ux * sway, y: y + bend.uy * sway };
}

/**
 * A usable tail even for a damaged or brand new object: below the box, a
 * little left of centre, where a speaker's mouth usually is.
 * @param {Point | null | undefined} tail
 * @param {number} w
 * @param {number} h
 * @returns {Point}
 */
export function normalizeTail(tail, w, h) {
  const x = tail && Number.isFinite(tail.x) ? tail.x : w * 0.3;
  const y = tail && Number.isFinite(tail.y) ? tail.y : h * 1.25;
  return { x, y };
}

/**
 * Speech bubble: a smooth rounded outline with a triangular tail joined to it.
 * The tail replaces a short piece of the outline, so a shaped path can be
 * filled in one go.
 * @param {number} w @param {number} h @param {Point} tail
 * @param {{ amount: number, ux: number, uy: number } | null} bend
 */
function speechPath(w, h, tail, bend) {
  const cx = w / 2;
  const cy = h / 2;
  // Keep the outline inside the box, so a 6-unit stroke stays inside too.
  const rx = Math.max(1, w / 2 - 4);
  const ry = Math.max(1, h / 2 - 4);
  // Where the tail leaves the outline, as an ellipse parameter angle.
  const t0 = Math.atan2((tail.y - cy) / ry, (tail.x - cx) / rx);
  const halfBase = 0.16; // half the tail's width on the outline, in radians
  const at = (a) => ({ x: cx + rx * Math.cos(a), y: cy + ry * Math.sin(a) });
  const first = at(t0 + halfBase);
  const last = at(t0 - halfBase);
  // The outline goes the long way round from one side of the tail to the
  // other, so the tail is part of the same closed shape and no slice is lost.
  const steps = 36;
  /** @type {Point[]} */
  const outline = [];
  for (let i = 0; i <= steps; i++) {
    outline.push(at(t0 - halfBase + ((Math.PI * 2 - halfBase * 2) * i) / steps));
  }
  // The tail's two sides: straight, or bowed through their control points so
  // the tail curls while its tip stays on the point the child picked.
  const sides = bend
    ? `${curvedSide(first, tail, bend)} ${curvedSide(tail, last, bend)}`
    : `L ${pt(tail)} L ${pt(last)}`;
  return `M ${pt(first)} ${sides}${curveThrough(outline)} Z`;
}

/**
 * Shout bubble: a jagged star-burst with a sharp tail. The tail takes the
 * place of one outer spike, so it is always sharp and always on the outline.
 * @param {number} w @param {number} h @param {Point} tail
 * @param {{ amount: number, ux: number, uy: number } | null} bend
 */
function shoutPath(w, h, tail, bend) {
  const cx = w / 2;
  const cy = h / 2;
  const rx = Math.max(1, w / 2 - 4);
  const ry = Math.max(1, h / 2 - 4);
  const spikes = 16;
  const inner = 0.66;
  const t0 = Math.atan2((tail.y - cy) / ry, (tail.x - cx) / rx);
  /** @type {Point[]} */
  const points = [{ x: tail.x, y: tail.y }];
  for (let i = 1; i < spikes * 2; i++) {
    const a = t0 + (i * Math.PI) / spikes;
    const k = i % 2 === 0 ? 1 : inner;
    points.push({ x: cx + rx * k * Math.cos(a), y: cy + ry * k * Math.sin(a) });
  }
  return bend ? bentPolygon(points, 0, bend) : polygonPath(points);
}

/**
 * Thought bubble: a cloud of bumpy arcs, plus two or three small circles that
 * shrink from the cloud toward the tail point (each its own subpath). A bend
 * bows the line of circles; the smallest circle stays on the tail point.
 * @param {number} w @param {number} h @param {Point} tail
 * @param {{ amount: number, ux: number, uy: number } | null} bend
 */
function thoughtPath(w, h, tail, bend) {
  const cx = w / 2;
  const cy = h / 2;
  const rx = Math.max(2, w / 2 - 6);
  const ry = Math.max(2, h / 2 - 6);
  const bumps = 9;
  /** @type {Point[]} */
  const edge = [];
  for (let k = 0; k <= bumps; k++) {
    const a = -Math.PI / 2 + (Math.PI * 2 * k) / bumps;
    edge.push({ x: cx + rx * Math.cos(a), y: cy + ry * Math.sin(a) });
  }
  let d = `M ${pt(edge[0])}`;
  for (let k = 0; k < bumps; k++) {
    const a = edge[k];
    const b = edge[k + 1];
    const chord = Math.hypot(b.x - a.x, b.y - a.y);
    const r = Math.max(1, (chord / 2) * 1.15);
    d += ` A ${n(r)} ${n(r)} 0 0 1 ${pt(b)}`;
  }
  d += ' Z';

  // The tail: 3 small circles, shrinking toward the tail point.
  const dir = Math.atan2((tail.y - cy) / ry, (tail.x - cx) / rx);
  const from = { x: cx + rx * Math.cos(dir), y: cy + ry * Math.sin(dir) };
  const biggest = Math.max(10, Math.min(w, h) * 0.06);
  const count = 3;
  for (let i = 1; i <= count; i++) {
    const f = i / count;
    const c = bowPoint(from, tail, f, bend);
    const r = n(biggest * (1 - f * 0.55));
    const l = n(c.x - r);
    const rr = n(c.x + r);
    const y = n(c.y);
    d += ` M ${l} ${y} A ${r} ${r} 0 1 0 ${rr} ${y} A ${r} ${r} 0 1 0 ${l} ${y} Z`;
  }
  return d;
}

/**
 * A repeated, seeded 0..1 generator (mulberry32). The same seed always gives
 * the same spikes, so a scream does not change when the comic is reopened.
 * @param {number} seed
 * @returns {() => number}
 */
function seeded(seed) {
  let a = (Math.floor(Math.abs(Number.isFinite(seed) ? seed : 1)) | 0) >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Scream bubble: a burst of 14 to 18 spikes of uneven length, so it reads as
 * a ragged yell rather than the neat star of a shout bubble.
 * @param {number} w @param {number} h @param {Point} tail @param {number} seed
 * @param {{ amount: number, ux: number, uy: number } | null} bend
 */
function screamPath(w, h, tail, seed, bend) {
  const cx = w / 2;
  const cy = h / 2;
  const rx = Math.max(1, w / 2 - 4);
  const ry = Math.max(1, h / 2 - 4);
  const random = seeded(seed);
  const spikes = 14 + Math.floor(random() * 5); // 14..18
  const t0 = Math.atan2((tail.y - cy) / ry, (tail.x - cx) / rx);
  /** @type {Point[]} */
  const points = [{ x: tail.x, y: tail.y }];
  for (let i = 1; i < spikes * 2; i++) {
    const a = t0 + (i * Math.PI) / spikes;
    // Every tip and every inward dip gets its own reach plus a small sideways
    // wobble; the tail takes the place of one tip, as in a shout.
    const reach = i % 2 === 0 ? 0.82 + random() * 0.3 : 0.52 + random() * 0.16;
    const wobble = (random() - 0.5) * 0.2;
    points.push({
      x: cx + rx * reach * Math.cos(a + wobble),
      y: cy + ry * reach * Math.sin(a + wobble),
    });
  }
  return bend ? bentPolygon(points, 0, bend) : polygonPath(points);
}

/**
 * Robot bubble: a square with 12 unit cut corners and a narrow straight tail
 * that leaves from the side nearest the tail point.
 * @param {number} w @param {number} h @param {Point} tail
 * @param {{ amount: number, ux: number, uy: number } | null} bend
 */
function robotPath(w, h, tail, bend) {
  const cut = Math.min(12, w / 4, h / 4);
  /** @type {Point[]} */
  const outline = [
    { x: cut, y: 0 },
    { x: w - cut, y: 0 },
    { x: w, y: cut },
    { x: w, y: h - cut },
    { x: w - cut, y: h },
    { x: cut, y: h },
    { x: 0, y: h - cut },
    { x: 0, y: cut },
  ];
  // Edges that are not corner cuts: top, right, bottom, left.
  const edges = [
    { at: 0, d: Math.abs(tail.y) },
    { at: 2, d: Math.abs(tail.x - w) },
    { at: 4, d: Math.abs(tail.y - h) },
    { at: 6, d: Math.abs(tail.x) },
  ];
  /** @type {{ at: number, d: number }} */
  const edge = edges.reduce((best, e) => (e.d < best.d ? e : best), edges[0]);
  const from = outline[edge.at];
  const to = outline[(edge.at + 1) % outline.length];
  const len = Math.hypot(to.x - from.x, to.y - from.y) || 1;
  const ux = (to.x - from.x) / len;
  const uy = (to.y - from.y) / len;
  // A narrow base: 10% of the side, never wider than 16 units.
  const half = Math.max(2, Math.min(16, len * 0.1));
  const mx = (from.x + to.x) / 2;
  const my = (from.y + to.y) / 2;
  const neck1 = { x: mx - ux * half, y: my - uy * half };
  const neck2 = { x: mx + ux * half, y: my + uy * half };
  outline.splice(edge.at + 1, 0, neck1, { x: tail.x, y: tail.y }, neck2);
  // neck1 lands at edge.at + 1 and the tip at edge.at + 2.
  return bend ? bentPolygon(outline, edge.at + 2, bend) : polygonPath(outline);
}

/** A plain rectangle: a story box, with no tail at all. */
function narratorPath(w, h) {
  return polygonPath([
    { x: 0, y: 0 },
    { x: w, y: 0 },
    { x: w, y: h },
    { x: 0, y: h },
  ]);
}

/**
 * SVG path data for a bubble of one style, drawn in the box (0, 0)-(w, h).
 *
 * `bend` curls the tail instead of moving it: the two sides of a drawn tail
 * become Bézier curves and the circles of a thought trail are bowed, while the
 * tail's tip stays exactly on the point the caller gave - so a bent bubble
 * still points at the speaker's mouth. A bend of 0 (the default) draws the
 * straight tail and is byte-for-byte the path this function always drew.
 * @param {'speech' | 'thought' | 'shout' | 'whisper' | 'scream' | 'robot' | 'narrator' | string} style
 * @param {number} w
 * @param {number} h
 * @param {Point} tail point the tail points at, relative to the box's top-left; may be outside the box
 * @param {{ seed?: number, bend?: number }} [options] seed picks the scream spikes (default 1); bend curls the tail, -1..1 (default 0)
 * @returns {string} path data starting with "M" and ending with "Z"
 */
export function bubblePath(style, w, h, tail, options) {
  const width = Math.max(1, Number.isFinite(w) ? w : 1);
  const height = Math.max(1, Number.isFinite(h) ? h : 1);
  const opts = options || {};
  const t = normalizeTail(tail, width, height);
  const bend = tailBend(opts.bend === undefined ? 0 : opts.bend, t, width, height);
  if (style === 'narrator') return narratorPath(width, height);
  if (style === 'shout') return shoutPath(width, height, t, bend);
  if (style === 'thought') return thoughtPath(width, height, t, bend);
  if (style === 'scream') return screamPath(width, height, t, opts.seed === undefined ? 1 : opts.seed, bend);
  if (style === 'robot') return robotPath(width, height, t, bend);
  // Whisper shares the speech outline; only its pen changes (bubbleStroke).
  return speechPath(width, height, t, bend);
}

/**
 * Pen settings for a style. Whisper is a speech bubble drawn with a dashed
 * line, so it reads as quiet; every other style uses a solid line.
 * @param {string} style
 * @returns {{ dash: number[] | null }} dash pattern in page units, or null for a solid line
 */
export function bubbleStroke(style) {
  return { dash: style === 'whisper' ? [10, 8] : null };
}

/**
 * A thick band between the centres of two joined bubbles, drawn behind them.
 * @param {{ x: number, y: number, w: number, h: number }} a
 * @param {{ x: number, y: number, w: number, h: number }} b
 * @returns {string} closed path data of a band 30 units wide
 */
export function joinPath(a, b) {
  const box = (o) => ({
    x: (Number.isFinite(o && o.x) ? o.x : 0) + (Number.isFinite(o && o.w) ? o.w : 0) / 2,
    y: (Number.isFinite(o && o.y) ? o.y : 0) + (Number.isFinite(o && o.h) ? o.h : 0) / 2,
  });
  const c1 = box(a);
  const c2 = box(b);
  const dx = c2.x - c1.x;
  const dy = c2.y - c1.y;
  const len = Math.hypot(dx, dy);
  const half = 15;
  const px = len > 0.001 ? (-dy / len) * half : 0;
  const py = len > 0.001 ? (dx / len) * half : half;
  return polygonPath([
    { x: c1.x + px, y: c1.y + py },
    { x: c2.x + px, y: c2.y + py },
    { x: c2.x - px, y: c2.y - py },
    { x: c1.x - px, y: c1.y - py },
  ]);
}

/**
 * How much of the box the text may use for a style. Shout bubbles keep a
 * bigger margin so words stay clear of the spikes.
 * @type {Record<string, [number, number, number, number]>}
 */
const TEXT_BOX = Object.freeze({
  speech: [0.15, 0.16, 0.7, 0.62],
  whisper: [0.15, 0.16, 0.7, 0.62],
  shout: [0.19, 0.21, 0.62, 0.52],
  thought: [0.16, 0.17, 0.68, 0.58],
  scream: [0.22, 0.23, 0.56, 0.48],
  robot: [0.1, 0.1, 0.8, 0.8],
});

/** How far a story box keeps its words from the frame. */
const NARRATOR_INSET = 12;

/**
 * The inner rectangle where text fits, in box coordinates.
 * @param {'speech' | 'thought' | 'shout' | string} style
 * @param {number} w
 * @param {number} h
 * @returns {{ x: number, y: number, width: number, height: number }}
 */
export function textBox(style, w, h) {
  const width = Math.max(1, Number.isFinite(w) ? w : 1);
  const height = Math.max(1, Number.isFinite(h) ? h : 1);
  if (style === 'narrator') {
    // A plain frame: the text keeps 12 units clear of every side.
    const inset = Math.min(NARRATOR_INSET, width / 3, height / 3);
    return {
      x: n(inset),
      y: n(inset),
      width: Math.max(1, n(width - inset * 2)),
      height: Math.max(1, n(height - inset * 2)),
    };
  }
  const fractions = TEXT_BOX[style] || TEXT_BOX.speech;
  return {
    x: n(clamp(width * fractions[0], 0, width - 1)),
    y: n(clamp(height * fractions[1], 0, height - 1)),
    width: Math.max(1, n(width * fractions[2])),
    height: Math.max(1, n(height * fractions[3])),
  };
}

/** The smallest size a bubble's words are drawn at when they shrink to fit. */
export const BUBBLE_MIN_FONT = 14;
/** The largest size a bubble's words may shrink up to. */
export const BUBBLE_MAX_FONT = 90;
/** Height of a line as a multiple of the font size (Fabric's Textbox default). */
export const BUBBLE_LINE_HEIGHT = 1.16;

/**
 * The box and the font limits a bubble's words are fitted to. The renderer and
 * the overflow check both use this, so the words that are measured are the
 * words that are drawn.
 * @param {'speech' | 'thought' | 'shout' | string} style
 * @param {number} w
 * @param {number} h
 * @returns {{ x: number, y: number, width: number, height: number, min: number, max: number, lineHeight: number }}
 */
export function bubbleTextRule(style, w, h) {
  return {
    ...textBox(style, w, h),
    min: BUBBLE_MIN_FONT,
    max: BUBBLE_MAX_FONT,
    lineHeight: BUBBLE_LINE_HEIGHT,
  };
}
