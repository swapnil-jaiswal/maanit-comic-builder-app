/**
 * "🧑‍🎨 My characters" (plan B1, B3, B11): a child makes a character in ANY
 * AI tool, draws one on paper, or draws one in the app, and reuses it with
 * several poses.
 *
 * A picture character is `{ id, name, style: 'picture', parts: {}, colors: {},
 * poses: [{ name, hash }] }` (docs/FORMAT.md): each pose is a picture in
 * `comic.assets`, and the characters package's renderer draws the pose named by
 * the object's `expression`.
 *
 * Everything that changes the comic goes through editor.stack, so undo works.
 * The rules live in ./poses.js and ./background.js (unit-tested in node); this
 * file only wires them to HTML.
 */
import * as fabric from 'fabric';
import { registry } from '../../core/registry.js';
import { addObject, updateObject } from '../../core/edits.js';
import { hashBlob } from '../../core/assets.js';
import { discardIfUnused, setCastSource } from '../../core/castGuard.js';
import { CastStore } from '../../core/castStore.js';
import { ComicStore } from '../../save/projects.js';
import { createObject, MAX_POSES } from '../../format/comic.js';
import { currentDock } from '../../ui/dock.js';
import { buildObject, renderContext } from '../../canvas/page.js';
import { checkPictureBytes, checkPictureFile } from '../images/files.js';
import { cropToCover } from '../images/cropCover.js';
import { suggestName } from '../images/smartImport.js';
import { fitInside } from '../images/resize.js';
import { clipboardPicture, panelForPaste, rememberedPanel } from '../images/paste.js';
import {
  WAND_LABELS, WAND_ORDER, WAND_STRENGTHS, backgroundProblem, removeBackground, tapHistory, tapRemove, trimTransparent,
} from './background.js';
import {
  DEFAULT_POSE, MAX_NAME, MAX_POSE_NAME, PICTURE_STYLE, characterNameProblem, freePoseName, placeSize, poseBoxFor, poseNameProblem,
} from './poses.js';
import { renderPhotoButton, renderPoseButtons } from './addHelpers.js';
import {
  addCharacterPose, addPictureCharacter, addShelfPicture, placeBackgroundOnFrame, placeShelfPicture,
  removeCharacterPose, removeShelfPicture, shelveAsset,
} from './save.js';
import { castDiffers, saveToCast, updateSaved, useFromCast } from './cast.js';
import { renderCastTab } from './castTab.js';
import { copyToNextPanel, copyToNewPage } from './nextPanel.js';
import { openPoseSheet } from './poseSheetStep.js';
import { promoteToCharacter } from './promote.js';
import { openRecentTray } from './recentTray.js';
import {
  MAX_SHELF_LABEL, appendStarterTab, renderStarter, shelfItems, starterTabs,
} from './shelf.js';
import { COPY_MESSAGE, buildPoseNotice, buildPosePrompt } from './prompt.js';

/** The tip line that makes background removal work well. */
const TIP = 'Tip: in any AI tool, ask for \'full body, plain white background\' so the background comes off cleanly.';
const SAFETY = 'Use made-up characters, not photos of real children.';
const PASTE_TIP = 'Or copy the picture in ChatGPT and press Ctrl+V here.';
const CHATGPT_TIP = 'Need a new picture? Press ✨ Make with ChatGPT on the toolbar.';
/** What the dialog says while the wand or a save is working. */
const WORKING = '⏳ Working…';
/** What the child reads once a character is saved. */
const SAVED_LINE = '✅ Saved in this comic.';
/** Keep a character they just made for other comics, too. */
const KEEP_FOR_OTHER = '🎭 Keep for other comics';
/** Turn a picture on the page into a picture character. */
const MAKE_CHARACTER = '🧑 Make it a character';
/** The same character again, one panel later (mychars/nextPanel.js). */
const NEXT_PANEL = '➡️ Next panel';
/** The last panel: ask before adding a page, never add one by itself. */
const ADD_PAGE_ASK = '📄 Add a page?';
/** Bring back a picture this comic already has (mychars/recentTray.js). */
const USE_AGAIN = '🕘 Use again';
/** Split a 2x2 sheet into four poses of this character (mychars/poseSheetStep.js). */
const FOUR_POSES = '🧩 4 poses at once';
/**
 * The door to the same step, in the ⚡ Faster group beside Next panel and Use
 * again. It is a separate button from the one in My stuff, and it is never in
 * the pose bar: that bar is exactly one button per pose (e2e/mychars.spec.js).
 */
const FOUR_POSES_DOOR = '🧩 4 poses';
/** The ⚡ Faster group's name: it is where a child goes to make the next one. */
const FASTER = '⚡ Faster';

/**
 * The tabs of "🧺 My stuff", in the order they are shown.
 *
 * 🎭 My cast is the FIRST tab, before the three the site ships: it is the one
 * view of what this browser keeps rather than what the site ships, so it is
 * the first thing a child finds when they look through their own things. First
 * in order, but not the tab the dialog opens on: the dialog still opens on
 * 🧑‍🎨 Characters, or on the tab the child last used (see openTab).
 */
const TABS = Object.freeze([
  Object.freeze({ id: 'cast', label: '🎭 My cast' }),
  Object.freeze({ id: 'characters', label: '🧑‍🎨 Characters' }),
  Object.freeze({ id: 'object', label: '📦 Objects' }),
  Object.freeze({ id: 'background', label: '🏞️ Backgrounds' }),
]);
/** The tab the dialog opens on, remembered while the page is open. */
let openTab = 'characters';

/**
 * The site's starter manifest (public/starter/manifest.json, plan 2.4), or
 * null when the site has none or it cannot be read. Never throws: the ⭐
 * Starter tab is an extra, never a reason the dialog fails to open.
 * @returns {Promise<object | null>}
 */
async function loadStarterManifest() {
  try {
    const response = await fetch(`${import.meta.env.BASE_URL}starter/manifest.json`);
    if (!response || !response.ok) return null;
    return await response.json();
  } catch (e) {
    console.warn('Could not read the starter pictures:', e);
    return null;
  }
}

/**
 * The ids of the tabs this dialog shows right now: the four fixed ones (🎭 My
 * cast first), plus ⭐ Starter when the site's manifest has good pictures in it.
 * @returns {string[]}
 */
function tabIds() {
  return [...TABS.map((tab) => tab.id), ...starterTabs(current ? current.starter : null).map((tab) => tab.id)];
}

// ------------------------------------------------------------------ cast ---

/** The My cast store, opened once per page: every caller shares this promise. */
let castOpening = null;

/**
 * The store 🎭 My cast is kept in (the shared "comic-studio" database, next to
 * the pictures and the comics).
 *
 * Opening it once per page also registers it with the delete guard
 * (src/core/castGuard.js), so a picture a saved item holds is never swept away
 * along with a comic's own. A refused open is not remembered: the next try may
 * work, once another tab stops holding the database for an upgrade.
 *
 * The picture store goes in with it (`{ assets }`): that is what lets a save
 * ask whether the pictures its row names are really there before it writes it,
 * and what makes a restore refuse an item whose pictures another tab swept.
 * @param {import('../../core/editor.js').Editor} [editor] the editor whose
 *   picture store My cast must ask before it writes a row
 * @returns {Promise<import('../../core/castStore.js').CastStore>}
 */
function castStoreFor(editor = current && current.editor) {
  if (!castOpening) {
    const assets = editor ? editor.assets : null;
    castOpening = CastStore.open(undefined, { assets }).then((store) => {
      setCastSource(store);
      return store;
    }, (e) => {
      castOpening = null;
      throw e;
    });
  }
  return castOpening;
}

// ------------------------------------------------------------- pictures ---

/**
 * An <img> with the picture decoded, for browsers without createImageBitmap.
 * The object URL is revoked as soon as the bitmap is in memory: the decoded
 * image stays usable.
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
 * Decode a PNG or JPEG into pixels, already shrunk to at most 1600 px on the
 * long side (the format's cap). The temporary canvas is freed at once, so a
 * big photo never keeps its pixels twice on the old laptop.
 * @param {Blob} blob
 * @returns {Promise<ImageData>}
 */
async function pixelsFromBlob(blob) {
  /** @type {ImageBitmap | HTMLImageElement} */
  let source;
  if (typeof createImageBitmap === 'function') {
    try {
      source = await createImageBitmap(blob, { imageOrientation: 'from-image' });
    } catch (e) {
      // An older browser may not know the option (or the browser may not
      // understand the file): try again plainly, then with an <img>.
      console.warn('Could not decode the picture with its orientation:', e);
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
    canvas.width = 0;
    canvas.height = 0;
    return image;
  } finally {
    if (source && typeof source.close === 'function') source.close();
  }
}

/** @param {ImageData} image @returns {ImageData} a copy that can be changed */
function copyOf(image) {
  return new ImageData(new Uint8ClampedArray(image.data), image.width, image.height);
}

/**
 * Cut the background away (when asked) and crop to the character itself.
 * A picture whose every pixel is background is left alone rather than going
 * blank, which would look broken to a child.
 *
 * The wand's report is turned into words for the child here, because this is
 * the only place that knows both what came off and what is left.
 * @param {ImageData} pristine
 * @param {boolean} cut
 * @param {{ alwaysTrim?: boolean, tolerance?: number }} [options] `tolerance`
 *   is how strong the wand is (see WAND_STRENGTHS); `alwaysTrim` trims even
 *   with the wand off (a drawing arrives with a see-through background of its own)
 * @returns {{ image: ImageData, problem: string | null }} the picture to save,
 *   and what to tell the child about it (or null)
 */
function processPicture(pristine, cut, { alwaysTrim = false, tolerance = WAND_STRENGTHS.normal } = {}) {
  if (!cut && !alwaysTrim) return { image: copyOf(pristine), problem: null };
  const work = copyOf(pristine);
  let problem = null;
  if (cut) {
    const result = removeBackground(work.data, work.width, work.height, { tolerance });
    problem = backgroundProblem(result, trimTransparent(work.data, work.width, work.height));
  }
  const box = trimTransparent(work.data, work.width, work.height);
  if (!box) return { image: copyOf(pristine), problem };
  if (box.x === 0 && box.y === 0 && box.w === work.width && box.h === work.height) return { image: work, problem };
  return { image: cropImage(work, box), problem };
}

/**
 * @param {ImageData} image
 * @param {{ x: number, y: number, w: number, h: number }} box
 * @returns {ImageData}
 */
function cropImage(image, box) {
  const out = new ImageData(box.w, box.h);
  for (let y = 0; y < box.h; y++) {
    const from = ((box.y + y) * image.width + box.x) * 4;
    out.data.set(image.data.subarray(from, from + box.w * 4), y * box.w * 4);
  }
  return out;
}

/**
 * Re-encode pixels as a PNG, which is the only format that keeps transparency.
 * @param {ImageData} image
 * @returns {Promise<Blob>}
 */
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
 * Draw one drawing object on its own, off-screen, and return a PNG with a
 * see-through background (the same renderers the page uses, on a StaticCanvas
 * the size of the drawing, freed straight afterwards).
 * @param {import('../../core/editor.js').Editor} editor
 * @param {object} drawing a format v1 drawing object
 * @returns {Promise<Blob>}
 */
async function drawingToPng(editor, drawing) {
  const w = Math.max(1, Math.round(drawing.w));
  const h = Math.max(1, Math.round(drawing.h));
  const el = document.createElement('canvas');
  const canvas = new fabric.StaticCanvas(el, {
    width: w, height: h, enableRetinaScaling: false, renderOnAddRemove: false,
  });
  try {
    const ctx = renderContext(editor.comic, editor.assets);
    // The drawing's own flips come along, so the PNG looks like the drawing.
    const picture = await buildObject({
      ...drawing, x: 0, y: 0, rotation: 0, flipX: Boolean(drawing.flipX), flipY: Boolean(drawing.flipY),
    }, ctx);
    canvas.add(picture);
    canvas.renderAll();
    const blob = await canvas.toBlob({ format: 'png', multiplier: 1 });
    if (!blob) throw new Error('The drawing came out empty.');
    return blob;
  } finally {
    await canvas.dispose().catch(() => false);
    el.width = 0;
    el.height = 0;
  }
}

// ------------------------------------------------------------------ CSS ---

let styled = false;
function injectStyle() {
  if (styled) return;
  styled = true;
  const style = document.createElement('style');
  style.textContent = `
.mychars-dialog { border: 3px solid #1d1d1d; border-radius: 16px; padding: 0; width: min(46rem, 94vw);
  background: #fffdf7; color: #1d1d1d; font-size: 18px;
  /* A phone with a fistful of tabs: the dialog keeps inside the screen and
     scrolls inside itself, so ✖️ Close is never pushed off the bottom. */
  max-height: 94vh; overflow: auto; }
.mychars-dialog::backdrop { background: rgba(0, 0, 0, .45); }
/* A step that is not needed yet is marked hidden, and a class rule like
   .mychars-field would otherwise outrank the browser's own [hidden] rule. */
.mychars-dialog [hidden] { display: none !important; }
.mychars-head { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: .5rem;
  padding: .5rem .8rem; border-bottom: 2px solid #e6e2d8; }
.mychars-title { margin: 0; font-size: 1.15rem; }
.mychars-tabs { display: flex; flex-wrap: wrap; gap: .35rem; padding: .5rem .8rem 0; }
.mychars-tab { flex: 1 1 auto; min-height: 44px; font-size: 18px; padding: .3rem .6rem; border: 2px solid #1d1d1d;
  border-bottom-width: 0; border-radius: 12px 12px 0 0; background: #f4f1e8; color: #1d1d1d; cursor: pointer;
  font-family: inherit; }
.mychars-tab[aria-selected='true'] { background: #fff; font-weight: bold; }
.mychars-tab:focus-visible { outline: 3px solid #2f6fdf; }
.mychars-body { display: flex; flex-direction: column; gap: .7rem; padding: .8rem; overflow: auto; max-height: 68vh; }
.mychars-message { margin: 0; padding: .35rem .8rem; font-size: 16px; color: #a31515; }
.mychars-message:empty { display: none; }
.mychars-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(11rem, 1fr)); gap: .6rem; }
.mychars-card { display: flex; flex-direction: column; gap: .35rem; border: 2px solid #e6e2d8;
  border-radius: 14px; padding: .4rem; background: #fff; }
.mychars-pick { display: flex; flex-direction: column; align-items: center; gap: .25rem; width: 100%; }
.mychars-thumb { width: 100%; height: 7rem; object-fit: contain; display: block; }
.mychars-name { font-size: 18px; }
.mychars-row { display: flex; flex-wrap: wrap; gap: .4rem; }
.mychars-empty { margin: 0; color: #555; }
.mychars-tip { margin: 0; font-size: 15px; color: #555; }
.mychars-stage { display: flex; align-items: center; justify-content: center; padding: .5rem;
  border: 2px dashed #bbb; border-radius: 12px; background-color: #fff;
  background-image: linear-gradient(45deg, #e2e2e2 25%, transparent 25%, transparent 75%, #e2e2e2 75%),
    linear-gradient(45deg, #e2e2e2 25%, transparent 25%, transparent 75%, #e2e2e2 75%);
  background-size: 24px 24px; background-position: 0 0, 12px 12px; }
.mychars-preview { display: block; max-width: 100%; max-height: 42vh; }
.mychars-field { display: flex; flex-direction: column; gap: .25rem; font-size: 18px; }
.mychars-text { min-height: 44px; font-size: 18px; padding: .2rem .5rem; border: 2px solid #1d1d1d;
  border-radius: 10px; font-family: inherit; }
.mychars-select { min-height: 44px; font-size: 18px; padding: .2rem .5rem; border: 2px solid #1d1d1d;
  border-radius: 10px; background: #fff; color: #1d1d1d; font-family: inherit; }
.mychars-preview-box { display: block; width: 100%; box-sizing: border-box; min-height: 7rem; font-size: 18px;
  line-height: 1.4; padding: .5rem; border: 2px solid #1d1d1d; border-radius: 10px; background: #f4f1e8;
  color: #1d1d1d; font-family: inherit; resize: vertical; }
.mychars-steps { margin: 0; padding-left: 1.4rem; font-size: 18px; }
.mychars-note { margin: 0; font-size: 18px; }
.mychars-pair { display: grid; grid-template-columns: 1fr 1fr; gap: .6rem; }
.mychars-pair > * { min-width: 0; }
.mychars-toggle { display: flex; align-items: center; gap: .5rem; min-height: 44px; font-size: 18px; }
.mychars-toggle input { width: 28px; height: 28px; }
.mychars-btn { min-height: 44px; font-size: 18px; padding: .3rem .8rem; border: 2px solid #1d1d1d;
  border-radius: 12px; background: #fff; color: #1d1d1d; cursor: pointer; font-family: inherit; }
.mychars-btn:focus-visible { outline: 3px solid #2f6fdf; }
.mychars-btn:disabled { opacity: .45; cursor: default; }
.mychars-btn[aria-pressed='true'] { background: #2f6fdf; color: #fff; }
.mychars-bar { position: fixed; right: 1rem; bottom: 15rem; z-index: 50; display: flex; flex-wrap: wrap;
  gap: .4rem; max-width: 15rem; background: #fff; border: 3px solid #1d1d1d; border-radius: 14px;
  padding: .4rem; box-shadow: 0 6px 20px rgba(0, 0, 0, .25); }
.mychars-bar .mychars-btn { flex: 1 1 auto; }
/* The ChatGPT button is a real link, drawn as a button. */
a.mychars-btn { display: inline-flex; align-items: center; justify-content: center; box-sizing: border-box;
  text-decoration: none; }`;
  document.head.append(style);
}

/**
 * Put the My stuff stylesheet on the page, once, and never twice.
 *
 * Every word of it is the stylesheet this dialog already ships: the one thing
 * this adds is a way for another package to ask for it. The paste card draws
 * the bar in My stuff's own classes (mychars-bar, mychars-note, mychars-btn), so
 * it must have these rules before it shows anything — otherwise a child who has
 * never opened 🧺 My stuff would get the card in the page's flow, unstyled.
 */
export function ensureMycharsStyles() {
  injectStyle();
}

/** One of my buttons: at least 44 px tall and 18 px text, for a child's mouse. */
function button(label, onClick) {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'mychars-btn';
  b.textContent = label;
  b.addEventListener('click', onClick);
  return b;
}

function textField(labelText, value, maxLength) {
  const wrap = document.createElement('label');
  wrap.className = 'mychars-field';
  const caption = document.createElement('span');
  caption.textContent = labelText;
  const input = document.createElement('input');
  input.type = 'text';
  input.className = 'mychars-text';
  input.value = value;
  input.maxLength = maxLength;
  wrap.append(caption, input);
  return { wrap, input };
}

function tipLine(text) {
  const p = document.createElement('p');
  p.className = 'mychars-tip';
  p.textContent = text;
  return p;
}

/**
 * A read-only box of words the child can still select by hand when the
 * browser will not copy for us.
 * @param {string} label
 * @returns {HTMLTextAreaElement}
 */
function wordsBox(label) {
  const box = document.createElement('textarea');
  box.className = 'mychars-preview-box';
  box.readOnly = true;
  box.rows = 5;
  box.setAttribute('aria-label', label);
  return box;
}

/**
 * Copy the words right now, inside the click that asked for it: the older
 * browser only copies while the click is still happening, and anything opened
 * before the copy takes the page's focus away from the box being copied.
 * @param {string} text
 * @param {HTMLTextAreaElement} box the visible box holding the same words
 * @returns {boolean} true when the browser copied the words
 */
function copyNow(text, box) {
  try {
    if (box.value !== text) box.value = text;
    // A hidden box cannot be selected, so it is shown before it is selected.
    box.hidden = false;
    box.focus();
    box.select();
    if (typeof box.setSelectionRange === 'function') box.setSelectionRange(0, text.length);
    return document.execCommand('copy') === true;
  } catch (e) {
    console.warn('Could not copy the words the old way:', e);
    return false;
  }
}

/**
 * Copy the words from a click, then show what to do next. The newer clipboard
 * API is only asked when the old way said no, and its answer is never waited
 * for: what the click does afterwards must not wait on a promise.
 * @param {string} text
 * @param {HTMLTextAreaElement} box
 * @param {() => void} onCopied what to show once the words are copied
 */
function copyFromClick(text, box, onCopied) {
  if (copyNow(text, box)) { onCopied(); return; }
  const clipboard = navigator.clipboard;
  if (!clipboard || typeof clipboard.writeText !== 'function') { say(COPY_MESSAGE); return; }
  // The box stays selected, so Ctrl+C still copies by hand if this is refused.
  clipboard.writeText(text).then(onCopied, (e) => {
    console.warn('Could not copy the words to the clipboard:', e);
    say(COPY_MESSAGE);
  });
}

// --------------------------------------------------------------- dialog ---

/** The one dialog on screen, or null. */
let current = null;

function closeDialog() {
  if (!current) return;
  const { dialog, release, editor, shown } = current;
  current = null;
  if (typeof release === 'function') release();
  // The thumbnails' object URLs are not shown any more: free them.
  if (editor.assets) for (const hash of shown) editor.assets.release(hash);
  if (typeof dialog.close === 'function' && dialog.open) dialog.close();
  dialog.remove();
}

/** The drawing to offer "Make this drawing a character" for, captured now. */
function pickedDrawing(editor) {
  const ids = editor.selection;
  if (ids.length !== 1) return null;
  const object = editor.currentPage.objects.find((o) => o.id === ids[0]);
  if (!object || object.type !== 'drawing') return null;
  return JSON.parse(JSON.stringify(object)); // the selection may change later
}

/**
 * The one dialog: a title, its tabs, a message line and the body of the open
 * tab. `current` holds everything the step functions need.
 * @param {import('../../core/editor.js').Editor} editor
 */
function openDialog(editor) {
  injectStyle();
  closeDialog();
  forgetSavedNote();
  const dialog = document.createElement('dialog');
  dialog.className = 'mychars-dialog';
  dialog.setAttribute('aria-label', 'My stuff');
  const head = document.createElement('div');
  head.className = 'mychars-head';
  const title = document.createElement('h2');
  title.className = 'mychars-title';
  const close = button('✖️ Close', () => closeDialog());
  head.append(title, close);
  const message = document.createElement('p');
  message.className = 'mychars-message';
  message.setAttribute('role', 'status');
  const tablist = document.createElement('div');
  tablist.className = 'mychars-tabs';
  tablist.setAttribute('role', 'tablist');
  tablist.setAttribute('aria-label', 'My stuff');
  const body = document.createElement('div');
  body.className = 'mychars-body';
  body.id = 'mychars-panel';
  body.setAttribute('role', 'tabpanel');
  body.setAttribute('tabindex', '0');
  /** @type {Map<string, HTMLButtonElement>} */
  const tabButtons = new Map();
  for (const tab of TABS) {
    const b = button(tab.label, () => showTab(tab.id));
    b.className = 'mychars-tab';
    b.id = `mychars-tab-${tab.id}`;
    b.setAttribute('role', 'tab');
    b.setAttribute('aria-controls', body.id);
    b.setAttribute('aria-selected', 'false');
    tabButtons.set(tab.id, b);
    tablist.append(b);
  }
  dialog.append(head, message, tablist, body);
  document.body.append(dialog);
  current = {
    dialog,
    editor,
    title,
    message,
    tablist,
    tabButtons,
    body,
    /** the shelf of the open tab, when it is a shelf tab */
    shelf: '',
    drawing: pickedDrawing(editor),
    release: null,
    /** the parsed starter manifest, once it has been read (null: none) */
    starter: null,
    /** picture hashes whose object URLs this dialog is showing */
    shown: new Set(),
  };
  dialog.addEventListener('cancel', (e) => { e.preventDefault(); closeDialog(); });
  dialog.addEventListener('keydown', (e) => {
    // The tabs are a tablist: the left and right arrows walk it, and Home and
    // End jump to its ends, as a child who has learned to use the keyboard
    // expects.
    // Only while a tab has the focus: Home and End in a text box keep theirs.
    if (!tablist.contains(document.activeElement)) return;
    const ids = tabIds();
    if (!ids.length) return;
    if (e.key === 'Home' || e.key === 'End') {
      tabTo(e.key === 'Home' ? ids[0] : ids[ids.length - 1]);
      e.preventDefault();
      return;
    }
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    // The walk starts at the tab that has the focus (in a tablist the arrows
    // move the focus, not only the choice), and falls back to the tab the
    // dialog is on. It is never -1: the dialog can be on ⭐ Starter before that
    // tab has joined the strip, and a -1 would make the first press do nothing.
    const focused = ids.indexOf(tabIdOf(document.activeElement));
    const at = Math.max(0, focused === -1 ? ids.indexOf(openTab) : focused);
    const step = e.key === 'ArrowRight' ? 1 : ids.length - 1;
    tabTo(ids[(at + step) % ids.length]);
    e.preventDefault();
  });
  showTab(openTab);
  if (typeof dialog.showModal === 'function') dialog.showModal();
  else dialog.setAttribute('open', '');
  // ⭐ Starter is the one tab that is not known up front: its pictures come
  // from a file the site ships (public/starter/manifest.json). It joins the
  // strip when — and only when — that file has good pictures in it.
  loadStarterManifest().then((manifest) => {
    if (!current || current.dialog !== dialog) return;
    current.starter = manifest;
    const starterButton = appendStarterTab(tablist, manifest, () => {
      if (current) showTab('starter');
    });
    if (!starterButton) return;
    starterButton.setAttribute('aria-controls', body.id);
    current.tabButtons.set('starter', starterButton);
    // The dialog was opened on ⭐ Starter (the tab the child last used), but the
    // strip could not show it until now: put them on it.
    if (openTab === 'starter') showTab('starter');
  });
}

function say(text) {
  if (!current) return;
  current.message.textContent = text || '';
}

/** Drop the working picture of a step that is being left. */
function releaseStep() {
  if (!current) return;
  if (typeof current.release === 'function') current.release();
  current.release = null;
}

/** Bumped by every tab shown, so work that finishes late cannot draw on a newer tab. */
let tabGeneration = 0;

/**
 * The id of the tab a node is, or '' when it is not one of the strip's tabs.
 * @param {Element | null} node
 * @returns {string}
 */
function tabIdOf(node) {
  const id = node && typeof node.id === 'string' ? node.id : '';
  return id.startsWith('mychars-tab-') ? id.slice('mychars-tab-'.length) : '';
}

/**
 * Show one tab: mark it as open (aria-selected) and build its body.
 * @param {string} tabId 'cast', 'characters', 'object', 'background' or 'starter'
 * @returns {string | null} the tab that was really shown (a tab the strip does
 *   not know, such as ⭐ Starter before its manifest, falls back to Characters)
 */
function showTab(tabId) {
  if (!current) return null;
  const ids = tabIds();
  const known = ids.includes(tabId);
  const wanted = known ? tabId : 'characters';
  // ⭐ Starter joins the strip only once its manifest has arrived, so a child
  // who left the dialog on it sees Characters for the first moment. The ask is
  // still remembered, and openDialog shows ⭐ Starter when the manifest lands.
  openTab = known || tabId === 'starter' ? tabId : wanted;
  releaseStep();
  tabGeneration += 1;
  const { body, tabButtons } = current;
  body.setAttribute('aria-labelledby', `mychars-tab-${wanted}`);
  body.removeAttribute('aria-label');
  for (const [id, b] of tabButtons) {
    b.setAttribute('aria-selected', String(id === wanted));
    b.setAttribute('tabindex', id === wanted ? '0' : '-1');
  }
  say('');
  if (wanted === 'cast') {
    showCast();
    return wanted;
  }
  if (wanted === 'characters') {
    current.shelf = '';
    showLibrary();
    return wanted;
  }
  if (wanted === 'starter') {
    current.shelf = '';
    showStarter();
    return wanted;
  }
  current.shelf = wanted;
  showShelf(wanted);
  return wanted;
}

/**
 * Show a tab and put the keyboard's focus on it: in a tablist the arrow keys
 * move the focus, so the next press starts from the tab the child is on. The
 * focus moves at once, even when the tab's body is still being built (🎭 My cast
 * waits for its store), because it is the tab that was chosen.
 * @param {string} tabId
 */
function tabTo(tabId) {
  const shown = showTab(tabId);
  const b = current && shown ? current.tabButtons.get(shown) : null;
  if (b && typeof b.focus === 'function') b.focus();
}

/**
 * The saved comics (My comics and its bin), read off the same database My cast
 * lives in. The tab's bin, its rebuild, its backup and its sync all ask what a
 * comic shows before they let a picture go, so they are handed the store the
 * page already opened rather than one of their own.
 * @param {import('../../core/castStore.js').CastStore | null} castStore
 * @returns {import('../../save/projects.js').ComicStore | null}
 */
function savedComicsFor(castStore) {
  return castStore && castStore.db ? new ComicStore(castStore.db) : null;
}

/**
 * The 🎭 My cast panel: the saved characters, objects and backgrounds, drawn by
 * ./castTab.js once the store is open.
 */
function showCast() {
  if (!current) return;
  const { editor, body, title } = current;
  const generation = tabGeneration;
  current.shelf = '';
  releaseStep();
  say('');
  title.textContent = '🧺 My stuff';
  body.textContent = '';
  castStoreFor().then((castStore) => {
    // The child may have left the tab (or closed the dialog) while the store
    // was opening: the panel is shared by every tab, so it is NOT enough to
    // check the element — only the newest tab may draw.
    if (!current || tabGeneration !== generation) return;
    const tab = renderCastTab(body, {
      editor,
      castStore,
      comicStore: savedComicsFor(castStore),
      onUse: (castId) => useCastItem(castStore, castId),
      say,
    });
    current.release = () => tab.destroy();
  }).catch((e) => {
    console.error('Could not open My cast:', e);
    if (!current || tabGeneration !== generation) return;
    const failed = document.createElement('p');
    failed.className = 'mychars-empty';
    failed.textContent = 'My cast cannot be opened in this window. Check that private browsing is off.';
    body.append(failed);
  });
}

/**
 * "Use" in the My cast tab: copy the item into the comic (one undo step) and
 * close the dialog, exactly as picking a character from the library does.
 * @param {import('../../core/castStore.js').CastStore} castStore
 * @param {string} castId
 */
async function useCastItem(castStore, castId) {
  if (!current) return;
  await useFromCast(current.editor, castStore, castId);
  closeDialog();
}

/**
 * "🎭 Save to My cast" on a card: keep this comic's item in My cast. A copy that
 * came from My cast updates the saved one instead of being kept twice.
 * @param {'character' | 'object' | 'background'} kind
 * @param {string} id a character id, or the hash of a shelf picture
 * @param {string} name words for the child
 */
async function saveItem(kind, id, name) {
  if (!current) return;
  const { editor } = current;
  const label = name || 'It';
  try {
    const castStore = await castStoreFor();
    const saved = await saveToCast(editor, castStore, { kind, id });
    say(saved.created ? `${label} is in My cast.` : `The saved ${label} is up to date.`);
  } catch (e) {
    // A full My cast says so in plain words, and that is what the child reads.
    say((e && e.message) || 'That could not be saved in My cast.');
  }
}

/**
 * The My cast buttons of a comic's character card: save it, and — once the saved
 * item has been read and the copy is found to have poses it lacks — bring it up
 * to date.
 * @param {object} character
 * @returns {HTMLElement}
 */
function castButtonsFor(character) {
  const row = document.createElement('div');
  row.className = 'mychars-row';
  row.append(button('🎭 Save to My cast', () => saveItem('character', character.id, character.name)));
  if (typeof character.castId === 'string' && character.castId) addUpdateButton(row, character);
  return row;
}

/**
 * "🔄 Update the saved one", with how many poses are new, added only when the
 * comic's copy has poses the saved item has not got yet (./cast.js's
 * castDiffers) — the saved item has to be read first, so this joins the card a
 * moment after it is drawn.
 * @param {HTMLElement} row
 * @param {object} character
 */
function addUpdateButton(row, character) {
  castStoreFor().then(async (castStore) => {
    const item = await castStore.get(character.castId);
    if (!item || !castDiffers(item, character)) return;
    if (!current || !current.dialog.contains(row)) return;
    if (row.querySelector('[data-cast-update]')) return;
    const saved = new Set((Array.isArray(item.poses) ? item.poses : []).map((pose) => pose.hash));
    const extra = (Array.isArray(character.poses) ? character.poses : []).filter((pose) => pose && !saved.has(pose.hash));
    const label = extra.length > 1 ? `🔄 Update the saved one (${extra.length})` : '🔄 Update the saved one';
    const update = button(label, () => updateSavedItem(castStore, character));
    update.setAttribute('data-cast-update', '');
    row.append(update);
  }).catch((e) => console.warn('Could not check the saved character:', e));
}

/**
 * "🔄 Update the saved one": add the copy's new poses to the saved item, then
 * draw the characters again (the button is gone once they agree).
 * @param {import('../../core/castStore.js').CastStore} castStore
 * @param {object} character
 */
async function updateSavedItem(castStore, character) {
  if (!current) return;
  const { editor } = current;
  try {
    await updateSaved(editor, castStore, character.castId);
  } catch (e) {
    say((e && e.message) || 'That could not be updated.');
    return;
  }
  showLibrary();
  say(`The saved ${character.name} has the new poses now.`);
}

/**
 * The ⭐ Starter tab: the pictures the site ships (./starter.js), each a card
 * that adds itself to the page through the same guard a pasted picture uses.
 */
function showStarter() {
  if (!current) return;
  const { editor, body, title } = current;
  current.shelf = '';
  releaseStep();
  say('');
  title.textContent = '🧺 My stuff';
  renderStarter(body, editor, current.starter, { say, close: closeDialog });
}

/**
 * The Characters tab: today's picture library, plus a tip about the new
 * toolbar button (the 🤖 step moved there, as "✨ Make with ChatGPT").
 */
function showLibrary() {
  if (!current) return;
  const { editor, body, title } = current;
  current.shelf = '';
  releaseStep();
  say('');
  title.textContent = '🧺 My stuff';
  body.textContent = '';
  const characters = (editor.comic.characters || []).filter((c) => c.style === PICTURE_STYLE);
  if (characters.length) {
    const grid = document.createElement('div');
    grid.className = 'mychars-grid';
    for (const character of characters) grid.append(characterCard(editor, character));
    body.append(grid);
  } else {
    const empty = document.createElement('p');
    empty.className = 'mychars-empty';
    empty.textContent = 'No characters of your own yet. Make one from a picture!';
    body.append(empty);
  }
  const row = document.createElement('div');
  row.className = 'mychars-row';
  row.append(button('➕ New character from a picture', () => showPictureStep('new')));
  if (current.drawing) row.append(button('✏️ Make this drawing a character', () => fromDrawing()));
  body.append(row);
  body.append(tipLine(TIP), tipLine(SAFETY), tipLine(CHATGPT_TIP));
}

/** @param {import('../../core/editor.js').Editor} editor @param {object} character */
function characterCard(editor, character) {
  const card = document.createElement('div');
  card.className = 'mychars-card';
  const pose = character.poses && character.poses[0];
  const pick = button('', () => placeCharacter(editor, character));
  pick.className = 'mychars-btn mychars-pick';
  pick.setAttribute('aria-label', `Add ${character.name}`);
  const img = document.createElement('img');
  img.className = 'mychars-thumb';
  img.alt = '';
  const name = document.createElement('span');
  name.className = 'mychars-name';
  name.textContent = character.name;
  pick.append(img, name);
  if (pose && editor.assets) {
    editor.assets.url(pose.hash).then((url) => {
      if (!url) return;
      if (current && current.dialog.contains(card)) {
        current.shown.add(pose.hash);
        img.src = url;
        return;
      }
      // The dialog closed while the picture was still loading: free it again,
      // so a closed dialog leaves no object URL behind.
      editor.assets.release(pose.hash);
    }).catch((e) => console.warn('Could not show a pose thumbnail:', e));
  }
  const poses = character.poses || [];
  const row = document.createElement('div');
  row.className = 'mychars-row';
  row.append(button('➕ Add a pose', () => {
    if (poses.length >= MAX_POSES) {
      say(`${character.name} already has ${MAX_POSES} poses, the most allowed.`);
      return;
    }
    showPictureStep('pose', character);
  }));
  // Four poses out of one sheet, next to one pose at a time (B2-ui owns the step).
  row.append(button(FOUR_POSES, () => openPoseSheet(editor, character)));
  const remove = button('🗑️ Remove pose', () => showRemovePose(character));
  // A character needs one pose, so there is nothing to remove with only one.
  remove.disabled = poses.length <= 1;
  if (remove.disabled) remove.title = `${character.name} has only one pose, and a character needs one.`;
  row.append(remove);
  card.append(pick, row, castButtonsFor(character));
  return card;
}

/** The selected objects of the current page, in the order they were selected. */
function selectedObjects(editor) {
  const objects = editor.currentPage.objects;
  return editor.selection.map((id) => objects.find((o) => o.id === id)).filter(Boolean);
}

/** The one selected picture object (an image), or null. */
function selectedImage(editor) {
  const objects = selectedObjects(editor);
  if (objects.length !== 1 || objects[0].type !== 'image') return null;
  return objects[0];
}

/**
 * The landing place to hand mychars/save.js, or null when nothing on the page
 * says where the child is working. It is the shape core/placeInPanel.js takes
 * (`{ selected, rememberedId }`), so a picture made in this dialog lands in the
 * panel a child is working in rather than in the middle of the page.
 *
 * Null keeps the place and the size a picture has always had: a new character
 * centred on the page (poses.js placeSize), and a kept object or background
 * fitted to the panel it was tapped in (shelf.js objectPlace/backgroundPlace).
 * That is what the sample comic and every page with nothing chosen look like.
 * @param {import('../../core/editor.js').Editor} editor
 * @returns {{ selected: object[], rememberedId: string | null } | null}
 */
function landingWhere(editor) {
  const selected = selectedObjects(editor);
  const rememberedId = rememberedPanel(editor.currentPageId);
  if (!selected.length && !rememberedId) return null;
  return { selected, rememberedId };
}

/**
 * The character a save just put on the page, while its pose bar says so: the
 * line "✅ Saved in this comic." and 🎭 Keep for other comics belong IN that
 * bar — the bar a child already sees — rather than in a third bar of their own
 * in the same spot. A page or comic change drops the note: the character it is
 * about is on one page of one comic.
 * @type {{ editor: object, comicId: string, pageId: string, objectId: string, characterId: string } | null}
 */
let savedNote = null;

/** Redraws the pose bar; setup() puts it here, so a save can ask for one. */
let redrawPoseBar = null;

/**
 * True while the paste card (images/index.js) is up. The card says so with
 * 'pastecard:opened' and 'pastecard:closed' — the contract between the two
 * pieces: the card has the bars' one spot on the page, so they step aside.
 */
let pasteCardUp = false;

/** Forget the saved line and redraw the bar without it. */
function forgetSavedNote() {
  if (!savedNote) return;
  savedNote = null;
  if (typeof redrawPoseBar === 'function') redrawPoseBar();
}

/**
 * Note the character a save just put on the page, so its pose bar says so.
 * @param {import('../../core/editor.js').Editor} editor
 * @param {object} object the character put on the page
 */
function showSavedNote(editor, object) {
  const character = (editor.comic.characters || []).find((c) => c.id === object.characterId) || null;
  if (!character) return;
  savedNote = {
    editor,
    comicId: editor.comic.id,
    pageId: editor.currentPageId,
    objectId: object.id,
    characterId: character.id,
  };
  if (typeof redrawPoseBar === 'function') redrawPoseBar();
}

/**
 * The saved note that belongs to this object on this page, or null.
 * @param {import('../../core/editor.js').Editor} editor
 * @param {object} object the object the bar is about
 */
function savedNoteFor(editor, object) {
  const note = savedNote;
  if (!note || !object) return null;
  if (note.editor !== editor || note.comicId !== editor.comic.id) return null;
  if (note.pageId !== editor.currentPageId || note.objectId !== object.id) return null;
  return note;
}

/**
 * "🧑 Make it a character": the selected picture becomes a picture character
 * where it stands, in one undo step (mychars/promote.js does the change).
 * @param {{ id: string }} picture the selected image object
 */
function makeSelectedCharacter(picture) {
  if (!current) return;
  const { editor } = current;
  try {
    promoteToCharacter(editor, picture.id, { name: suggestName(editor.comic.characters) });
  } catch (e) {
    console.error('Could not make the picture a character:', e);
    say((e && e.message) || 'That picture could not be made into a character.');
    return;
  }
  // The child sees their new character on the page, as they do after saving one.
  closeDialog();
}

/**
 * The Objects or Backgrounds tab: a card per kept picture, the two ways of
 * making one, and "📌 Keep the selected picture" when a picture is selected.
 * @param {'object' | 'background'} shelf
 */
function showShelf(shelf) {
  if (!current) return;
  const { editor, body, title } = current;
  current.shelf = shelf;
  releaseStep();
  say('');
  title.textContent = '🧺 My stuff';
  body.textContent = '';
  const items = shelfItems(editor.comic, shelf);
  if (items.length) {
    const grid = document.createElement('div');
    grid.className = 'mychars-grid';
    for (const entry of items) grid.append(shelfCard(shelf, entry));
    body.append(grid);
  } else {
    const empty = document.createElement('p');
    empty.className = 'mychars-empty';
    empty.textContent = `No ${shelf}s yet. Make one with ✨ Make with ChatGPT!`;
    body.append(empty);
  }
  const row = document.createElement('div');
  row.className = 'mychars-row';
  row.append(button(`➕ New ${shelf} from a picture`, () => showPictureStep(shelf)));
  const picture = selectedImage(editor);
  if (picture) {
    row.append(button('📌 Keep the selected picture', () => keepSelectedPicture(shelf, picture)));
    row.append(button(MAKE_CHARACTER, () => makeSelectedCharacter(picture)));
  }
  body.append(row, tipLine(CHATGPT_TIP));
}

/**
 * One card of a shelf: its picture, its name, and its two buttons.
 * @param {'object' | 'background'} shelf
 * @param {{ hash: string, label?: string }} entry
 */
function shelfCard(shelf, entry) {
  if (!current) return document.createElement('div');
  const { editor } = current;
  const card = document.createElement('div');
  card.className = 'mychars-card';
  const img = document.createElement('img');
  img.className = 'mychars-thumb';
  img.alt = '';
  const name = document.createElement('span');
  name.className = 'mychars-name';
  name.textContent = entry.label || (shelf === 'background' ? 'Background' : 'Object');
  if (editor.assets) {
    editor.assets.url(entry.hash).then((url) => {
      if (!url) return;
      if (current && current.dialog.contains(card)) {
        current.shown.add(entry.hash);
        img.src = url;
        return;
      }
      editor.assets.release(entry.hash);
    }).catch((e) => console.warn('Could not show a shelf thumbnail:', e));
  }
  const row = document.createElement('div');
  row.className = 'mychars-row';
  const put = button('➕ Put on page', async () => {
    // One press, one picture: the button is dead until the press is finished,
    // so a second tap while a background is being cut (which takes a moment)
    // cannot put the same picture on the page twice.
    put.disabled = true;
    try {
      await putOnPage(entry.hash, shelf);
    } finally {
      put.disabled = false;
    }
  });
  row.append(put);
  const remove = button('🗑️', () => askRemove(entry.hash));
  remove.setAttribute('aria-label', 'Remove');
  row.append(remove);
  const keep = button('🎭 Save to My cast', () => saveItem(
    shelf, entry.hash, entry.label || (shelf === 'background' ? 'Background' : 'Object'),
  ));
  card.append(img, name, row, keep);
  return card;
}

/**
 * Put a kept picture on the page: an object into the frame a child is working
 * in, a background over that frame and behind everything.
 *
 * A background is the one picture the format cannot stretch: an image object
 * has no crop, and the renderer draws the whole picture inside its box, so a
 * wide picture put over a tall panel would be squashed. It therefore goes
 * through the ONE crop-and-store path (mychars/save.js placeBackgroundOnFrame):
 * its bytes are cut to the panel's shape first, and the cut copy is stored as
 * its own picture, so the picture on the shelf stays exactly as the child made
 * it.
 * @param {string} hash
 * @param {'object' | 'background'} shelf the tab the picture was picked from
 */
async function putOnPage(hash, shelf) {
  if (!current) return;
  const { editor, dialog } = current;
  // Without a picture store nothing can be read or cut: say so, rather than
  // throwing out of a press.
  if (!editor.assets) {
    say('Pictures cannot be saved yet. Please try again in a moment.');
    return;
  }
  const page = editor.currentPage;
  const pageId = editor.currentPageId;
  const comic = editor.comic;
  const panel = panelForPaste(page, selectedObjects(editor), rememberedPanel(pageId));
  // Where the child is working, for a background too. With nothing chosen the
  // picture keeps the place and the shape it has always had.
  const where = landingWhere(editor);
  // The comic, the page and the dialog this press is for: a job that outlives
  // any of them must stop and give back what it wrote.
  const stale = () => !current || current.dialog !== dialog || current.editor !== editor
    || editor.comic !== comic || editor.currentPageId !== pageId;
  try {
    if (shelf === 'background' && where) {
      await putBackgroundInPanel(editor, hash, where, stale);
    } else {
      placeShelfPicture(editor, hash, panel, where ? { where } : {});
    }
  } catch (e) {
    say((e && e.message) || 'That picture could not be put on the page.');
    return;
  }
  if (stale() || !current) return;
  closeDialog();
}

/**
 * A background over the frame the child is working in, through the shared
 * crop-and-store path in mychars/save.js (the same one "🕘 Use again" uses).
 * @param {import('../../core/editor.js').Editor} editor
 * @param {string} hash the picture on the shelf (its bytes are not touched)
 * @param {{ selected: object[], rememberedId: string | null }} where
 * @param {() => boolean} stale  true once the comic, the page or the dialog moved on
 */
async function putBackgroundInPanel(editor, hash, where, stale) {
  return placeBackgroundOnFrame(editor, hash, where, { crop: cropToCover, isStale: stale });
}

/**
 * Ask before taking a picture off the shelf: "Sure?" with ✔️ Yes / ✖️ No.
 * The ask sits at the top of the body, so it is in view whichever card it was
 * for.
 * @param {string} hash
 */
function askRemove(hash) {
  if (!current) return;
  const { body } = current;
  const old = body.querySelector('.mychars-ask');
  if (old) old.remove();
  const ask = document.createElement('div');
  ask.className = 'mychars-ask mychars-row';
  const question = document.createElement('span');
  question.className = 'mychars-note';
  question.textContent = 'Sure?';
  ask.append(question, button('✔️ Yes', () => removeItem(hash)), button('✖️ No', () => ask.remove()));
  body.prepend(ask);
}

/** Take a picture off the open shelf (its bytes go too when nothing shows it). */
function removeItem(hash) {
  if (!current) return;
  const { editor, shelf } = current;
  try {
    removeShelfPicture(editor, hash);
  } catch (e) {
    say(e.message);
    return;
  }
  if (shelf) showShelf(shelf);
  else showLibrary();
}

/**
 * "📌 Keep the selected picture": an object goes through the 🪄 picture step
 * (so its background comes off); a background is the very same picture,
 * tagged, with no new bytes.
 * @param {'object' | 'background'} shelf
 * @param {{ assetHash: string }} picture
 */
async function keepSelectedPicture(shelf, picture) {
  if (!current) return;
  const { editor } = current;
  if (!editor.assets) { say('Pictures cannot be saved yet. Please try again in a moment.'); return; }
  if (shelf === 'background') {
    try {
      shelveAsset(editor, picture.assetHash, { shelf: 'background', label: '' });
    } catch (e) {
      say(e.message);
      return;
    }
    showShelf('background');
    return;
  }
  try {
    const blob = await editor.assets.get(picture.assetHash);
    if (!current) return;
    if (!blob) { say('That picture could not be read. Please try another one.'); return; }
    showPictureStep('object', null, blob);
  } catch (e) {
    console.error('Could not read the selected picture:', e);
    say('That picture could not be read. Please try another one.');
  }
}

function showRemovePose(character) {
  if (!current) return;
  const { body, title } = current;
  say('');
  title.textContent = `🗑️ Remove a pose from ${character.name}`;
  body.textContent = '';
  const poses = character.poses || [];
  if (poses.length <= 1) {
    const p = document.createElement('p');
    p.className = 'mychars-empty';
    p.textContent = `${character.name} has only one pose. A character needs at least one.`;
    body.append(p, button('↩️ Back', () => showLibrary()));
    return;
  }
  const row = document.createElement('div');
  row.className = 'mychars-row';
  for (const pose of poses) row.append(button(`🗑️ ${pose.name}`, () => removePose(character, pose.name)));
  body.append(tipLine('Pick the pose to remove'), row, button('↩️ Back', () => showLibrary()));
}

function removePose(character, poseName) {
  if (!current) return;
  const { editor } = current;
  try {
    removeCharacterPose(editor, character.id, poseName);
  } catch (e) {
    say(e.message);
    return;
  }
  showLibrary();
}

/**
 * Put a picture character on the current page, sized to its first pose.
 * @param {import('../../core/editor.js').Editor} editor
 * @param {object} character
 */
function placeCharacter(editor, character) {
  const poses = character.poses || [];
  if (!poses.length) { say('This character has no picture yet.'); return; }
  const pose = poses[0];
  const entry = editor.comic.assets[pose.hash];
  const size = placeSize(entry ? entry.width : 0, entry ? entry.height : 0, editor.comic.page);
  const object = createObject('character', {
    characterId: character.id,
    expression: pose.name,
    x: size.x,
    y: size.y,
    w: size.w,
    h: size.h,
  });
  editor.stack.sealLast();
  editor.stack.execute(addObject(editor.comic, editor.currentPageId, object));
  editor.stack.sealLast();
  editor.select([object.id]);
  closeDialog();
}

/** Render the selected drawing and go straight to the name/pose step. */
async function fromDrawing() {
  if (!current) return;
  const { editor, drawing } = current;
  try {
    const blob = await drawingToPng(editor, drawing);
    if (!current) return; // the dialog was closed meanwhile
    showPictureStep('drawing', null, blob);
  } catch (e) {
    console.error('Could not turn the drawing into a character:', e);
    say('That drawing could not be turned into a character. Please try again.');
  }
}

/**
 * The picture step: choose a picture (or already have one), take its
 * background off, then name it. The same step makes a character, a pose, an
 * object and a background; the differences are the words and whether the
 * background comes off.
 * @param {'new' | 'pose' | 'drawing' | 'object' | 'background'} mode
 * @param {object | null} character for mode 'pose'
 * @param {Blob} [startingBlob] for mode 'drawing' or 'object'
 */
function showPictureStep(mode, character = null, startingBlob = null) {
  if (!current) return;
  const { editor, body, title, dialog } = current;
  releaseStep();
  say('');
  const onShelf = mode === 'object' || mode === 'background';
  const step = {
    pristine: null,
    image: null,
    blob: null,
    // The picture as it shows right now: the wand's work, then any tap's.
    work: null,
    // A background stays whole: no wand, no trim, only the 1600 px cap.
    cut: mode !== 'drawing' && mode !== 'background',
    // How strong the wand is: one of WAND_ORDER (see background.js).
    wand: 'normal',
    alwaysTrim: mode === 'drawing',
    // A child can press Save at once: the name is already filled in with one
    // nobody in this comic has (images/smartImport.js), and selected.
    name: mode === 'new' || mode === 'drawing' ? suggestName(editor.comic.characters) : '',
    poseName: mode === 'pose' ? freePoseName(character) : DEFAULT_POSE,
    busy: false,
    /** true when a refresh was asked for while one was already running */
    pending: false,
    /** the last tap or Undo still being turned into a picture, if any */
    encoding: null,
    /** A name problem the child must still be told about (see refreshPicture). */
    note: '',
  };
  title.textContent = mode === 'new' ? '➕ New character from a picture'
    : mode === 'pose' ? `➕ Add a pose to ${character.name}`
      : mode === 'drawing' ? '✏️ Your drawing'
        : `➕ New ${mode} from a picture`;
  body.textContent = '';

  const stage = document.createElement('div');
  stage.className = 'mychars-stage';
  const preview = document.createElement('canvas');
  preview.className = 'mychars-preview';
  preview.setAttribute('role', 'img');
  preview.setAttribute('aria-label', onShelf ? 'Your picture, as it will look on the page' : 'Your character, as it will look on the page');
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = 'image/png,image/jpeg';
  input.hidden = true;
  const chooseButton = button('📁 Choose a picture', () => input.click());
  const changeButton = button('🔁 Another picture', () => input.click());
  stage.append(chooseButton);
  /** The picture on the checkerboard, with a way to pick a different one. */
  function showPreview() {
    stage.replaceChildren(preview, changeButton);
  }

  const cutLabel = document.createElement('label');
  cutLabel.className = 'mychars-toggle';
  const cutBox = document.createElement('input');
  cutBox.type = 'checkbox';
  cutBox.checked = step.cut;
  cutLabel.append(cutBox, document.createTextNode('🪄 Remove background'));
  const wandOff = mode === 'drawing' || mode === 'background';
  cutLabel.hidden = wandOff;

  // How strong the wand is. One tick is not enough: a soft edge needs a
  // stronger wand and a drawing on paper a gentler one, and a child can try
  // each and see what it did to the picture.
  const wandField = document.createElement('div');
  wandField.className = 'mychars-field';
  wandField.setAttribute('role', 'radiogroup');
  wandField.setAttribute('aria-label', '🪄 How strong is the wand?');
  const wandTitle = document.createElement('span');
  wandTitle.textContent = '🪄 How strong is the wand?';
  const wandRow = document.createElement('div');
  wandRow.className = 'mychars-row';
  /** @type {Map<string, HTMLInputElement>} one radio per WAND_ORDER key */
  const wandInputs = new Map();
  for (const key of WAND_ORDER) {
    const label = document.createElement('label');
    label.className = 'mychars-toggle';
    const radio = document.createElement('input');
    radio.type = 'radio';
    radio.name = 'mychars-wand';
    radio.value = key;
    radio.checked = key === step.wand;
    label.append(radio, document.createTextNode(WAND_LABELS[key]));
    wandRow.append(label);
    wandInputs.set(key, radio);
  }
  wandField.append(wandTitle, wandRow);
  wandField.hidden = wandOff || !step.cut;

  const named = mode !== 'pose';
  const nameField = textField('Name', step.name, onShelf ? MAX_SHELF_LABEL : MAX_NAME);
  if (onShelf) nameField.input.placeholder = mode === 'background' ? 'the school yard' : 'a red car';
  // The offered name is selected, so typing replaces it and Enter keeps it.
  if (!onShelf && mode !== 'pose') {
    nameField.input.addEventListener('focus', () => nameField.input.select(), { once: true });
  }
  nameField.wrap.hidden = !named;
  const poseField = textField('Pose name', step.poseName, MAX_POSE_NAME);
  poseField.wrap.hidden = onShelf;
  const saveButton = button(mode === 'pose' ? '✅ Add pose' : onShelf ? '✔️ Keep it' : '✅ Save character', () => savePicture());
  saveButton.disabled = true;

  // 📷 Photo of my drawing: the phone's camera, or a picture picked on a
  // laptop, and the same picture step takes it on from there.
  const photoRow = document.createElement('div');
  photoRow.className = 'mychars-row';
  photoRow.hidden = mode === 'drawing';
  renderPhotoButton(photoRow, { onFile: (file) => openFile(file) });

  // The pose buttons: a child presses the pose instead of spelling it, and a
  // pose this character already has cannot be asked for twice.
  const poseButtons = document.createElement('div');
  poseButtons.hidden = mode !== 'pose';
  if (mode === 'pose') {
    renderPoseButtons(poseButtons, {
      taken: (character.poses || []).map((pose) => pose.name),
      onPick: (name) => {
        step.poseName = name;
        poseField.input.value = name;
      },
    });
  }

  // A tap takes away the patch the wand left behind, and the tap before it
  // can be undone, so a child can try without losing the picture.
  let taps = tapHistory();
  const tapHint = tipLine('🖐️ Tap a spot on the picture to take it away.');
  const undoButton = button('↩️ Undo the last tap', () => undoLastTap());
  undoButton.disabled = true;
  const tapRow = document.createElement('div');
  tapRow.className = 'mychars-row';
  tapRow.append(undoButton);
  tapHint.hidden = true;
  tapRow.hidden = true;

  // For an existing character, ChatGPT can draw the next pose in the same
  // look: one click copies the words for the chat the character was made in.
  const poseWords = wordsBox('The words to give ChatGPT for this pose');
  poseWords.hidden = true;
  const poseNote = document.createElement('p');
  poseNote.className = 'mychars-note';
  poseNote.textContent = buildPoseNotice(character ? character.name : '');
  poseNote.setAttribute('role', 'status');
  poseNote.hidden = true;
  const askForPose = button('🤖 Ask ChatGPT for this pose', () => {
    // Only a copy: the words belong in the chat the child already has open.
    copyFromClick(buildPosePrompt(poseField.input.value), poseWords, () => {
      say('');
      poseNote.hidden = false;
    });
  });

  const row = document.createElement('div');
  row.className = 'mychars-row';
  row.append(saveButton, button('↩️ Back', () => showTab(onShelf ? mode : 'characters')));

  body.append(stage, photoRow, tipLine(PASTE_TIP), cutLabel, wandField, poseButtons, nameField.wrap, poseField.wrap, tapHint, tapRow);
  if (mode === 'pose') body.append(askForPose, poseWords, poseNote);
  body.append(row, tipLine(SAFETY));
  if (mode === 'pose') body.append(tipLine(TIP));

  /** Show the picture the child is about to save, on a checkerboard. */
  function drawPreview(image) {
    preview.width = image.width;
    preview.height = image.height;
    const context = preview.getContext('2d');
    if (context) context.putImageData(image, 0, 0);
  }

  /** Show the tap tools once there is a picture a tap can act on. */
  function showTapTools() {
    const canTap = Boolean(step.pristine) && mode !== 'background';
    tapHint.hidden = !canTap;
    tapRow.hidden = !canTap;
    undoButton.disabled = taps.size === 0;
  }

  /** Re-encode the picture on the stage, ready to be saved. */
  async function encodeWork() {
    const work = step.work;
    if (!work) return;
    // Save waits for this one: the picture on the way is not the one to keep.
    saveButton.disabled = true;
    const run = (async () => {
      const blob = await toPng(work);
      // A newer picture was made while this one was encoding: it wins.
      if (step.work !== work) return;
      step.blob = blob;
      step.image = { width: work.width, height: work.height };
    })();
    step.encoding = run;
    try {
      await run;
    } catch (e) {
      // A picture that came out empty, or a browser that cannot make one, must
      // not leave ✔️ Save waiting for ever with nothing said: the child is told
      // what happened, and the wait is lifted in the `finally` below like the
      // end of any other run (finding 5).
      if (step.encoding === run) {
        console.error('Could not make the picture:', e);
        say('That picture could not be prepared. Please try another one.');
      }
    } finally {
      // Only the newest encode lifts the wait: a slow older one must not make
      // saving possible while a newer picture is still being made. And it is
      // lifted HERE, on every way out — a failure above included — so a rejected
      // picture never leaves Save disabled for good (finding 5).
      if (step.encoding === run) {
        step.encoding = null;
        if (!step.busy && saveButton.isConnected) saveButton.disabled = false;
      }
    }
  }

  /**
   * The picture pixel under a tap: the stage draws the picture smaller than
   * its own pixels, so the spot is read back from the size it is drawn at.
   * @param {{ clientX: number, clientY: number }} event
   * @returns {{ x: number, y: number } | null}
   */
  function pictureSpot(event) {
    if (!step.work) return null;
    const rect = preview.getBoundingClientRect();
    const across = rect.width > 0 ? rect.width : preview.width;
    const down = rect.height > 0 ? rect.height : preview.height;
    if (!(across > 0) || !(down > 0)) return null;
    const x = Math.floor(((event.clientX - rect.left) / across) * step.work.width);
    const y = Math.floor(((event.clientY - rect.top) / down) * step.work.height);
    if (!(x >= 0) || !(x < step.work.width) || !(y >= 0) || !(y < step.work.height)) return null;
    return { x, y };
  }

  /** A tap on the picture takes the patch under the finger away. */
  async function tapPicture(event) {
    // A background stays whole: it is the page behind everything, so a tap
    // does not take a piece of it away.
    if (!step.work || step.busy || mode === 'background') return;
    const spot = pictureSpot(event);
    if (!spot) return;
    const before = step.work;
    const { data, changed } = tapRemove(before.data, before.width, before.height, spot.x, spot.y, {
      tolerance: WAND_STRENGTHS[step.wand],
    });
    if (!changed) return;
    taps.push(before.data);
    step.work = new ImageData(data, before.width, before.height);
    drawPreview(step.work);
    undoButton.disabled = false;
    await encodeWork();
  }

  /** Undo of the last tap: the picture comes back as it was before it. */
  async function undoLastTap() {
    const back = taps.undo();
    if (!back || !step.work) return;
    step.work = new ImageData(back, step.work.width, step.work.height);
    drawPreview(step.work);
    undoButton.disabled = taps.size === 0;
    await encodeWork();
  }

  /** Cut the background (or not) and re-encode, ready to be saved. */
  async function refreshPicture() {
    if (!step.pristine) return;
    // A run is already working: ask it to go round once more at the end, so
    // the picture that is saved matches the controls the child can see.
    if (step.busy) { step.pending = true; return; }
    step.busy = true;
    saveButton.disabled = true;
    say(WORKING);
    try {
      do {
        step.pending = false;
        const cut = step.cut;
        const wand = step.wand;
        const { image, problem } = processPicture(step.pristine, cut, {
          alwaysTrim: step.alwaysTrim,
          tolerance: WAND_STRENGTHS[wand],
        });
        // A picture the wand made starts again: the taps under the old one
        // were made on a picture that is no longer there to undo.
        taps = tapHistory();
        undoButton.disabled = true;
        step.work = image;
        drawPreview(image);
        const blob = await toPng(image);
        if (step.pending || cut !== step.cut || wand !== step.wand) {
          // The child changed the wand while this one was being made.
          step.pending = true;
          continue;
        }
        step.blob = blob;
        step.image = { width: image.width, height: image.height };
        // ⏳ Working… has covered the line for a moment: a name problem the
        // child was reading comes back when the wand has no problem of its own.
        say(problem || step.note || '');
      } while (step.pending);
      // Save stays disabled until the picture has settled on the last setting.
      if (current && current.dialog.contains(body)) saveButton.disabled = false;
      showTapTools();
    } catch (e) {
      console.error('Could not prepare the picture:', e);
      say('That picture could not be prepared. Please try another one.');
    } finally {
      step.busy = false;
      // The wand is done: ⏳ Working… must not stay on the line.
      if (current && current.message.textContent === WORKING) say(step.note || '');
    }
  }

  /** Decode a picked file, then show it. */
  async function openFile(file) {
    const checked = checkPictureFile(file);
    if (!checked.ok) { say(checked.message); return; }
    try {
      // The bytes are checked, not the name: a phone photo can put a 100 KB
      // EXIF block before its size, so this reads the same (larger) head the
      // pictures package does and says the same plain things when it refuses.
      const bytes = await checkPictureBytes(file);
      if (!bytes.ok) { say(bytes.message); return; }
      step.pristine = await pixelsFromBlob(file);
      if (!current) return;
      showPreview();
      await refreshPicture();
    } catch (e) {
      console.error('Could not read the picture:', e);
      say('That picture could not be read. Please try another one.');
    }
  }

  async function savePicture() {
    // A tap or an Undo that is still turning into a picture is the newest
    // picture: wait for it, so a Save pressed at once never keeps the old one.
    while (step.encoding) await step.encoding;
    if (!current || !step.blob || step.busy) return;
    const comic = editor.comic;
    const pageId = editor.currentPageId;
    // A name left empty is the one the step offered, so Save alone works.
    if (!onShelf && mode !== 'pose' && !step.name.trim()) {
      step.name = suggestName(comic.characters);
      nameField.input.value = step.name;
    }
    if (mode === 'new') {
      const problem = characterNameProblem(step.name, comic.characters);
      if (problem) { say(problem); step.note = problem; nameField.input.focus(); return; }
    }
    if (mode === 'pose') {
      const problem = poseNameProblem(step.poseName, comic.characters.find((c) => c.id === character.id));
      if (problem) { say(problem); step.note = problem; poseField.input.focus(); return; }
    }
    if (!editor.assets) { say('Pictures cannot be saved yet. Please try again in a moment.'); return; }
    step.busy = true;
    saveButton.disabled = true;
    say(WORKING);
    // The page may change under the save: the landing place is fixed first.
    const where = landingWhere(editor);
    let entry = null;
    // Pictures are kept once per content hash and every comic that shows one
    // points at that one copy, so this save must only ever take back bytes it
    // wrote itself: bytes that were already on the laptop may belong to another
    // comic that is not open right now.
    let fresh = false;
    try {
      fresh = !(await editor.assets.has(await hashBlob(step.blob)));
      entry = await editor.assets.put(step.blob, { width: step.image.width, height: step.image.height });
      // The child may have changed page or opened another comic while saving.
      if (!current || editor.comic !== comic || !comic.pages.some((p) => p.id === pageId)) {
        // Nothing will show this picture: do not leave its bytes behind — but
        // only the bytes this save just wrote, never a shared older copy, and
        // never one 🧺 My cast holds or is saving right now.
        if (fresh) discardIfUnused(editor.assets, entry.hash, comic, editor.comic).catch(() => false);
        return;
      }
      if (onShelf) {
        // The bytes and the shelf tag are ONE undo step.
        addShelfPicture(editor, { shelf: mode, label: step.name, entry });
        showTab(mode);
        return;
      }
      if (mode === 'new' || mode === 'drawing') {
        // The picture entry, the character and the object are ONE undo step.
        const object = addPictureCharacter(editor, {
          name: step.name, poseName: step.poseName, entry, ...(where ? { where } : {}),
        });
        closeDialog();
        // One line, and the one thing left to do: keep it for other comics.
        // It goes into the new character's own pose bar, not a bar of its own.
        showSavedNote(editor, object);
        return;
      }
      addCharacterPose(editor, character.id, { poseName: step.poseName, entry });
      showLibrary();
    } catch (e) {
      console.error('Could not save the character:', e);
      // The transaction did not go through: take the stored bytes back out —
      // the ones this save wrote, and only while nothing shows them and 🧺 My
      // cast does not hold them or is not saving them right now.
      if (entry && fresh) discardIfUnused(editor.assets, entry.hash, comic, editor.comic).catch(() => false);
      say((e && e.message) || 'The character could not be saved. Please try again.');
    } finally {
      // However the save ended, saving is over. ✔️ Keep it is pressable again
      // only while this step is still the one on screen: a dialog that was
      // closed, or replaced by another step, must not have its old button
      // woken up. (WebKit used to land here with a button left disabled for
      // good: the store refused the Blob, the rejection carried no error at
      // all, and reading `e.message` threw before the button came back.)
      step.busy = false;
      const stillHere = Boolean(current && current.dialog.contains(body));
      if (stillHere) saveButton.disabled = false;
      // The save is over, however it ended: ⏳ Working… must not stay behind.
      if (stillHere && current.message.textContent === WORKING) say('');
      // A wand change asked for while this save was running could only mark
      // itself pending: run it now, so the picture shown is the one the
      // controls say it is. Only while this step is the one on screen — a save
      // that showed a tab has taken this step's body away, and a refresh then
      // would draw into the tab that replaced it.
      if (step.pending && saveButton.isConnected) refreshPicture();
    }
  }

  input.addEventListener('change', () => {
    const file = input.files && input.files[0];
    input.value = ''; // the same picture may be picked again
    if (file) openFile(file);
  });
  cutBox.addEventListener('change', () => {
    step.cut = cutBox.checked;
    wandField.hidden = wandOff || !step.cut;
    refreshPicture();
  });
  for (const [key, radio] of wandInputs) {
    radio.addEventListener('change', () => {
      if (!radio.checked) return;
      step.wand = key;
      refreshPicture();
    });
  }
  // A click serves a finger and a mouse the same way.
  preview.addEventListener('click', (e) => { tapPicture(e); });
  nameField.input.addEventListener('input', () => { step.name = nameField.input.value; step.note = ''; });
  poseField.input.addEventListener('input', () => { step.poseName = poseField.input.value; step.note = ''; });

  // A picture copied in ChatGPT comes in with Ctrl+V while this step is shown.
  // The page-wide paste lets a paste alone when a dialog is open, so the two
  // never fight over the same clipboard.
  const onPaste = (e) => {
    const file = clipboardPicture(e.clipboardData);
    if (!file) return;
    e.preventDefault();
    openFile(file);
  };
  dialog.addEventListener('paste', onPaste);
  // Dropping a picture on the stage does the same as choosing one.
  stage.addEventListener('dragover', (e) => { e.preventDefault(); });
  stage.addEventListener('drop', (e) => {
    e.preventDefault();
    const file = e.dataTransfer && e.dataTransfer.files ? e.dataTransfer.files[0] : null;
    if (file) openFile(file);
  });

  // Free the working pixels when this step is left or the dialog closes.
  current.release = () => {
    dialog.removeEventListener('paste', onPaste);
    preview.width = 0;
    preview.height = 0;
    step.pristine = null;
    step.work = null;
    step.image = null;
    step.blob = null;
    taps = tapHistory();
  };

  if (startingBlob) {
    pixelsFromBlob(startingBlob).then((image) => {
      if (!current) return;
      step.pristine = image;
      showPreview();
      return refreshPicture();
    }).catch((e) => {
      console.error('Could not read the starting picture:', e);
      say(onShelf ? 'That picture could not be read. Please try another one.' : 'That drawing could not be read. Please try again.');
    });
  }
}

// ----------------------------------------------------------------- tool ---

registry.register({
  id: 'mychars',
  label: 'My stuff',
  icon: '🧺',
  group: 'add',
  order: 45,
  oneShot: true,
  activate(editor) {
    try {
      openDialog(editor);
    } catch (e) {
      console.error('Could not open My stuff:', e);
    }
  },
});

/**
 * Open 🧺 My stuff on the ➕ New character picture step, with a picture already
 * in it. The paste card's "🪄 Fix it" hands the picture it just pasted here, so
 * a guessed picture can be put right without choosing it again.
 * @param {import('../../core/editor.js').Editor} editor
 * @param {{ file?: Blob | null, mode?: 'new' | 'object' | 'background' }} [options]
 */
export function openPictureStep(editor, { file = null, mode = 'new' } = {}) {
  if (!current || current.editor !== editor) openDialog(editor);
  if (!current) return;
  showPictureStep(mode, null, file || null);
}

// 🎭 My cast's store, for the paste card's "🎭 Keep for other comics".
export { castStoreFor };

/** The pose bar: one button per pose while one picture character is selected. */
export function setup(editor) {
  // Opening My cast here, at start-up, tells the delete guard (castGuard.js)
  // what My cast holds before the first picture is ever swept away — a session
  // that never opens 🧺 My stuff must not lose a saved item's pictures.
  castStoreFor(editor).catch((e) => console.warn('Could not open My cast:', e));
  let bar = null;
  const removeBar = () => {
    if (bar) bar.remove();
    bar = null;
  };
  const boxOf = (character, name) => {
    const pose = (character.poses || []).find((p) => p.name === name) || null;
    return pose ? poseBoxFor(character, pose, editor.comic.assets, editor.comic.page) : null;
  };
  const change = (object, character, expression) => {
    // Every pose is drawn the same height, so the box changes with the pose.
    // The new box is applied to the figure as a RATIO of the box it had: a
    // child who made the character small keeps it small in the new pose, where
    // taking the box's own size would put it back to the size it was placed at.
    const box = boxOf(character, expression);
    const was = object.w > 0 && object.h > 0 ? boxOf(character, object.expression) : null;
    let props = { expression };
    if (box && was && was.w > 0 && was.h > 0) {
      const w = Math.max(1, Math.round(object.w * (box.w / was.w)));
      const h = Math.max(1, Math.round(object.h * (box.h / was.h)));
      // Feet stay on the same spot and the figure stays in the middle.
      props = { expression, w, h, x: object.x + (object.w - w) / 2, y: object.y + (object.h - h) };
    }
    editor.stack.sealLast();
    editor.stack.execute(updateObject(editor.comic, editor.currentPageId, object.id, props, 'pose'));
    editor.stack.sealLast();
  };

  // The one selected picture character, or null: the pose bar and the keys act
  // on exactly this, so the two can never disagree about what is selected.
  const selectedPicture = () => {
    const ids = editor.selection;
    const object = ids.length === 1 ? editor.currentPage.objects.find((o) => o.id === ids[0]) : null;
    const character = object && object.type === 'character'
      ? editor.comic.characters.find((c) => c.id === object.characterId)
      : null;
    return character && character.style === PICTURE_STYLE ? { object, character } : null;
  };

  // ➡️ Next panel and 🕘 Use again: the same character again, one panel later,
  // and a picture this comic already has. They are NOT one button per pose: the
  // pose bar is exactly one button per pose (e2e/mychars.spec.js counts them).
  // With a dock they are a section of the dock (so they sit beside the posed
  // character); with NO dock they go into the pose bar's own row — never a
  // second floating bar parked in the pose bar's one spot on the page.
  /** The next-panel buttons, when the dock has a section for them. */
  /** @type {HTMLDivElement | null} */
  let tools = null;
  /** @type {{ remove: () => void } | null} */
  let docked = null;
  /** Why the last "📄 Add a page? — ✔️ Yes" could not add one; '' when none. */
  let problem = '';

  /**
   * The dock's own section for the ⚡ Faster buttons, made the first time a
   * picture character is selected; null when there is no dock to join.
   * @returns {HTMLDivElement | null} the row the buttons are appended to
   */
  const dockSeat = () => {
    const dock = currentDock();
    if (!dock) {
      if (docked) { docked.remove(); docked = null; }
      if (tools) { tools.remove(); tools = null; }
      return null;
    }
    if (!docked) {
      if (tools) tools.remove();
      tools = document.createElement('div');
      tools.setAttribute('role', 'toolbar');
      tools.setAttribute('aria-label', 'Next panel');
      docked = dock.add({ id: 'next-panel', title: FASTER, order: 20, element: tools });
    }
    return tools;
  };

  // True while the bar asks "📄 Add a page?" — the question replaces its buttons.
  let asking = false;

  /** The child asked for the next panel and there is none. */
  const askForPage = () => {
    asking = true;
    refresh();
  };

  /** ➡️ Next panel: the copy in the next panel, or the question at the last one. */
  const nextPanel = (object) => {
    problem = '';
    const result = copyToNextPanel(editor, object.id);
    if (result && result.atEnd) askForPage();
  };

  /**
   * ✔️ Yes to "📄 Add a page?": the page AND the hero in its first panel, in
   * one 'next panel' step, still selected. A comic at its page limit adds
   * nothing (the step is rolled back) and the reason is said in the bar.
   * @param {object} object the picture character's object
   */
  const addPageWithCopy = (object) => {
    problem = '';
    asking = false;
    try {
      copyToNewPage(editor, object.id);
    } catch (e) {
      problem = (e && e.message) || 'That page could not be added.';
      refresh();
      return;
    }
    refresh();
  };

  /**
   * The ⚡ Faster group: ➡️ Next panel, 🕘 Use again, and the door to 🧩 4
   * poses. Each button shows its key, so a child sees the shortcut before
   * pressing it. The door is only ever in this group — never in the pose bar,
   * whose one button per pose e2e/mychars.spec.js counts — so it is added only
   * when the group has the dock's own section to sit in.
   * @param {HTMLElement} row the dock's section, or the pose bar's own row
   * @param {object} object the picture character's object
   * @param {object} character the character
   */
  const renderFaster = (row, object, character) => {
    const inDock = row !== bar;
    if (inDock) {
      row.hidden = false;
      row.textContent = '';
      row.setAttribute('aria-label', `${character.name} next panel`);
    }
    if (problem) {
      // The reason "✔️ Yes" could not add a page, on the bar the child pressed:
      // it stays until the next thing they press.
      const note = document.createElement('span');
      note.className = 'mychars-note';
      note.textContent = problem;
      row.append(note);
    }
    if (asking) {
      const line = document.createElement('span');
      line.className = 'mychars-note';
      line.textContent = ADD_PAGE_ASK;
      const yes = button('✔️ Yes', () => addPageWithCopy(object));
      const no = button('✖️ No', () => {
        asking = false;
        refresh();
      });
      row.append(line, yes, no);
      return;
    }
    row.append(button(`${NEXT_PANEL}  ]`, () => nextPanel(object)));
    row.append(button(`${USE_AGAIN}  U`, () => openRecentTray(editor)));
    if (inDock) row.append(button(FOUR_POSES_DOOR, () => openPoseSheet(editor, character)));
  };

  const refresh = () => {
    const picked = selectedPicture();
    // The saved line is about one character on one page of one comic: once the
    // page or the comic changes, it goes with them.
    if (savedNote && (savedNote.editor !== editor || savedNote.comicId !== editor.comic.id
      || savedNote.pageId !== editor.currentPageId)) {
      savedNote = null;
    }
    if (!picked) {
      removeBar();
      asking = false;
      if (tools) tools.hidden = true;
      return;
    }
    const { object, character } = picked;
    const seat = dockSeat();
    // The paste card has the pose bar's place while it is up, and asks for the
    // bar again when it closes. The ⚡ Faster group sits in the dock, not in
    // that place, so with a dock it stays up beside the card; with no dock the
    // group goes with the bar, as it always did.
    if (pasteCardUp || document.querySelector('[data-paste-card]')) {
      removeBar();
      if (seat) renderFaster(seat, object, character);
      else if (tools) tools.hidden = true;
      return;
    }
    if (!bar) {
      injectStyle();
      bar = document.createElement('div');
      bar.className = 'mychars-bar';
      bar.setAttribute('role', 'toolbar');
      document.body.append(bar);
    }
    bar.textContent = '';
    bar.setAttribute('aria-label', `${character.name} poses`);
    // ✅ Saved in this comic. + 🎭 Keep for other comics: the same bar, one
    // line above the poses, so there is never a third bar in the same spot.
    if (savedNoteFor(editor, object)) {
      const line = document.createElement('span');
      line.className = 'mychars-note';
      line.textContent = SAVED_LINE;
      const keep = button(KEEP_FOR_OTHER, async () => {
        keep.disabled = true;
        try {
          const castStore = await castStoreFor(editor);
          const saved = await saveToCast(editor, castStore, { kind: 'character', id: character.id });
          line.textContent = saved.created ? `${character.name} is in My cast.` : `The saved ${character.name} is up to date.`;
          // Only a keep that worked takes the button away: a failed one can be
          // pressed again, with the reason on the line.
          keep.hidden = true;
        } catch (e) {
          line.textContent = (e && e.message) || 'That could not be saved in My cast.';
        }
        keep.disabled = false;
      });
      const shut = button('✖️', () => { savedNote = null; refresh(); });
      shut.setAttribute('aria-label', 'Close');
      bar.append(line, keep, shut);
    }
    for (const pose of character.poses || []) {
      const b = button(pose.name, () => change(object, character, pose.name));
      b.setAttribute('aria-pressed', String(object.expression === pose.name));
      bar.append(b);
    }

    // The Faster group stands where the pose bar stands, or in the dock's own
    // section when there is one: with a dock it is not in the pose bar's spot,
    // so the paste card taking that spot never takes the group away.
    renderFaster(seat || bar, object, character);
  };

  /** Fields that keep every key, as src/main.js means it. */
  const TYPING = 'input, textarea, select, [contenteditable]:not([contenteditable="false"])';

  /**
   * ] carries the character into the next panel; 1-8 pick that pose of it.
   * A field being typed in, an open dialog and a popover that is on screen all
   * keep their keys, exactly as src/main.js decides it for every other key.
   * @param {KeyboardEvent} event
   */
  function onKeyDown(event) {
    if (event.defaultPrevented) return;
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.target instanceof Element && event.target.closest(TYPING)) return;
    if (document.querySelector('dialog[open]')) return; // keys belong to the open dialog
    if ([...document.querySelectorAll('[role="dialog"]')]
      .some((node) => !node.hidden && node.getClientRects().length > 0)) return;
    // Esc answers "📄 Add a page?" with No: the question goes, the hero and the
    // page stay as they are. (The stage's own Esc — leave the tool and drop the
    // selection — is what takes the ask away anyway; this keeps the selection.)
    if (event.key === 'Escape' && asking) {
      event.preventDefault();
      event.stopPropagation();
      asking = false;
      refresh();
      return;
    }
    const picked = selectedPicture();
    if (!picked) return;
    if (event.key === ']') {
      event.preventDefault();
      nextPanel(picked.object);
      return;
    }
    if (!/^[1-8]$/.test(event.key)) return;
    const pose = (picked.character.poses || [])[Number(event.key) - 1];
    if (!pose) return;
    event.preventDefault();
    problem = '';
    change(picked.object, picked.character, pose.name);
  }
  // Capture, so Esc is answered while the ask is up before src/main.js's own
  // Escape (which leaves the tool and drops the selection) can take the hero.
  document.addEventListener('keydown', onKeyDown, true);

  // The paste card stands where these bars stand: it is up, so the bars go;
  // when it closes, the bars come back. (The other package owns the card, so
  // these two events are the whole of what this side sees of it.)
  const onPasteCardOpened = () => {
    pasteCardUp = true;
    refresh();
  };
  const onPasteCardClosed = () => {
    pasteCardUp = false;
    refresh();
  };
  document.addEventListener('pastecard:opened', onPasteCardOpened);
  document.addEventListener('pastecard:closed', onPasteCardClosed);
  redrawPoseBar = refresh;

  const offs = [
    editor.on('selection', refresh), editor.on('change', refresh),
    editor.on('page', refresh), editor.on('comic', refresh),
  ];
  return () => {
    for (const off of offs) if (typeof off === 'function') off();
    document.removeEventListener('pastecard:opened', onPasteCardOpened);
    document.removeEventListener('pastecard:closed', onPasteCardClosed);
    document.removeEventListener('keydown', onKeyDown, true);
    if (redrawPoseBar === refresh) redrawPoseBar = null;
    if (docked) docked.remove(); else if (tools) tools.remove();
    removeBar();
    closeDialog();
  };
}
