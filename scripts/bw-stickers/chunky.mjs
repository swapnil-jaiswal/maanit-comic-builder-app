/**
 * The block stickers' shared look, drawn from plain numbers.
 *
 * Chunky and kid-friendly, but our own: rounded-corner shapes, a soft even
 * outline, a bevel on top of every block and big round eyes on the critters.
 * There are no iso cubes, no 8 px texture grid and no three-face "block" here,
 * because that silhouette is the one another game's art is known for.
 *
 * Every function returns a plain SVG string, so the same numbers give the same
 * bytes and no browser or npm package is needed.
 */

/** The one ink colour every sticker is drawn with: dark plum, not black. */
export const OUTLINE = '#2a2430';

/** The soft outline: thick enough to read at sticker size, with round joins. */
export const INK = 5;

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
 * Three shades of one colour: a pale top for the bevel, the colour itself and
 * a deeper edge for the underside.
 * @param {string} value "#rrggbb"
 * @returns {{light: string, base: string, dark: string}}
 */
export function shade(value) {
  const [r, g, b] = rgb(value);
  const up = (n) => n + (255 - n) * 0.3;
  const down = (n) => n * 0.76;
  return { light: toHex([up(r), up(g), up(b)]), base: value, dark: toHex([down(r), down(g), down(b)]) };
}

/**
 * A whole sticker file.
 * @param {number} w @param {number} h @param {string} body
 * @returns {string}
 */
export function svgDoc(w, h, body) {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}">${body}</svg>`;
}

const num = (n) => Math.round(n * 10) / 10;

/**
 * The path of a rounded rectangle: four corners, no diagonal cuts.
 * @param {number} x @param {number} y @param {number} w @param {number} h @param {number} r
 * @returns {string}
 */
export function rrPath(x, y, w, h, r = 14) {
  const k = Math.min(r, w / 2, h / 2);
  return `M${num(x + k)} ${num(y)}H${num(x + w - k)}A${k} ${k} 0 0 1 ${num(x + w)} ${num(y + k)}`
    + `V${num(y + h - k)}A${k} ${k} 0 0 1 ${num(x + w - k)} ${num(y + h)}`
    + `H${num(x + k)}A${k} ${k} 0 0 1 ${num(x)} ${num(y + h - k)}`
    + `V${num(y + k)}A${k} ${k} 0 0 1 ${num(x + k)} ${num(y)}Z`;
}

/**
 * One filled shape with the pack's outline.
 * @param {string} d path
 * @param {string} fill
 * @param {number} [width] outline width, 0 for no outline
 * @returns {string}
 */
export function shape(d, fill, width = INK) {
  if (!width) return `<path d="${d}" fill="${fill}"/>`;
  return `<path d="${d}" fill="${fill}" stroke="${OUTLINE}" stroke-width="${width}" stroke-linejoin="round"/>`;
}

/**
 * A rounded block: the fill, a pale bevel along its top and a deeper foot.
 * @param {number} x @param {number} y @param {number} w @param {number} h
 * @param {string} fill
 * @param {{r?: number, bevel?: boolean, width?: number}} [opts]
 * @returns {string}
 */
export function plate(x, y, w, h, fill, opts = {}) {
  const r = opts.r === undefined ? 16 : opts.r;
  const width = opts.width === undefined ? INK : opts.width;
  const c = shade(fill);
  const out = [shape(rrPath(x, y, w, h, r), fill, width)];
  if (opts.bevel !== false) {
    const b = Math.max(6, Math.round(h * 0.3));
    out.push(shape(rrPath(x + 8, y + 8, w - 16, b, Math.max(4, r - 6)), c.light, 0));
    out.push(shape(rrPath(x + 8, y + h - 13, w - 16, 6, 3), c.dark, 0));
  }
  return out.join('');
}

/**
 * A round shape: eyes, gem faces, wheels and pom-poms.
 * @param {number} cx @param {number} cy @param {number} r
 * @param {string} fill
 * @param {number} [width]
 * @returns {string}
 */
export function disc(cx, cy, r, fill, width = INK) {
  return `<circle cx="${num(cx)}" cy="${num(cy)}" r="${num(r)}" fill="${fill}"`
    + (width ? ` stroke="${OUTLINE}" stroke-width="${width}"` : '') + '/>';
}

/**
 * A soft oval: pebbles, scoops, bodies.
 * @param {number} cx @param {number} cy @param {number} rx @param {number} ry
 * @param {string} fill @param {number} [width]
 * @returns {string}
 */
export function oval(cx, cy, rx, ry, fill, width = INK) {
  return `<ellipse cx="${num(cx)}" cy="${num(cy)}" rx="${num(rx)}" ry="${num(ry)}" fill="${fill}"`
    + (width ? ` stroke="${OUTLINE}" stroke-width="${width}"` : '') + '/>';
}

/**
 * A closed polygon.
 * @param {number[][]} points @param {string} fill @param {number} [width]
 * @returns {string}
 */
export function polygon(points, fill, width = INK) {
  return shape(`M${points.map(([x, y]) => `${num(x)} ${num(y)}`).join('L')}Z`, fill, width);
}

/**
 * A plain line in the pack's ink, with rounded ends.
 * @param {string} d @param {number} [width] @param {string} [colour]
 * @returns {string}
 */
export function line(d, width = INK, colour = OUTLINE) {
  return `<path d="${d}" fill="none" stroke="${colour}" stroke-width="${width}" stroke-linecap="round"/>`;
}

/**
 * An n-point star with a rounded look.
 * @param {number} cx @param {number} cy @param {number} outer @param {number} inner
 * @param {number} points @param {string} fill @param {number} [width]
 * @returns {string}
 */
export function star(cx, cy, outer, inner, points, fill, width = INK) {
  const pts = [];
  for (let i = 0; i < points * 2; i += 1) {
    const a = (Math.PI / points) * i - Math.PI / 2;
    const r = i % 2 ? inner : outer;
    pts.push([cx + Math.cos(a) * r, cy + Math.sin(a) * r]);
  }
  return polygon(pts, fill, width);
}

/**
 * A chunky heart: two round shoulders and a point.
 * @param {number} cx @param {number} cy @param {number} size @param {string} fill
 * @param {number} [width]
 * @returns {string}
 */
export function heart(cx, cy, size, fill, width = INK) {
  const s = size / 2;
  const d = `M${num(cx)} ${num(cy + s)}C${num(cx - s * 1.6)} ${num(cy - s * 0.15)} ${num(cx - s * 0.95)} ${num(cy - s * 1.35)} ${num(cx)} ${num(cy - s * 0.55)}`
    + `C${num(cx + s * 0.95)} ${num(cy - s * 1.35)} ${num(cx + s * 1.6)} ${num(cy - s * 0.15)} ${num(cx)} ${num(cy + s)}Z`;
  return shape(d, fill, width);
}

/** A four-point twinkle that makes a plain shape look like treasure. */
export function twinkle(cx, cy, r, fill = '#fff6e2') {
  const a = num(r * 0.28);
  return `<path d="M${num(cx)} ${num(cy - r)}L${num(cx + a)} ${num(cy - a)}L${num(cx + r)} ${num(cy)}L${num(cx + a)} ${num(cy + a)}`
    + `L${num(cx)} ${num(cy + r)}L${num(cx - a)} ${num(cy + a)}L${num(cx - r)} ${num(cy)}L${num(cx - a)} ${num(cy - a)}Z" fill="${fill}"/>`;
}

/**
 * A friendly pair of big round eyes, mirrored about a centre line.
 * @param {number} mid centre x
 * @param {number} cy centre y of the eyes
 * @param {number} r eye radius
 * @param {number} gap clear space between the two eyes
 * @param {string} [pupil]
 * @returns {string}
 */
export function eyes(mid, cy, r, gap, pupil = '#2b2333') {
  const dx = gap / 2 + r;
  const p = Math.max(4, Math.round(r * 0.52));
  const out = [];
  for (const side of [-1, 1]) {
    const x = mid + side * dx;
    out.push(disc(x, cy, r, '#fffaf0'));
    out.push(disc(x + side * r * 0.1, cy + r * 0.12, p, pupil, 0));
    out.push(disc(x - r * 0.3, cy - r * 0.33, r * 0.22, '#ffffff', 0));
  }
  return out.join('');
}

/**
 * Blocky little legs: square-topped posts with rounded feet.
 * @param {number} mid @param {number} y @param {number} w @param {number} h
 * @param {number} spread distance from the centre line to each leg's inner edge
 * @param {string} fill
 * @returns {string}
 */
export function legs(mid, y, w, h, spread, fill) {
  return plate(mid - spread - w, y, w, h, fill, { r: 6, bevel: false })
    + plate(mid + spread, y, w, h, fill, { r: 6, bevel: false });
}
