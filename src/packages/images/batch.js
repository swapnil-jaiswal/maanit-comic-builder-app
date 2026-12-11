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

/** The most pictures one tray may hold. */
export const MAX_BATCH = 12;

/** The words for pictures left out because the tray was already full. */
export function overflowMessage(leftOut) {
  const count = Math.max(1, Math.floor(Number(leftOut)) || 1);
  return `Only ${MAX_BATCH} pictures at once — ${count} left out.`;
}

/** The words for backgrounds left out because the page has no panel for them. */
export function noEmptyPanelMessage(leftOut) {
  const count = Math.max(1, Math.floor(Number(leftOut)) || 1);
  return count === 1 ? 'No empty panel for 1 background.' : `No empty panel for ${count} backgrounds.`;
}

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
 * What makes two entries of a drop the same file: its name, its size and when
 * it was last changed. The same picture dropped twice is one row, never two
 * identical pictures on the page.
 * @param {{ name?: unknown, size?: unknown, lastModified?: unknown }} file
 * @returns {string}
 */
function fileKey(file) {
  const name = typeof file.name === 'string' ? file.name : '';
  const size = Number(file.size) || 0;
  const at = Number(file.lastModified) || 0;
  return `${name}|${size}|${at}`;
}

/**
 * The pictures a tray may use, and the ones it may not.
 *
 * The order given is kept, and `room` good pictures are taken (the room left in
 * an open tray, MAX_BATCH for a new one); a file refused by the picture checks
 * (not a PNG or JPEG, empty, too big) never counts against that room. Every
 * file that is left out is named, with its reason: nothing is dropped quietly.
 * @param {{ length: number, [index: number]: File } | File[] | null | undefined} fileList
 *   every file a drop, a paste or the picker brought, whatever its type
 * @param {{ room?: number, taken?: object[] }} [options]
 *   room: how many rows the tray can still take; taken: the files already in it
 * @returns {{ ok: File[], refused: { name: string, reason: string, tooMany?: boolean }[] }}
 */
export function batchFiles(fileList, { room = MAX_BATCH, taken = [] } = {}) {
  /** @type {File[]} */
  const ok = [];
  /** @type {{ name: string, reason: string, tooMany?: boolean }[]} */
  const refused = [];
  /** The files past the room, named together in one line at the end. */
  const overflow = [];
  const limit = Number(room);
  const roomFor = Number.isFinite(limit) ? Math.max(0, Math.floor(limit)) : MAX_BATCH;
  const seen = new Set(listOf(taken).map(fileKey));
  for (const file of listOf(fileList)) {
    const name = typeof file.name === 'string' && file.name ? file.name : 'That picture';
    const check = checkPictureFile(file);
    if (!check.ok) {
      refused.push({ name, reason: check.message });
      continue;
    }
    const key = fileKey(file);
    if (seen.has(key)) {
      refused.push({ name, reason: 'Already in the list.' });
      continue;
    }
    if (ok.length >= roomFor) {
      overflow.push(name);
      continue;
    }
    seen.add(key);
    ok.push(file);
  }
  if (overflow.length) {
    const reason = overflowMessage(overflow.length);
    for (const name of overflow) refused.push({ name, reason, tooMany: true });
  }
  return { ok, refused };
}

/**
 * The words for a list of refusals, one line per picture, with the pictures
 * left out for room named together ("Only 12 pictures at once — 3 left out.").
 * @param {{ name: string, reason: string, tooMany?: boolean }[]} refused
 * @returns {string[]}
 */
export function refusalLines(refused) {
  const lines = [];
  const tooMany = [];
  for (const one of Array.isArray(refused) ? refused : []) {
    if (!one || typeof one.reason !== 'string' || !one.reason) continue;
    if (one.tooMany) tooMany.push(one);
    else lines.push(`${one.name}: ${one.reason}`);
  }
  if (tooMany.length) lines.push(overflowMessage(tooMany.length));
  return lines;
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
 * Characters walk the panels in reading order (one per panel, then round
 * again); backgrounds take the panels in reading order too, but one panel each
 * and never twice — a background with no panel of its own left is left out
 * (`leftOut: 'background'`) instead of being stacked on a panel that already
 * got one. Objects all go into the one working frame the caller picked with
 * src/core/placeInPanel.js's rules (`where.objectFrame`), else the first panel.
 * A page with no frames leaves every frame null (the page itself).
 * @param {{ name?: string, kind?: string }[]} items  the pictures kept, in order
 * @param {{ id: string | null, x: number, y: number, w: number, h: number }[]} frames
 *   the page's frames, from effectivePanels
 * @param {{ objectFrame?: object | null }} [where]  the frame objects go in (targetFrame)
 * @returns {{ item: object, kind: 'character'|'object'|'background', frame: object | null,
 *             leftOut: 'background' | null }[]}
 */
export function batchPlan(items, frames, where = {}) {
  const order = framesInReadingOrder(frames);
  const opts = where && typeof where === 'object' ? where : {};
  const objectFrame = opts.objectFrame && typeof opts.objectFrame === 'object' ? opts.objectFrame : null;
  let characters = 0;
  let backgrounds = 0;
  /** @type {{ item: object, kind: string, frame: object | null, leftOut: string | null }[]} */
  const plan = [];
  for (const item of Array.isArray(items) ? items : []) {
    if (!item) continue;
    const kind = KINDS.includes(item.kind) ? item.kind : 'object';
    let frame = null;
    let leftOut = null;
    if (kind === 'character') {
      if (order.length) frame = order[characters % order.length];
      characters += 1;
    } else if (kind === 'background') {
      if (!order.length) frame = null; // no panels at all: the whole page
      else if (backgrounds < order.length) frame = order[backgrounds];
      else leftOut = 'background';
      backgrounds += 1;
    } else {
      frame = objectFrame || order[0] || null;
    }
    plan.push({ item, kind, frame, leftOut });
  }
  return plan;
}
