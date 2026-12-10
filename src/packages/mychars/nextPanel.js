/**
 * "➡️ Next panel": the same character again, one panel later (shortcut #2).
 *
 * A child who has drawn Hero in panel 1 wants Hero in panel 2 at the same
 * size, off the same floor, so this file copies the object into the next panel
 * of the reading order. Nothing here touches the DOM, Fabric.js or the canvas:
 * the button and the keys live in mychars/index.js, and the boxes are worked
 * out from the comic alone, so the rule is unit-tested in a node environment.
 *
 * Reading order and the frames themselves come from the code that already
 * knows them: effectivePanels (panels/effective.js) hands out the frames of a
 * page whether its panels are saved or only its layout, and readingOrder
 * (publish/panelOrder.js) is the order the reader uses.
 */
import { addObject } from '../../core/edits.js';
import { newId } from '../../format/comic.js';
import { effectivePanels, frameOf } from '../panels/effective.js';
import { readingOrder } from '../publish/panelOrder.js';

/** @typedef {{ id: string | null, x: number, y: number, w: number, h: number }} Frame */
/** @typedef {{ x: number, y: number, w: number, h: number, panelId: string | null }} Box */

/**
 * The frame an object sits in: its own panel when that panel is still there,
 * otherwise the frame that holds it (frameOf, so a turned object is measured
 * by the box it really covers).
 * @param {object} object
 * @param {Frame[]} frames
 * @returns {number} the index of the frame, or -1
 */
function frameIndexOf(object, frames) {
  const panelId = object && object.panelId;
  if (typeof panelId === 'string' && panelId) {
    for (let i = 0; i < frames.length; i++) if (frames[i].id === panelId) return i;
  }
  return frameOf(object, frames);
}

/**
 * @param {number} value
 * @param {number} low
 * @param {number} high
 * @returns {number}
 */
function clamp(value, low, high) {
  return Math.min(Math.max(value, low), Math.max(low, high));
}

/**
 * The frame after the one this object is in, in reading order.
 *
 * Null at the last panel — or when the object is in no panel at all, such as a
 * picture that covers the whole page: there is no "next" for it, and the pose
 * bar offers "📄 Add a page?" instead.
 * @param {object} comic
 * @param {object} page
 * @param {object} object
 * @returns {{ frame: Frame, index: number } | null}
 */
export function nextFrameOf(comic, page, object) {
  const frames = effectivePanels(comic, page);
  if (!frames.length) return null;
  const from = frameIndexOf(object, frames);
  if (from < 0) return null;
  const order = readingOrder(frames);
  const at = order.indexOf(from);
  if (at < 0 || at + 1 >= order.length) return null;
  const index = order[at + 1];
  return { frame: frames[index], index };
}

/**
 * The box the copy gets in the next panel.
 *
 * The copy keeps the object's size, its distance from the panel's left edge
 * and its feet-to-floor gap, so Hero lands the same way in a panel of the same
 * size. A panel too small for that shrinks the copy with its shape kept — the
 * offset and the gap shrink with it, so Hero still stands the same way — and
 * the copy is never left hanging outside the frame.
 * @param {{ x: number, y: number, w: number, h: number }} object
 * @param {Frame} fromFrame
 * @param {Frame} toFrame
 * @returns {Box}
 */
export function carryBox(object, fromFrame, toFrame) {
  const width = Math.max(1, Number(object && object.w) || 0);
  const height = Math.max(1, Number(object && object.h) || 0);
  const left = (Number(object && object.x) || 0) - (Number(fromFrame && fromFrame.x) || 0);
  const feet = (Number(object && object.y) || 0) + (Number(object && object.h) || 0);
  const gap = (Number(fromFrame && fromFrame.y) + Number(fromFrame && fromFrame.h)) - feet;
  const atX = Number(toFrame && toFrame.x) || 0;
  const atY = Number(toFrame && toFrame.y) || 0;
  const fitW = Math.max(1, Number(toFrame && toFrame.w) || 1);
  const fitH = Math.max(1, Number(toFrame && toFrame.h) || 1);
  // The room the copy needs to stand exactly where it stood before: its own
  // size plus the offsets it hangs into. Anything too big shrinks by one
  // factor for both sides, so the character is never squashed.
  const needW = width + Math.abs(left);
  const needH = height + Math.abs(gap);
  const scale = Math.min(1, fitW / needW, fitH / needH);
  const w = Math.max(1, Math.round(width * scale));
  const h = Math.max(1, Math.round(height * scale));
  const x = clamp(Math.round(atX + left * scale), atX, atX + fitW - w);
  const y = clamp(Math.round(atY + fitH - gap * scale - h), atY, atY + fitH - h);
  return { x, y, w, h, panelId: toFrame && typeof toFrame.id === 'string' ? toFrame.id : null };
}

/**
 * Put a copy of an object in the next panel, in one undo step.
 *
 * Same character, same pose, same flip and the same picture; only the id and
 * the box are new, and the copy is selected so the child can carry on from it.
 * At the last panel nothing is added and the caller gets `atEnd`, so the pose
 * bar can ask about a new page instead of adding one by itself.
 * @param {import('../../core/editor.js').Editor} editor
 * @param {string} objectId
 * @returns {{ object: object } | { atEnd: true }}
 */
export function copyToNextPanel(editor, objectId) {
  const comic = editor.comic;
  const page = editor.currentPage;
  const object = page && Array.isArray(page.objects)
    ? page.objects.find((o) => o && o.id === objectId)
    : null;
  if (!object) throw new Error('That thing is not on this page any more.');
  const next = nextFrameOf(comic, page, object);
  if (!next) return { atEnd: true };
  const frames = effectivePanels(comic, page);
  const fromFrame = frames[frameIndexOf(object, frames)];
  const box = carryBox(object, fromFrame, next.frame);
  const copy = { ...JSON.parse(JSON.stringify(object)), id: newId('obj'), ...box };
  editor.stack.sealLast();
  editor.stack.transaction('next panel', () => {
    editor.stack.execute(addObject(comic, page.id, copy));
  });
  editor.stack.sealLast();
  editor.select([copy.id]);
  return { object: copy };
}
