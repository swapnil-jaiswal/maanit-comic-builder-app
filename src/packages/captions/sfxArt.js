/**
 * Sound-word art: the shape drawn behind a sound word, the 12 ready-made
 * words, and the gradient options for the letters.
 *
 * Pure geometry and plain data, no DOM and no Fabric.js, so it runs in Node
 * tests and in the reader alike. A shape is drawn inside the box
 * (0, 0)-(w, h) in page units and returns SVG path data, which is what
 * `fabric.Path` takes. Shape points are seeded, so one object always draws
 * the same way (a re-render never makes the noise jump).
 *
 * @typedef {{ x: number, y: number }} Point
 * @typedef {{ text: string, art: string, fill: string, fill2: string, stroke: string, sound: string }} SoundWord
 */

/**
 * The sound effects the comic can play. This mirrors the format's enum
 * (docs/FORMAT.md, sfx.sound) so this piece stands alone; when the format
 * module gains `SOUND_IDS`, this list should be imported from there instead.
 * @type {readonly string[]}
 */
export const SOUND_IDS = Object.freeze([
  'boom',
  'zap',
  'crash',
  'pow',
  'whoosh',
  'splat',
  'ding',
  'boing',
  'zoom',
  'pop',
]);

/**
 * Every art shape a sound word may use. 'plain' draws nothing.
 * @type {readonly string[]}
 */
export const ART_KINDS = Object.freeze(['plain', 'burst', 'zap', 'crash', 'splat', 'cloud']);

/** Round to 2 decimals and never return -0, so paths stay short and clean. */
function n(value) {
  const r = Math.round(value * 100) / 100;
  return Object.is(r, -0) ? 0 : r;
}

/** @param {number} v @param {number} lo @param {number} hi */
function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

/** One point as path data ("x y"). @param {Point} p */
function pt(p) {
  return `${n(p.x)} ${n(p.y)}`;
}

/**
 * Keep a shape point inside the box: a damaged or very odd box size must
 * still give a path the object can hold (FORMAT.md, 2a).
 * @param {Point} p @param {number} w @param {number} h
 * @returns {Point}
 */
function inside(p, w, h) {
  return { x: clamp(p.x, 0, w), y: clamp(p.y, 0, h) };
}

/** @param {Point[]} points */
function polygonPath(points) {
  let d = `M ${pt(points[0])}`;
  for (let i = 1; i < points.length; i++) d += ` L ${pt(points[i])}`;
  return `${d} Z`;
}

/**
 * A smooth closed curve through the points (Catmull-Rom turned into cubic
 * Béziers), returning to the first point and closing the path.
 * @param {Point[]} points
 */
function blobPath(points) {
  const count = points.length;
  let d = `M ${pt(points[0])}`;
  for (let i = 0; i < count; i++) {
    const p0 = points[i === 0 ? count - 1 : i - 1];
    const p1 = points[i];
    const p2 = points[(i + 1) % count];
    const p3 = points[(i + 2) % count];
    const c1 = { x: p1.x + (p2.x - p0.x) / 6, y: p1.y + (p2.y - p0.y) / 6 };
    const c2 = { x: p2.x - (p3.x - p1.x) / 6, y: p2.y - (p3.y - p1.y) / 6 };
    d += ` C ${pt(c1)} ${pt(c2)} ${pt(p2)}`;
  }
  return `${d} Z`;
}

/** A full circle as two arcs, as one closed subpath. @param {Point} c @param {number} r */
function circlePath(c, r) {
  const l = n(c.x - r);
  const rr = n(c.x + r);
  const y = n(c.y);
  const rad = n(r);
  return `M ${l} ${y} A ${rad} ${rad} 0 1 0 ${rr} ${y} A ${rad} ${rad} 0 1 0 ${l} ${y} Z`;
}

/**
 * A small seeded pseudo-random generator: same seed, same numbers, always
 * (no Math.random, so a page always draws the same noise).
 * @param {string | number} seed
 * @returns {() => number} a number in [0, 1)
 */
function seededRandom(seed) {
  const text = String(seed === undefined || seed === null ? '' : seed);
  let h = 2166136261 >>> 0;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  let a = (h ^ 0x9e3779b9) >>> 0;
  return function next() {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * A 12-point star, one spike per point, wavering a little so it looks drawn
 * by hand rather than printed.
 * @param {number} w @param {number} h @param {() => number} rand
 */
function burstPath(w, h, rand) {
  const cx = w / 2;
  const cy = h / 2;
  const rx = w / 2;
  const ry = h / 2;
  const spikes = 12;
  /** @type {Point[]} */
  const points = [];
  for (let i = 0; i < spikes * 2; i++) {
    const a = (Math.PI * i) / spikes - Math.PI / 2;
    const outer = i % 2 === 0;
    // A small inset keeps the shape's outline (a few units of stroke) inside
    // the box too, like the bubble shapes do.
    const k = (outer ? 0.96 : 0.5) * (0.95 + rand() * 0.05);
    const p = { x: cx + rx * k * Math.cos(a), y: cy + ry * k * Math.sin(a) };
    points.push(inside(p, w, h));
  }
  return polygonPath(points);
}

/**
 * A lightning bolt: a six-corner flash with a thin waist, the usual comic
 * flash, kept at its own proportions and centred in the box.
 * @param {number} w @param {number} h @param {() => number} rand
 */
function zapPath(w, h, rand) {
  const shape = [
    [0.62, 0.02],
    [0.18, 0.58],
    [0.44, 0.58],
    [0.34, 0.98],
    [0.82, 0.38],
    [0.54, 0.38],
  ];
  // The shape is a little taller than wide; fit it without stretching, so a
  // flash in a long box still looks like a flash.
  const bw = Math.min(w, h * 0.9);
  const bh = Math.min(h, bw / 0.9);
  const left = (w - bw) / 2;
  const top = (h - bh) / 2;
  const wobble = 0.02;
  const points = shape.map(([fx, fy]) => {
    const p = {
      x: left + (fx + (rand() - 0.5) * wobble) * bw,
      y: top + (fy + (rand() - 0.5) * wobble) * bh,
    };
    return inside(p, w, h);
  });
  return polygonPath(points);
}

/**
 * A bang: 5 to 7 jagged shards flying outward from the middle.
 * @param {number} w @param {number} h @param {() => number} rand
 */
function crashPath(w, h, rand) {
  const cx = w / 2;
  const cy = h / 2;
  const rx = w / 2;
  const ry = h / 2;
  const size = Math.max(2, Math.min(w, h) * 0.07);
  const count = 5 + Math.floor(rand() * 3);
  let d = '';
  for (let i = 0; i < count; i++) {
    const a = (Math.PI * 2 * i) / count + (rand() - 0.5) * 0.5 - Math.PI / 2;
    const reach = 0.42 + rand() * 0.14;
    const c = { x: cx + rx * reach * Math.cos(a), y: cy + ry * reach * Math.sin(a) };
    // Each shard is a three-corner splinter, turned to face outward.
    const corners = 3;
    /** @type {Point[]} */
    const points = [];
    for (let k = 0; k < corners; k++) {
      const ka = a + Math.PI / 2 + (Math.PI * 2 * k) / corners + (rand() - 0.5) * 0.4;
      const kr = size * (k === 0 ? 1.6 : 0.7 + rand() * 0.6);
      points.push(inside({ x: c.x + kr * Math.cos(ka), y: c.y + kr * Math.sin(ka) }, w, h));
    }
    d += polygonPath(points);
  }
  return d;
}

/**
 * A splat: a lumpy puddle of paint with 6 to 9 drops thrown off it.
 * @param {number} w @param {number} h @param {() => number} rand
 */
function splatPath(w, h, rand) {
  const cx = w / 2;
  const cy = h / 2;
  const rx = w / 2;
  const ry = h / 2;
  const lumps = 11;
  /** @type {Point[]} */
  const body = [];
  for (let i = 0; i < lumps; i++) {
    const a = (Math.PI * 2 * i) / lumps - Math.PI / 2;
    const k = 0.58 + rand() * 0.1;
    body.push(inside({ x: cx + rx * k * Math.cos(a), y: cy + ry * k * Math.sin(a) }, w, h));
  }
  let d = blobPath(body);
  const drops = 6 + Math.floor(rand() * 4);
  const dropSize = Math.max(1.5, Math.min(w, h) * 0.045);
  for (let i = 0; i < drops; i++) {
    const a = (Math.PI * 2 * i) / drops + (rand() - 0.5) * 0.6;
    const reach = 0.78 + rand() * 0.08;
    const c = inside({ x: cx + rx * reach * Math.cos(a), y: cy + ry * reach * Math.sin(a) }, w, h);
    const r = dropSize * (0.5 + rand() * 0.5) * (0.7 + (Math.min(w, h) / Math.max(w, h)) * 0.3);
    d += circlePath(c, Math.max(1, Math.min(r, Math.min(w, h) * 0.05)));
  }
  return d;
}

/**
 * A puff: a soft cloud of bumps, wider than tall, with no sharp corner.
 * @param {number} w @param {number} h @param {() => number} rand
 */
function cloudPath(w, h, rand) {
  const cx = w / 2;
  const cy = h / 2;
  const rx = w / 2;
  const ry = h / 2;
  const bumps = 10;
  /** @type {Point[]} */
  const edge = [];
  for (let i = 0; i < bumps; i++) {
    const a = (Math.PI * 2 * i) / bumps - Math.PI / 2;
    // Bigger bumps on top, flatter underneath: a puff sitting on a line.
    const swell = 0.86 + rand() * 0.06 + (Math.sin(a) < 0 ? 0.04 : 0);
    edge.push(inside({ x: cx + rx * swell * Math.cos(a), y: cy + ry * swell * Math.sin(a) }, w, h));
  }
  return blobPath(edge);
}

/**
 * SVG path data for the shape behind a sound word, drawn in the box
 * (0, 0)-(w, h). An unknown or plain art draws nothing.
 * @param {'plain' | 'burst' | 'zap' | 'crash' | 'splat' | 'cloud' | string} art
 * @param {number} w
 * @param {number} h
 * @param {string | number} [seed] keeps a shape the same on every render
 * @returns {string} path data starting with "M" and ending with "Z", or ""
 */
export function artPath(art, w, h, seed) {
  const width = Math.max(1, Number.isFinite(w) ? w : 1);
  const height = Math.max(1, Number.isFinite(h) ? h : 1);
  const rand = seededRandom(seed);
  if (art === 'burst') return burstPath(width, height, rand);
  if (art === 'zap') return zapPath(width, height, rand);
  if (art === 'crash') return crashPath(width, height, rand);
  if (art === 'splat') return splatPath(width, height, rand);
  if (art === 'cloud') return cloudPath(width, height, rand);
  return '';
}

/**
 * The 12 ready-made words: one tap gives a word, a shape and colours that
 * suit it, plus the sound that goes with it.
 * @type {readonly SoundWord[]}
 */
export const SOUND_WORDS = Object.freeze(
  [
    { text: 'BOOM!', art: 'burst', fill: '#ffd23f', fill2: '#ff8a1e', stroke: '#1a1a1a', sound: 'boom' },
    { text: 'ZAP!', art: 'zap', fill: '#ffef4a', fill2: '#ffb300', stroke: '#1a1a1a', sound: 'zap' },
    { text: 'CRASH!', art: 'crash', fill: '#ff6b4a', fill2: '#d02020', stroke: '#1a1a1a', sound: 'crash' },
    { text: 'POW!', art: 'burst', fill: '#ff4d6d', fill2: '#ffd23f', stroke: '#1a1a1a', sound: 'pow' },
    { text: 'WHOOSH', art: 'cloud', fill: '#e9f6ff', fill2: '#8fd3ff', stroke: '#1f4e79', sound: 'whoosh' },
    { text: 'SPLAT!', art: 'splat', fill: '#7ee081', fill2: '#2f9e44', stroke: '#123d1c', sound: 'splat' },
    { text: 'DING!', art: 'burst', fill: '#fff3b0', fill2: '#ffd23f', stroke: '#7a5a00', sound: 'ding' },
    { text: 'BOING!', art: 'splat', fill: '#c792ff', fill2: '#7b2ff7', stroke: '#2b0a5a', sound: 'boing' },
    { text: 'ZOOM!', art: 'zap', fill: '#9be7ff', fill2: '#4a90ff', stroke: '#0b2a5a', sound: 'zoom' },
    { text: 'POP!', art: 'burst', fill: '#ffb3e6', fill2: '#ff4fb0', stroke: '#5a0b34', sound: 'pop' },
    { text: 'BONK!', art: 'burst', fill: '#ffd8a8', fill2: '#ff922b', stroke: '#5a2b00', sound: 'boing' },
    { text: 'KABOOM!', art: 'burst', fill: '#ffe066', fill2: '#ff3300', stroke: '#1a1a1a', sound: 'boom' },
  ].map((word) => Object.freeze(word)),
);

/**
 * Fabric gradient options for the letters: `fill` at the top, `fill2` at the
 * bottom. Feed it straight to `new fabric.Gradient(...)`.
 * @param {string} fill top colour, "#rrggbb"
 * @param {string} fill2 bottom colour, "#rrggbb"
 * @param {number} h height of the letters in page units
 * @returns {{ type: 'linear', coords: { x1: number, y1: number, x2: number, y2: number }, colorStops: { offset: number, color: string }[] }}
 */
export function gradientFor(fill, fill2, h) {
  const height = Number.isFinite(h) && h > 0 ? h : 1;
  return {
    type: 'linear',
    coords: { x1: 0, y1: 0, x2: 0, y2: n(height) },
    colorStops: [
      { offset: 0, color: fill },
      { offset: 1, color: fill2 },
    ],
  };
}
