/**
 * The GIF's colour palette (plan H4, section 8.2).
 *
 * One palette is used for every frame, so colours never shift between frames:
 * white paper first, then each colour the flipbook uses, then two lighter
 * mixes of it with white, so a soft or thin edge lands on a near colour
 * instead of being snapped to something wrong.
 *
 * Pure functions only: this module runs in the tests, in the worker and on
 * the page, and it imports nothing.
 */

/** @typedef {[number, number, number]} Rgb */

/** How many of the flipbook's own colours the palette takes (1 + 3 * 80 entries). */
const MAX_SOURCE_COLORS = 80;

const COLOR_RE = /^#[0-9a-f]{6}$/;

/**
 * One colour as three bytes, or null when the text is not #rrggbb.
 * @param {string} color
 * @returns {Rgb|null}
 */
function parseColor(color) {
  if (typeof color !== 'string') return null;
  const text = color.toLowerCase();
  if (!COLOR_RE.test(text)) return null;
  return [
    parseInt(text.slice(1, 3), 16),
    parseInt(text.slice(3, 5), 16),
    parseInt(text.slice(5, 7), 16),
  ];
}

/**
 * One channel moved `t` of the way to white.
 * @param {number} channel
 * @param {number} t
 * @returns {number}
 */
function mixChannel(channel, t) {
  return Math.round(channel + (255 - channel) * t);
}

/**
 * A colour mixed towards white: mix(c, 1/3) is a light shade of c.
 * @param {Rgb} rgb
 * @param {number} t 0 keeps the colour, 1 gives white
 * @returns {Rgb}
 */
export function mix(rgb, t) {
  return [mixChannel(rgb[0], t), mixChannel(rgb[1], t), mixChannel(rgb[2], t)];
}

/**
 * Every colour a flipbook's strokes use, lower case, in order of first use:
 * frames in order, strokes in order inside each frame.
 * @param {object} flipbook the flipbook body ({ fps, loop, frames })
 * @returns {string[]} e.g. ['#e53935', '#000000']
 */
export function usedColors(flipbook, { spriteColors = [] } = {}) {
  const out = [];
  const seen = new Set();
  const frames = flipbook && Array.isArray(flipbook.frames) ? flipbook.frames : [];
  const add = (color) => {
    if (typeof color !== 'string') return;
    const lower = color.toLowerCase();
    if (!COLOR_RE.test(lower) || seen.has(lower)) return;
    seen.add(lower);
    out.push(lower);
  };
  for (const frame of frames) {
    const strokes = frame && Array.isArray(frame.strokes) ? frame.strokes : [];
    for (const stroke of strokes) {
      if (stroke) add(stroke.color);
    }
  }
  // Sprites come after the pens, so a pen colour is never pushed out of the
  // palette by a picture's shades: a drawing keeps its exact colour.
  for (const color of Array.isArray(spriteColors) ? spriteColors : []) add(color);
  return out;
}

/**
 * True when two colours are the same entry.
 * @param {Rgb} a
 * @param {Rgb} b
 * @returns {boolean}
 */
function sameColor(a, b) {
  return a[0] === b[0] && a[1] === b[1] && a[2] === b[2];
}

/**
 * The palette written into the GIF: white, then each of the first `maxColors`
 * colours with its 1/3 and 2/3 mixes. An entry already in the list is skipped,
 * so eight pens give exactly 25 colours.
 * @param {string[]} colors colours as #rrggbb, usually from usedColors()
 * @param {number} [maxColors]
 * @returns {Rgb[]}
 */
export function buildPalette(colors, maxColors = MAX_SOURCE_COLORS) {
  const palette = [[255, 255, 255]];
  const limit = Number.isInteger(maxColors) && maxColors > 0 ? maxColors : 0;
  const list = Array.isArray(colors) ? colors : [];
  let taken = 0;
  for (const color of list) {
    if (taken >= limit) break;
    const rgb = parseColor(color);
    if (!rgb) continue;
    taken += 1;
    const entries = [rgb, mix(rgb, 1 / 3), mix(rgb, 2 / 3)];
    for (const entry of entries) {
      if (!palette.some((have) => sameColor(have, entry))) palette.push(entry);
    }
  }
  return palette;
}
