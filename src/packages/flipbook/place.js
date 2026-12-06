/**
 * Pure helpers for the page side of a flipbook: may its frames be edited, and
 * where does a brand new one go?
 *
 * No DOM and no comic access, so the page side and the tests share it. The
 * page's size is handed in by the caller (`comic.page`), because a Wide or a
 * Square page is not the Tall page a comic had before shapes v3.
 */

import { contentArea } from '../panels/layouts.js';
import { PAGE_SIZES } from '../../format/shapes.js';

/** The box of a new flipbook: 4:3, never more than 600 wide, and centred. */
const MAX_BOX_WIDTH = 600;
/** How much of the panel (or page) the new box fills, at most. */
const FILL = 0.9;

/**
 * The size to measure a new box against. The caller passes the comic's page;
 * a caller that passes nothing gets the Tall page, which is what every comic
 * made before shapes v3 has (the old two-argument calls keep working).
 * @param {{ width: number, height: number }} [pageSize]
 * @returns {{ width: number, height: number }}
 */
function sizeFor(pageSize) {
  const size = pageSize && Number(pageSize.width) > 0 && Number(pageSize.height) > 0
    ? pageSize
    : PAGE_SIZES.tall;
  return { width: Number(size.width), height: Number(size.height) };
}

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
 * it, otherwise the content area of the page (inside its margins), of the
 * size the comic really has.
 * @param {object} page
 * @param {string | null} panelId
 * @param {{ width: number, height: number }} pageSize the comic's page size
 * @returns {{ x: number, y: number, w: number, h: number, panelId: string | null }}
 */
export function newFlipbookBox(page, panelId, pageSize) {
  const panels = page && Array.isArray(page.panels) ? page.panels : [];
  const panel = panelId ? panels.find((p) => p && p.id === panelId) : null;
  const size = sizeFor(pageSize);
  // Content area, not the whole page: a Wide or Square page reserves different
  // margins, and a box centred in the page itself could stick out of it.
  const area = panel || contentArea(size);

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
