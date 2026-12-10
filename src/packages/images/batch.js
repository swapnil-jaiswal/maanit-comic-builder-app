/**
 * Many pictures at once (shortcut #7): which of the dropped files are usable
 * and where each one goes, as pure rules.
 *
 * No DOM, no Fabric.js and no editor, so test/packages/batch-import.test.js
 * can check the whole batch without a browser. The tray that shows the plan
 * lives in ./batchDialog.js.
 */
import { checkPictureFile } from './files.js';
import { readingOrder } from '../publish/panelOrder.js';

/** The most pictures one drop or one paste may bring in. */
export const MAX_BATCH = 12;

/** The words for a picture left out because the batch was already full. */
export const TOO_MANY_MESSAGE = `Up to ${MAX_BATCH} pictures at once. Please try again with fewer.`;

/** Kinds a picture can be brought in as. */
const KINDS = Object.freeze(['character', 'object', 'background']);

/**
 * A list of files as a plain array: a FileList and a DataTransfer's file list
 * are walked by index, since neither has the array methods in a browser.
 * @param {unknown} list
 * @returns {object[]}
 */
function listOf(list) {
  if (!list || typeof list !== 'object') return [];
  const length = Number(list.length);
  if (!Number.isFinite(length) || length <= 0) return [];
  const files = [];
  for (let i = 0; i < length; i += 1) {
    const file = list[i];
    if (file) files.push(file);
  }
  return files;
}

/**
 * The pictures a batch may use, and the ones it may not.
 *
 * The order given is kept, and the first `MAX_BATCH` good pictures are taken;
 * a file refused by the picture checks (not a PNG or JPEG, empty, too big)
 * never counts against that limit.
 * @param {{ length: number, [index: number]: File } | File[] | null | undefined} fileList
 *   a drop's dataTransfer.files, a clipboard's files, or an array
 * @returns {{ ok: File[], refused: { name: string, reason: string }[] }}
 */
export function batchFiles(fileList) {
  /** @type {File[]} */
  const ok = [];
  /** @type {{ name: string, reason: string }[]} */
  const refused = [];
  for (const file of listOf(fileList)) {
    const name = typeof file.name === 'string' && file.name ? file.name : 'That picture';
    const check = checkPictureFile(file);
    if (!check.ok) {
      refused.push({ name, reason: check.message });
      continue;
    }
    if (ok.length >= MAX_BATCH) {
      refused.push({ name, reason: TOO_MANY_MESSAGE });
      continue;
    }
    ok.push(file);
  }
  return { ok, refused };
}

/**
 * The frames of a page in the order a child reads them.
 * @param {object[]} frames
 * @returns {object[]}
 */
function framesInReadingOrder(frames) {
  if (!Array.isArray(frames)) return [];
  return readingOrder(frames).map((index) => frames[index]).filter(Boolean);
}

/**
 * Where each picture of a batch goes.
 *
 * Characters and backgrounds each walk the panels in reading order, one
 * picture per panel, and start again at the first panel when there are more
 * pictures than panels; objects all go into the selected panel, else the first
 * one. A page with no frames leaves every frame null (the page itself).
 * @param {{ name?: string, kind?: string }[]} items  the pictures kept, in order
 * @param {{ id: string | null, x: number, y: number, w: number, h: number }[]} frames
 *   the page's frames, from effectivePanels
 * @param {{ selectedId?: string | null }} [where]  the panel the child has selected
 * @returns {{ item: object, kind: 'character'|'object'|'background', frame: object | null }[]}
 */
export function batchPlan(items, frames, where = {}) {
  const order = framesInReadingOrder(frames);
  const selectedId = where && typeof where.selectedId === 'string' ? where.selectedId : null;
  const selected = selectedId ? order.find((frame) => frame.id === selectedId) || null : null;
  let characters = 0;
  let backgrounds = 0;
  /** @type {{ item: object, kind: string, frame: object | null }[]} */
  const plan = [];
  for (const item of Array.isArray(items) ? items : []) {
    if (!item) continue;
    const kind = KINDS.includes(item.kind) ? item.kind : 'object';
    let frame = null;
    if (kind === 'character') {
      if (order.length) frame = order[characters % order.length];
      characters += 1;
    } else if (kind === 'background') {
      if (order.length) frame = order[backgrounds % order.length];
      backgrounds += 1;
    } else {
      frame = selected || order[0] || null;
    }
    plan.push({ item, kind, frame });
  }
  return plan;
}
