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
 * The middle of an object's box as the page actually shows it.
 *
 * The canvas places every object by its top-left corner and turns it about
 * that corner (canvas/page.js applyGeometry: originX/Y "left"/"top", angle =
 * rotation), so a turned box is no longer centred on `x + w/2, y + h/2`. The
 * flips mirror the box about its own middle and do not move it.
 *
 * @param {{ x: number, y: number, w: number, h: number, rotation?: number }} object
 * @returns {{ x: number, y: number }}
 */
export function objectCentre(object) {
  const w = Number(object && object.w) || 0;
  const h = Number(object && object.h) || 0;
  const x = Number(object && object.x) || 0;
  const y = Number(object && object.y) || 0;
  const radians = ((Number(object && object.rotation) || 0) * Math.PI) / 180;
  const cos = Math.cos(radians);
  const sin = Math.sin(radians);
  return {
    x: x + (w / 2) * cos - (h / 2) * sin,
    y: y + (w / 2) * sin + (h / 2) * cos,
  };
}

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
