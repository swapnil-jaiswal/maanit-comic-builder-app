/**
 * Drawing pages off-screen as PNGs, and packing every page into one zip
 * (plan A5). One page at a time: each temporary canvas is freed before the
 * next one is made, so a 60-page comic never holds 60 canvases (plan B7).
 *
 * The drawing below mirrors renderPageImage() in src/canvas/view.js exactly
 * (same decorations, same renderers, same zoom trick), so a page looks the
 * same in the editor, in the reader and in the saved picture.
 */
import * as fabric from 'fabric';
import { zipSync } from 'fflate';
import { buildDecorations, buildObject, renderContext } from '../../canvas/page.js';
import { ensureFonts } from '../../core/fonts.js';
import { zipEntryName } from './names.js';

/** Default export scale: 1.5 x the 1240 x 1754 page, so 1860 x 2631 px. */
export const DEFAULT_SCALE = 1.5;

/**
 * Draw one page off-screen and return it as a PNG Blob.
 * The canvas is always disposed in `finally`, even if drawing throws.
 * @param {object} comic
 * @param {object} page a page of that comic
 * @param {{ scale?: number, assets?: object | null }} [options]
 * @returns {Promise<Blob>}
 */
export function renderPagePng(comic, page, { scale = DEFAULT_SCALE, assets = null } = {}) {
  return renderPageBlob(comic, page, { scale, assets, format: 'png' });
}

/**
 * Draw one page off-screen and return it as a PNG or JPEG Blob (PDF and
 * the web reader use JPEG at about 0.85, plan B7). A JPEG gets a white
 * background, since it has no see-through parts.
 * @param {object} comic
 * @param {object} page a page of that comic
 * @param {{ scale?: number, assets?: object | null, format?: 'png' | 'jpeg', quality?: number }} [options]
 * @returns {Promise<Blob>}
 */
export async function renderPageBlob(comic, page, { scale = DEFAULT_SCALE, assets = null, format = 'png', quality = 0.85 } = {}) {
  const safeScale = Number.isFinite(scale) && scale > 0 ? scale : DEFAULT_SCALE;
  const el = document.createElement('canvas');
  const canvas = new fabric.StaticCanvas(el, {
    width: Math.round(comic.page.width * safeScale),
    height: Math.round(comic.page.height * safeScale),
    enableRetinaScaling: false,
    renderOnAddRemove: false,
    backgroundColor: format === 'jpeg' ? '#ffffff' : '',
  });
  try {
    canvas.setZoom(safeScale);
    const ctx = renderContext(comic, assets);
    await ensureFonts(page.objects.filter((o) => o.font).map((o) => o.font));
    canvas.add(...buildDecorations(comic, page, ctx));
    for (const object of page.objects) canvas.add(await buildObject(object, ctx));
    canvas.renderAll();
    const blob = await canvas.toBlob(format === 'jpeg' ? { format: 'jpeg', quality, multiplier: 1 } : { format: 'png', multiplier: 1 });
    if (!blob) throw new Error('The picture came out empty.');
    return blob;
  } finally {
    // Free this page's canvas before the next page is drawn (plan B7).
    await canvas.dispose().catch(() => false);
    // Let go of the pixels at once, even before garbage collection runs.
    el.width = 0;
    el.height = 0;
  }
}

/**
 * Draw every page as a PNG, one at a time, and return one zip Blob.
 * PNGs are already compressed, so the zip stores them without deflating.
 * @param {object} comic
 * @param {object | null} assets the image store, for pictures in the pages
 * @param {(done: number, total: number) => void} [onProgress] called before
 *   each page is drawn, with the 1-based page number
 * @returns {Promise<Blob>}
 */
export async function exportAllPngs(comic, assets, onProgress = () => {}) {
  const pages = comic.pages;
  /** @type {Record<string, Uint8Array>} */
  const files = {};
  for (let i = 0; i < pages.length; i++) {
    onProgress(i + 1, pages.length);
    await breathe(); // let the "Making page 3 of 15…" text appear first
    const blob = await renderPagePng(comic, pages[i], { scale: DEFAULT_SCALE, assets });
    files[zipEntryName(i)] = new Uint8Array(await blob.arrayBuffer());
  }
  return new Blob([zipSync(files, { level: 0 })], { type: 'application/zip' });
}

/** Give the browser a moment to paint, so progress text is visible. */
function breathe() {
  return new Promise((resolve) => setTimeout(resolve, 0));
}
