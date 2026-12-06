/**
 * Drawing one page as a JPEG for a publication (plan B7).
 *
 * A thin wrapper over renderPageBlob() in src/packages/export/pages.js. One
 * page at a time: the temporary canvas is disposed before the next page is
 * drawn (an old laptop has little memory: plan B7, B11).
 */
import { renderPageBlob } from '../export/pages.js';

/** Default: 1.5 x the page size. On a Tall page that is 1860 x 2631 px, on a
 * Wide page 2640 x 1485 px and on a Square one 1860 x 1860 px: the scale is
 * the same for every shape, so a Wide page is not drawn small (page shapes
 * piece 10). */
export const DEFAULT_SCALE = 1.5;

/**
 * Wait for the browser to paint, so "Making page 3 of 12…" appears before a
 * long draw starts.
 * @returns {Promise<void>}
 */
export function breathe() {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

/**
 * Draw one page off-screen and return it as a JPEG Blob, through the same
 * code as every other export, so pages never look different.
 * @param {object} comic
 * @param {object} page a page of that comic
 * @param {{ scale?: number, assets?: object | null, quality?: number }} [options]
 * @returns {Promise<Blob>}
 */
export function renderPageJpeg(comic, page, { scale = DEFAULT_SCALE, assets = null, quality = 0.85 } = {}) {
  const safeQuality = Number.isFinite(quality) && quality > 0 && quality <= 1 ? quality : 0.85;
  return renderPageBlob(comic, page, { scale, assets, format: 'jpeg', quality: safeQuality });
}
