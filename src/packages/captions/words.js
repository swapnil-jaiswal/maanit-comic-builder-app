/**
 * Where the words of a caption or a sound effect are drawn, and how big they
 * may be.
 *
 * A caption keeps a 16-unit padding inside its box; a sound effect keeps 14,
 * is drawn bold, and never goes below 24 because a sound word is shouted. The
 * renderer fits its Textbox to these numbers, and the overflow check of a page
 * shape change measures the same box with the same limits, so the words that
 * are measured are the words that are drawn.
 *
 * Pure: no DOM and no Fabric.js, so the numbers can be unit tested.
 */
import { fontSizeFor } from '../../core/textFit.js';

/** Space between a caption's edge and its words, in page units. */
export const CAPTION_PAD = 16;
/** The smallest size a caption's words are drawn at when they shrink to fit. */
export const CAPTION_MIN_FONT = 14;
/** The largest size a caption's words may shrink up to. */
export const CAPTION_MAX_FONT = 110;
/** Height of a line as a multiple of the font size (Fabric's Textbox default). */
export const CAPTION_LINE_HEIGHT = 1.16;

/** Space between a sound effect's edge and its word, in page units. */
export const SFX_PAD = 14;
/** The smallest size a sound effect's word is drawn at when it shrinks to fit. */
export const SFX_MIN_FONT = 24;
/** The largest size a sound effect's word may shrink up to. */
export const SFX_MAX_FONT = 200;
/** Height of a line as a multiple of the font size, tight for shouting. */
export const SFX_LINE_HEIGHT = 1.05;

/** Four decimals, never negative zero. @param {number} value @returns {number} */
function n(value) {
  const rounded = Math.round(value * 10000) / 10000;
  return Object.is(rounded, -0) ? 0 : rounded;
}

/**
 * The rectangle a caption's words are drawn in, inside w x h.
 * @param {number} w
 * @param {number} h
 * @returns {{ x: number, y: number, width: number, height: number }}
 */
export function captionTextBox(w, h) {
  return {
    x: CAPTION_PAD,
    y: CAPTION_PAD,
    width: Math.max(1, n(w - CAPTION_PAD * 2)),
    height: Math.max(1, n(h - CAPTION_PAD * 2)),
  };
}

/**
 * The rectangle a sound effect's word is drawn in, inside w x h.
 * @param {number} w
 * @param {number} h
 * @returns {{ x: number, y: number, width: number, height: number }}
 */
export function sfxTextBox(w, h) {
  return {
    x: SFX_PAD,
    y: SFX_PAD,
    width: Math.max(1, n(w - SFX_PAD * 2)),
    height: Math.max(1, n(h - SFX_PAD * 2)),
  };
}

/**
 * The inner box and the font limits of a caption's words.
 * @param {number} w @param {number} h
 * @returns {{ x: number, y: number, width: number, height: number, min: number, max: number, lineHeight: number }}
 */
export function captionTextRule(w, h) {
  return {
    ...captionTextBox(w, h),
    min: CAPTION_MIN_FONT,
    max: CAPTION_MAX_FONT,
    lineHeight: CAPTION_LINE_HEIGHT,
  };
}

/**
 * The inner box and the font limits of a sound effect's word.
 * @param {number} w @param {number} h
 * @returns {{ x: number, y: number, width: number, height: number, min: number, max: number, lineHeight: number }}
 */
export function sfxTextRule(w, h) {
  return {
    ...sfxTextBox(w, h),
    min: SFX_MIN_FONT,
    max: SFX_MAX_FONT,
    lineHeight: SFX_LINE_HEIGHT,
  };
}

/**
 * The size a caption's words are drawn at: the object's own, or the biggest
 * that fits its padded box.
 * @param {object} object
 * @param {number} w @param {number} h
 * @param {(s: string, fontSize: number) => number} measure
 * @returns {number}
 */
export function captionFontSize(object, w, h, measure) {
  return fontSizeFor(String(object.text || ''), captionTextRule(w, h), object.fontSize, measure);
}

/**
 * The size a sound effect's word is drawn at: the object's own, or the biggest
 * that fits its padded box. A sound word is drawn bold, so measure it bold.
 * @param {object} object
 * @param {number} w @param {number} h
 * @param {(s: string, fontSize: number) => number} measure a bold measure
 * @returns {number}
 */
export function sfxFontSize(object, w, h, measure) {
  return fontSizeFor(String(object.text || ''), sfxTextRule(w, h), object.fontSize, measure);
}
