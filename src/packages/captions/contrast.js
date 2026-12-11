/**
 * Choosing letters that can be read on the picture: white letters on a dark or
 * busy picture, dark letters on a light one (F4, piece D1).
 *
 * A "No box" caption has no paper behind its words, so the words sit straight
 * on the drawing. This module takes the colours of the page under the caption
 * and answers which pair reads best. It uses only colours the palette already
 * has - white, black and the two outlines - so nothing new is invented.
 *
 * Pure: no DOM, no Fabric.js, no comic. The renderer reads the pixels and hands
 * them in, so the choice can be unit tested in Node (test/f123-captions-nobox).
 *
 * @typedef {[number, number, number] | { r: number, g: number, b: number }} Rgb
 * @typedef {{ color: string, outlineColor: string, dark: boolean }} Ink
 */

/** Letters for a dark or busy picture: white words, black outline. */
export const INK_ON_DARK = Object.freeze({ color: '#ffffff', outlineColor: '#000000', dark: true });

/** Letters for a light picture: black words, white outline. */
export const INK_ON_LIGHT = Object.freeze({ color: '#000000', outlineColor: '#ffffff', dark: false });

/**
 * The average luminance (0 = black paper, 1 = white paper) at which letters
 * swap from light to dark. Mid grey leans to white letters, because a thin
 * outline under dark letters is what a child loses first on a busy picture.
 */
export const CONTRAST_SWITCH = 0.5;

/** Rec. 709 weights: how bright the eye finds each of red, green and blue. */
const WEIGHTS = Object.freeze({ r: 0.2126, g: 0.7152, b: 0.0722 });

/** An sRGB channel (0..255) as a fraction of full brightness (0..1). */
function channel(value) {
  const v = Number(value);
  if (!Number.isFinite(v)) return 0;
  return Math.min(1, Math.max(0, v / 255));
}

/** One sRGB channel, linearised the way the WCAG luminance formula wants. */
function linear(value) {
  const c = channel(value);
  return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

/**
 * The relative luminance of one colour, 0 (black) to 1 (white).
 * @param {Rgb} rgb
 * @returns {number}
 */
export function luminance(rgb) {
  if (!rgb) return 0;
  const r = Array.isArray(rgb) ? rgb[0] : rgb.r;
  const g = Array.isArray(rgb) ? rgb[1] : rgb.g;
  const b = Array.isArray(rgb) ? rgb[2] : rgb.b;
  return WEIGHTS.r * linear(r) + WEIGHTS.g * linear(g) + WEIGHTS.b * linear(b);
}

/**
 * Read one sample: a `[r, g, b]` or `[r, g, b, a]` pixel, or `{ r, g, b }`.
 * A see-through pixel has no colour under the caption, so it is not sampled.
 * @param {Rgb | number[] | null | undefined} sample
 * @returns {Rgb | null}
 */
function readSample(sample) {
  if (!sample) return null;
  if (Array.isArray(sample)) {
    if (sample.length > 3 && Number(sample[3]) === 0) return null;
    return [Number(sample[0]), Number(sample[1]), Number(sample[2])];
  }
  if (typeof sample === 'object') {
    if ('a' in sample && Number(sample.a) === 0) return null;
    return [Number(sample.r), Number(sample.g), Number(sample.b)];
  }
  return null;
}

/**
 * The average brightness of every colour handed in, 0 to 1. No samples (an
 * unreadable picture) is reported as a light page, which is the paper a comic
 * starts on.
 * @param {Array<Rgb | number[] | null>} samples
 * @returns {number}
 */
export function averageLuminance(samples) {
  const list = Array.isArray(samples) ? samples : [];
  let total = 0;
  let count = 0;
  for (const sample of list) {
    const rgb = readSample(sample);
    if (!rgb) continue;
    total += luminance(rgb);
    count += 1;
  }
  return count === 0 ? 1 : total / count;
}

/**
 * The ink that reads best on the colours handed in: white letters with a black
 * outline on a dark or busy picture, black letters with a white outline on a
 * light one.
 * @param {Array<Rgb | number[] | null>} samples
 * @returns {Ink} one of INK_ON_DARK or INK_ON_LIGHT
 */
export function chooseInk(samples) {
  return averageLuminance(samples) < CONTRAST_SWITCH ? INK_ON_DARK : INK_ON_LIGHT;
}
