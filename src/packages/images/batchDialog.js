/**
 * The "Use these" tray: many pictures at once (shortcut #7, plan piece C1-ui).
 *
 * A drop (or a file pick or a paste) of two or more pictures is not five
 * separate pastes: it opens one tray, with a row for each picture, the kind
 * guessed from its pixels, and a name for a character. "✅ Use these" then puts
 * every row on the page in ONE undo step labelled 'add pictures'.
 *
 * Every file that came in is accounted for: a picture the app cannot use is
 * named with its reason ("dance.gif: Please choose a PNG or JPEG picture."),
 * and one bad picture never stops the rest — each row is checked, read and
 * stored on its own.
 *
 * Where each picture lands is C1-core's batchPlan: characters and backgrounds
 * walk the panels in reading order, objects go to the working panel that
 * src/core/placeInPanel.js's targetFrame picks (the drop point, the selected
 * object's panel, the remembered panel), and the box inside the frame is A0's
 * placement — the same rules the single paste uses.
 *
 * The tray is bound to the comic and the page it opened on: a Close, an Escape
 * or a new comic while "✅ Use these" is working adds nothing, and the pictures
 * it had already stored for this batch are taken back.
 *
 * The dialog is built from the My stuff dialog's own classes (.mychars-dialog,
 * .mychars-card, .mychars-btn …): no new CSS, no new colour or border. One
 * picture never comes here at all — images/index.js keeps today's smart paste
 * for that.
 */
import { addObject } from '../../core/edits.js';
import { addAssetCommand } from '../../core/assetEdits.js';
import { createObject } from '../../format/comic.js';
import { KINDS, backIndex, pageFrame, placeInFrame, targetFrame } from '../../core/placeInPanel.js';
import { ComicStore } from '../../save/projects.js';
import { effectivePanels } from '../panels/effective.js';
import { addPictureCharacter, shelveAsset } from '../mychars/save.js';
import { backgroundProblem, removeBackground, trimTransparent } from '../mychars/background.js';
import { ensureMycharsStyles } from '../mychars/index.js';
import {
  LIST_DUPLICATE,
  MAX_BATCH,
  batchFiles,
  batchPlan,
  emptyPanelFrames,
  freePressPictures,
  noEmptyPanelMessage,
  pressLedger,
  refusalLines,
  sideBySide,
  storePicture,
} from './batch.js';
import { cropToCover } from './cropCover.js';
import { checkPictureBytes, checkPictureFile } from './files.js';
import { rememberedPanel } from './paste.js';
import { fitInside } from './resize.js';
import { KIND_LABELS, guessKind, pictureStats, suggestName } from './smartImport.js';

/** The words on the tray (the plan's words). */
export const USE_LABEL = '✅ Use these';
export const LEAVE_LABEL = '✖️ Leave this one out';
export const CLOSE_LABEL = '✖️ Close';

/** The undo step a whole batch makes, exactly as the plan names it. */
export const BATCH_STEP = 'add pictures';

/** Longest side the kind is guessed at: enough for a kind, quick on a phone. */
const GUESS_SIDE = 512;

/** Longest side of a row's picture: a thumbnail, never the whole photo. */
const THUMB_SIDE = 160;

/** What the tray says when the comic changed under it. */
const CHANGED = 'The comic changed. Please try again.';

/**
 * The tray that is open now, if any. A picture pasted or dropped while it is
 * open goes into it (see addToOpenBatch), so the paste card and the tray are
 * never on the screen at once: one door at a time.
 * @type {{ add: (files: FileList | File[] | DataTransfer | null | undefined) => number } | null}
 */
let openTray = null;

/** Is the "Use these" tray open right now? */
export function isBatchOpen() {
  return !!openTray;
}

/**
 * Files that arrive while the tray is open join the batch instead of opening a
 * paste card on top of the tray. Handles a paste, a drop and the file picker
 * alike, since the tray owns the paste key from then on.
 * @param {FileList | File[] | DataTransfer | null | undefined} files
 * @returns {number} how many rows were added (0 when the tray is shut)
 */
export function addToOpenBatch(files) {
  return openTray ? openTray.add(files) : 0;
}

/**
 * Every file a drop, a paste or the picker brought, in order and whatever its
 * type (a GIF and a note are in the list too, so the tray can name why they
 * are left out). A paste lists the same file in `items` and `files`, so only
 * `items` is walked when it has a file in it.
 * @param {DataTransfer | FileList | File[] | null | undefined} data
 * @returns {File[]}
 */
export function allFiles(data) {
  if (!data || typeof data !== 'object') return [];
  /** @type {File[]} */
  const found = [];
  const items = data.items;
  if (items && typeof items.length === 'number') {
    for (let i = 0; i < items.length; i += 1) {
      const item = items[i];
      if (!item || item.kind !== 'file' || typeof item.getAsFile !== 'function') continue;
      const file = item.getAsFile();
      if (file) found.push(file);
    }
  }
  if (found.length) return found;
  const files = data.files || (typeof data.length === 'number' ? data : null);
  if (files && typeof files.length === 'number') {
    for (let i = 0; i < files.length; i += 1) {
      const file = files[i];
      if (file) found.push(file);
    }
  }
  return found;
}

/** A name for a file in a line the child reads. */
function nameOf(file) {
  return file && typeof file.name === 'string' && file.name ? file.name : 'That picture';
}

/** A short, plain line for anything that went wrong. */
function messageOf(e) {
  return e && typeof e.message === 'string' && e.message
    ? e.message
    : 'That picture could not be read.';
}

/** A canvas as a blob. @param {HTMLCanvasElement} canvas @param {string} mime */
function canvasBlob(canvas, mime) {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error('That picture could not be saved.'))),
      mime,
      mime === 'image/jpeg' ? 0.88 : undefined,
    );
  });
}

/** A blob as a decoded <img>, for browsers without createImageBitmap. */
function imageOf(blob) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const img = document.createElement('img');
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('That picture could not be read.'));
    };
    img.src = url;
  });
}

/** Decode a file once: a bitmap where the browser has one, else an <img>. */
async function decodePicture(file) {
  if (typeof createImageBitmap === 'function') {
    return createImageBitmap(file, { imageOrientation: 'from-image' });
  }
  return imageOf(file);
}

/**
 * Can this picture really be read? Its bytes first, then its pixels: a file
 * that is a PNG by its name but not by its bytes, or whose pixels will not
 * decode, is left out here — with its reason — instead of being given a row in
 * a tray that could not use it.
 * @param {File} file
 * @returns {Promise<{ ok: true } | { ok: false, reason: string }>}
 */
async function readsAsPicture(file) {
  const checked = await checkPictureBytes(file);
  if (!checked.ok) return { ok: false, reason: checked.message };
  let drawn;
  try {
    drawn = await decodePicture(file);
  } catch (e) {
    return { ok: false, reason: messageOf(e) };
  }
  try {
    const width = drawn.width || drawn.naturalWidth || 0;
    const height = drawn.height || drawn.naturalHeight || 0;
    if (!width || !height) return { ok: false, reason: 'That picture is empty.' };
    return { ok: true };
  } finally {
    if (typeof drawn.close === 'function') drawn.close();
  }
}

/** @param {HTMLCanvasElement} canvas */
function releaseCanvas(canvas) {
  canvas.width = 0;
  canvas.height = 0;
}

/**
 * A canvas of a given size, and its 2d context.
 * @param {number} width
 * @param {number} height
 * @param {boolean} read  true when its pixels are read back
 */
function canvasFor(width, height, read) {
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(width));
  canvas.height = Math.max(1, Math.round(height));
  const context = read ? canvas.getContext('2d', { willReadFrequently: true }) : canvas.getContext('2d');
  if (!context) throw new Error('This browser cannot show the picture.');
  return { canvas, context };
}

/**
 * A picture's pixels, at most `max` on the long side (the picture tool's own
 * limit by default). `blob` is those same pixels re-encoded, or null when the
 * caller only wants the pixels (the kind guess).
 * @param {Blob} file
 * @param {string} mime  the bytes' own type, so a photo stays a photo
 * @param {{ max?: number, blob?: boolean }} [options]
 * @returns {Promise<{ width: number, height: number, pixels: ImageData, blob: Blob | null }>}
 */
async function readPicture(file, mime, { max = 0, blob = true } = {}) {
  const drawn = await decodePicture(file);
  try {
    const width = drawn.width || drawn.naturalWidth || 0;
    const height = drawn.height || drawn.naturalHeight || 0;
    if (!width || !height) throw new Error('That picture is empty.');
    const size = max ? fitInside(width, height, max) : fitInside(width, height);
    const { canvas, context } = canvasFor(size.width, size.height, true);
    context.drawImage(drawn, 0, 0, canvas.width, canvas.height);
    const pixels = context.getImageData(0, 0, canvas.width, canvas.height);
    const bytes = blob ? await canvasBlob(canvas, mime) : null;
    releaseCanvas(canvas);
    return { width: size.width, height: size.height, pixels, blob: bytes };
  } finally {
    if (typeof drawn.close === 'function') drawn.close();
  }
}

/**
 * One row's own look: is the picture usable at all, what does it look like, and
 * a small thumbnail of it.
 *
 * The bytes are checked before anything is decoded (a picture with more pixels
 * than the laptop can hold is never decoded), the kind is read from one small
 * canvas, and the row gets a ~160 px thumbnail made from the same bitmap. Both
 * canvases and the full-size bitmap are let go before the next row starts, so
 * a tray of twelve photos never holds twelve full-size pictures.
 * @param {File} file
 * @returns {Promise<{ ok: true, kind: 'character'|'object'|'background', url: string } |
 *                   { ok: false, reason: string }>}
 */
async function readRow(file) {
  const checked = await checkPictureBytes(file);
  if (!checked.ok) return { ok: false, reason: checked.message };
  let drawn;
  try {
    drawn = await decodePicture(file);
  } catch (e) {
    return { ok: false, reason: messageOf(e) };
  }
  try {
    const width = drawn.width || drawn.naturalWidth || 0;
    const height = drawn.height || drawn.naturalHeight || 0;
    if (!width || !height) return { ok: false, reason: 'That picture is empty.' };
    const guessSize = fitInside(width, height, GUESS_SIDE);
    const guess = canvasFor(guessSize.width, guessSize.height, true);
    guess.context.drawImage(drawn, 0, 0, guess.canvas.width, guess.canvas.height);
    const pixels = guess.context.getImageData(0, 0, guess.canvas.width, guess.canvas.height);
    const kind = guessKind(
      pictureStats(pixels.data, guess.canvas.width, guess.canvas.height),
      guess.canvas.width,
      guess.canvas.height,
    );
    releaseCanvas(guess.canvas);
    const thumbSize = fitInside(width, height, THUMB_SIDE);
    const thumb = canvasFor(thumbSize.width, thumbSize.height, false);
    thumb.context.drawImage(drawn, 0, 0, thumb.canvas.width, thumb.canvas.height);
    const blob = await canvasBlob(thumb.canvas, 'image/png');
    releaseCanvas(thumb.canvas);
    return { ok: true, kind, url: URL.createObjectURL(blob) };
  } catch (e) {
    return { ok: false, reason: messageOf(e) };
  } finally {
    if (typeof drawn.close === 'function') drawn.close();
  }
}

/**
 * PNG bytes of one box of a picture, as the wand left it.
 * @param {ImageData} pixels
 * @param {{ x: number, y: number, w: number, h: number }} box
 * @returns {Promise<Blob>}
 */
async function cutOut(pixels, box) {
  const { canvas: full, context: fullContext } = canvasFor(pixels.width, pixels.height, false);
  fullContext.putImageData(pixels, 0, 0);
  const { canvas: out, context } = canvasFor(box.w, box.h, false);
  context.drawImage(full, box.x, box.y, out.width, out.height, 0, 0, out.width, out.height);
  releaseCanvas(full);
  const bytes = await canvasBlob(out, 'image/png');
  releaseCanvas(out);
  return bytes;
}

/**
 * The wand, for a row that says character or object: take the plain
 * background off and crop to what is left. Null when it cannot help (a photo,
 * a plain block), and then the picture is kept as it is.
 * @param {ImageData} pixels changed in place
 * @returns {{ box: { x: number, y: number, w: number, h: number } } | null}
 */
function wandCrop(pixels) {
  try {
    const result = removeBackground(pixels.data, pixels.width, pixels.height);
    const box = trimTransparent(pixels.data, pixels.width, pixels.height);
    if (!box || backgroundProblem(result, box)) return null;
    return { box };
  } catch (e) {
    console.warn('The wand could not help this picture:', e);
    return null;
  }
}

/**
 * The tray itself.
 * @param {import('../../core/editor.js').Editor} editor
 * @param {{ files: File[], point?: { x: number, y: number } | null }} input
 * @returns {Promise<{ opened: boolean, ok: File[], refused: { name: string, reason: string }[] }>}
 *   `ok` is what the caller may hand to the single-picture door when only one
 *   picture survived, and `refused` is every file that was left out, with its
 *   reason. A picture whose bytes or pixels cannot be read is not "ok", so a
 *   broken file never keeps a good one out of the single door.
 */
export async function openBatchDialog(editor, { files, point = null }) {
  const { ok, refused } = batchFiles(files);
  // Route by fully read pictures: the bytes first, then the pixels.
  const usable = [];
  const unreadable = [];
  for (const file of ok) {
    const read = await readsAsPicture(file);
    if (read.ok) usable.push(file);
    else unreadable.push({ name: nameOf(file), reason: read.reason });
  }
  if (usable.length < 2) {
    // One good picture is not a batch: the caller's single door has it, and
    // says why the others were left out. A second copy of a picture in the same
    // drop is not worth a line when no list was ever shown.
    const reasons = [...refused, ...unreadable].filter((one) => one.reason !== LIST_DUPLICATE);
    return { opened: false, ok: usable, refused: reasons };
  }
  const rejected = [...refused, ...unreadable];
  // The tray is drawn in My stuff's own classes, so My stuff's stylesheet has
  // to be on the page even when 🧺 My stuff was never opened.
  ensureMycharsStyles();
  const comic = editor.comic;
  const page = editor.currentPage;
  const pageId = page ? page.id : null;
  /**
   * The tray's token: a Close, an Escape, a page change or a new comic ends
   * this tray's work. `cancelled` is set the moment the child says so, never
   * waiting for the platform's queued `close` event.
   */
  const token = { cancelled: false, committed: false };
  /**
   * The saved comics, for the shared-picture question every free asks: a hash
   * another saved comic shows is never taken away. Null when this comic has no
   * store yet (nothing saved to look in).
   */
  const store = editor.assets && editor.assets.db ? new ComicStore(editor.assets.db) : null;

  /** @typedef {{ file: File, kind: string, name: string, url: string,
   *              thumb: HTMLImageElement | null, el: HTMLElement | null,
   *              show: (() => void) | null, guessed: boolean }} Row */
  /** @type {Row[]} */
  const rows = [];
  /** The reasons the child may still read: refused files, then what Use left out. */
  const lines = refusalLines(rejected);
  /** What the tray is saying right now for a moment (never one of `lines`). */
  let note = '';
  let busy = false;
  let guessing = false;
  let focusedUse = false;

  const dialog = document.createElement('dialog');
  dialog.className = 'mychars-dialog';
  dialog.setAttribute('aria-label', 'Use these pictures');

  const head = document.createElement('div');
  head.className = 'mychars-head';
  const title = document.createElement('h2');
  title.className = 'mychars-title';
  const close = document.createElement('button');
  close.type = 'button';
  close.className = 'mychars-btn';
  close.textContent = CLOSE_LABEL;
  head.append(title, close);

  const body = document.createElement('div');
  body.className = 'mychars-body';
  // One line per reason, each in a My stuff message of its own (no new CSS,
  // and a reason is never joined onto another with a space).
  const messages = document.createElement('div');
  const grid = document.createElement('div');
  grid.className = 'mychars-grid';
  const foot = document.createElement('div');
  foot.className = 'mychars-row';
  const use = document.createElement('button');
  use.type = 'button';
  use.className = 'mychars-btn';
  use.textContent = USE_LABEL;
  foot.append(use);
  body.append(messages, grid, foot);
  dialog.append(head, body);
  document.body.append(dialog);

  /** Draw the reasons and the moment's note, one line each. */
  function drawLines() {
    const shown = note ? [...lines, note] : lines;
    messages.replaceChildren();
    for (const line of shown) {
      const one = document.createElement('p');
      one.className = 'mychars-message';
      one.textContent = line;
      messages.append(one);
    }
  }
  drawLines();

  /** Say something for now; the reasons stay where they are. @param {string} text */
  function say(text) {
    note = typeof text === 'string' ? text : '';
    drawLines();
  }

  /**
   * Keep a reason the child must still be able to read: it is the last word on
   * a picture that did not come in.
   * @param {string} line
   */
  function addLine(line) {
    if (!line || lines.includes(line)) return;
    lines.push(line);
    drawLines();
  }

  /**
   * The count in the title, and whether "✅ Use these" may be pressed: never
   * while a picture is still being looked at, and never with nothing to add.
   */
  function count() {
    title.textContent = `📥 ${rows.length} ${rows.length === 1 ? 'picture' : 'pictures'}`;
    use.disabled = busy || guessing || rows.length === 0;
  }

  /** A free character name that the other rows have not taken. */
  function freeName() {
    const taken = (Array.isArray(comic.characters) ? comic.characters : []).slice();
    for (const row of rows) if (row.kind === 'character' && row.name) taken.push({ name: row.name });
    return suggestName(taken);
  }

  /** Take a row out of the tray, and its picture's thumbnail with it. */
  function removeRow(row) {
    if (row.url) URL.revokeObjectURL(row.url);
    row.url = '';
    const at = rows.indexOf(row);
    if (at >= 0) rows.splice(at, 1);
    if (row.el) row.el.remove();
    row.el = null;
    count();
  }

  /** @param {Row} row */
  function drawRow(row) {
    const card = document.createElement('div');
    card.className = 'mychars-card';
    const thumb = document.createElement('img');
    thumb.className = 'mychars-thumb';
    thumb.alt = '';
    if (row.url) thumb.src = row.url;
    row.thumb = thumb;

    const chips = document.createElement('div');
    chips.className = 'mychars-row';
    /** @type {HTMLButtonElement[]} */
    const chipButtons = [];

    const field = document.createElement('label');
    field.className = 'mychars-field';
    field.textContent = 'Name';
    const nameInput = document.createElement('input');
    nameInput.className = 'mychars-text';
    nameInput.type = 'text';
    nameInput.value = row.name;
    nameInput.addEventListener('input', () => {
      row.name = nameInput.value;
    });
    field.append(nameInput);

    /** Draw the row from what it is now: which chip is pressed, the name field. */
    function show() {
      for (const chip of chipButtons) {
        chip.setAttribute('aria-pressed', chip.dataset.kind === row.kind ? 'true' : 'false');
      }
      field.hidden = row.kind !== 'character';
      if (row.kind === 'character') nameInput.value = row.name;
    }

    for (const kind of KINDS) {
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = 'mychars-btn';
      chip.dataset.kind = kind;
      chip.textContent = KIND_LABELS[kind];
      chip.addEventListener('click', () => {
        if (busy || row.kind === kind) return;
        row.kind = kind;
        // A name belongs to a character: a row that leaves the character kind
        // gives its name up, so a background is never shelved as "Hero 2".
        if (kind === 'character' && !row.name) row.name = freeName();
        else if (kind !== 'character') row.name = '';
        show();
      });
      chipButtons.push(chip);
      chips.append(chip);
    }

    const leave = document.createElement('button');
    leave.type = 'button';
    leave.className = 'mychars-btn';
    leave.textContent = LEAVE_LABEL;
    leave.addEventListener('click', () => {
      if (busy) return;
      removeRow(row);
      if (!rows.length) say('');
    });

    card.append(thumb, chips, field, leave);
    row.el = card;
    row.show = show;
    show();
    grid.append(card);
  }

  /**
   * Add the usable pictures in `list` as rows; every file that cannot come in
   * is named with its reason. A tray that is already working takes no more.
   */
  function addRows(list) {
    if (busy) return 0;
    const more = batchFiles(allFiles(list), { room: MAX_BATCH - rows.length, taken: rows.map((row) => row.file) });
    for (const line of refusalLines(more.refused)) addLine(line);
    for (const file of more.ok) {
      const row = { file, kind: 'object', name: '', url: '', thumb: null, el: null, show: null, guessed: false };
      rows.push(row);
      drawRow(row);
    }
    count();
    guessRows();
    return more.ok.length;
  }

  /**
   * Look at every row that has not been looked at yet, one at a time: its kind,
   * and its own small thumbnail. A picture the app cannot read leaves the tray
   * with its reason said out loud, and the rest carry on.
   */
  async function guessRows() {
    if (guessing) return;
    guessing = true;
    count();
    try {
      // Rows added while this runs (a paste into the open tray) are picked up
      // by the same loop, so "✅ Use these" is never enabled on an unguessed row.
      for (;;) {
        const row = rows.find((one) => !one.guessed);
        if (!row) break;
        row.guessed = true;
        let one;
        try {
          one = await readRow(row.file);
        } catch (e) {
          one = { ok: false, reason: messageOf(e) };
        }
        if (one.url) row.url = one.url;
        if (!dialog.open) {
          if (row.url) URL.revokeObjectURL(row.url);
          row.url = '';
          return;
        }
        if (!rows.includes(row)) {
          // The row was left out while it was being looked at: this picture is
          // nobody's now, and the OTHER rows still get their guess.
          if (row.url) URL.revokeObjectURL(row.url);
          row.url = '';
          continue;
        }
        if (!one.ok) {
          addLine(`${nameOf(row.file)}: ${one.reason}`);
          removeRow(row);
          continue;
        }
        if (row.thumb) row.thumb.src = row.url;
        if (row.kind === 'object') {
          row.kind = one.kind;
          if (one.kind === 'character' && !row.name) row.name = freeName();
        }
        if (row.show) row.show();
      }
    } finally {
      guessing = false;
      if (dialog.open) {
        count();
        // The keyboard goes to "✅ Use these" once, when it can really be
        // pressed: focusing a disabled button leaves the focus on the page.
        if (!focusedUse && !use.disabled) {
          focusedUse = true;
          use.focus();
        }
      }
    }
  }

  addRows(usable);

  /**
   * The child said no. The token is set HERE and now, not when the platform
   * gets round to the `close` event: a press of Close in the same moment as the
   * last await must not let the batch reach the page.
   */
  const closeDialog = () => {
    token.cancelled = true;
    if (!dialog.open) return;
    dialog.close();
  };

  close.addEventListener('click', closeDialog);
  // Escape is the platform's own way out of a dialog: it is the same "no".
  dialog.addEventListener('cancel', () => {
    token.cancelled = true;
  });
  dialog.addEventListener('close', () => {
    token.cancelled = true;
    for (const row of rows) if (row.url) URL.revokeObjectURL(row.url);
    dialog.remove();
    openTray = null;
  });

  use.addEventListener('click', async () => {
    if (busy || guessing) return;
    busy = true;
    say('');
    count();
    // One ledger per press: only the bytes THIS press writes may be freed.
    const ledger = pressLedger();
    try {
      const result = await useBatch(editor, rows.slice(), {
        comic,
        page,
        pageId,
        point,
        token,
        ledger,
        store,
        // The tray's own state: a dialog that has closed is a stopped press,
        // whatever the platform's event queue is doing.
        isOpen: () => dialog.open,
      });
      if (result.cancelled) {
        if (dialog.open) addLine(CHANGED);
        return;
      }
      for (const row of result.addedRows) removeRow(row);
      // A background with no empty panel is out of the tray for good: pressing
      // Use again must not say the same thing twice.
      for (const row of result.leftOutRows) removeRow(row);
      for (const line of result.leftOut) addLine(line);
      if (!result.addedRows.length && !result.leftOut.length) {
        say('Those pictures could not be added.');
        return;
      }
      // Nothing left to add and nothing left to read: the tray is done. A
      // reason that has not been read yet keeps it open.
      if (!rows.length && !lines.length) closeDialog();
    } catch (e) {
      console.warn('The pictures were not added:', e);
      say(messageOf(e));
    } finally {
      busy = false;
      if (dialog.open) count();
    }
  });

  if (!dialog.open) dialog.showModal();
  // From now until it closes, the tray is the door for pictures: images/index.js
  // sends a paste or a drop here instead of opening a paste card over it.
  openTray = { add: addRows };
  count();
  return { opened: true, ok: usable, refused: rejected };
}

/**
 * Store one prepared picture for this press.
 *
 * The bytes are shared by every comic, My cast and saved comic, so the ledger
 * is told about them ONLY when the store did not have them before this write:
 * the press never frees a picture that was already there.
 * @param {import('../../core/editor.js').Editor} editor
 * @param {Blob} blob
 * @param {number} width
 * @param {number} height
 * @param {{ note: (hash: string) => void }} ledger
 */
async function keep(editor, blob, width, height, ledger) {
  return storePicture(editor.assets, blob, { width, height }, ledger);
}

/**
 * One plan line made ready: its picture read, cut to shape and stored. The
 * commands that put it on the page come later, all in one transaction.
 * @param {import('../../core/editor.js').Editor} editor
 * @param {{ item: object, kind: string, frame: object | null }} line
 * @param {object} frame  the frame it goes in
 * @param {object} page
 * @param {{ note: (hash: string) => void }} ledger
 */
async function prepareOne(editor, line, frame, page, ledger) {
  const file = line.item.file;
  const checked = checkPictureFile(file);
  if (!checked.ok) throw new Error(checked.message);
  const bytes = await checkPictureBytes(file);
  if (!bytes.ok) throw new Error(bytes.message);
  const read = await readPicture(file, bytes.mime);
  const row = line.item.row || null;

  if (line.kind === 'background') {
    const covered = await cropToCover(read.blob, read.width, read.height, frame);
    const entry = await keep(editor, covered.blob, covered.width, covered.height, ledger);
    const box = placeInFrame('background', covered.width, covered.height, frame);
    return {
      row,
      entry,
      // A background that comes in through the tray is kept in My stuff too,
      // exactly as a background saved there is (same picture, its own name).
      shelf: 'background',
      label: line.item.name || 'Background',
      index: backIndex(page),
      object: createObject('image', {
        assetHash: entry.hash,
        x: box.x,
        y: box.y,
        w: box.w,
        h: box.h,
        panelId: box.panelId || null,
      }),
    };
  }

  const wand = wandCrop(read.pixels);

  if (line.kind === 'character') {
    // A character the wand cannot cut out stays a character, uncut, with the
    // name the child gave it — never a nameless object.
    const width = wand ? wand.box.w : read.width;
    const height = wand ? wand.box.h : read.height;
    const blob = wand ? await cutOut(read.pixels, wand.box) : read.blob;
    const entry = await keep(editor, blob, width, height, ledger);
    return {
      row,
      entry,
      character: { name: line.item.name || 'Hero', poseName: 'standing' },
      frame,
    };
  }

  // An object: the wand helps when it can, the raw picture is kept when not.
  const width = wand ? wand.box.w : read.width;
  const height = wand ? wand.box.h : read.height;
  const blob = wand ? await cutOut(read.pixels, wand.box) : read.blob;
  const entry = await keep(editor, blob, width, height, ledger);
  const box = placeInFrame('object', width, height, frame);
  return {
    row,
    entry,
    object: createObject('image', {
      assetHash: entry.hash,
      x: box.x,
      y: box.y,
      w: box.w,
      h: box.h,
      panelId: box.panelId || null,
    }),
  };
}

/**
 * The boxes of a panel's objects once the character has his place there.
 *
 * sideBySide (./batch.js) says how big each thing is, how far it stands from the
 * character and that it stands on his ground line. The character himself is put
 * on the page by addPictureCharacter (mychars/save.js), which stands him in the
 * middle of the panel, so the row is laid beside his real right edge — and it
 * shrinks rather than leave the panel, as sideBySide's own rule does.
 * @param {object} frame  the panel both are in
 * @param {{ x: number, y: number, w: number, h: number, panelId: string | null }} alone
 *   the character's box as placeInFrame gives it (the one he is put in)
 * @param {{ character: object, things: object[] }} layout  sideBySide's answer
 * @returns {{ x: number, y: number, w: number, h: number }[]}
 */
function besideTheCharacter(frame, alone, layout) {
  const sizes = layout.things.map((box) => ({ w: box.w, h: box.h }));
  if (!sizes.length) return [];
  const first = layout.things[0];
  const gap = Math.max(1, first.x - (layout.character.x + layout.character.w));
  const start = alone.x + alone.w + gap;
  const bottom = alone.y + alone.h;
  const right = frame.x + frame.w;
  const lay = (scale) => {
    let x = start;
    return sizes.map((size, index) => {
      const w = Math.max(1, Math.floor(size.w * scale));
      const h = Math.max(1, Math.floor(size.h * scale));
      const box = { x, y: bottom - h, w, h };
      x += w + (index < sizes.length - 1 ? gap : 0);
      return box;
    });
  };
  const endOf = (boxes) => boxes[boxes.length - 1].x + boxes[boxes.length - 1].w;
  let scale = 1;
  let boxes = lay(scale);
  for (let guard = 0; guard < 12 && endOf(boxes) > right; guard += 1) {
    const widths = boxes.reduce((sum, box) => sum + box.w, 0);
    const spare = right - start - gap * (sizes.length - 1);
    scale = widths > 0 && spare > 0 ? Math.min(scale * 0.99, (scale * spare) / widths) : scale * 0.9;
    boxes = lay(scale);
  }
  return boxes;
}

/**
 * Stand each panel's objects beside the character that lands in that panel.
 *
 * A panel that gets several characters keeps the first one as the one the row
 * stands beside; the others keep the place they would have alone.
 * @param {{ line?: object, character?: object, object?: object,
 *           entry: { width: number, height: number } }[]} prepared
 */
function standBesideTheCharacter(prepared) {
  /** @type {Map<string, { frame: object, hero: object | null, things: object[] }>} */
  const panels = new Map();
  const keyOf = (frame) => `${frame.id || ''}|${frame.x}|${frame.y}|${frame.w}|${frame.h}`;
  for (const one of prepared) {
    const frame = one.line ? one.line.frame : null;
    if (!frame || typeof frame !== 'object') continue;
    // The plan's frames and targetFrame's are two answers to the same question,
    // so a panel is the same panel when it is in the same place.
    const key = keyOf(frame);
    if (!panels.has(key)) panels.set(key, { frame, hero: null, things: [] });
    const panel = panels.get(key);
    if (one.character) {
      if (!panel.hero) panel.hero = one;
    } else if (one.object) {
      panel.things.push(one);
    }
  }
  for (const panel of panels.values()) {
    const { frame } = panel;
    if (!panel.hero || !panel.things.length) continue;
    const hero = panel.hero.entry;
    const alone = placeInFrame('character', hero.width, hero.height, frame);
    const layout = sideBySide(
      frame,
      { width: hero.width, height: hero.height },
      panel.things.map((one) => ({ width: one.entry.width, height: one.entry.height })),
    );
    const boxes = besideTheCharacter(frame, alone, layout);
    panel.things.forEach((one, index) => {
      const box = boxes[index];
      if (!box) return;
      one.object.x = box.x;
      one.object.y = box.y;
      one.object.w = box.w;
      one.object.h = box.h;
      one.object.panelId = alone.panelId;
    });
  }
}

/**
 * Put every row on the page in ONE undo step 'add pictures'.
 *
 * The slow part (reading, the wand, storing the bytes) happens first, outside
 * the transaction; the transaction itself only runs commands, as the stack
 * requires. Each row is read and stored inside its own try, so a broken
 * picture never stops the others: it is named with its reason instead.
 *
 * The tray's token is checked after every await and again just before the
 * commit: a Close, an Escape, a new page or a new comic means nothing goes on
 * the page, and the pictures THIS press stored are taken back out through the
 * shared-picture guards (src/core/castGuard.js) — never with a raw delete.
 * @param {import('../../core/editor.js').Editor} editor
 * @param {{ file: File, kind: string, name: string }[]} rows
 * @param {{ comic: object, page: object, pageId: string | null,
 *           point: { x: number, y: number } | null,
 *           token: { cancelled: boolean, committed: boolean },
 *           ledger: { note: Function, list: Function, mark: Function, since: Function,
 *                     forget: Function, clear: Function },
 *           store: object | null, isOpen: () => boolean }} ctx
 * @returns {Promise<{ addedRows: object[], leftOutRows: object[], leftOut: string[],
 *           cancelled: boolean }>}
 */
async function useBatch(editor, rows, ctx) {
  const { comic, page, pageId, point, token, ledger, store, isOpen } = ctx;
  const nothing = { addedRows: [], leftOutRows: [], leftOut: [], cancelled: false };
  if (!rows.length) return nothing;
  if (!page || !comic.pages.includes(page)) return { ...nothing, cancelled: true };
  if (!editor.assets) throw new Error('Pictures cannot be saved yet. Please try again in a moment.');

  /**
   * Has the child ended this press? A Close or an Escape (the token and the
   * dialog's own state), another comic, the page gone, or another page switched
   * to: the batch is bound to the page it was opened on, so nothing may be
   * added anywhere but there.
   */
  const stopped = () => token.cancelled || !isOpen() || editor.comic !== comic
    || !comic.pages.includes(page) || editor.currentPageId !== pageId;

  /**
   * Take back the pictures this press wrote and nothing else: the shared
   * picture guards decide, per hash, whether the bytes are really unwanted.
   * @param {string[]} hashes
   */
  const free = async (hashes) => {
    const list = (Array.isArray(hashes) ? hashes : []).filter(Boolean);
    if (!list.length) return [];
    ledger.forget(list);
    return freePressPictures(editor.assets, list, { store, comics: [comic, editor.comic] });
  };
  const halt = async () => {
    await free(ledger.list());
    return { addedRows: [], leftOutRows: [], leftOut: [], cancelled: true };
  };

  if (stopped()) return halt();

  const frames = effectivePanels(comic, page);
  const selected = page.objects.filter((object) => editor.selection.includes(object.id));
  // The working panel, by A0's own rules: the drop point, the selected
  // object's panel, the remembered panel, the only/largest panel, the page.
  const objectFrame = targetFrame(comic, page, {
    point,
    selected,
    rememberedId: rememberedPanel(page.id),
  });
  // One background per EMPTY panel: a panel that already shows a picture is
  // not covered again (src/packages/storyboard/kit.js's own cover test).
  const emptyFrames = emptyPanelFrames(frames, page.objects);
  const plan = batchPlan(
    rows.map((row) => ({ row, file: row.file, kind: row.kind, name: row.name })),
    frames,
    { objectFrame, backgroundFrames: emptyFrames },
  );
  const whole = pageFrame(comic.page);
  /** @type {string[]} */
  const leftOut = [];
  /** The rows left out for want of an empty panel: they come out of the tray. */
  const leftOutRows = [];
  /** @type {object[]} */
  const prepared = [];
  let noPanel = 0;

  for (const line of plan) {
    if (line.leftOut === 'background') {
      noPanel += 1;
      if (line.item.row) leftOutRows.push(line.item.row);
      continue;
    }
    if (stopped()) return halt();
    const name = nameOf(line.item.file);
    const mark = ledger.mark();
    try {
      const made = await prepareOne(editor, line, line.frame || whole, page, ledger);
      prepared.push({ ...made, line });
    } catch (e) {
      // This row's own pictures, if any, go back out of the store — through the
      // guards, and only the bytes this row itself wrote.
      await free(ledger.since(mark));
      console.warn('A picture of the batch was left out:', e);
      leftOut.push(`${name}: ${messageOf(e)}`);
    }
    if (stopped()) return halt();
  }
  if (noPanel) leftOut.push(noEmptyPanelMessage(noPanel));
  if (stopped()) return halt();
  if (!prepared.length) {
    await free(ledger.list());
    return { addedRows: [], leftOutRows, leftOut, cancelled: false };
  }
  // A panel that gets a character AND objects from this press stands them side
  // by side: the objects move beside him, on his ground line, at about half his
  // height. A panel with only one of them is placed exactly as before.
  standBesideTheCharacter(prepared);

  editor.stack.sealLast();
  editor.stack.transaction(BATCH_STEP, () => {
    for (const one of prepared) {
      editor.stack.execute(addAssetCommand(comic, one.entry));
      if (one.shelf) {
        try {
          // The entry is in the comic already (the command above): shelving it
          // must not store the same picture a second time.
          shelveAsset(editor, one.entry.hash, { shelf: one.shelf, label: one.label });
        } catch (e) {
          // My stuff is full, or the comic is: the background still goes on the page.
          console.warn('The background was not kept in My stuff:', e);
        }
      }
      if (one.character) {
        // The planned panel is the one the frame's centre is in, so the rules
        // of placement (A0) put the character on that panel's floor.
        const frame = one.frame || whole;
        addPictureCharacter(editor, {
          name: one.character.name,
          poseName: one.character.poseName,
          entry: one.entry,
          where: {
            point: { x: frame.x + frame.w / 2, y: frame.y + frame.h / 2 },
            selected: [],
            rememberedId: null,
          },
          label: BATCH_STEP,
        });
        continue;
      }
      editor.stack.execute(addObject(comic, page.id, one.object, one.index));
    }
  });
  editor.stack.sealLast();
  token.committed = true;
  // On the page now: these bytes are the comic's, never this press's to free.
  ledger.clear();
  return {
    addedRows: prepared.map((one) => one.row).filter(Boolean),
    leftOutRows,
    leftOut,
    cancelled: false,
  };
}
