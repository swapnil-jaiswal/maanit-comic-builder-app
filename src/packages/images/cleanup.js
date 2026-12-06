/**
 * Photo clean-up for pictures of paper drawings (plan B2 point 3).
 *
 * Both functions work on a plain RGBA byte array from ImageData, so they are
 * unit-tested without a browser. A sketch is drawn per pixel straight onto
 * the array: no copies, and a 256-entry lookup table keeps a 1600 x 1200
 * photo quick on the old laptop.
 */
import { clamp, clamp01 } from './numbers.js';

/** The strength that already turns the paper pure white. */
const FULL_REACH = 0.8;
/** How much the gentle curve darkens mid-greys at full strength. */
const MAX_CURVE = 0.45;
/** Below this brightness a "paper" guess is not paper at all, so leave it alone. */
const MIN_PAPER = 48;
/** Width of the soft edge in makePaperTransparent, in brightness steps. */
const SOFT_EDGE = 36;

/**
 * Clean paper: find the paper colour, then stretch levels so paper becomes
 * pure white while pencil and ink stay dark. A gentle curve keeps mid-greys
 * (soft pencil, shading) instead of blowing them out.
 *
 * The paper is guessed from the 90th percentile brightness, so a photo with
 * a few dark lines but lots of paper still finds the right value. Each colour
 * channel is stretched on its own, which also takes away the yellow cast of
 * old paper.
 *
 * @param {Uint8ClampedArray} data RGBA pixels, changed in place
 * @param {{ strength?: number }} [options] strength 0 (no change) to 1 (strongest)
 * @returns {Uint8ClampedArray} the same array, for chaining
 */
export function paperToWhite(data, { strength = 1 } = {}) {
  const s = clamp01(Number(strength));
  if (!(data instanceof Uint8ClampedArray) || data.length < 4) return data;
  if (s <= 0) return data;
  const colours = paperColour(data);
  if (Math.max(colours[0], colours[1], colours[2]) < MIN_PAPER) return data;
  // At 0.8 the white point is already the paper, so 0.8 is "paper is white";
  // below that the change comes in gradually.
  const reach = Math.min(1, s / FULL_REACH);
  const gamma = 1 + MAX_CURVE * s;
  // One table per channel: each channel's own paper value becomes 255, which
  // also turns yellowed paper into white instead of a pale yellow.
  const tables = colours.map((paper) => {
    const whitePoint = 255 - (255 - paper) * reach;
    /** @type {Uint8Array} */
    const table = new Uint8Array(256);
    for (let v = 0; v < 256; v += 1) {
      const t = whitePoint > 0 ? Math.min(1, v / whitePoint) : 1;
      table[v] = Math.round(255 * Math.pow(t, gamma));
    }
    return table;
  });
  for (let i = 0; i < data.length; i += 4) {
    data[i] = tables[0][data[i]];
    data[i + 1] = tables[1][data[i + 1]];
    data[i + 2] = tables[2][data[i + 2]];
  }
  return data;
}

/**
 * Make paper see-through: near-white pixels get alpha 0, with a soft edge so
 * a pencil line does not turn into a hard cut-out. A drawing can then sit on
 * top of a coloured panel.
 * @param {Uint8ClampedArray} data RGBA pixels, changed in place
 * @param {number} [threshold] brightness (0-255) at or above which a pixel is paper
 * @returns {Uint8ClampedArray} the same array, for chaining
 */
export function makePaperTransparent(data, threshold = 236) {
  if (!(data instanceof Uint8ClampedArray) || data.length < 4) return data;
  const t = clamp(Number(threshold), 1, 255);
  const edge = Math.min(SOFT_EDGE, t);
  for (let i = 0; i < data.length; i += 4) {
    const alpha = data[i + 3];
    if (alpha === 0) continue;
    const light = brightness(data[i], data[i + 1], data[i + 2]);
    if (light < t - edge) continue;
    const keep = light >= t ? 0 : (t - light) / edge;
    data[i + 3] = Math.round(alpha * keep);
  }
  return data;
}

/**
 * The paper brightness: the 90th percentile of the pixel brightnesses, so a
 * chunky dark drawing still reports the colour of the paper around it.
 * @param {Uint8ClampedArray} data
 * @returns {number} 0-255
 */
export function paperLevel(data) {
  const histogram = new Uint32Array(256);
  let counted = 0;
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] < 8) continue; // do not let see-through corners count
    histogram[brightness(data[i], data[i + 1], data[i + 2])] += 1;
    counted += 1;
  }
  return percentile(histogram, counted);
}

/**
 * The paper's own colour: the 90th percentile of each channel, so the paper
 * can be turned into white without leaving a colour cast.
 * @param {Uint8ClampedArray} data
 * @returns {[number, number, number]} red, green and blue, each 0-255
 */
export function paperColour(data) {
  const red = new Uint32Array(256);
  const green = new Uint32Array(256);
  const blue = new Uint32Array(256);
  let counted = 0;
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] < 8) continue;
    red[data[i]] += 1;
    green[data[i + 1]] += 1;
    blue[data[i + 2]] += 1;
    counted += 1;
  }
  return [percentile(red, counted), percentile(green, counted), percentile(blue, counted)];
}

/**
 * The value at or below which 90% of the counted pixels fall.
 * @param {Uint32Array} histogram 256 bins
 * @param {number} counted
 * @returns {number}
 */
function percentile(histogram, counted) {
  if (counted === 0) return 255;
  const target = counted * 0.9;
  let seen = 0;
  for (let v = 0; v < 256; v += 1) {
    seen += histogram[v];
    if (seen >= target) return v;
  }
  return 255;
}

/** Perceived brightness of one pixel, 0-255. */
function brightness(r, g, b) {
  return Math.round(0.299 * r + 0.587 * g + 0.114 * b);
}
