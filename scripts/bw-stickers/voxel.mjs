/**
 * Shared drawing contract for the block-world sticker pack. One iso cube with
 * three flat shades, seeded 8x8 texture squares and the approved 4 px outline.
 * Everything is plain string output, so the art is deterministic and needs no
 * canvas, browser or npm package.
 */

/** The one dark colour every sticker in the pack is drawn with. */
export const OUTLINE = '#2a2430';

const clamp = (n) => Math.max(0, Math.min(255, Math.round(n)));

/**
 * @param {string} hex "#rrggbb"
 * @returns {[number, number, number]}
 */
function rgb(hex) {
  const text = String(hex).replace('#', '');
  if (!/^[0-9a-fA-F]{6}$/.test(text)) throw new Error(`Bad colour: ${hex}`);
  return [0, 2, 4].map((i) => parseInt(text.slice(i, i + 2), 16));
}

/** @param {number[]} c @returns {string} */
const toHex = (c) => `#${c.map((n) => clamp(n).toString(16).padStart(2, '0')).join('')}`;

/**
 * The three faces of one block, from its base colour.
 * @param {string} value "#rrggbb"
 * @returns {{top: string, front: string, side: string}}
 */
export function shade(value) {
  const [r, g, b] = rgb(value);
  const up = (n) => n + (255 - n) * 0.22;
  const down = (n) => n * (1 - 0.25);
  return { top: toHex([up(r), up(g), up(b)]), front: value, side: toHex([down(r), down(g), down(b)]) };
}

/**
 * A whole sticker file.
 * @param {number} w @param {number} h @param {string} body
 * @returns {string}
 */
export function svgDoc(w, h, body) {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}">${body}</svg>`;
}

/** Tiny deterministic random numbers: same seed, same art. @param {number|string} seed */
function makeRandom(seed) {
  let a = typeof seed === 'number' ? seed >>> 0 : [...String(seed)].reduce((n, ch) => (n * 31 + ch.charCodeAt(0)) >>> 0, 7);
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** One 8x8 square, only when it stays inside the face it decorates. */
const square = (x, y, fill) => `<rect x="${x}" y="${y}" width="8" height="8" fill="${fill}"/>`;

/**
 * Seeded 8x8 texture squares on the three faces of the cube.
 * @param {number} x @param {number} y @param {number} size @param {number} d
 * @param {{top: string, front: string, side: string}} c @param {number|string} seed
 */
function texture(x, y, size, d, c, seed) {
  const rnd = makeRandom(seed);
  const pick = (a, b) => (rnd() < 0.5 ? a : b);
  const out = [];
  const span = size - 24;
  const grid = Math.max(1, Math.floor(span / 8));
  for (let i = 0; i < 6; i += 1) {
    out.push(square(x + 8 + Math.floor(rnd() * grid) * 8, y + 8 + Math.floor(rnd() * grid) * 8, pick(c.top, c.side)));
  }
  for (let i = 0; i < 2; i += 1) {
    const vy = 8 + Math.floor(rnd() * Math.max(1, d - 10));
    out.push(square(x + vy + 4 + Math.floor(rnd() * Math.max(1, grid - 1)) * 8, y - vy, pick(c.top, c.front)));
  }
  for (let i = 0; i < 2; i += 1) {
    const off = Math.floor(rnd() * Math.max(1, d - 8));
    out.push(square(x + size + off, y - off + 10 + Math.floor(rnd() * Math.max(1, grid - 1)) * 8, pick(c.side, c.top)));
  }
  return out.join('');
}

/**
 * One iso cube: a light top face, the front face and a darker side face.
 * @param {number} x left edge of the front face
 * @param {number} y top edge of the front face
 * @param {number} size side length of the front face
 * @param {{top: string, front: string, side: string}} colours
 * @param {{texture?: boolean, seed?: number|string}} [opts]
 * @returns {string} SVG markup
 */
export function isoCube(x, y, size, colours, opts = {}) {
  const c = colours;
  const d = Math.max(6, Math.round(size * 0.22));
  const face = [
    `<path d="M${x} ${y} h${size} v${size} h${-size} Z" fill="${c.front}"/>`,
    `<path d="M${x} ${y} l${d} ${-d} h${size} l${-d} ${d} Z" fill="${c.top}"/>`,
    `<path d="M${x + size} ${y} l${d} ${-d} v${size} l${-d} ${d} Z" fill="${c.side}"/>`,
  ];
  if (opts.texture) face.push(texture(x, y, size, d, c, opts.seed === undefined ? 1 : opts.seed));
  face.push(
    `<path d="M${x} ${y} l${d} ${-d} h${size} v${size} l${-d} ${d} h${-size} Z M${x} ${y} h${size} v${size} M${x + size} ${y} l${d} ${-d}" fill="none" stroke="${OUTLINE}" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/>`,
  );
  return face.join('');
}
