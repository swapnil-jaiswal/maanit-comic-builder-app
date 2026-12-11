/**
 * The 🔗 mark on panels whose background was made as a continuation (owner:
 * C8). Screen only: the live stage in canvas/view.js draws it; export/pages.js,
 * the page-strip thumbnails, the reader and every export never do.
 */

export const MARK_TEXT = '🔗';
/** Gap from the panel's top-right corner, in page units. */
export const MARK_INSET = 6;
export const MARK_SIZE = 28;

/**
 * Panels on this page holding an image object whose asset has scene.continued === true.
 * @param {object} comic
 * @param {object} page
 * @returns {Set<string>} panel ids (empty when none)
 */
export function continuedPanelIds(comic, page) {
  const out = new Set();
  const assets = (comic && comic.assets) || {};
  for (const o of (page && page.objects) || []) {
    if (!o || o.type !== 'image' || !o.panelId) continue;
    const scene = assets[o.assetHash] && assets[o.assetHash].scene;
    if (scene && scene.continued === true) out.add(o.panelId);
  }
  return out;
}

/**
 * Where the mark sits: top-right inside the panel, MARK_INSET in.
 * x = panel.x + panel.w - MARK_INSET - MARK_SIZE, y = panel.y + MARK_INSET.
 * @param {{ x: number, y: number, w: number, h: number }} panel
 * @returns {{ x: number, y: number, size: number, text: string }}
 */
export function markPlace(panel) {
  return { x: panel.x + panel.w - MARK_INSET - MARK_SIZE, y: panel.y + MARK_INSET, size: MARK_SIZE, text: MARK_TEXT };
}
