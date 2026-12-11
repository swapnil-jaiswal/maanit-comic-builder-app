/**
 * Many pictures at once (shortcut #7): which of the dropped files are usable
 * and where each one goes, as pure rules.
 *
 * No DOM, no Fabric.js and no editor, so test/packages/batch-import.test.js
 * can check the whole batch without a browser. The tray that shows the plan
 * lives in ./batchDialog.js.
 */
import { hashBlob } from '../../core/assets.js';
import { assetInUse } from '../../core/assetEdits.js';
import { discardHashes } from '../../core/castGuard.js';
import { picturesStillUsed } from '../../save/comicFile.js';
import { checkPictureFile } from './files.js';
import { placeInFrame } from '../../core/placeInPanel.js';
import { readingOrder } from '../publish/panelOrder.js';
import { coversFrame } from '../storyboard/kit.js';

/** The most pictures one tray may hold. */
export const MAX_BATCH = 12;

/** Said when the very same file is in the tray (or in the drop) twice. */
export const LIST_DUPLICATE = 'Already in the list.';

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
      refused.push({ name, reason: LIST_DUPLICATE });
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
 * The frames of a page that no picture covers yet: the panels a background may
 * still fill. A picture covers a frame when it sits exactly on it (the same
 * test the 4-page adventure kit uses), so a panel that already shows a
 * background is not offered a second one.
 * @param {{ id: string | null, x: number, y: number, w: number, h: number }[]} frames
 * @param {object[]} objects  the page's objects
 * @returns {object[]} the empty frames, in reading order
 */
export function emptyPanelFrames(frames, objects) {
  const list = framesInReadingOrder(frames);
  const pictures = (Array.isArray(objects) ? objects : []).filter((one) => one && one.type === 'image');
  if (!pictures.length) return list;
  return list.filter((frame) => !pictures.some((picture) => coversFrame(picture, [frame])));
}

/**
 * What one press of '✅ Use these' wrote into the picture store.
 *
 * Picture bytes are stored once per hash and shared by every comic, My cast and
 * saved comic, so a press may free only the bytes IT put there — bytes that
 * were already in the store belong to someone and are never the press's to
 * take away. The ledger is made fresh for each press, so a picture an earlier
 * press of the same tray committed is not in it.
 * @returns {{ note: (hash: string) => void, list: () => string[],
 *             mark: () => Set<string>, since: (mark: Set<string>) => string[],
 *             forget: (hashes: string[]) => void, clear: () => void }}
 */
export function pressLedger() {
  /** @type {Set<string>} */
  const written = new Set();
  return {
    /** Remember that this press wrote these bytes. @param {string} hash */
    note(hash) {
      if (typeof hash === 'string' && hash) written.add(hash);
    },
    /** @returns {string[]} the bytes this press may still free */
    list() {
      return [...written];
    },
    /** A mark to ask later which bytes a step wrote. @returns {Set<string>} */
    mark() {
      return new Set(written);
    },
    /**
     * The bytes written since a mark.
     * @param {Set<string>} mark
     * @returns {string[]}
     */
    since(mark) {
      return [...written].filter((hash) => !mark.has(hash));
    },
    /** Forget bytes that are no longer the press's to free. @param {string[]} hashes */
    forget(hashes) {
      for (const hash of Array.isArray(hashes) ? hashes : []) written.delete(hash);
    },
    /** The press put its pictures on the page: nothing is left to take back. */
    clear() {
      written.clear();
    },
  };
}

/**
 * Store one picture's bytes for a press, and note them only when the store did
 * not have them before the write.
 * @param {{ has?: Function, put: Function }} assets
 * @param {Blob} blob
 * @param {{ width: number, height: number }} size
 * @param {{ note: (hash: string) => void }} ledger
 * @returns {Promise<{ hash: string, mime: string, width: number, height: number }>}
 */
export async function storePicture(assets, blob, { width, height }, ledger) {
  if (!assets || typeof assets.put !== 'function') {
    throw new Error('Pictures cannot be saved yet. Please try again in a moment.');
  }
  // Asked BEFORE the write: afterwards the store holds the bytes and there is
  // no way to tell them from every other comic's.
  const hash = await hashBlob(blob);
  let known;
  try {
    known = typeof assets.has === 'function' ? await assets.has(hash) : true;
  } catch {
    known = true; // a store that cannot answer keeps its bytes
  }
  const entry = await assets.put(blob, { width, height });
  if (!known && ledger) ledger.note(entry.hash);
  return entry;
}

/**
 * Take back the pictures ONE stopped press wrote — never anything else.
 *
 * The bytes are shared, so a hash goes only when nothing wants it: no other
 * saved comic shows it (`picturesStillUsed`, the question save/comicFile.js
 * asks), 🧺 My cast does not hold it, and neither this comic nor the comic that
 * is open shows it. Passing them through the guard means the pictures lock, My
 * cast and the saves in flight all have their say.
 * @param {{ has?: Function, delete: Function } | null} assets
 * @param {string[]} hashes  what this press wrote and nothing took
 * @param {{ store?: object | null, comics?: (object | null | undefined)[] }} [options]
 *   store: the saved comics; comics: the comics to look in (this one, the open one)
 * @returns {Promise<string[]>} the hashes whose bytes were taken away
 */
export async function freePressPictures(assets, hashes, { store = null, comics = [] } = {}) {
  const list = (Array.isArray(hashes) ? hashes : []).filter((hash) => typeof hash === 'string' && hash);
  if (!list.length || !assets || typeof assets.delete !== 'function') return [];
  const held = (Array.isArray(comics) ? comics : []).filter(Boolean);
  const ours = held[0] || null;
  try {
    return await discardHashes(assets, list, {
      used: () => picturesStillUsed(store, ours ? ours.id : null),
      holds: (hash) => held.some((comic) => assetInUse(comic, hash)),
    });
  } catch (e) {
    console.warn('The pictures left by the tray were not taken back:', e);
    return [];
  }
}

/**
 * Where each picture of a batch goes.
 *
 * Characters walk the panels in reading order (one per panel, then round
 * again); backgrounds take the empty panels in reading order too, but one panel
 * each and never twice — a background with no empty panel of its own left is
 * left out (`leftOut: 'background'`) instead of being stacked on a panel that
 * already got one, or on a panel that already shows a picture. Objects all go
 * into the one working frame the caller picked with
 * src/core/placeInPanel.js's rules (`where.objectFrame`), else the first panel.
 * A page with no panels takes ONE background (the page itself).
 * @param {{ name?: string, kind?: string }[]} items  the pictures kept, in order
 * @param {{ id: string | null, x: number, y: number, w: number, h: number }[]} frames
 *   the page's frames, from effectivePanels
 * @param {{ objectFrame?: object | null, backgroundFrames?: object[] | null }} [where]
 *   objectFrame: the frame objects go in (targetFrame); backgroundFrames: the
 *   panels no picture covers yet (emptyPanelFrames), in reading order
 * @returns {{ item: object, kind: 'character'|'object'|'background', frame: object | null,
 *             leftOut: 'background' | null }[]}
 */
export function batchPlan(items, frames, where = {}) {
  const order = framesInReadingOrder(frames);
  const opts = where && typeof where === 'object' ? where : {};
  const objectFrame = opts.objectFrame && typeof opts.objectFrame === 'object' ? opts.objectFrame : null;
  const empty = Array.isArray(opts.backgroundFrames) ? framesInReadingOrder(opts.backgroundFrames) : order;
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
      if (!order.length) {
        // A page with no panels at all takes ONE background: the page itself.
        if (backgrounds > 0) leftOut = 'background';
      } else if (backgrounds < empty.length) frame = empty[backgrounds];
      else leftOut = 'background';
      backgrounds += 1;
    } else {
      frame = objectFrame || order[0] || null;
    }
    plan.push({ item, kind, frame, leftOut });
  }
  return plan;
}

/** Share of the character's height a thing beside him gets. */
const THING_SHARE = 0.5;
/** Where the character stands in the room beside him: 0 hugs the panel's left edge. */
const CHARACTER_LEFT = 0.25;
/** The gap between pictures, as a share of the panel's width. */
const SIDE_GAP = 0.015;

/**
 * The boxes for a character and the things beside him, in one panel.
 *
 * A character and an object brought in by one press of "✅ Use these" used to
 * be centred in the same panel, so the object stood on the character's legs.
 * Here the character keeps the size he has alone and steps left of the panel's
 * centre; each thing is about half his height (THING_SHARE), keeps its shape,
 * stands on the same ground line, and the row shrinks rather than leave the
 * panel when the panel is narrow.
 * @param {{ id?: string | null, x: number, y: number, w: number, h: number }} frame
 * @param {{ width: number, height: number }} character  picture size in px
 * @param {{ width: number, height: number }[]} things  each picture's size in px
 * @returns {{ character: { x: number, y: number, w: number, h: number, panelId: string | null },
 *             things: { x: number, y: number, w: number, h: number, panelId: string | null }[] }}
 * @throws {Error} an unknown frame or a size that is not positive (placeInFrame's words)
 */
export function sideBySide(frame, character, things) {
  const hero = character && typeof character === 'object' ? character : {};
  // placeInFrame holds the rules (and the words) for the panel and the sizes.
  const alone = placeInFrame('character', hero.width, hero.height, frame);
  const panelId = alone.panelId;
  const bottom = alone.y + alone.h;
  const f = frame && typeof frame === 'object' ? frame : {};
  const fx = Number(f.x) || 0;
  const fw = Number(f.w);
  const side = Number.isFinite(fw) && fw > 0 ? fw : alone.w;

  // The character keeps his size and stands left of the middle of the panel.
  const heroBox = {
    x: Math.round(fx + (side - alone.w) * CHARACTER_LEFT),
    y: alone.y,
    w: alone.w,
    h: alone.h,
    panelId,
  };
  const gap = Math.max(2, Math.round(side * SIDE_GAP));
  const height = Math.max(1, Math.round(alone.h * THING_SHARE));

  // Each thing's shape comes from the placement rules; only the height changes.
  const sizes = [];
  for (const thing of Array.isArray(things) ? things : []) {
    if (!thing || typeof thing !== 'object') continue;
    const box = placeInFrame('object', thing.width, thing.height, frame);
    const ratio = box.w / box.h;
    sizes.push({ w: Math.max(1, Math.round(height * ratio)), h: height });
  }

  // Whole pixels, rounded down beside him: rounding never pushes the row out.
  const lay = (scale) => {
    let x = heroBox.x + heroBox.w + gap;
    const boxes = [];
    for (let i = 0; i < sizes.length; i += 1) {
      const w = Math.max(1, Math.floor(sizes[i].w * scale));
      const h = Math.max(1, Math.floor(sizes[i].h * scale));
      boxes.push({ x, y: bottom - h, w, h, panelId });
      x += w + gap;
    }
    return boxes;
  };
  const used = (boxes) => boxes.reduce((sum, box) => sum + box.w, 0) + gap * Math.max(0, boxes.length - 1);
  const room = fx + side - (heroBox.x + heroBox.w) - gap;

  let scale = 1;
  let boxes = lay(scale);
  for (let guard = 0; guard < 12 && sizes.length && used(boxes) > room; guard += 1) {
    const spare = room - gap * Math.max(0, sizes.length - 1);
    const widths = boxes.reduce((sum, box) => sum + box.w, 0);
    // The row shrinks together: every thing keeps its share and its ground line.
    scale = widths > 0 && spare > 0 ? Math.min(scale * 0.99, (scale * spare) / widths) : scale * 0.9;
    boxes = lay(scale);
  }
  return { character: heroBox, things: boxes };
}
