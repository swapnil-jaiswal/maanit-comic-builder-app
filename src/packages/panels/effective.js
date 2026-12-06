/**
 * The panels a page really has (page shapes piece 2, plan point C3).
 *
 * A page may have a layout but no saved panels: new pages do, and so does
 * every page that was converted from another shape. In that case the frames
 * come from the layout, with no ids, and an object with `panelId: null` still
 * sits in one of them. Saving those frames as real panels at open time would
 * light up Undo before the child did anything, so nothing is saved; the
 * renderer, the conversion and the reader all ask this file instead.
 *
 * Pure: no DOM, no Fabric.js and no editor.
 */
import { PAGE_SIZES } from '../../format/shapes.js';
import { panelsForLayout, reservesStoryText } from './layouts.js';

/** @typedef {{ id: string | null, x: number, y: number, w: number, h: number }} Frame */
/** @typedef {{ x: number, y: number, w: number, h: number, rotation?: number }} Boxed */

/**
 * The frames of a page: its saved panels if it has any, otherwise the frames
 * of its layout. Only the four numbers and the id are copied, so a caller can
 * never change the comic through the result.
 *
 * @param {{ page: { width: number, height: number } }} comic
 * @param {object} page  a format v3 page
 * @returns {Frame[]}
 */
export function effectivePanels(comic, page) {
  const saved = page && Array.isArray(page.panels) ? page.panels : [];
  if (saved.length) {
    return saved.map((p) => ({
      id: typeof p.id === 'string' ? p.id : null,
      x: p.x,
      y: p.y,
      w: p.w,
      h: p.h,
    }));
  }
  const pageSize = comic && comic.page ? comic.page : PAGE_SIZES.tall;
  const layout = page && typeof page.layout === 'string' ? page.layout : '1';
  return panelsForLayout(layout, pageSize, {
    titleBar: Boolean(page && page.titleBar),
    storyText: reservesStoryText(layout),
  }).map((r) => ({ id: null, x: r.x, y: r.y, w: r.w, h: r.h }));
}

/**
 * The axis-aligned box an object covers once it is turned, turning about its
 * top-left corner (the same corner Fabric.js uses). Flips do not change the
 * box; a tail that sticks out is looked at by the overflow check, not here.
 * @param {Boxed} object
 * @returns {{ x: number, y: number, w: number, h: number }}
 */
function rotatedBounds(object) {
  const w = Number(object.w) || 0;
  const h = Number(object.h) || 0;
  const x = Number(object.x) || 0;
  const y = Number(object.y) || 0;
  const degrees = Number(object.rotation) || 0;
  if (!degrees) return { x, y, w, h };
  const rad = (degrees * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const xs = [];
  const ys = [];
  for (const [px, py] of [[0, 0], [w, 0], [w, h], [0, h]]) {
    xs.push(x + px * cos - py * sin);
    ys.push(y + px * sin + py * cos);
  }
  const minX = Math.min(...xs);
  const minY = Math.min(...ys);
  return { x: minX, y: minY, w: Math.max(...xs) - minX, h: Math.max(...ys) - minY };
}

/**
 * @param {number} ax @param {number} ay @param {number} aw @param {number} ah
 * @param {{ x: number, y: number, w: number, h: number }} frame
 * @returns {number} the area both cover
 */
function overlapArea(ax, ay, aw, ah, frame) {
  const left = Math.max(ax, frame.x);
  const top = Math.max(ay, frame.y);
  const right = Math.min(ax + aw, frame.x + frame.w);
  const bottom = Math.min(ay + ah, frame.y + frame.h);
  if (right <= left || bottom <= top) return 0;
  return (right - left) * (bottom - top);
}

/**
 * Which frame an object belongs to, when it has no panel of its own: the frame
 * that holds its (turned) centre and at least 80% of its area. An object that
 * spans two frames — a background, or a picture across the page — gets -1 and
 * then follows the whole content area.
 *
 * @param {Boxed} object
 * @param {{ x: number, y: number, w: number, h: number }[]} frames
 * @returns {number} the index of the frame, or -1
 */
export function frameOf(object, frames) {
  if (!Array.isArray(frames) || frames.length === 0) return -1;
  const bounds = rotatedBounds(object);
  const area = bounds.w * bounds.h;
  if (!(area > 0)) return -1;
  const centreX = bounds.x + bounds.w / 2;
  const centreY = bounds.y + bounds.h / 2;
  const eps = 1e-6;
  for (let i = 0; i < frames.length; i++) {
    const frame = frames[i];
    const holdsCentre = centreX >= frame.x - eps && centreX <= frame.x + frame.w + eps &&
      centreY >= frame.y - eps && centreY <= frame.y + frame.h + eps;
    if (!holdsCentre) continue;
    if (overlapArea(bounds.x, bounds.y, bounds.w, bounds.h, frame) >= area * 0.8 - eps) return i;
  }
  return -1;
}
