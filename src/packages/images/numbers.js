/**
 * Tiny number helpers shared by the images package (no DOM, no imports).
 */

/**
 * @param {number} value
 * @param {number} lo
 * @param {number} hi
 * @returns {number}
 */
export function clamp(value, lo, hi) {
  if (!Number.isFinite(value)) return lo;
  return Math.max(lo, Math.min(hi, value));
}

/**
 * Keep a number between 0 and 1; anything that is not a number counts as 0.
 * @param {number} value
 * @returns {number}
 */
export function clamp01(value) {
  return clamp(value, 0, 1);
}
