/**
 * Geometry for imported pictures (plan B2 point 3, B5 "image caps").
 *
 * Pure functions only: no DOM and no Fabric, so they are unit-tested in a
 * node environment. Sizes are whole pixels; page sizes are page units.
 */
import { LIMITS, PAGE_SIZE } from '../../format/comic.js';

/** How much of the page one imported picture may take, on each side. */
export const PAGE_SHARE = 0.6;

/**
 * The size to keep an imported picture at: its long side at most `max`,
 * keeping the aspect ratio, and never making a small picture bigger.
 * @param {number} width  the picture's own width in pixels
 * @param {number} height the picture's own height in pixels
 * @param {number} [max]  longest allowed side (defaults to LIMITS.maxImageSide)
 * @returns {{ width: number, height: number }} whole pixels, at least 1
 */
export function fitInside(width, height, max = LIMITS.maxImageSide) {
  const w = Number(width);
  const h = Number(height);
  if (!Number.isFinite(w) || !Number.isFinite(h) || w <= 0 || h <= 0) {
    throw new Error('A picture needs a positive width and height.');
  }
  const limit = Number.isFinite(max) && max >= 1 ? Math.floor(max) : LIMITS.maxImageSide;
  const scale = Math.min(1, limit / Math.max(w, h));
  return { width: side(w * scale, limit), height: side(h * scale, limit) };
}

/** Round to whole pixels and keep inside 1..limit. */
function side(value, limit) {
  return Math.min(limit, Math.max(1, Math.round(value)));
}

/**
 * Where a new picture goes: fitted into at most 60% of the page on each
 * side, centred, in page units.
 *
 * The caller passes the comic's own page (`comic.page.width`,
 * `comic.page.height`): a Wide page is 1760 x 990, so the Tall default would
 * make the picture too tall for it. The default below is only for old callers.
 * @param {number} width  picture width in pixels
 * @param {number} height picture height in pixels
 * @param {number} [pageW] page width in page units, default the Tall page
 * @param {number} [pageH] page height in page units, default the Tall page
 * @returns {{ x: number, y: number, w: number, h: number }}
 */
export function placeOnPage(width, height, pageW = PAGE_SIZE.width, pageH = PAGE_SIZE.height) {
  const w = Number(width);
  const h = Number(height);
  const pw = Number(pageW);
  const ph = Number(pageH);
  if (!Number.isFinite(w) || !Number.isFinite(h) || w <= 0 || h <= 0) {
    throw new Error('A picture needs a positive width and height.');
  }
  if (!Number.isFinite(pw) || !Number.isFinite(ph) || pw <= 0 || ph <= 0) {
    throw new Error('A page needs a positive width and height.');
  }
  const scale = Math.min((pw * PAGE_SHARE) / w, (ph * PAGE_SHARE) / h);
  const outW = Math.max(1, Math.round(w * scale));
  const outH = Math.max(1, Math.round(h * scale));
  return {
    x: Math.round((pw - outW) / 2),
    y: Math.round((ph - outH) / 2),
    w: outW,
    h: outH,
  };
}
