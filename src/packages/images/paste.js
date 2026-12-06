/**
 * Where a clipboard picture goes (plan AI-CHATGPT "Ctrl+V paste and the
 * target panel", piece ai-3).
 *
 * Pure functions only: a clipboard's data, a page and its panels are plain
 * objects, so the rules are unit-tested without a browser. The listener that
 * reads the real clipboard lives in ./index.js.
 */
import { placeOnPage } from './resize.js';

/**
 * The start of the text/plain value the app puts on the clipboard when the
 * child copies objects. A paste that starts with it is the app's own copy,
 * not a picture from another program.
 */
export const APP_MARKER_PREFIX = 'comic-studio:objects:';

/** The two picture types a paste accepts, like the picture tool. */
const PICTURE_TYPES = Object.freeze(['image/png', 'image/jpeg']);

/** @param {unknown} value @returns {boolean} is it a png or jpeg file-ish thing? */
function isPicture(value) {
  return !!value && typeof value === 'object' && PICTURE_TYPES.includes(/** @type {{type?: unknown}} */ (value).type);
}

/**
 * The first PNG or JPEG in a paste event's clipboard. Other picture types
 * (gif, webp, svg) are refused: the picture store only takes these two.
 *
 * `items` and `files` are a DataTransferItemList and a FileList in a browser,
 * not arrays, but tests hand in plain arrays, so both are walked by index.
 * @param {DataTransfer | null | undefined} data `event.clipboardData`
 * @returns {File | null}
 */
export function clipboardPicture(data) {
  if (!data || typeof data !== 'object') return null;
  const items = data.items;
  if (items && typeof items.length === 'number') {
    for (let i = 0; i < items.length; i += 1) {
      const item = items[i];
      if (!item || item.kind !== 'file' || typeof item.getAsFile !== 'function') continue;
      const file = item.getAsFile();
      if (isPicture(file)) return file;
    }
  }
  const files = data.files;
  if (files && typeof files.length === 'number') {
    for (let i = 0; i < files.length; i += 1) {
      if (isPicture(files[i])) return files[i];
    }
  }
  return null;
}

/**
 * Did the app itself put this on the clipboard (a copy of objects rather
 * than a picture from somewhere else)?
 * @param {DataTransfer | null | undefined} data `event.clipboardData`
 * @returns {boolean}
 */
export function hasAppMarker(data) {
  if (!data || typeof data !== 'object' || typeof data.getData !== 'function') return false;
  try {
    const text = data.getData('text/plain');
    return typeof text === 'string' && text.indexOf(APP_MARKER_PREFIX) === 0;
  } catch {
    return false; // a clipboard that refuses to be read is not ours
  }
}

/**
 * A picture's size in a box: shrunk or grown to fit inside it, the shape
 * kept, centred. Whole numbers, so a picture lands on pixel edges.
 * @param {number} width  picture width in pixels
 * @param {number} height picture height in pixels
 * @param {{ x: number, y: number, w: number, h: number }} box
 * @returns {{ x: number, y: number, w: number, h: number }}
 */
export function fitInBox(width, height, box) {
  const w = Number(width);
  const h = Number(height);
  const bw = Number(box && box.w);
  const bh = Number(box && box.h);
  if (!Number.isFinite(w) || !Number.isFinite(h) || w <= 0 || h <= 0) {
    throw new Error('A picture needs a positive width and height.');
  }
  if (!Number.isFinite(bw) || !Number.isFinite(bh) || bw <= 0 || bh <= 0) {
    throw new Error('A panel needs a positive width and height.');
  }
  const scale = Math.min(bw / w, bh / h);
  const outW = Math.max(1, Math.round(w * scale));
  const outH = Math.max(1, Math.round(h * scale));
  return {
    x: Math.round(Number(box.x) + (bw - outW) / 2),
    y: Math.round(Number(box.y) + (bh - outH) / 2),
    w: outW,
    h: outH,
  };
}

/**
 * Where a pasted picture goes: inside the panel when there is one, otherwise
 * the same place the picture tool puts it on the page.
 * @param {number} width  picture width in pixels
 * @param {number} height picture height in pixels
 * @param {{ width: number, height: number }} pageSize
 * @param {{ id: string, x: number, y: number, w: number, h: number } | null | undefined} panel
 * @returns {{ x: number, y: number, w: number, h: number, panelId: string | null }}
 */
export function pastePlace(width, height, pageSize, panel) {
  if (panel) return { ...fitInBox(width, height, panel), panelId: panel.id };
  return { ...placeOnPage(width, height, pageSize.width, pageSize.height), panelId: null };
}

/**
 * Which panel a paste goes into: the panel of the one selected object, else
 * the panel its centre is in, else the panel this page last used. Null means
 * the page itself.
 * @param {{ id: string, panels?: object[] } | null | undefined} page
 * @param {object[]} selected the selected objects of that page
 * @param {string | null | undefined} rememberedId panel remembered for this page
 * @returns {object | null}
 */
export function panelForPaste(page, selected, rememberedId) {
  if (!page || !Array.isArray(page.panels)) return null;
  const panels = page.panels;
  const chosen = Array.isArray(selected) ? selected : [];
  if (chosen.length === 1 && chosen[0] && typeof chosen[0] === 'object') {
    const object = chosen[0];
    if (object.panelId) {
      for (const panel of panels) if (panel && panel.id === object.panelId) return panel;
    }
    const cx = Number(object.x) + Number(object.w) / 2;
    const cy = Number(object.y) + Number(object.h) / 2;
    if (Number.isFinite(cx) && Number.isFinite(cy)) {
      for (const panel of panels) {
        if (!panel) continue;
        const x = Number(panel.x);
        const y = Number(panel.y);
        const w = Number(panel.w);
        const h = Number(panel.h);
        if (!(Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(w) && Number.isFinite(h))) continue;
        // Edges count as inside, so a panel drawn on a pixel line still catches it.
        if (cx >= x && cx <= x + w && cy >= y && cy <= y + h) return panel;
      }
    }
  }
  if (rememberedId) {
    for (const panel of panels) if (panel && panel.id === rememberedId) return panel;
  }
  return null;
}

/**
 * One panel per page, in memory only: nothing is stored and a reload forgets
 * it. The AI picture dialog sets it when it copies a request for a panel.
 * @type {Map<string, string>}
 */
const remembered = new Map();

/**
 * Remember the panel this page should paste into. A null or empty id forgets it.
 * @param {string | null | undefined} pageId
 * @param {string | null | undefined} panelId
 */
export function rememberPanel(pageId, panelId) {
  if (typeof pageId !== 'string' || !pageId) return;
  if (typeof panelId === 'string' && panelId) remembered.set(pageId, panelId);
  else remembered.delete(pageId);
}

/**
 * True while a Ctrl+V has already been answered by the objects package's
 * 100 ms fallback: the late 'paste' event for that same keypress must not put
 * a picture on the page as well. The objects package sets it and clears it
 * again shortly after, and clears it at the start of the next Ctrl+V.
 * @type {boolean}
 */
let objectsFallback = false;

/**
 * Note that the objects package's fallback pasted for the keypress now
 * arriving (or that a new keypress has started, which clears it).
 * @param {boolean} pasted
 */
export function noteObjectsFallbackPasted(pasted) {
  objectsFallback = pasted === true;
}

/** Did the objects package's fallback already answer this Ctrl+V? @returns {boolean} */
export function objectsFallbackPasted() {
  return objectsFallback;
}

/**
 * The panel remembered for a page.
 * @param {string | null | undefined} pageId
 * @returns {string | null}
 */
export function rememberedPanel(pageId) {
  if (typeof pageId !== 'string' || !pageId) return null;
  const panelId = remembered.get(pageId);
  return panelId === undefined ? null : panelId;
}

/** Forget every page's panel (tests, and a comic being closed). */
export function forgetPanels() {
  remembered.clear();
}
