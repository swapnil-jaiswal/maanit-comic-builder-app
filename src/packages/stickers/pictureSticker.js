/**
 * 🌟 My stickers: one picture the child made — from ✨ Make with ChatGPT, or one
 * kept in My cast — put on the page as a sticker.
 *
 * A sticker of the child's own is a picture with an object of its own kind:
 * `{ type: 'sticker', assetHash }` (docs/FORMAT.md, format v6). It is placed
 * the way every sticker is: longest side 200 page units, in the middle of the
 * panel the child is working in, and stepping 16 px aside when the last one
 * landed on the same spot, so a second tap is seen to do something. The picture
 * bytes, the comic's asset entry and the object go in as ONE undo step.
 *
 * The picture is COPIED into the comic (`comic.assets`), never linked to the
 * place it came from: a comic opened on another device shows its own sticker
 * whatever My cast or the device's picture store still holds.
 *
 * Pure of the UI: the library (./index.js), the ChatGPT flow
 * (../aipicture/index.js) and My cast (../mychars/cast.js) all place a picture
 * sticker through here, so the size, the frame and the fan-out are one rule.
 */
import { createObject } from '../../format/comic.js';
import { addObject } from '../../core/edits.js';
import { addAssetCommand } from '../../core/assetEdits.js';
import { effectivePanels } from '../panels/effective.js';

/** The longest side of a sticker, in page units — the same as a pack sticker. */
export const LONG_SIDE = 200;

/** How far a sticker steps aside when the last one landed on the same spot. */
export const STEP = 16;

/**
 * The frame a new sticker lands in: the panel of the selected object, or the
 * panel the selected object sits in, or the first panel of the page, or the
 * whole page when it has no frames at all. The same pick the sticker library
 * and the ChatGPT flow make, so a sticker lands in the same place whatever
 * brought it in.
 * @param {import('../../core/editor.js').Editor} editor
 * @returns {{ id: string | null, x: number, y: number, w: number, h: number }}
 */
export function stickerFrame(editor) {
  const page = editor.currentPage;
  const pageSize = editor.comic.page;
  const frames = effectivePanels(editor.comic, page);
  if (!frames.length) return { id: null, x: 0, y: 0, w: pageSize.width, h: pageSize.height };
  const chosen = new Set(editor.selection);
  const inside = (frame, x, y) => x >= frame.x && x <= frame.x + frame.w && y >= frame.y && y <= frame.y + frame.h;
  for (const object of page.objects) {
    if (!chosen.has(object.id)) continue;
    if (object.panelId) {
      const own = frames.find((f) => f.id === object.panelId);
      if (own) return own;
    }
    const hit = frames.find((f) => inside(f, object.x + object.w / 2, object.y + object.h / 2));
    if (hit) return hit;
  }
  return frames[0];
}

/** Where the last picture sticker of each editor went, so the next one steps aside. */
const lastDrops = new WeakMap();

/**
 * Forget where the last picture sticker went, so the next one lands in the
 * middle again — what a dialog does when it opens, so its first sticker is
 * always seen in the middle of the panel.
 * @param {import('../../core/editor.js').Editor} editor
 */
export function forgetLastDrop(editor) {
  lastDrops.delete(editor);
}

/**
 * Put a picture on the page as a sticker of the child's own, as one undo step.
 *
 * Give it the bytes (`blob`) of a picture the app has just made, or the `hash`
 * of one the device already holds (a sticker kept in My cast, whose size the
 * item records). The picture's asset entry is added to this comic either way,
 * so the comic carries its own copy.
 *
 * @param {import('../../core/editor.js').Editor} editor
 * @param {{ blob?: Blob | null, hash?: string | null, mime?: string,
 *   width?: number, height?: number, name?: string }} picture
 * @returns {Promise<object | null>} the new object, or null when the comic or
 *   the page changed while the picture was being saved
 */
export async function placePictureSticker(editor, { blob = null, hash = null, mime = '', width = 0, height = 0, name = '' } = {}) {
  if (!editor.assets) throw new Error('Pictures cannot be saved yet. Please try again in a moment.');
  const comic = editor.comic;
  const page = editor.currentPage;

  /** @type {{ hash: string, mime: string, width: number, height: number } | null} */
  let entry = null;
  if (blob) {
    entry = await editor.assets.put(blob, { width, height });
  } else if (typeof hash === 'string' && hash) {
    if (comic.assets && Object.prototype.hasOwnProperty.call(comic.assets, hash)) {
      entry = comic.assets[hash];
    } else {
      // A picture kept in My cast: its bytes are on the device, and the item
      // records the size. The comic gets its own entry for them.
      if (!(Number(width) > 0 && Number(height) > 0)) {
        throw new Error('That picture is missing, so it cannot be put on the page.');
      }
      // The cast item can outlive the picture it names (a swept store, another
      // device): ask the store before the comic is given an entry for it, so a
      // sticker that would show nothing is refused with words a child can read.
      const bytes = typeof editor.assets.get === 'function'
        ? await editor.assets.get(hash).catch(() => null)
        : null;
      if (!bytes && typeof editor.assets.has === 'function') {
        const there = await editor.assets.has(hash).catch(() => false);
        if (!there) throw new Error('That picture is missing, so it cannot be put on the page.');
      }
      if (!bytes && typeof editor.assets.has !== 'function') {
        throw new Error('That picture is missing, so it cannot be put on the page.');
      }
      let type = mime || (bytes && bytes.type) || '';
      entry = {
        hash,
        mime: type === 'image/jpeg' ? 'image/jpeg' : 'image/png',
        width: Math.round(Number(width)),
        height: Math.round(Number(height)),
      };
    }
  }
  if (!entry) throw new Error('There is no picture to put on the page.');
  if (editor.comic !== comic || !comic.pages.includes(page)) return null;

  const frame = stickerFrame(editor);
  const side = Math.max(Number(entry.width) || LONG_SIDE, Number(entry.height) || LONG_SIDE);
  const scale = LONG_SIDE / side;
  const w = Math.max(1, Math.round((Number(entry.width) || LONG_SIDE) * scale));
  const h = Math.max(1, Math.round((Number(entry.height) || LONG_SIDE) * scale));
  let x = Math.round(frame.x + (frame.w - w) / 2);
  let y = Math.round(frame.y + (frame.h - h) / 2);
  const last = lastDrops.get(editor);
  if (last && last.pageId === page.id && last.panelId === frame.id && x <= last.x && y <= last.y) {
    const stepX = last.x + STEP;
    const stepY = last.y + STEP;
    // Keep stepping while there is room, so taps three, four and five fan out
    // instead of bouncing back to the middle; once the step would leave the
    // frame, start again from the middle.
    if (stepX >= frame.x && stepY >= frame.y && stepX + w <= frame.x + frame.w && stepY + h <= frame.y + frame.h) {
      x = stepX;
      y = stepY;
    }
  }

  const object = createObject('sticker', {
    assetHash: entry.hash,
    x,
    y,
    w,
    h,
    panelId: frame.id,
    tint: null,
  });
  editor.stack.sealLast();
  editor.stack.transaction(`put ${name || 'my sticker'}`, () => {
    editor.stack.execute(addAssetCommand(comic, entry, 'add my sticker'));
    editor.stack.execute(addObject(comic, page.id, object));
  });
  editor.stack.sealLast();
  editor.select([object.id]);
  lastDrops.set(editor, { pageId: page.id, panelId: frame.id, x: object.x, y: object.y });
  return object;
}
