/**
 * "🧩 4 poses at once" (plan B2-ui): one picture holding four poses becomes
 * four poses of the character, in one undo step.
 *
 * The child copies the words this step shows, pastes them in ChatGPT, and
 * gets back a 2x2 sheet. Pasting that sheet here splits it (./poseSheet.js
 * does the cutting, with the same wand a single pose gets) and shows the four
 * poses as thumbnails, each switched off by pressing its name. One press of
 * "✅ Save 4 poses" adds every pose still switched on, in ONE transaction, so
 * Ctrl+Z takes all four back together; "❌ Not this one" drops the sheet.
 *
 * Nothing here invents a colour, a border or a style: the step is built from
 * the mychars dialog's own classes (src/packages/mychars/index.js), which are
 * on the page already because the button that opens this lives in that
 * dialog's character card.
 */
import { hashBlob } from '../../core/assets.js';
import { discardIfUnused } from '../../core/castGuard.js';
import { MAX_POSES } from '../../format/comic.js';
import { clipboardPicture } from '../images/paste.js';
import { fitInside } from '../images/resize.js';
import { COPY_MESSAGE } from './prompt.js';
import { gridCells, looksLikeSheet, posePrompt, sheetPoses, splitCell } from './poseSheet.js';
import { addCharacterPose } from './save.js';

/** The step's title: also the words on the button that opens it (plan B2-ui). */
export const SHEET_LABEL = '🧩 4 poses at once';
/** What the child does, in the plan's words. */
const PASTE_LINE = 'Copy the words, paste them in ChatGPT, then Ctrl+V the picture here.';
/** Copying the words without a gesture is refused by every browser, so it is a button. */
const COPY_WORDS = '📋 Copy the words';
/** One cell off: this pose is not wanted this time. Also the whole sheet: not a sheet at all. */
const NOT_THIS = '❌ Not this one';
/** The dialog's own close button, as My stuff spells it. */
const CLOSE_WORD = '✖️ Close';
const WORKING = '⏳ Working…';
const READ_FAILED = 'That picture could not be read. Please try another one.';
/** A single hero cut into quarters would be four pieces of one pose. */
const NOT_A_GRID = "That doesn't look like 4 poses in a grid. Ask ChatGPT again with the words above.";
const SAVE_FAILED = 'The character could not be saved. Please try again.';

/**
 * The words on the save button: "✅ Save 4 poses", or "✅ Save 1 pose". The
 * number is what will really be added, so a pose the character already has is
 * never counted.
 * @param {number} count
 * @returns {string}
 */
function saveLabel(count) {
  return `✅ Save ${count} ${count === 1 ? 'pose' : 'poses'}`;
}

/** A name as it is compared: no runs of spaces, no case. */
function cleanLabel(value) {
  return typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '';
}

/** A pose name as a child reads it: "standing" is shown as "Standing". */
function shownName(name) {
  return name ? name.charAt(0).toUpperCase() + name.slice(1) : '';
}

/** One of my buttons: the mychars dialog's own class, at least 44 px tall. */
function button(label, onClick) {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'mychars-btn';
  b.textContent = label;
  b.addEventListener('click', onClick);
  return b;
}

/**
 * My stuff is closed before the sheet step opens, through its own ✖️ Close
 * button: only one mychars dialog is on screen at a time, and My stuff lets its
 * step and its thumbnails go exactly the way it does when a child presses it.
 */
function closeMyStuff() {
  const open = [...document.querySelectorAll('dialog.mychars-dialog')]
    .filter((dialog) => dialog.open || dialog.hasAttribute('open'));
  for (const dialog of open) {
    const shut = [...dialog.querySelectorAll('.mychars-head .mychars-btn')]
      .find((b) => b.textContent.trim() === CLOSE_WORD);
    if (shut) { shut.click(); continue; }
    if (typeof dialog.close === 'function' && dialog.open) dialog.close();
    dialog.remove();
  }
}

/**
 * An <img> with the picture decoded, for browsers without createImageBitmap.
 * The object URL is let go as soon as the bitmap is in memory.
 * @param {Blob} blob
 * @returns {Promise<HTMLImageElement>}
 */
async function decodeElement(blob) {
  const url = URL.createObjectURL(blob);
  try {
    const img = document.createElement('img');
    img.src = url;
    if (typeof img.decode === 'function') await img.decode();
    else await new Promise((resolve, reject) => { img.onload = resolve; img.onerror = reject; });
    return img;
  } finally {
    URL.revokeObjectURL(url);
  }
}

/**
 * The sheet's pixels, shrunk to at most 1600 px on the long side first — the
 * same cap every other picture goes through, so cutting a 2048 px sheet into
 * four poses stays quick enough that the page never freezes.
 * @param {Blob} blob
 * @returns {Promise<ImageData>}
 */
async function pixelsOf(blob) {
  /** @type {ImageBitmap | HTMLImageElement} */
  let source;
  if (typeof createImageBitmap === 'function') {
    try {
      source = await createImageBitmap(blob, { imageOrientation: 'from-image' });
    } catch (e) {
      console.warn('Could not decode the sheet with its orientation:', e);
      try {
        source = await createImageBitmap(blob);
      } catch {
        source = await decodeElement(blob);
      }
    }
  } else {
    source = await decodeElement(blob);
  }
  try {
    const width = source.width || source.naturalWidth || 0;
    const height = source.height || source.naturalHeight || 0;
    if (!(width > 0) || !(height > 0)) throw new Error('That picture is empty.');
    const size = fitInside(width, height);
    const canvas = document.createElement('canvas');
    canvas.width = size.width;
    canvas.height = size.height;
    const context = canvas.getContext('2d', { willReadFrequently: true });
    if (!context) throw new Error('This browser cannot show pictures.');
    context.drawImage(source, 0, 0, size.width, size.height);
    const image = context.getImageData(0, 0, size.width, size.height);
    // Freed at once, so a big sheet never keeps its pixels twice.
    canvas.width = 0;
    canvas.height = 0;
    return image;
  } finally {
    if (source && typeof source.close === 'function') source.close();
  }
}

/** Re-encode pixels as a PNG, the only format that keeps see-through pixels. */
function toPng(image) {
  const canvas = document.createElement('canvas');
  canvas.width = image.width;
  canvas.height = image.height;
  const context = canvas.getContext('2d');
  if (!context) return Promise.reject(new Error('This browser cannot make pictures.'));
  context.putImageData(image, 0, 0);
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      canvas.width = 0;
      canvas.height = 0;
      if (blob) resolve(blob);
      else reject(new Error('The picture came out empty.'));
    }, 'image/png');
  });
}

/**
 * Let the page paint before the next cell is cut: one frame where there is
 * one, and at most 50 ms otherwise, so the ⏳ line and the thumbnails that are
 * already there stay on screen while the wand runs (four wands in one go froze
 * the tab for about half a second). The timer is the floor as well as the
 * ceiling: a browser stops asking for frames while its tab is in the
 * background, and a read that never came back would look hung.
 * @returns {Promise<void>}
 */
function breathe() {
  return new Promise((resolve) => {
    let done = false;
    const go = () => {
      if (done) return;
      done = true;
      resolve();
    };
    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(() => setTimeout(go, 0));
    setTimeout(go, 50);
  });
}

/**
 * The pictures of the sheet that is leaving the screen, minus the ones the
 * sheet arriving now uses.
 *
 * ChatGPT draws the same pose byte for byte often enough that a second sheet
 * over the first holds the FIRST sheet's hashes. Letting those go took the
 * pictures out of the store while the new sheet was showing them, so saving
 * it lost the poses (fix B2-1).
 * @param {string[]} previous hashes the step held before
 * @param {{ entry?: { hash: string } }[]} next the cells now on screen
 * @returns {string[]} the previous hashes the new sheet does not use
 */
export function hashesToDiscard(previous, next) {
  const used = new Set((next || []).map((cell) => cell && cell.entry && cell.entry.hash).filter(Boolean));
  return (previous || []).filter((hash) => !used.has(hash));
}

/**
 * The one line a child reads when a pose of the sheet is not going to be
 * added, because the character already has that pose or has no room left for
 * it. Both reasons come in ONE line, so the child is never left guessing why
 * the save button says 2 when the sheet shows 4 (fix B2-4).
 * @param {{ name: string, on: boolean }[]} cells the sheet's cells
 * @param {{ taken: Set<string>, room: number }} state the character as it is now
 * @returns {string} empty when every switched-on pose will be added
 */
export function leftOutLine(cells, { taken, room }) {
  const names = [];
  let fitted = 0;
  let over = 0;
  for (const cell of cells || []) {
    if (!cell || !cell.on) continue;
    const name = cleanLabel(cell.name);
    const key = name.toLowerCase();
    if (!key) continue;
    if (taken.has(key)) {
      if (!names.includes(name)) names.push(name);
      continue;
    }
    fitted += 1;
    if (fitted > room) over += 1;
  }
  const said = [];
  if (over) {
    said.push(room > 0
      ? `Only ${room} more ${room === 1 ? 'pose fits' : 'poses fit'} (${MAX_POSES} is the most).`
      : `No more poses fit (${MAX_POSES} is the most).`);
  }
  for (const name of names) said.push(`${shownName(name)} is already a pose — left out.`);
  return said.join(' ');
}

/**
 * The step itself: the words, a place to paste the sheet, four thumbnails with
 * their pose names, and one button that adds them.
 * @param {import('../../core/editor.js').Editor} editor
 * @param {{ id: string, name: string, poses?: { name: string, hash: string }[] }} character
 * @returns {HTMLDialogElement | null} the dialog, for a caller that wants it
 */
export function openPoseSheet(editor, character) {
  if (!editor || !character || !editor.comic || !character.id) return null;
  const comic = editor.comic;
  const characterId = character.id;
  closeMyStuff();

  const dialog = document.createElement('dialog');
  dialog.className = 'mychars-dialog';
  dialog.setAttribute('aria-label', SHEET_LABEL);
  const head = document.createElement('div');
  head.className = 'mychars-head';
  const title = document.createElement('h2');
  title.className = 'mychars-title';
  title.textContent = SHEET_LABEL;
  const shut = button(CLOSE_WORD, () => finish());
  head.append(title, shut);
  const message = document.createElement('p');
  message.className = 'mychars-message';
  message.setAttribute('role', 'status');
  const body = document.createElement('div');
  body.className = 'mychars-body';
  dialog.append(head, message, body);

  const note = document.createElement('p');
  note.className = 'mychars-note';
  note.textContent = PASTE_LINE;
  const words = document.createElement('textarea');
  words.className = 'mychars-preview-box';
  words.readOnly = true;
  // Two rows, not five: the whole step (words, four tiles, the save button)
  // has to fit a 1366x768 laptop with nothing left to scroll (item 6).
  words.rows = 2;
  words.setAttribute('aria-label', 'The words to paste in ChatGPT');
  words.value = posePrompt(character.name, { taken: takenPoses() });
  const wordsRow = document.createElement('div');
  wordsRow.className = 'mychars-row';
  wordsRow.append(button(COPY_WORDS, () => copyWords()));
  const grid = document.createElement('div');
  grid.className = 'mychars-grid';
  // Four tiles across on a laptop (the dialog is 46rem wide there), two on a
  // phone: the same class, sized by the step that builds it, so no new CSS.
  grid.style.gridTemplateColumns = 'repeat(auto-fill, minmax(9rem, 1fr))';
  grid.hidden = true;
  const row = document.createElement('div');
  row.className = 'mychars-row';
  const saveButton = button(saveLabel(0), () => saveSheet());
  saveButton.disabled = true;
  // "❌ Not this one" drops the whole sheet: the picture was not what was
  // wanted, so the step goes back to waiting for another paste.
  const notThis = button(NOT_THIS, () => clearSheet());
  notThis.hidden = true;
  row.append(saveButton, notThis);
  // A pose left out (already had, or no room) is said in the dialog's own
  // quiet note, never in the red message: red is for things that went wrong
  // (item 11).
  const leftOutNote = document.createElement('p');
  leftOutNote.className = 'mychars-note';
  leftOutNote.hidden = true;
  body.append(note, words, wordsRow, grid, leftOutNote, row);

  /** The cells on screen, in the sheet's own order. */
  let cells = [];
  /** Pictures this step put in the store, to let go of if they are never used. */
  let stored = [];
  /** Object URLs for the thumbnails, let go when they leave the screen. */
  let urls = [];
  let busy = false;
  /** The step has been taken off the screen: a read still running stops. */
  let closed = false;

  function say(text) { message.textContent = text || ''; }

  function releaseUrls() {
    for (const url of urls) URL.revokeObjectURL(url);
    urls = [];
  }

  /** Copy the words from this click: the old way first, the clipboard API second. */
  function copyWords() {
    words.hidden = false;
    words.focus();
    words.select();
    if (typeof words.setSelectionRange === 'function') words.setSelectionRange(0, words.value.length);
    let copied = false;
    try {
      copied = document.execCommand('copy') === true;
    } catch (e) {
      console.warn('Could not copy the words the old way:', e);
    }
    if (copied) return;
    const clipboard = navigator.clipboard;
    if (!clipboard || typeof clipboard.writeText !== 'function') { say(COPY_MESSAGE); return; }
    clipboard.writeText(words.value).catch((e) => {
      console.warn('Could not copy the words to the clipboard:', e);
      say(COPY_MESSAGE);
    });
  }

  /**
   * The character as the comic has it right now, with the poses it already
   * has and the room left under MAX_POSES.
   */
  function live() {
    const found = (comic.characters || []).find((c) => c && c.id === characterId) || character;
    const poses = Array.isArray(found.poses) ? found.poses : [];
    return {
      character: found,
      poses,
      taken: new Set(poses.map((pose) => cleanLabel(pose.name).toLowerCase()).filter(Boolean)),
      room: Math.max(0, MAX_POSES - poses.length),
    };
  }

  /**
   * The poses the character already has, as plain names: what the words and
   * the four tiles leave out (item 11).
   * @returns {string[]}
   */
  function takenPoses() {
    return [...live().taken];
  }

  /**
   * The four poses this sheet asks for: the ones the character has not got
   * yet, so the words and the tiles never ask for a pose that is already
   * there (item 11).
   * @returns {string[]}
   */
  function wantedPoses() {
    return sheetPoses(takenPoses());
  }

  /** Say what will not be added, in the dialog's quiet note. */
  function showLeftOut() {
    const text = leftOut();
    leftOutNote.textContent = text;
    leftOutNote.hidden = !text;
  }

  /**
   * The cells that will really be added: switched on, holding a picture, and
   * a pose name the character does not have yet (a name it already has is
   * skipped, never renamed over) — and no more than MAX_POSES allows.
   */
  function chosen() {
    const { taken, room } = live();
    const names = new Set(taken);
    const picked = [];
    for (const cell of cells) {
      if (!cell.on) continue;
      const key = cleanLabel(cell.name).toLowerCase();
      if (!key || names.has(key)) continue;
      names.add(key);
      if (picked.length >= room) continue;
      picked.push(cell);
    }
    return picked;
  }

  /** The save button says how many poses a press really adds. */
  function updateSave() {
    const count = chosen().length;
    saveButton.textContent = saveLabel(count);
    saveButton.disabled = busy || count === 0;
  }

  /**
   * One line saying what will NOT be added, when the sheet holds more poses
   * than the character has room for, or one it already has (see leftOutLine).
   * @returns {string}
   */
  function leftOut() {
    return leftOutLine(cells, live());
  }

  /** The four thumbnails, each with its pose name; the name switches it off. */
  function drawCells() {
    releaseUrls();
    grid.textContent = '';
    grid.hidden = cells.length === 0;
    notThis.hidden = cells.length === 0;
    for (const cell of cells) {
      const card = document.createElement('div');
      card.className = 'mychars-card';
      const img = document.createElement('img');
      img.className = 'mychars-thumb';
      img.alt = '';
      const url = URL.createObjectURL(cell.blob);
      urls.push(url);
      img.src = url;
      // The pose's own name is the switch: a press marks this pose as one the
      // child does not want this time (aria-pressed), and the save button's
      // number drops with it. No new words, no new colour.
      const name = button(shownName(cell.name), () => {
        cell.on = !cell.on;
        name.setAttribute('aria-pressed', String(cell.on));
        updateSave();
        showLeftOut();
      });
      name.className = 'mychars-btn mychars-name';
      name.setAttribute('aria-pressed', String(cell.on));
      card.append(img, name);
      grid.append(card);
    }
  }

  /** Take the pasted sheet off the screen and wait for another one. */
  function clearSheet() {
    cells = [];
    say('');
    leftOutNote.textContent = '';
    leftOutNote.hidden = true;
    drawCells();
    updateSave();
    releaseStored();
  }

  /** Read a pasted sheet: cut it, then show what came out. */
  async function readSheet(file) {
    if (busy || closed) return;
    if (!editor.assets) { say('Pictures cannot be saved yet. Please try again in a moment.'); return; }
    busy = true;
    saveButton.disabled = true;
    say(WORKING);
    const before = cells;
    const wrote = [];
    cells = [];
    try {
      const image = await pixelsOf(file);
      if (closed) { discardHashes(wrote); return; }
      // A single hero would be cut into four quarters of one pose: plain
      // space runs through the middle of a sheet, and it does not run through
      // the middle of one picture standing there by itself (fix B2-2).
      if (!looksLikeSheet(image.data, image.width, image.height)) {
        cells = before;
        drawCells();
        say(NOT_A_GRID);
        return;
      }
      const squares = gridCells(image.width, image.height);
      // The tile names are the same four poses the words above ask for.
      const wanted = wantedPoses();
      const read = [];
      // ⏳ goes on screen before the first wand starts, not after it.
      await breathe();
      for (let i = 0; i < squares.length; i++) {
        // Cut ONE cell at a time, letting the page paint in between: four
        // wands in one go froze the tab for about half a second (fix B2-3).
        if (closed) { discardHashes(wrote); return; }
        const cell = splitCell(image.data, image.width, squares[i]);
        // A blank quarter of the sheet (or a picture that is not a sheet) is
        // not a pose: it is left out rather than added as an empty picture.
        // The tiles are named in the order the poses were asked for, so a cell
        // beyond the poses asked (the words left it empty) gets no tile at all,
        // rather than a spare "pose 4" (a character with 5+ poses).
        const beyond = wanted.length > 0 && read.length >= wanted.length;
        if (cell && !cell.empty && !beyond) {
          const blob = await toPng(new ImageData(cell.data, cell.width, cell.height));
          if (closed) { discardHashes(wrote); return; }
          // The picture goes into the store the moment its cell is read, so
          // pressing Save is one transaction with nothing to wait for: the
          // step closes and the poses land together, with no gap to undo in
          // between.
          const fresh = !(await editor.assets.has(await hashBlob(blob)));
          const entry = await editor.assets.put(blob, { width: cell.width, height: cell.height });
          // Only the pictures this step wrote are ever taken back; bytes that
          // were already on the laptop may belong to another comic.
          if (fresh) wrote.push(entry.hash);
          read.push({ name: wanted[read.length] || `pose ${read.length + 1}`, blob, entry, on: true });
        }
        await breathe();
      }
      if (closed) { discardHashes(wrote); return; }
      cells = read;
      if (!cells.length) {
        discardHashes(wrote);
        cells = before;
        drawCells();
        say(READ_FAILED);
        return;
      }
      // This sheet replaces the last one. Its pictures go, EXCEPT the ones the
      // new sheet shows again: ChatGPT often draws a pose byte for byte twice,
      // so the new sheet holds the old one's hashes, and letting those go left
      // the poses it was about to save with no picture (fix B2-1).
      const used = new Set(read.map((cell) => cell.entry.hash));
      const reused = stored.filter((hash) => used.has(hash));
      releaseStored(read);
      stored = [...new Set([...reused, ...wrote])];
      drawCells();
      // ⏳ has done its job; anything left out is said in the quiet note.
      say('');
      showLeftOut();
    } catch (e) {
      console.error('Could not split the pose sheet:', e);
      discardHashes(wrote);
      cells = before;
      drawCells();
      say(READ_FAILED);
    } finally {
      busy = false;
      if (!closed) updateSave();
    }
  }

  /** Add every chosen pose in ONE transaction, so one Ctrl+Z takes them back. */
  function saveSheet() {
    if (busy) return;
    const state = live();
    if (!(comic.characters || []).some((c) => c && c.id === characterId)) {
      say('That character is not in this comic any more.');
      return;
    }
    const picked = chosen();
    if (!picked.length) {
      if (state.room <= 0) {
        say(`${state.character.name} already has ${MAX_POSES} poses, the most allowed.`);
        return;
      }
      const clash = cells.find((cell) => cell.on && state.taken.has(cleanLabel(cell.name).toLowerCase()));
      say(clash ? `This character already has a ${cleanLabel(clash.name)} pose.` : '');
      return;
    }
    // Every pose joins the one step: undo takes them all back together.
    try {
      editor.stack.sealLast();
      editor.stack.transaction(`add ${picked.length} poses`, () => {
        for (const cell of picked) {
          addCharacterPose(editor, characterId, { poseName: cleanLabel(cell.name), entry: cell.entry });
        }
      });
      editor.stack.sealLast();
    } catch (e) {
      console.error('Could not save the poses:', e);
      say((e && e.message) || SAVE_FAILED);
      return;
    }
    finish();
  }

  const onPaste = (e) => {
    const file = clipboardPicture(e.clipboardData);
    if (!file) return;
    e.preventDefault();
    readSheet(file);
  };

  /**
   * Let go of pictures this step wrote that nothing shows any more — a sheet
   * read and then left, or a cell switched off and never saved. A picture the
   * comic now holds, or 🧺 My cast keeps, is left alone (castGuard decides).
   * @param {string[]} hashes
   */
  function discardHashes(hashes) {
    const assets = editor.assets;
    if (!assets) return;
    for (const hash of hashes) discardIfUnused(assets, hash, comic, editor.comic).catch(() => false);
  }

  /**
   * Let go of the pictures of the sheet that is leaving the screen, except the
   * ones the sheet arriving now shows (the same bytes drawn twice: see
   * hashesToDiscard, fix B2-1).
   * @param {{ entry?: { hash: string } }[]} [next] the cells arriving
   */
  function releaseStored(next = []) {
    if (!stored.length) return;
    discardHashes(hashesToDiscard(stored, next));
    stored = [];
  }

  /** Take the step off the screen and let its pictures go. */
  function finish() {
    closed = true;
    dialog.removeEventListener('paste', onPaste);
    releaseUrls();
    cells = [];
    if (typeof dialog.close === 'function' && dialog.open) dialog.close();
    dialog.remove();
    releaseStored();
  }

  dialog.addEventListener('paste', onPaste);
  // Esc is the dialog's own way out, exactly like ✖️ Close.
  dialog.addEventListener('cancel', (e) => { e.preventDefault(); finish(); });
  document.body.append(dialog);
  if (typeof dialog.showModal === 'function') dialog.showModal();
  else dialog.setAttribute('open', '');
  updateSave();
  return dialog;
}
