/**
 * GIF timing and file names (plan H4, section 8.2).
 *
 * A GIF delay is in steps of 10 ms, so a 12 a second cartoon cannot use a
 * constant 80 ms (that plays at 12.5 a second and slowly runs ahead). The
 * running total is rounded instead, and each frame gets the difference, so the
 * cartoon lasts the right time at every speed.
 *
 * Pure functions only: no DOM, no imports.
 */

/** GIF delays are written in hundredths of a second. */
const DELAY_STEP_MS = 10;

/**
 * Milliseconds to show each frame, honouring `hold`.
 * @param {number[]} holds each frame's hold, in beats (1 to 3)
 * @param {number} fps frames a second
 * @returns {number[]} one delay per frame, multiples of 10 ms
 */
export function frameDelays(holds, fps) {
  const out = [];
  const list = Array.isArray(holds) ? holds : [];
  const speed = Number.isFinite(fps) && fps > 0 ? fps : 1;
  let beats = 0;
  let before = 0;
  for (const hold of list) {
    const step = Number.isFinite(hold) && hold > 0 ? hold : 1;
    beats += step;
    const total = Math.round((beats * 1000) / speed / DELAY_STEP_MS) * DELAY_STEP_MS;
    out.push(total - before);
    before = total;
  }
  return out;
}

/**
 * The GIF's loop setting: 0 loops forever, -1 plays once.
 * @param {boolean} loop the flipbook's Loop switch
 * @returns {number}
 */
export function gifRepeat(loop) {
  return loop ? 0 : -1;
}

/**
 * The name the GIF downloads as: `<slug>-flipbook.gif`.
 * @param {string} title the comic's title
 * @returns {string}
 */
export function gifFileName(title) {
  const text = typeof title === 'string' ? title : '';
  const slug = text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
    .replace(/-+$/g, '');
  return `${slug || 'comic'}-flipbook.gif`;
}
