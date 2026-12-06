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
  // Each join on the copied page gets an id of its own, so the two pages never
  // share one; a bubble whose partner was not copied is copied unjoined.
  const sizes = new Map();
  for (const object of copy.objects) {
    if (object.joinId !== undefined) sizes.set(object.joinId, (sizes.get(object.joinId) || 0) + 1);
  }
  const joinIds = new Map();
  for (const object of copy.objects) {
    if (object.joinId === undefined) continue;
    if (sizes.get(object.joinId) < 2) {
      delete object.joinId;
      continue;
    }
    if (!joinIds.has(object.joinId)) joinIds.set(object.joinId, newId('join'));
    object.joinId = joinIds.get(object.joinId);
  }
  return copy;
}
