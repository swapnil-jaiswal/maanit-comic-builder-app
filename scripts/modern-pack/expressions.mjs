/**
 * Writes the sad / angry / surprised face parts of the "modern" pack.
 *
 * The happy faces are the base items (eyes-round, eyes-almond, eyebrows-soft,
 * mouth-thin, mouth-full) and are copied from the approved sample by piece 1.
 * Here every variant keeps the base position and size, and only the shape
 * changes. Each file is one part in the shared 300 x 900 frame, drawn only with
 * M / L / Q / Z and absolute coordinates so the pack tests can read it.
 *
 * Colours: #ff00ff = the part's own colour (hair for eyebrows), #00ffff = skin
 * showing (the lip fill of the full lips). Everything else is the flat palette
 * of the sample: #2a2430 outline, #ffffff eye white / teeth, #7a2d36 mouth,
 * #e36f7c lower lip.
 *
 * Run: node scripts/modern-pack/expressions.mjs
 */
/* global console, URL, Buffer */

import { writeFileSync, mkdirSync } from 'node:fs';

const OUT = new URL('../../public/packs/modern-basic/', import.meta.url);
const OUTLINE = '#2a2430';
const WHITE = '#ffffff';
const MOUTH = '#7a2d36';
const LIP = '#e36f7c';
const HAIR_KEY = '#ff00ff';
const SKIN_KEY = '#00ffff';

const STROKED = `stroke="${OUTLINE}" stroke-width="4" stroke-linejoin="round" stroke-linecap="round"`;

/**
 * @param {string} d path data (M/L/Q/Z, absolute)
 * @param {string} fill fill colour
 * @param {boolean} [outline] add the 4 px ink outline
 * @returns {string} a <path> element
 */
const shape = (d, fill, outline = true) =>
  `<path d="${d}" fill="${fill}"${outline ? ` ${STROKED}` : ''}/>`;

/**
 * @param {number} cx centre x
 * @param {number} cy centre y
 * @param {number} rx radius x
 * @param {number} ry radius y
 * @param {string} fill fill colour
 * @param {boolean} [outline] add the 4 px ink outline
 * @returns {string} an <ellipse> element
 */
const ellipse = (cx, cy, rx, ry, fill, outline = true) =>
  `<ellipse cx="${cx}" cy="${cy}" rx="${rx}" ry="${ry}" fill="${fill}"${outline ? ` ${STROKED}` : ''}/>`;

/**
 * @param {number} cx centre x
 * @param {number} cy centre y
 * @param {number} r radius
 * @param {string} fill fill colour
 * @returns {string} a <circle> element without outline
 */
const dot = (cx, cy, r, fill) => `<circle cx="${cx}" cy="${cy}" r="${r}" fill="${fill}"/>`;

/**
 * @param {string} d path data
 * @param {number} [width] stroke width
 * @returns {string} an outlined line / arc
 */
const line = (d, width = 4) =>
  `<path d="${d}" fill="none" stroke="${OUTLINE}" stroke-width="${width}" stroke-linejoin="round" stroke-linecap="round"/>`;

/** Look down a little: dark pupil with a small white glint. */
const pupil = (cx, cy, r, gx, gy) => dot(cx, cy, r, OUTLINE) + dot(gx, gy, 1.5, WHITE);

/**
 * The 15 parts. Key = id, value = the body of the SVG (one or two parts drawn
 * in the same 300 x 900 frame as the base item).
 * @type {Record<string, string>}
 */
const PARTS = {
  // ---- round eyes (base: two ellipses at x 122 / 178, y 262) --------------
  'eyes-round-sad':
    ellipse(122, 264, 12, 12, WHITE) +
    line('M110 256 Q122 262 134 256') + // lowered lid
    pupil(123, 269, 4.5, 125, 266) +
    ellipse(178, 264, 12, 12, WHITE) +
    line('M190 256 Q178 262 166 256') +
    pupil(177, 269, 4.5, 179, 266),

  'eyes-round-angry':
    shape('M110 253 L134 253 Q136 263 133 270 Q122 276 111 270 Q108 263 110 253 Z', WHITE) + // flat lid
    pupil(123, 265, 5, 125, 263) +
    shape('M190 253 L166 253 Q164 263 167 270 Q178 276 189 270 Q192 263 190 253 Z', WHITE) +
    pupil(177, 265, 5, 179, 263),

  'eyes-round-surprised':
    ellipse(122, 262, 14, 16, WHITE) + pupil(123, 264, 4, 125, 261) +
    ellipse(178, 262, 14, 16, WHITE) + pupil(179, 264, 4, 181, 261),

  // ---- almond eyes (base: lens shape x 106..138 / 162..194) --------------
  'eyes-almond-sad':
    shape('M106 263 Q122 252 138 261 Q122 274 106 263 Z', WHITE) +
    line('M109 260 Q122 264 137 260') +
    pupil(123, 269, 4.5, 125, 267) +
    shape('M194 263 Q178 252 162 261 Q178 274 194 263 Z', WHITE) +
    line('M191 260 Q178 264 163 260') +
    pupil(177, 269, 4.5, 179, 267),

  'eyes-almond-angry':
    shape('M106 260 L138 258 Q138 264 135 268 Q122 276 106 265 Z', WHITE) + // flat lid
    pupil(123, 265, 5, 125, 263) +
    shape('M194 260 L162 258 Q162 264 165 268 Q178 276 194 265 Z', WHITE) +
    pupil(177, 265, 5, 179, 263),

  'eyes-almond-surprised':
    shape('M104 262 Q122 238 140 260 Q122 282 104 262 Z', WHITE) + pupil(123, 263, 4, 125, 260) +
    shape('M196 262 Q178 238 160 260 Q178 282 196 262 Z', WHITE) + pupil(177, 263, 4, 179, 260),

  // ---- soft eyebrows (base: M108 238 Q122 228 136 235, hair key, 5 px) ---
  'eyebrows-soft-sad': // inner ends lifted (worried)
    `<path d="M108 240 Q121 232 136 228" fill="none" stroke="${HAIR_KEY}" stroke-width="5" stroke-linejoin="round" stroke-linecap="round"/>` +
    `<path d="M192 240 Q179 232 164 228" fill="none" stroke="${HAIR_KEY}" stroke-width="5" stroke-linejoin="round" stroke-linecap="round"/>`,

  'eyebrows-soft-angry': // inner ends pushed down
    `<path d="M108 228 Q122 236 136 240" fill="none" stroke="${HAIR_KEY}" stroke-width="5" stroke-linejoin="round" stroke-linecap="round"/>` +
    `<path d="M192 228 Q178 236 164 240" fill="none" stroke="${HAIR_KEY}" stroke-width="5" stroke-linejoin="round" stroke-linecap="round"/>`,

  'eyebrows-soft-surprised': // raised about 8 px and arched higher
    `<path d="M108 230 Q122 218 136 227" fill="none" stroke="${HAIR_KEY}" stroke-width="5" stroke-linejoin="round" stroke-linecap="round"/>` +
    `<path d="M192 230 Q178 218 164 227" fill="none" stroke="${HAIR_KEY}" stroke-width="5" stroke-linejoin="round" stroke-linecap="round"/>`,

  // ---- thin lips (base: small mouth x 130..170, y 299..325) --------------
  'mouth-thin-sad': // small downward curve
    shape('M130 314 Q150 304 170 314 Q164 322 150 322 Q136 322 130 314 Z', MOUTH),

  'mouth-thin-angry': // short set mouth, corners pulled down
    shape('M130 312 Q150 307 170 312 Q160 320 150 320 Q140 320 130 312 Z', MOUTH),

  'mouth-thin-surprised': // small open oval
    ellipse(150, 310, 10, 12, MOUTH) + ellipse(150, 317, 5, 3.5, LIP, false),

  // ---- full lips (base: wide mouth x 120..180, lip fill is skin) --------
  'mouth-full-sad': // downturned full lips
    shape('M120 303 Q135 297 150 301 Q165 297 180 303 Q170 336 150 336 Q130 336 120 303 Z', SKIN_KEY) +
    shape('M132 312 Q150 304 168 312 Q160 330 150 330 Q140 330 132 312 Z', MOUTH, false),

  'mouth-full-angry': // pressed together, one set line
    shape('M120 304 Q135 299 150 303 Q165 299 180 304 Q170 332 150 332 Q130 332 120 304 Z', SKIN_KEY) +
    `<path d="M128 313 L172 313" fill="none" stroke="${MOUTH}" stroke-width="5" stroke-linecap="round"/>`,

  'mouth-full-surprised': // open oval between full lips
    shape('M120 300 Q135 294 150 299 Q165 294 180 300 Q170 336 150 336 Q130 336 120 300 Z', SKIN_KEY) +
    ellipse(150, 318, 12, 13, MOUTH, false),
};

/**
 * Guard rails for the pack format: only M/L/Q/Z path data, no transforms, and
 * every coordinate kept inside the face area (x 70..230, y 200..345).
 * @param {string} id item id
 * @param {string} svg file contents
 */
function check(id, svg) {
  if (/transform=/.test(svg)) throw new Error(`${id}: transform attribute`);
  for (const m of svg.matchAll(/\sd="([^"]+)"/g)) {
    const d = m[1];
    if (!/^[MLQZ0-9\s.,-]+$/.test(d)) throw new Error(`${id}: only M/L/Q/Z allowed in ${d}`);
    const values = (d.match(/-?[\d.]+/g) || []).map(Number);
    if (values.length % 2) throw new Error(`${id}: odd coordinate count in ${d}`);
    values.forEach((v, i) => {
      const lo = i % 2 ? 200 : 70; // y pairs start on the second number
      const hi = i % 2 ? 345 : 230;
      if (v < lo || v > hi) throw new Error(`${id}: coordinate ${v} off the face in ${d}`);
    });
  }
  for (const m of svg.matchAll(/\b(cx|cy|x|y)="(-?[\d.]+)"/g)) {
    const v = Number(m[2]);
    const [lo, hi] = m[1] === 'cx' || m[1] === 'x' ? [70, 230] : [200, 345];
    if (v < lo || v > hi) throw new Error(`${id}: ${m[1]} ${v} off the face`);
  }
}

/** @returns {{ id: string, bytes: number }[]} ids and sizes written */
export function writeExpressions() {
  mkdirSync(OUT, { recursive: true });
  const written = [];
  for (const [id, body] of Object.entries(PARTS)) {
    const svg =
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 300 900" width="300" height="900">${body}</svg>\n`;
    check(id, svg);
    writeFileSync(new URL(`${id}.svg`, OUT), svg);
    written.push({ id, bytes: Buffer.byteLength(svg, 'utf8') });
  }
  return written;
}

const written = writeExpressions();
for (const { id, bytes } of written) console.log(`${id}.svg  ${bytes} bytes`);
console.log(`${written.length} expression parts written.`);
