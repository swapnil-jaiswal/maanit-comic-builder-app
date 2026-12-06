/**
 * Drawing one page as a JPEG for a publication (plan B7).
 *
 * This mirrors renderPagePng() in src/packages/export/pages.js (same
 * decorations, same renderers, same zoom trick), because that function can
 * only make PNGs. Only the format differs, so a published page looks exactly
 * like the one in the editor. One page at a time: the temporary canvas is
 * always disposed before the next page is drawn (an old laptop has little
 * memory: plan B7, B11).
 */
import * as fabric from 'fabric';
import { buildDecorations, buildObject, renderContext } from '../../canvas/page.js';
import { ensureFonts } from '../../core/fonts.js';

/** Default: 1.5 x the 1240 x 1754 page, so 1860 x 2631 px. */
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
 * Draw one page off-screen and return it as a JPEG Blob.
 * @param {object} comic
 * @param {object} page a page of that comic
 * @param {{ scale?: number, assets?: object | null, quality?: number }} [options]
 * @returns {Promise<Blob>}
 */
export async function renderPageJpeg(comic, page, { scale = DEFAULT_SCALE, assets = null, quality = 0.85 } = {}) {
  const safeScale = Number.isFinite(scale) && scale > 0 ? scale : DEFAULT_SCALE;
  const safeQuality = Number.isFinite(quality) && quality > 0 && quality <= 1 ? quality : 0.85;
  const el = document.createElement('canvas');
  const canvas = new fabric.StaticCanvas(el, {
    width: Math.max(1, Math.round(comic.page.width * safeScale)),
    height: Math.max(1, Math.round(comic.page.height * safeScale)),
    enableRetinaScaling: false,
    renderOnAddRemove: false,
  });
  try {
    canvas.setZoom(safeScale);
    const ctx = renderContext(comic, assets);
    await ensureFonts(page.objects.filter((o) => o.font).map((o) => o.font));
    canvas.add(...buildDecorations(comic, page, ctx));
    for (const object of page.objects) canvas.add(await buildObject(object, ctx));
    canvas.renderAll();
    // JPEG has no transparency, so the white page rectangle is the backdrop.
    const blob = await canvas.toBlob({ format: 'jpeg', quality: safeQuality, multiplier: 1 });
    if (!blob) throw new Error('The picture came out empty.');
    return blob;
  } finally {
    // Free this page's canvas before the next page is drawn (plan B7).
    await canvas.dispose().catch(() => false);
    el.width = 0;
    el.height = 0;
  }
}
