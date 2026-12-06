/**
 * Shrink text to fit a box (plan B5: Fabric wraps text but does not shrink it).
 * Shared by bubbles, captions and sound effects.
 */

/**
 * Break text into lines no wider than `width` at this font size.
 * Words longer than a line are split by letters.
 * @param {string} text
 * @param {number} width
 * @param {number} fontSize
 * @param {(s: string, fontSize: number) => number} measure width of s in page units
 * @returns {string[]}
 */
export function wrapLines(text, width, fontSize, measure) {
  const lines = [];
  for (const para of String(text).split('\n')) {
    let line = '';
    for (const word of para.split(/\s+/).filter(Boolean)) {
      const tryLine = line ? `${line} ${word}` : word;
      if (measure(tryLine, fontSize) <= width) {
        line = tryLine;
        continue;
      }
      if (line) lines.push(line);
      let rest = word;
      while (measure(rest, fontSize) > width && rest.length > 1) {
        let n = rest.length - 1;
        while (n > 1 && measure(rest.slice(0, n), fontSize) > width) n--;
        lines.push(rest.slice(0, n));
        rest = rest.slice(n);
      }
      line = rest;
    }
    lines.push(line);
  }
  return lines;
}

/**
 * The biggest font size (whole numbers, between min and max) at which the
 * wrapped text fits in width x height.
 * @param {string} text
 * @param {{ width: number, height: number, min?: number, max?: number, lineHeight?: number,
 *   measure: (s: string, fontSize: number) => number }} options
 * @returns {{ fontSize: number, lines: string[], fits: boolean }}
 */
export function fitText(text, { width, height, min = 8, max = 120, lineHeight = 1.16, measure }) {
  const fits = (size) => {
    const lines = wrapLines(text, width, size, measure);
    return lines.length * size * lineHeight <= height && lines.every((l) => measure(l, size) <= width);
  };
  if (!fits(min)) return { fontSize: min, lines: wrapLines(text, width, min, measure), fits: false };
  let lo = min;
  let hi = max;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (fits(mid)) lo = mid;
    else hi = mid - 1;
  }
  return { fontSize: lo, lines: wrapLines(text, width, lo, measure), fits: true };
}

/**
 * The font size a text object is drawn at: its own fixed size when it has one,
 * otherwise the biggest size that fits its box. Both the renderers (bubbles,
 * captions, sound effects) and the overflow check call this, so the words they
 * measure are the words that are drawn.
 * @param {string} text
 * @param {{ width: number, height: number, min: number, max: number, lineHeight?: number }} rule
 *   the inner box of the object and the size range its renderer allows
 * @param {number | null | undefined} fontSize the object's own size, or null/undefined to shrink to fit
 * @param {(s: string, fontSize: number) => number} measure
 * @returns {number}
 */
export function fontSizeFor(text, rule, fontSize, measure) {
  if (typeof fontSize === 'number' && Number.isFinite(fontSize)) return fontSize;
  return fitText(String(text), { ...rule, measure }).fontSize;
}

/**
 * Does a text object drawn at a fixed size still fit its inner box? A fixed
 * size is never shrunk by the renderer, so the text wraps at that size or
 * spills out of the bubble, caption or sound effect.
 * @param {string} text
 * @param {{ width: number, height: number, lineHeight?: number }} rule
 * @param {number} fontSize
 * @param {(s: string, fontSize: number) => number} measure
 * @returns {boolean}
 */
export function fixedSizeFits(text, rule, fontSize, measure) {
  return fitText(String(text), { ...rule, min: fontSize, max: fontSize, measure }).fits;
}

let measureCtx = null;

/**
 * A measure function using a 2D canvas, for the browser.
 * @param {string} fontFamily CSS font-family
 * @param {string} [fontWeight]
 */
export function canvasMeasure(fontFamily, fontWeight = 'normal') {
  if (!measureCtx) measureCtx = document.createElement('canvas').getContext('2d');
  return (s, size) => {
    measureCtx.font = `${fontWeight} ${size}px ${fontFamily}`;
    return measureCtx.measureText(s).width;
  };
}

/**
 * True when a single word is wider than the box at this size. Fabric's
 * Textbox does not break words, so the caller should then set
 * `splitByGrapheme: true` to wrap by letters, as fitText measured.
 * @param {string} text
 * @param {number} width
 * @param {number} fontSize
 * @param {(s: string, fontSize: number) => number} measure
 */
export function needsLetterWrap(text, width, fontSize, measure) {
  return String(text).split(/\s+/).some((word) => word && measure(word, fontSize) > width);
}
