/**
 * Where a new picture goes: which panel, and what box inside it (plan
 * "right place", piece A0).
 *
 * One helper for the paste card, Keep it, Next panel and the recent tray, so
 * a picture always lands in the same place whoever puts it there. Pure: no
 * DOM, no Fabric.js and no editor. Page coordinates only; the drop handler
 * turns a pointer into them with the canvas.
 */
import { effectivePanels } from '../packages/panels/effective.js';
import { fitInBox, panelForPaste } from '../packages/images/paste.js';
import { isPanelColour } from '../packages/panels/isColour.js';

/** Share of the panel height a new character stands at. */
export const CHARACTER_SHARE = 0.8;
/** Share of the panel height a new object gets. */
export const OBJECT_SHARE = 0.35;
/** Gap between the feet and the panel's bottom edge, as a share of the panel height. */
export const FLOOR_GAP = 0.04;
/** Widest a character or object may be, as a share of the panel width. */
export const SIDE_SHARE = 0.9;
/** The three kinds a picture can come in as. */
export const KINDS = Object.freeze(['character', 'object', 'background']);

/** @typedef {{ id: string | null, x: number, y: number, w: number, h: number }} Frame */
/** @typedef {{ x: number, y: number }} Point  page coordinates, not screen */

/**
 * The whole page as a frame (id null), for a page with no panels.
 * @param {{ width: number, height: number }} pageSize  comic.page
 * @returns {Frame}
 */
export function pageFrame(pageSize) {
  const size = pageSize && typeof pageSize === 'object' ? pageSize : {};
  const width = Number(size.width);
  const height = Number(size.height);
  return {
    id: null,
    x: 0,
    y: 0,
    w: Number.isFinite(width) ? width : 0,
    h: Number.isFinite(height) ? height : 0,
  };
}

/**
 * The frame a point is in (edges count as inside); the last one in the list wins
 * when frames overlap, as the one drawn on top. Null when it is in none.
 * @param {Frame[]} frames
 * @param {Point | null | undefined} point
 * @returns {Frame | null}
 */
export function frameAt(frames, point) {
  if (!Array.isArray(frames) || !point || typeof point !== 'object') return null;
  const x = Number(point.x);
  const y = Number(point.y);
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
  let found = null;
  for (const frame of frames) {
    if (!frame) continue;
    const fx = Number(frame.x);
    const fy = Number(frame.y);
    const fw = Number(frame.w);
    const fh = Number(frame.h);
    if (!(Number.isFinite(fx) && Number.isFinite(fy) && Number.isFinite(fw) && Number.isFinite(fh))) continue;
    // Edges count as inside, so a panel drawn on a pixel line still catches it.
    if (x >= fx && x <= fx + fw && y >= fy && y <= fy + fh) found = frame;
  }
  return found;
}

/**
 * Which panel a new thing goes into. Order: the panel under the pointer, else the
 * selected object's panel (one object selected), else the remembered panel, else
 * the panel the page itself points at: the only frame, else the one under the
 * page's middle, else the largest. The page only when it has no panels at all.
 * Never null. Frames come from effectivePanels, so a fresh page whose
 * panels are only its layout still has panels (their id is null).
 * @param {object} comic
 * @param {object} page
 * @param {{ point?: Point | null, selected?: object[], rememberedId?: string | null }} [where]
 * @returns {Frame}
 */
export function targetFrame(comic, page, where = {}) {
  const opts = where || {};
  const frames = effectivePanels(comic, page);

  const underPointer = frameAt(frames, opts.point);
  if (underPointer) return underPointer;

  // One selected object: its panel, else the frame its centre is in. This is
  // the paste rule the app already has, walked over the effective frames.
  const chosen = panelForPaste({ panels: frames }, opts.selected, opts.rememberedId);
  if (chosen) return chosen;

  // Nothing on the page says which panel the child means. The page itself is
  // only right when it has no panels at all: a fresh page's panels come from
  // its layout and carry no id, so a remembered id can never match one, and a
  // picture put "on the page" would be drawn across every panel and hang over
  // their floor. So pick a panel: the only one there is, else the one under the
  // page's middle, else the largest.
  if (frames.length === 1) return frames[0];
  if (frames.length > 1) {
    const size = comic && comic.page ? comic.page : {};
    const middle = { x: Number(size.width) / 2, y: Number(size.height) / 2 };
    return frameAt(frames, middle) || largestFrame(frames);
  }

  return pageFrame(comic && comic.page);
}

/**
 * The biggest frame of a list, the first of equals.
 * @param {Frame[]} frames
 * @returns {Frame}
 */
function largestFrame(frames) {
  let best = frames[0];
  let area = -1;
  for (const frame of frames) {
    if (!frame) continue;
    const size = Number(frame.w) * Number(frame.h);
    if (Number.isFinite(size) && size > area) {
      area = size;
      best = frame;
    }
  }
  return best;
}

/**
 * The box for a new thing inside a frame. Whole numbers.
 * - 'character': CHARACTER_SHARE of the frame height (narrowed to SIDE_SHARE of the width if
 *   needed, shape kept), centred left-right, feet FLOOR_GAP above the frame's bottom edge.
 * - 'object': the same with OBJECT_SHARE.
 * - 'background': exactly the frame (the caller crops the pixels with coverCrop first).
 * panelId is the frame's id (null for a layout frame or the page).
 * @param {'character'|'object'|'background'} kind
 * @param {number} width   picture width in px (> 0)
 * @param {number} height  picture height in px (> 0)
 * @param {Frame} frame
 * @returns {{ x: number, y: number, w: number, h: number, panelId: string | null }}
 * @throws {Error} unknown kind, or a non-positive size (same words as images/paste.js fitInBox)
 */
export function placeInFrame(kind, width, height, frame) {
  if (!KINDS.includes(kind)) throw new Error(`Unknown picture kind "${String(kind)}"`);
  const w = Number(width);
  const h = Number(height);
  if (!Number.isFinite(w) || !Number.isFinite(h) || w <= 0 || h <= 0) {
    throw new Error('A picture needs a positive width and height.');
  }
  const box = frame && typeof frame === 'object' ? frame : {};
  const fx = Number(box.x) || 0;
  const fy = Number(box.y) || 0;
  const fw = Number(box.w);
  const fh = Number(box.h);
  if (!Number.isFinite(fw) || !Number.isFinite(fh) || fw <= 0 || fh <= 0) {
    throw new Error('A panel needs a positive width and height.');
  }
  const panelId = typeof box.id === 'string' && box.id ? box.id : null;

  if (kind === 'background') {
    return { x: Math.round(fx), y: Math.round(fy), w: Math.round(fw), h: Math.round(fh), panelId };
  }

  const share = kind === 'character' ? CHARACTER_SHARE : OBJECT_SHARE;
  // Shape kept, grown or shrunk to the share of the height, and never wider
  // than SIDE_SHARE of the frame: fitting into that box does both.
  const fit = fitInBox(w, h, { x: fx, y: fy, w: fw * SIDE_SHARE, h: fh * share });
  return {
    x: Math.round(fx + (fw - fit.w) / 2),
    y: Math.round(fy + fh - fit.h - fh * FLOOR_GAP),
    w: fit.w,
    h: fit.h,
    panelId,
  };
}

/**
 * The centred part of a picture that has the frame's shape ("cover"): the whole
 * width or the whole height is kept, the other is cut evenly from both sides.
 * @param {number} width
 * @param {number} height
 * @param {{ w: number, h: number }} frame
 * @returns {{ sx: number, sy: number, sw: number, sh: number }}  whole numbers, sw/sh >= 1
 */
export function coverCrop(width, height, frame) {
  const w = Number(width);
  const h = Number(height);
  if (!Number.isFinite(w) || !Number.isFinite(h) || w <= 0 || h <= 0) {
    throw new Error('A picture needs a positive width and height.');
  }
  const shape = frame && typeof frame === 'object' ? frame : {};
  const fw = Number(shape.w);
  const fh = Number(shape.h);
  if (!Number.isFinite(fw) || !Number.isFinite(fh) || fw <= 0 || fh <= 0) {
    throw new Error('A panel needs a positive width and height.');
  }
  const aspect = fw / fh; // the shape wanted
  let sw;
  let sh;
  if (w / h > aspect) {
    // Wider than the frame: keep the whole height, cut the sides.
    sh = Math.round(h);
    sw = Math.max(1, Math.min(Math.round(h * aspect), Math.round(w)));
  } else {
    // Taller than the frame (or exactly its shape): keep the width, cut top and bottom.
    sw = Math.round(w);
    sh = Math.max(1, Math.min(Math.round(w / aspect), Math.round(h)));
  }
  return {
    sx: Math.max(0, Math.min(Math.round((w - sw) / 2), Math.round(w) - sw)),
    sy: Math.max(0, Math.min(Math.round((h - sh) / 2), Math.round(h) - sh)),
    sw,
    sh,
  };
}

/**
 * The stacking index for a background: just above the panel-colour objects
 * (they must stay at the very back), below everything else. It is the first
 * object that is not a panel colour, so a caption or a picture that happens to
 * sit before the panel colours still stays in front of the background.
 * @param {{ objects: object[] }} page
 * @returns {number}
 */
export function backIndex(page) {
  const objects = page && Array.isArray(page.objects) ? page.objects : [];
  for (let i = 0; i < objects.length; i += 1) {
    if (!isPanelColour(objects[i])) return i;
  }
  return objects.length;
}

/**
 * All of it in one call, for the paste card, Keep it, Next panel and the tray.
 * @param {object} comic
 * @param {object} page
 * @param {'character'|'object'|'background'} kind
 * @param {number} width
 * @param {number} height
 * @param {{ point?: Point|null, selected?: object[], rememberedId?: string|null }} [where]
 * @returns {{ frame: Frame, box: { x: number, y: number, w: number, h: number, panelId: string | null },
 *             index: number | undefined, crop: { sx: number, sy: number, sw: number, sh: number } | null }}
 *   index is backIndex(page) for a background, else undefined (= on top);
 *   crop is coverCrop for a background, else null. For a background `box` is the frame.
 */
export function placement(comic, page, kind, width, height, where = {}) {
  const frame = targetFrame(comic, page, where);
  const box = placeInFrame(kind, width, height, frame);
  const background = kind === 'background';
  return {
    frame,
    box,
    index: background ? backIndex(page) : undefined,
    crop: background ? coverCrop(width, height, frame) : null,
  };
}
