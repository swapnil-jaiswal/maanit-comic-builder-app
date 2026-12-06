/**
 * Copy a page with fresh ids (for "Copy page"), keeping objects linked to
 * the copied panels.
 */
import { newId } from '../format/comic.js';

/**
 * @param {object} page format v1 page
 * @returns {object} a deep copy with new page, panel and object ids
 */
export function duplicatePage(page) {
  const copy = JSON.parse(JSON.stringify(page));
  copy.id = newId('page');
  const panelIds = new Map();
  for (const panel of copy.panels) {
    const id = newId('panel');
    panelIds.set(panel.id, id);
    panel.id = id;
  }
  for (const object of copy.objects) {
    object.id = newId('obj');
    if (object.panelId) object.panelId = panelIds.get(object.panelId) || null;
  }
  return copy;
}
