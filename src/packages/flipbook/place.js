/**
 * Pure helpers for the page side of a flipbook: may its frames be edited, and
 * where does a brand new one go?
 *
 * No DOM and no comic access, so the page side and the tests share it.
 */

import { PAGE_SIZE } from '../../format/comic.js';

/** The box of a new flipbook: 4:3, never more than 600 wide, and centred. */
const MAX_BOX_WIDTH = 600;
/** How much of the panel (or page) the new box fills, at most. */
const FILL = 0.9;

/**
 * Can the child change this flipbook's frames? Only an unlocked flipbook can.
 * @param {object} object any comic object
 * @returns {boolean}
 */
export function canEdit(object) {
  return !!object && object.type === 'flipbook' && object.locked === false;
}

/**
 * The area a new flipbook is drawn inside: the chosen panel when the page has
 * it, otherwise the whole page.
 * @param {object} page
 * @param {string | null} panelId
 * @returns {{ x: number, y: number, w: number, h: number, panelId: string | null }}
 */
export function newFlipbookBox(page, panelId) {
  const panels = page && Array.isArray(page.panels) ? page.panels : [];
  const panel = panelId ? panels.find((p) => p && p.id === panelId) : null;
  const area = panel || { x: 0, y: 0, w: PAGE_SIZE.width, h: PAGE_SIZE.height };

  // Never wider than the area, never taller than it, and 4:3 either way.
  const w = Math.round(Math.min(MAX_BOX_WIDTH, area.w * FILL, (area.h * FILL * 4) / 3));
  const h = Math.round((w * 3) / 4);
  return {
    x: Math.round(area.x + (area.w - w) / 2),
    y: Math.round(area.y + (area.h - h) / 2),
    w,
    h,
    panelId: panel ? panel.id : null,
  };
}
