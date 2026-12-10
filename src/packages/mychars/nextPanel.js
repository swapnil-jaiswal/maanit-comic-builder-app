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
import { addObject, addPage } from '../../core/edits.js';
import { createPage, newId } from '../../format/comic.js';
import { effectivePanels, frameOf } from '../panels/effective.js';
import { readingOrder } from '../publish/panelOrder.js';

/** @typedef {{ id: string | null, x: number, y: number, w: number, h: number }} Frame */
/** @typedef {{ x: number, y: number, w: number, h: number, panelId: string | null }} Box */

/**
 * The axis-aligned box an object covers once it is turned, turning about its
 * top-left corner exactly as frameOf (panels/effective.js) measures it. Copied
 * here, not imported, because that file keeps it private: the rules below must
 * read the same box the frame was found with, or a turned hero is measured by
 * the corner its x/y names and shrinks for no reason.
 * @param {{ x: number, y: number, w: number, h: number, rotation?: number }} object
 * @returns {{ x: number, y: number, w: number, h: number }}
 */
function turnedBounds(object) {
  const w = Number(object && object.w) || 0;
  const h = Number(object && object.h) || 0;
  const x = Number(object && object.x) || 0;
  const y = Number(object && object.y) || 0;
  const degrees = Number(object && object.rotation) || 0;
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
 * The frame an object sits in: the frame that holds its box (frameOf, so a
 * turned object is measured by the box it really covers), and only when that
 * finds nothing, the frame its `panelId` names.
 *
 * frameOf comes first on purpose: `panelId` is what the object was placed in
 * and is never updated when a child drags it across a panel line, so it goes
 * stale the moment a figure is dragged into the next panel. The box cannot.
 * @param {object} object
 * @param {Frame[]} frames
 * @returns {number} the index of the frame, or -1
 */
function frameIndexOf(object, frames) {
  const found = frameOf(object, frames);
  if (found >= 0) return found;
  const panelId = object && object.panelId;
  if (typeof panelId === 'string' && panelId) {
    for (let i = 0; i < frames.length; i++) if (frames[i].id === panelId) return i;
  }
  return -1;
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
  // Everything is measured on the turned box, the same one frameOf found the
  // panel with: a hero turned round has its x/y at the far corner, so the raw
  // corner would read as a huge left offset and shrink the copy for nothing.
  const bounds = turnedBounds(object);
  const left = bounds.x - (Number(fromFrame && fromFrame.x) || 0);
  const feet = bounds.y + bounds.h;
  const gap = (Number(fromFrame && fromFrame.y) + Number(fromFrame && fromFrame.h)) - feet;
  const atX = Number(toFrame && toFrame.x) || 0;
  const atY = Number(toFrame && toFrame.y) || 0;
  const fitW = Math.max(1, Number(toFrame && toFrame.w) || 1);
  const fitH = Math.max(1, Number(toFrame && toFrame.h) || 1);
  // The room the copy needs to stand exactly where it stood before: its own
  // box plus the offsets it hangs into. Anything too big shrinks by one factor
  // for both sides, so the character is never squashed.
  const needW = bounds.w + Math.abs(left);
  const needH = bounds.h + Math.abs(gap);
  const scale = Math.min(1, fitW / needW, fitH / needH);
  const w = Math.max(1, Math.round(width * scale));
  const h = Math.max(1, Math.round(height * scale));
  const boxW = Math.max(1, Math.round(bounds.w * scale));
  const boxH = Math.max(1, Math.round(bounds.h * scale));
  const x = clamp(Math.round(atX + left * scale), atX, atX + fitW - boxW);
  const y = clamp(Math.round(atY + fitH - gap * scale - boxH), atY, atY + fitH - boxH);
  // Back from the box to the object's own corner, the same way frameOf got
  // there: a turned copy keeps the turned shape it had.
  return {
    x: Math.round(x + (Number(object && object.x) - bounds.x) * scale),
    y: Math.round(y + (Number(object && object.y) - bounds.y) * scale),
    w,
    h,
    panelId: toFrame && typeof toFrame.id === 'string' ? toFrame.id : null,
  };
}

/**
 * The copy of an object, in the box it gets.
 *
 * A copy is its own thing: it keeps the character, the pose, the flip and the
 * picture, and drops the id and any id that ties it to other objects — a bubble
 * that shares a `joinId` with its neighbours would otherwise join a group of
 * its own, drawn as a line across the page (docs/FORMAT.md, `joinId`).
 * @param {object} object
 * @param {Box} box
 * @returns {object}
 */
function copyOf(object, box) {
  const copy = { ...JSON.parse(JSON.stringify(object)), id: newId('obj'), ...box };
  delete copy.joinId;
  return copy;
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
  const copy = copyOf(object, box);
  editor.stack.sealLast();
  editor.stack.transaction('next panel', () => {
    editor.stack.execute(addObject(comic, page.id, copy));
  });
  editor.stack.sealLast();
  editor.select([copy.id]);
  return { object: copy };
}

/**
 * The child said yes to "📄 Add a page?": the page and the copy in its first
 * panel, in ONE 'next panel' step, so one Ctrl+Z takes both away again.
 *
 * The copy stands where it stood in the panel it came from (carryBox), on the
 * new page's first frame, and it is selected — the child asked for the same
 * hero one panel later, not for an empty page. A comic at its page limit adds
 * nothing at all: addPage refuses inside the transaction, every command already
 * run is rolled back, and the reason is thrown to the caller to say.
 * @param {import('../../core/editor.js').Editor} editor
 * @param {string} objectId
 * @returns {{ object: object, page: object }}
 */
export function copyToNewPage(editor, objectId) {
  const comic = editor.comic;
  const page = editor.currentPage;
  const object = page && Array.isArray(page.objects)
    ? page.objects.find((o) => o && o.id === objectId)
    : null;
  if (!object) throw new Error('That thing is not on this page any more.');
  const frames = effectivePanels(comic, page);
  const from = frameIndexOf(object, frames);
  if (from < 0) throw new Error('That thing is not in a panel on this page any more.');
  const made = createPage('story', '1');
  const first = effectivePanels(comic, made)[0];
  if (!first) throw new Error('That page could not be made. Please try again.');
  const copy = copyOf(object, carryBox(object, frames[from], first));
  const at = comic.pages.findIndex((p) => p.id === page.id);
  editor.stack.sealLast();
  editor.stack.transaction('next panel', () => {
    editor.stack.execute(addPage(comic, made, at < 0 ? undefined : at + 1));
    editor.stack.execute(addObject(comic, made.id, copy));
  });
  editor.stack.sealLast();
  editor.setCurrentPage(made.id);
  editor.select([copy.id]);
  // addPage stores its own copy of the page, so hand back the one in the comic.
  const landed = comic.pages.find((p) => p.id === made.id) || made;
  return { object: copy, page: landed };
}
