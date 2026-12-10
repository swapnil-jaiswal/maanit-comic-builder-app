/**
 * The "Use these" tray: many pictures at once (shortcut #7, plan piece C1-ui).
 *
 * A drop (or a file pick) of two or more pictures is not five separate pastes:
 * it opens one tray, with a row for each picture, the kind guessed from its
 * pixels, and a name for a character. "✅ Use these" then puts every row on the
 * page in ONE undo step labelled 'add pictures'.
 *
 * Where each picture lands is C1-core's batchPlan (characters and backgrounds
 * walk the panels in reading order, objects go to the selected panel), and the
 * box inside the frame is A0's placement — the same rules the single paste
 * uses, so a batch and a paste of the same picture land in the same place.
 *
 * The dialog is built from the My stuff dialog's own classes (.mychars-dialog,
 * .mychars-card, .mychars-btn …): no new CSS, no new colour or border. One
 * picture never comes here at all — images/index.js keeps today's smart paste
 * for that.
 */
import { addObject } from '../../core/edits.js';
import { addAssetCommand } from '../../core/assetEdits.js';
import { createObject } from '../../format/comic.js';
import { KINDS, backIndex, placeInFrame } from '../../core/placeInPanel.js';
import { effectivePanels } from '../panels/effective.js';
import { addPictureCharacter } from '../mychars/save.js';
import { backgroundProblem, removeBackground, trimTransparent } from '../mychars/background.js';
import { ensureMycharsStyles } from '../mychars/index.js';
import { batchFiles, batchPlan } from './batch.js';
import { cropToCover } from './cropCover.js';
import { checkPictureBytes, checkPictureFile } from './files.js';
import { fitInside } from './resize.js';
import { KIND_LABELS, guessKind, pictureStats, suggestName } from './smartImport.js';

/** The words on the tray (the plan's words). */
export const USE_LABEL = '✅ Use these';
export const LEAVE_LABEL = '✖️ Leave this one out';
export const CLOSE_LABEL = '✖️ Close';

/** The undo step a whole batch makes, exactly as the plan names it. */
export const BATCH_STEP = 'add pictures';

/** Longest side the guess is read at: enough for a kind, quick on a phone. */
const GUESS_SIDE = 512;

/**
 * The tray that is open now, if any. A picture pasted or dropped while it is
 * open goes into it (see addToOpenBatch), so the paste card and the tray are
 * never on the screen at once: one door at a time.
 * @type {{ add: (files: FileList | File[] | null | undefined) => number } | null}
 */
let openTray = null;

/** Is the "Use these" tray open right now? */
export function isBatchOpen() {
  return !!openTray;
}

/**
 * A picture that arrives while the tray is open joins the batch instead of
 * opening a paste card on top of the tray. Handles a paste, a drop and the
 * file picker alike, since the tray owns the paste key from then on.
 * @param {FileList | File[] | null | undefined} files
 * @returns {number} how many rows were added (0 when the tray is shut)
 */
export function addToOpenBatch(files) {
  return openTray ? openTray.add(files) : 0;
}

/** The picture types the store takes, as a paste accepts them. */
const PICTURE_TYPES = Object.freeze(['image/png', 'image/jpeg']);

/** @param {unknown} value @returns {boolean} a png or jpeg file-ish thing? */
function isPicture(value) {
  return !!value && typeof value === 'object' && PICTURE_TYPES.includes(/** @type {{type?: unknown}} */ (value).type);
}

/**
 * Every PNG or JPEG a drop or a paste carries, in order.
 *
 * The single-picture door (images/index.js) keeps using clipboardPicture() for
 * one picture, so nothing about a one-picture paste changes; this list only
 * decides whether a paste was a batch.
 * @param {DataTransfer | null | undefined} data  event.dataTransfer or event.clipboardData
 * @returns {File[]}
 */
export function pictureFiles(data) {
  if (!data || typeof data !== 'object') return [];
  /** @type {File[]} */
  const found = [];
  const items = data.items;
  if (items && typeof items.length === 'number') {
    for (let i = 0; i < items.length; i += 1) {
      const item = items[i];
      if (!item || item.kind !== 'file' || typeof item.getAsFile !== 'function') continue;
      const file = item.getAsFile();
      if (isPicture(file)) found.push(file);
    }
  }
  if (found.length) return found; // a paste lists the same file in items and files
  // A DataTransfer has `files`; a file picker's FileList (or a plain array) is
  // its own list.
  const files = data.files || (typeof data.length === 'number' ? data : null);
  if (files && typeof files.length === 'number') {
    for (let i = 0; i < files.length; i += 1) {
      if (isPicture(files[i])) found.push(files[i]);
    }
  }
  return found;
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
  const drawn = typeof createImageBitmap === 'function'
    ? await createImageBitmap(file, { imageOrientation: 'from-image' })
    : await imageOf(file);
  try {
    const width = drawn.width || drawn.naturalWidth || 0;
    const height = drawn.height || drawn.naturalHeight || 0;
    if (!width || !height) throw new Error('That picture is empty.');
    const size = max ? fitInside(width, height, max) : fitInside(width, height);
    const canvas = document.createElement('canvas');
    canvas.width = size.width;
    canvas.height = size.height;
    const context = canvas.getContext('2d', { willReadFrequently: true });
    if (!context) throw new Error('This browser cannot show the picture.');
    context.drawImage(drawn, 0, 0, size.width, size.height);
    const pixels = context.getImageData(0, 0, size.width, size.height);
    const bytes = blob ? await canvasBlob(canvas, mime) : null;
    canvas.width = 0;
    canvas.height = 0;
    return { width: size.width, height: size.height, pixels, blob: bytes };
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
  const full = document.createElement('canvas');
  full.width = pixels.width;
  full.height = pixels.height;
  const fullContext = full.getContext('2d');
  if (!fullContext) throw new Error('This browser cannot show the picture.');
  fullContext.putImageData(pixels, 0, 0);
  const out = document.createElement('canvas');
  out.width = Math.max(1, Math.round(box.w));
  out.height = Math.max(1, Math.round(box.h));
  const context = out.getContext('2d');
  if (!context) throw new Error('This browser cannot show the picture.');
  context.drawImage(full, box.x, box.y, out.width, out.height, 0, 0, out.width, out.height);
  full.width = 0;
  full.height = 0;
  const bytes = await canvasBlob(out, 'image/png');
  out.width = 0;
  out.height = 0;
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
 * The kind a picture looks like, read quickly at GUESS_SIDE.
 * @param {File} file
 * @returns {Promise<'character' | 'object' | 'background'>}
 */
async function guessOf(file) {
  try {
    const read = await readPicture(file, 'image/png', { max: GUESS_SIDE, blob: false });
    return guessKind(pictureStats(read.pixels.data, read.width, read.height), read.width, read.height);
  } catch (e) {
    console.warn('The kind of a picture could not be guessed:', e);
    return 'object';
  }
}

/**
 * The tray itself.
 * @param {import('../../core/editor.js').Editor} editor
 * @param {{ files: File[], point?: { x: number, y: number } | null }} input
 */
export function openBatchDialog(editor, { files, point = null }) {
  void point; // the rows decide their own frames (batchPlan), so a drop point changes nothing
  const { ok, refused } = batchFiles(files);
  if (ok.length < 2) {
    // One good picture is not a batch: the caller's single door has it.
    return false;
  }
  // The tray is drawn in My stuff's own classes, so My stuff's stylesheet has
  // to be on the page even when 🧺 My stuff was never opened.
  ensureMycharsStyles();
  const comic = editor.comic;

  /** @typedef {{ file: File, kind: string, name: string, url: string, el?: HTMLElement,
   *              show?: (() => void) | null, guessed?: boolean }} Row */
  /** @type {Row[]} */
  const rows = [];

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
  const message = document.createElement('p');
  message.className = 'mychars-message';
  if (refused.length) {
    message.textContent = refused.map((one) => `${one.name}: ${one.reason}`).join(' ');
  }
  const grid = document.createElement('div');
  grid.className = 'mychars-grid';
  const foot = document.createElement('div');
  foot.className = 'mychars-row';
  const use = document.createElement('button');
  use.type = 'button';
  use.className = 'mychars-btn';
  use.textContent = USE_LABEL;
  foot.append(use);
  body.append(message, grid, foot);
  dialog.append(head, body);
  document.body.append(dialog);

  /** @param {string} text */
  function say(text) {
    message.textContent = text;
  }

  function count() {
    title.textContent = `📥 ${rows.length} ${rows.length === 1 ? 'picture' : 'pictures'}`;
    use.disabled = rows.length === 0;
  }

  /** A free character name that the other rows have not taken. */
  function freeName() {
    const taken = (Array.isArray(comic.characters) ? comic.characters : []).slice();
    for (const row of rows) if (row.kind === 'character' && row.name) taken.push({ name: row.name });
    return suggestName(taken);
  }

  /** @param {Row} row */
  function drawRow(row) {
    const card = document.createElement('div');
    card.className = 'mychars-card';
    const thumb = document.createElement('img');
    thumb.className = 'mychars-thumb';
    thumb.alt = '';
    thumb.src = row.url;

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
        if (row.kind === kind) return;
        row.kind = kind;
        if (kind === 'character' && !row.name) row.name = freeName();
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
      URL.revokeObjectURL(row.url);
      const at = rows.indexOf(row);
      if (at >= 0) rows.splice(at, 1);
      card.remove();
      count();
      if (!rows.length) say('');
    });

    card.append(thumb, chips, field, leave);
    row.el = card;
    row.show = show;
    show();
    grid.append(card);
  }

  /** Add the usable pictures in `files` as rows; a refused one is said out loud. */
  function addRows(list) {
    // A drop, a paste and the file picker hand over three different things: a
    // DataTransfer (its FileList is in .files), a FileList, or an array.
    const source = list && typeof list === 'object' && list.files ? list.files : list;
    const more = batchFiles(source);
    if (more.refused.length) say(more.refused.map((one) => `${one.name}: ${one.reason}`).join(' '));
    for (const file of more.ok) {
      const row = { file, kind: 'object', name: '', url: URL.createObjectURL(file), show: null, guessed: false };
      rows.push(row);
      drawRow(row);
    }
    count();
    guessRows();
    return more.ok.length;
  }

  /** Guess the kind of every row that has not been guessed yet, one at a time. */
  async function guessRows() {
    for (const row of rows.slice()) {
      if (row.guessed) continue;
      row.guessed = true;
      const kind = await guessOf(row.file);
      if (!dialog.open) return;
      if (!rows.includes(row) || row.kind !== 'object') continue; // taken out, or chosen by hand
      row.kind = kind;
      if (kind === 'character' && !row.name) row.name = freeName();
      if (row.show) row.show();
    }
  }

  addRows(ok);

  const closeDialog = () => {
    if (!dialog.open) return;
    dialog.close();
  };

  close.addEventListener('click', closeDialog);
  dialog.addEventListener('close', () => {
    for (const row of rows) URL.revokeObjectURL(row.url);
    dialog.remove();
    openTray = null;
  });

  use.addEventListener('click', () => {
    use.disabled = true;
    say('');
    useBatch(editor, rows).then((added) => {
      if (!added) {
        use.disabled = false;
        return;
      }
      closeDialog();
    }).catch((e) => {
      console.warn('The pictures were not added:', e);
      say(typeof e === 'object' && e && typeof e.message === 'string' && e.message
        ? e.message
        : 'Those pictures could not be added. Please try again.');
      use.disabled = false;
    });
  });

  if (!dialog.open) dialog.showModal();
  // From now until it closes, the tray is the door for pictures: images/index.js
  // sends a paste or a drop here instead of opening a paste card over it.
  openTray = { add: addRows };
  use.focus();
  return true;
}

/**
 * Put every row on the page in ONE undo step 'add pictures'.
 *
 * The slow part (reading, the wand, storing the bytes) happens first, outside
 * the transaction; the transaction itself only runs commands, as the stack
 * requires. A background is cropped to its panel's shape (cropToCover) and
 * goes in at backIndex; a character gets the wand, then goes through the same
 * addPictureCharacter the single paste uses, so the two doors agree.
 * @param {import('../../core/editor.js').Editor} editor
 * @param {{ file: File, kind: string, name: string }[]} rows
 * @returns {Promise<boolean>} true when something went in
 */
async function useBatch(editor, rows) {
  const comic = editor.comic;
  const page = editor.currentPage;
  if (!page || !rows.length) return false;
  if (!editor.assets) throw new Error('Pictures cannot be saved yet. Please try again in a moment.');
  const stillWanted = () => editor.comic === comic && comic.pages.includes(page);
  const frames = effectivePanels(comic, page);
  const selected = page.objects.filter((object) => editor.selection.includes(object.id));
  const selectedId = selected.length === 1 && selected[0] && typeof selected[0].panelId === 'string'
    ? selected[0].panelId
    : null;
  const plan = batchPlan(rows.map((row) => ({ file: row.file, kind: row.kind, name: row.name })), frames, { selectedId });
  const pageFrame = { id: null, x: 0, y: 0, w: comic.page.width, h: comic.page.height };

  /** @type {{ object: object, entry: object, index?: number, character?: { name: string, poseName: string } }[]} */
  const prepared = [];
  for (const line of plan) {
    const file = line.item.file;
    const checked = checkPictureFile(file);
    if (!checked.ok) continue;
    const bytes = await checkPictureBytes(file);
    if (!bytes.ok) continue;
    const read = await readPicture(file, bytes.mime);
    if (!stillWanted()) return false;
    const frame = line.frame || pageFrame;

    if (line.kind === 'character') {
      const wand = wandCrop(read.pixels);
      if (wand) {
        const blob = await cutOut(read.pixels, wand.box);
        if (!stillWanted()) return false;
        const entry = await editor.assets.put(blob, { width: wand.box.w, height: wand.box.h });
        if (!stillWanted()) return false;
        prepared.push({
          object: null,
          entry,
          character: { name: line.item.name || '', poseName: 'standing' },
          frame,
        });
        continue;
      }
      // No plain border: not a character after all, so it goes in as an object.
    }

    if (line.kind === 'background') {
      const covered = await cropToCover(read.blob, read.width, read.height, frame);
      if (!stillWanted()) return false;
      const entry = await editor.assets.put(covered.blob, { width: covered.width, height: covered.height });
      if (!stillWanted()) return false;
      const box = placeInFrame('background', covered.width, covered.height, frame);
      prepared.push({
        object: createObject('image', {
          assetHash: entry.hash,
          x: box.x,
          y: box.y,
          w: box.w,
          h: box.h,
          panelId: box.panelId || null,
        }),
        entry,
        index: backIndex(page),
      });
      continue;
    }

    // An object: the wand helps when it can, the raw picture is kept when not.
    const wand = wandCrop(read.pixels);
    const width = wand ? wand.box.w : read.width;
    const height = wand ? wand.box.h : read.height;
    const blob = wand ? await cutOut(read.pixels, wand.box) : read.blob;
    if (!stillWanted()) return false;
    const entry = await editor.assets.put(blob, { width, height });
    if (!stillWanted()) return false;
    const box = placeInFrame('object', width, height, frame);
    prepared.push({
      object: createObject('image', {
        assetHash: entry.hash,
        x: box.x,
        y: box.y,
        w: box.w,
        h: box.h,
        panelId: box.panelId || null,
      }),
      entry,
    });
  }

  if (!prepared.length) throw new Error('Those pictures could not be added.');

  editor.stack.sealLast();
  editor.stack.transaction(BATCH_STEP, () => {
    for (const one of prepared) {
      if (one.character) {
        // The planned panel is the one the frame's centre is in, so the rules
        // of placement (A0) put the character on that panel's floor.
        const frame = one.frame || pageFrame;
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
      editor.stack.execute(addAssetCommand(comic, one.entry));
      editor.stack.execute(addObject(comic, page.id, one.object, one.index));
    }
  });
  editor.stack.sealLast();
  return true;
}
