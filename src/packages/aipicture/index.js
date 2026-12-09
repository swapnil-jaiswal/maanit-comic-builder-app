/**
 * ✨ Make with ChatGPT (plan AI-CHATGPT, piece ai-4): one dialog that writes
 * the words for a picture, copies them and opens ChatGPT in a new tab.
 *
 * The same copy-first pattern as the "🤖 Make with ChatGPT" step of My
 * characters: the click copies with the old command inside the click itself
 * (the older browser only copies then), and only asks the newer clipboard API
 * when the old way says no. Nothing is sent anywhere: the app has no key, no
 * account and no network call of its own.
 *
 * Four kinds of request, all built by ./request.js from the current choices:
 * a scene (a background), a whole panel, a character or an object. The last 20
 * requests of each comic are kept in localStorage by ./history.js; the panel
 * the child asked for is remembered by ../images/paste.js for Ctrl+V.
 */
import { registry } from '../../core/registry.js';
import {
  MAX_WHAT, OBJECT_KINDS, STEPS_FOR, buildRequest, describeShape, objectKindIn, storyFor, styleOf,
} from './request.js';
import { OBJECT_IDEAS, SCENE_IDEAS } from './ideas.js';
import { addToHistory, clearHistory, readHistory, removeFromHistory } from './history.js';
import { panelForPaste, rememberPanel, rememberedPanel } from '../images/paste.js';
import { MAX_PROMPT_FIELD, POSES, STYLES } from '../mychars/prompt.js';
import { PLACED_SIDE, makeStickerFromPicture } from '../stickers/makeSticker.js';
import { effectivePanels } from '../panels/effective.js';
import { addObject } from '../../core/edits.js';
import { addAssetCommand } from '../../core/assetEdits.js';
import { createObject } from '../../format/comic.js';

/** Where the child pastes the words. A real link, drawn as a button. */
const CHATGPT_URL = 'https://chatgpt.com/';

/** The three lines every request shows, so the child knows the rules. */
const TIPS = [
  'Use made-up characters, not real people.',
  'Never put your real name, school or address in the words.',
  'Ask a grown-up to sign in to ChatGPT first.',
];

/** The emoji a past request shows, one per mode. */
const MODE_EMOJI = { scene: '🏞️', panel: '🎬', character: '🧑', object: '📦', sticker: '⭐' };

/** The words the "What is it?" box suggests for a kind, from ./request.js. */
function exampleFor(kindId) {
  const kind = OBJECT_KINDS.find((k) => k.id === kindId);
  return (kind && kind.example) || 'a treasure chest';
}

/** The light buttons, keyed as in request.js's LIGHTS, in the order shown. */
const LIGHT_BUTTONS = [
  ['day', '☀️ Day'],
  ['sunset', '🌇 Sunset'],
  ['night', '🌙 Night'],
  ['cave', '🔥 Cave glow'],
];

/** The camera buttons, keyed as in request.js's CAMERAS, in the order shown. */
const CAMERA_BUTTONS = [
  ['eye', '👀 Eye level'],
  ['above', '⬆️ From above'],
  ['close', '🔍 Close up'],
  ['far', '🌄 Far away'],
];

// ------------------------------------------------------------------ CSS ---

/** The one <style> element, so setup() can take it away again. */
let styleEl = null;

function injectStyle() {
  if (styleEl) return;
  styleEl = document.createElement('style');
  styleEl.textContent = `
/* The dialog is three parts stacked: a head, a scrolling body and a footer
   that never leaves the screen, so the child's buttons are always in reach on
   a 1366 x 768 laptop (review 4). Only the body scrolls. */
.aipic-dialog { display: flex; flex-direction: column; max-height: 92vh; overflow: hidden;
  border: 3px solid #1d1d1d; border-radius: 16px; padding: 0; width: min(48rem, 96vw);
  background: #fffdf7; color: #1d1d1d; font-size: 18px; }
/* A closed dialog must stay away, even though this one is a flex box. */
.aipic-dialog:not([open]) { display: none; }
.aipic-dialog::backdrop { background: rgba(0, 0, 0, .45); }
/* A part that is not needed yet is marked hidden; a class rule like
   .aipic-field would otherwise outrank the browser's own [hidden] rule. */
.aipic-dialog [hidden] { display: none !important; }
.aipic-head { display: flex; justify-content: space-between; align-items: center; gap: .5rem;
  padding: .5rem .8rem; border-bottom: 2px solid #e6e2d8; }
.aipic-title { margin: 0; font-size: 20px; }
.aipic-bodywrap { position: relative; display: flex; flex: 1 1 auto; min-height: 0; }
/* The fade that says the questions carry on under the fold, so a child knows
   to scroll (a real scrollbar alone is easy to miss). */
.aipic-bodywrap::after { content: ''; position: absolute; left: 0; right: 0; bottom: 0; height: 2rem;
  pointer-events: none; opacity: 0; transition: opacity .15s;
  background: linear-gradient(to bottom, rgba(255, 253, 247, 0), #fffdf7 90%); }
.aipic-bodywrap.more-below::after { opacity: 1; }
.aipic-body { display: flex; flex-direction: column; gap: .7rem; padding: .8rem; flex: 1 1 auto;
  min-height: 0; overflow-y: auto; scrollbar-gutter: stable; }
.aipic-body::-webkit-scrollbar { width: 14px; }
.aipic-body::-webkit-scrollbar-track { background: #efece3; border-radius: 8px; }
.aipic-body::-webkit-scrollbar-thumb { background: #b3ad9c; border: 3px solid #fffdf7; border-radius: 8px; }
.aipic-question { margin: 0; font-size: 18px; font-weight: bold; }
.aipic-cards { display: flex; flex-wrap: wrap; gap: .6rem; }
.aipic-card { display: flex; flex-direction: column; align-items: center; justify-content: center; gap: .2rem;
  flex: 1 1 11rem; min-height: 120px; padding: .5rem; border: 2px solid #1d1d1d; border-radius: 14px;
  background: #fff; color: #1d1d1d; cursor: pointer; font-family: inherit; font-size: 18px; }
.aipic-card:focus-visible { outline: 3px solid #2f6fdf; }
.aipic-card-emoji { font-size: 24px; line-height: 1.2; }
.aipic-card-label { font-size: 18px; font-weight: bold; }
.aipic-card-sub { font-size: 15px; color: #555; text-align: center; }
.aipic-toggles { display: flex; flex-wrap: wrap; gap: .4rem; }
.aipic-field { display: flex; flex-direction: column; gap: .25rem; font-size: 18px; }
.aipic-text, .aipic-select { min-height: 44px; font-size: 18px; padding: .2rem .5rem;
  border: 2px solid #1d1d1d; border-radius: 10px; background: #fff; color: #1d1d1d; font-family: inherit; }
.aipic-toggle { display: flex; align-items: center; gap: .5rem; min-height: 44px; font-size: 18px; }
.aipic-toggle input { width: 28px; height: 28px; }
.aipic-btn { display: inline-flex; align-items: center; justify-content: center; box-sizing: border-box;
  min-height: 44px; font-size: 18px; padding: .3rem .8rem; border: 2px solid #1d1d1d; border-radius: 12px;
  background: #fff; color: #1d1d1d; cursor: pointer; font-family: inherit; text-decoration: none; }
.aipic-btn:focus-visible { outline: 3px solid #2f6fdf; }
.aipic-btn[aria-pressed='true'] { background: #2f6fdf; color: #fff; }
.aipic-words { display: block; width: 100%; box-sizing: border-box; min-height: 7rem; font-size: 18px;
  line-height: 1.4; padding: .5rem; border: 2px solid #1d1d1d; border-radius: 10px; background: #f4f1e8;
  color: #1d1d1d; font-family: inherit; resize: vertical; }
.aipic-actions { display: flex; flex-wrap: wrap; gap: .4rem; }
/* The pinned footer: the actions of the step, and what to do next. */
.aipic-foot { display: flex; flex-direction: column; gap: .5rem; flex: 0 0 auto;
  padding: .6rem .8rem; border-top: 2px solid #e6e2d8; background: #fffdf7; }
.aipic-status:empty { display: none; }
.aipic-done { min-height: 52px; font-size: 20px; font-weight: bold; background: #2e7d32; color: #fff; border-color: #1d1d1d; }
.aipic-steps { margin: 0; padding-left: 1.4rem; font-size: 18px; }
.aipic-message { margin: 0; font-size: 18px; color: #a31515; }
.aipic-tip { margin: 0; font-size: 15px; color: #555; }
.aipic-history { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: .5rem; }
/* The sticker the app just made, shown on a white card so the child can see
   its white edge before saying yes. */
.aipic-sticker-preview { display: flex; flex-direction: column; gap: .5rem; align-items: flex-start; }
.aipic-sticker-pic { width: 200px; height: 200px; object-fit: contain; background: #fff;
  border: 2px solid #1d1d1d; border-radius: 12px; }
.aipic-sticker-choose { display: flex; flex-wrap: wrap; gap: .4rem; }
.aipic-row { display: flex; flex-wrap: wrap; align-items: center; gap: .4rem; padding: .35rem;
  border: 2px solid #e6e2d8; border-radius: 12px; background: #fff; }
.aipic-row-emoji { font-size: 20px; }
.aipic-row-words { flex: 1 1 12rem; font-size: 18px; word-break: break-word; }
.aipic-row-when { font-size: 15px; color: #555; }
`;
  document.head.append(styleEl);
}

function removeStyle() {
  if (!styleEl) return;
  styleEl.remove();
  styleEl = null;
}

// -------------------------------------------------------------- helpers ---

/**
 * A short way to make an element. No text ever goes through innerHTML.
 * @param {string} tag
 * @param {string} [className]
 * @param {string} [text]
 */
function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

/**
 * @param {string} label
 * @param {() => void} onClick
 * @returns {HTMLButtonElement}
 */
function button(label, onClick) {
  const b = el('button', 'aipic-btn', label);
  b.type = 'button';
  b.addEventListener('click', onClick);
  return b;
}

/**
 * A real ChatGPT link, drawn as a button: the new tab is the browser's own,
 * so nothing here calls preventDefault unless the words could not be copied.
 * @param {string} label
 * @param {(event: MouseEvent) => void} onClick
 * @returns {HTMLAnchorElement}
 */
function chatGptLink(label, onClick) {
  const a = /** @type {HTMLAnchorElement} */ (el('a', 'aipic-btn', label));
  a.href = CHATGPT_URL;
  a.target = '_blank';
  a.rel = 'noopener noreferrer';
  a.addEventListener('click', onClick);
  return a;
}

/**
 * A label, with the box under it, so clicking the words focuses the box and a
 * screen reader reads the same words.
 * @param {string} labelText
 * @param {HTMLElement} input
 * @returns {HTMLLabelElement}
 */
function field(labelText, input) {
  const wrap = /** @type {HTMLLabelElement} */ (el('label', 'aipic-field'));
  wrap.append(el('span', '', labelText), input);
  return wrap;
}

/**
 * @param {string} value
 * @param {number} maxLength
 * @param {string} placeholder
 * @param {(value: string) => void} onInput
 * @returns {HTMLInputElement}
 */
function textInput(value, maxLength, placeholder, onInput) {
  const input = /** @type {HTMLInputElement} */ (el('input', 'aipic-text'));
  input.type = 'text';
  input.value = value;
  input.maxLength = maxLength;
  input.placeholder = placeholder;
  input.addEventListener('input', () => onInput(input.value));
  return input;
}

/**
 * @param {string[]} options
 * @param {(value: string) => void} onChange
 * @returns {HTMLSelectElement}
 */
function selectInput(options, onChange) {
  const select = /** @type {HTMLSelectElement} */ (el('select', 'aipic-select'));
  for (const option of options) {
    const o = /** @type {HTMLOptionElement} */ (el('option', '', option));
    o.value = option;
    select.append(o);
  }
  select.addEventListener('change', () => onChange(select.value));
  return select;
}

/**
 * The three tips, always shown under a request.
 * @returns {DocumentFragment}
 */
function tipsBlock() {
  const frag = document.createDocumentFragment();
  for (const line of TIPS) frag.append(el('p', 'aipic-tip', line));
  return frag;
}

/**
 * localStorage, or a do-nothing copy of it: a browser may refuse the real one
 * (private mode, a blocked cookie shelf) and the child still gets a dialog.
 * @returns {{ getItem: (key: string) => null, setItem: () => void, removeItem: () => void }}
 */
function safeStorage() {
  try {
    const storage = globalThis.localStorage;
    if (storage && typeof storage.getItem === 'function' && typeof storage.setItem === 'function') {
      return /** @type {any} */ (storage);
    }
  } catch (e) {
    console.warn('The browser will not let the app keep a list of requests:', e);
  }
  return { getItem: () => null, setItem: () => {}, removeItem: () => {} };
}

/**
 * Copy the words right now, inside the click that asked for it: the older
 * browser only copies while the click is still happening, and a tab opened
 * first would take the focus away from the box being copied.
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

/** Said when the browser will not copy, even the old way (review fix 5). */
const COPY_AGAIN = 'Press Ctrl+C to copy the words, then press the button again.';

/**
 * Copy first, then say what to do next. When the old way says no the link is
 * stopped, because opening an empty ChatGPT with the words still here would
 * only puzzle the child. The newer clipboard API is only asked next; when it
 * copies after all, the tab is opened by hand.
 * @param {MouseEvent} event
 * @param {string} text
 * @param {HTMLTextAreaElement} box
 * @param {() => void} onCopied
 * @param {() => void} onFailed
 */
function copyFirst(event, text, box, onCopied, onFailed) {
  if (copyNow(text, box)) {
    onCopied();
    return;
  }
  event.preventDefault();
  const clipboard = navigator.clipboard;
  if (!clipboard || typeof clipboard.writeText !== 'function') {
    onFailed();
    return;
  }
  // The box stays selected, so Ctrl+C still copies by hand if this is refused.
  clipboard.writeText(text).then(() => {
    if (typeof window.open === 'function') {
      const tab = window.open(CHATGPT_URL, '_blank');
      if (tab) tab.opener = null;
    }
    onCopied();
  }, (e) => {
    console.warn('Could not copy the words to the clipboard:', e);
    onFailed();
  });
}

/**
 * Select the words by hand, so Ctrl+C is one keystroke away.
 * @param {HTMLTextAreaElement} box
 * @param {string} text
 */
function selectWords(box, text) {
  try {
    if (box.value !== text) box.value = text;
    box.hidden = false;
    box.focus();
    box.select();
    if (typeof box.setSelectionRange === 'function') box.setSelectionRange(0, text.length);
  } catch (e) {
    console.warn('Could not select the words:', e);
  }
}

// -------------------------------------------------------------- stickers ---

/** How far a new sticker steps aside when the last one landed on the same spot. */
const STICKER_STEP = 16;

/** Where the last sticker of this dialog went, so the next one fans out. */
let lastSticker = null;

/**
 * The frame a new sticker lands in: the panel of the selected object, or the
 * panel the selected object sits in, or the first panel of the page, or the
 * whole page when it has no frames — the same pick the 🧊 sticker picker makes,
 * so a sticker lands in the same place whatever brought it in.
 * @param {import('../../core/editor.js').Editor} editor
 * @returns {{ id: string | null, x: number, y: number, w: number, h: number }}
 */
function stickerFrame(editor) {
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

/**
 * Put a made sticker on the page as an image object at sticker size, in the
 * middle of the target frame, keeping its picture in the comic like any other
 * picture. The bytes, the asset entry and the object go in as one transaction,
 * so one Ctrl+Z takes the sticker away whole.
 *
 * Kept for other comics ("🌟 Keep as my sticker" in My cast) is a later piece:
 * it belongs here, on the returned object's `assetHash` — the bytes are already
 * in the comic by then, and no other file has to move for it.
 * @param {import('../../core/editor.js').Editor} editor
 * @param {{ blob: Blob, width: number, height: number }} made from makeStickerFromPicture
 * @returns {Promise<object | null>} the new object, or null when the comic or
 *   page changed while the picture was being saved
 */
export async function placeSticker(editor, made) {
  if (!editor.assets) throw new Error('Pictures cannot be saved yet. Please try again in a moment.');
  const comic = editor.comic;
  const page = editor.currentPage;
  const entry = await editor.assets.put(made.blob, { width: made.width, height: made.height });
  if (editor.comic !== comic || !comic.pages.includes(page)) return null;

  const frame = stickerFrame(editor);
  // The picture is stored at twice the size it is drawn at (makeSticker.js), so
  // the sticker takes PLACED_SIDE page units on the page whatever its pixels.
  const scale = PLACED_SIDE / Math.max(made.width, made.height);
  const w = Math.max(1, Math.round(made.width * scale));
  const h = Math.max(1, Math.round(made.height * scale));
  let x = Math.round(frame.x + (frame.w - w) / 2);
  let y = Math.round(frame.y + (frame.h - h) / 2);
  if (lastSticker && lastSticker.panelId === frame.id && x <= lastSticker.x && y <= lastSticker.y) {
    const stepX = lastSticker.x + STICKER_STEP;
    const stepY = lastSticker.y + STICKER_STEP;
    if (stepX >= frame.x && stepY >= frame.y && stepX + w <= frame.x + frame.w && stepY + h <= frame.y + frame.h) {
      x = stepX;
      y = stepY;
    }
  }
  const object = createObject('image', {
    assetHash: entry.hash,
    x,
    y,
    w,
    h,
    panelId: frame.id,
  });
  editor.stack.transaction('add my sticker', () => {
    editor.stack.execute(addAssetCommand(comic, entry));
    editor.stack.execute(addObject(comic, page.id, object));
  });
  editor.select([object.id]);
  lastSticker = { panelId: frame.id, x: object.x, y: object.y };
  return object;
}

// ---------------------------------------------------------------- dialog ---

/** The one open dialog, or null. */
let current = null;

function closeDialog() {
  if (!current) return;
  const { dialog, offs } = current;
  current = null;
  for (const off of offs) off();
  try {
    if (typeof dialog.close === 'function' && dialog.open) dialog.close();
  } catch (e) {
    console.warn('Could not close the dialog:', e);
  }
  dialog.remove();
}

/**
 * Open the dialog. The comic and the page are read from the editor every time
 * (they are replaced when a file is opened), never kept here.
 * @param {import('../../core/editor.js').Editor} editor
 */
function openDialog(editor) {
  closeDialog();
  injectStyle();

  const storage = safeStorage();
  const state = {
    /** 'pick' | 'request' | 'history' */
    step: 'pick',
    /** 'scene' | 'panel' | 'character' | 'object' */
    mode: 'scene',
    /** a panel id, or 'whole' for the page itself */
    panelId: 'whole',
    what: '',
    useStory: true,
    /** character names ticked for a whole panel */
    ticked: new Set(),
    who: '',
    clothes: '',
    colours: '',
    pose: POSES[0],
    style: STYLES[0],
    kind: 'other',
    /** the sticker the app just made: { blob, width, height, url } or null */
    sticker: null,
    /** what went wrong making the sticker, in words a child can read */
    stickerProblem: '',
    /** true while the app is cutting the picture down */
    stickerBusy: false,
    sceneOpen: false,
    ideasOpen: false,
    /** a key of LIGHTS, or null for just the realism sentence */
    light: null,
    /** a key of CAMERAS, or null for just the realism sentence */
    camera: null,
    copied: false,
    message: '',
    confirmingClear: false,
  };

  /** The 1.5 s wait before the closed dialog gets out of the way (0: none). */
  let autoCloseTimer = 0;

  const dialog = /** @type {HTMLDialogElement} */ (el('dialog', 'aipic-dialog'));
  dialog.setAttribute('aria-label', 'Make with ChatGPT');

  /**
   * Everything this opening of the dialog must take away when it closes: the
   * editors' own listeners, the auto-close timer and the window listeners.
   * Each is recorded as it is added, and `closeDialog` walks this list, so a
   * `resize` listener cannot outlive the dialog that added it — it would keep
   * a removed dialog's body alive and run on every later window resize
   * (review fix 4).
   */
  const offs = [];
  /** Add a listener that comes off again when this dialog closes. */
  function listen(target, type, fn) {
    target.addEventListener(type, fn);
    offs.push(() => target.removeEventListener(type, fn));
  }
  // Held from here on, not at the end: a failure while the rest of the dialog
  // is built still leaves closeDialog something to take away.
  current = { dialog, offs };
  // A sticker left in the preview holds a picture in memory; it goes with the
  // dialog, and so does where the last sticker landed.
  offs.push(() => {
    if (state.sticker && state.sticker.url) URL.revokeObjectURL(state.sticker.url);
    state.sticker = null;
  });
  lastSticker = null;

  const head = el('div', 'aipic-head');
  head.append(el('h1', 'aipic-title', '✨ Make with ChatGPT'), button('✖️ Close', () => closeDialog()));
  /** Only this part scrolls; the head and the footer never do. */
  const bodyWrap = el('div', 'aipic-bodywrap');
  const body = el('div', 'aipic-body');
  /** The action row of the step, and its status line, always on screen. */
  const foot = el('div', 'aipic-foot');
  bodyWrap.append(body);

  /** The box step 2 shows; one only, so the tests find one textbox by name. */
  const wordsBox = /** @type {HTMLTextAreaElement} */ (el('textarea', 'aipic-words'));
  wordsBox.readOnly = true;
  wordsBox.rows = 6;
  wordsBox.setAttribute('aria-label', 'The words to give ChatGPT');

  /** The box a past request is copied from, in the history step. */
  const savedBox = /** @type {HTMLTextAreaElement} */ (el('textarea', 'aipic-words'));
  savedBox.readOnly = true;
  savedBox.rows = 4;
  savedBox.setAttribute('aria-label', 'The saved words');

  dialog.append(head, bodyWrap, foot);

  /** The panel this page should paste pictures into (null: the page). */
  function panelOf(panelId) {
    if (!panelId || panelId === 'whole') return null;
    const page = editor.currentPage;
    const panels = Array.isArray(page.panels) ? page.panels : [];
    return panels.find((panel) => panel.id === panelId) || null;
  }

  /** The words for the current choices, rebuilt from the editor each time. */
  function currentText() {
    const comic = editor.comic;
    const page = editor.currentPage;
    const style = styleOf(comic, page);

    if (state.mode === 'character') {
      return buildRequest({
        mode: 'character',
        character: { who: state.who, clothes: state.clothes, colours: state.colours, pose: state.pose, style: state.style },
      });
    }
    if (state.mode === 'object') {
      return buildRequest({ mode: 'object', kind: state.kind, what: state.what, shape: describeShape(1600, 1600), style });
    }
    const panel = panelOf(state.panelId);
    const shape = panel
      ? describeShape(panel.w, panel.h)
      : describeShape(comic.page.width, comic.page.height);
    // "Use my story words" only decides the narration, captions and dialogue;
    // the cast always follows the character ticks (review fix 8).
    const story = state.useStory ? storyFor(comic, page, panel) : null;
    const cast = storyFor(comic, page, panel);
    const characters = state.mode === 'panel' && Array.isArray(cast.characters)
      ? cast.characters.filter((c) => state.ticked.has(c.id))
      : [];
    // A light and a camera frame a whole picture; an object keeps its own
    // fixed studio light and three-quarter view (piece 8).
    const look = state.mode === 'scene' || state.mode === 'panel'
      ? { light: state.light, camera: state.camera }
      : {};
    return buildRequest({ mode: state.mode, what: state.what, shape, style, story, characters, ...look });
  }

  function refreshWords() {
    wordsBox.value = currentText();
  }

  // ---- step 1: the big picker ----

  /**
   * @param {string} emoji
   * @param {string} label
   * @param {string} sub
   * @param {() => void} onClick
   */
  function card(emoji, label, sub, onClick) {
    const b = el('button', 'aipic-card');
    b.type = 'button';
    b.append(el('span', 'aipic-card-emoji', emoji), el('span', 'aipic-card-label', label), el('span', 'aipic-card-sub', sub));
    b.addEventListener('click', onClick);
    return b;
  }

  /**
   * One idea, drawn as one button: its emoji and its few plain words.
   * @param {import('./ideas.js').Idea} idea
   * @returns {HTMLButtonElement}
   */
  function ideaButton(idea) {
    const b = el('button', 'aipic-btn', `${idea.emoji} ${idea.label}`);
    b.type = 'button';
    b.setAttribute('title', `Fill in: ${idea.what}`);
    b.addEventListener('click', () => useIdea(idea));
    return b;
  }

  /**
   * Start a request from an idea: its words go into the box, and a thing
   * also picks its kind. The panel, style and story are chosen as usual.
   * @param {import('./ideas.js').Idea} idea
   */
  function useIdea(idea) {
    startRequest(idea.mode);
    state.what = idea.what;
    if (idea.kind) state.kind = idea.kind;
    state.ideasOpen = false;
    render();
  }

  function pickStep() {
    const frag = document.createDocumentFragment();
    frag.append(el('h2', 'aipic-question', 'What do you want to make?'));
    const cards = el('div', 'aipic-cards');
    cards.append(card('🏞️', 'A scene', 'a background or a whole panel', () => {
      state.sceneOpen = true;
      render();
    }));
    cards.append(card('🧑', 'A character', 'someone for My stuff', () => startRequest('character')));
    cards.append(card('📦', 'An object', 'a cave, house, tree, car, animal…', () => startRequest('object')));
    cards.append(card('⭐', 'A sticker', 'one thing with a white edge', () => startRequest('sticker')));
    frag.append(cards);

    if (state.sceneOpen) {
      const row = el('div', 'aipic-toggles');
      row.append(button('🏞️ A place', () => startRequest('scene')));
      row.append(button('🎬 A whole panel', () => startRequest('panel')));
      frag.append(row);
    }

    if (state.ideasOpen) {
      const ideas = el('div', 'aipic-ideas');
      ideas.append(el('p', 'aipic-question', '🏞️ Places'));
      const places = el('div', 'aipic-toggles');
      for (const idea of SCENE_IDEAS) places.append(ideaButton(idea));
      ideas.append(places);
      ideas.append(el('p', 'aipic-question', '📦 Things'));
      const things = el('div', 'aipic-toggles');
      for (const idea of OBJECT_IDEAS) things.append(ideaButton(idea));
      ideas.append(things);
      frag.append(ideas);
    }

    const row = el('div', 'aipic-actions');
    const ideasToggle = button('💡 Ideas', () => {
      state.ideasOpen = !state.ideasOpen;
      render();
    });
    ideasToggle.setAttribute('aria-pressed', String(state.ideasOpen));
    row.append(ideasToggle);
    row.append(button('🕘 My past requests', () => {
      state.step = 'history';
      state.confirmingClear = false;
      render();
    }));
    frag.append(row);
    return frag;
  }

  // ---- step 2: the request ----

  /**
   * Open step 2 for a mode, with the target panel pressed as the plan says.
   * @param {'scene' | 'panel' | 'character' | 'object'} mode
   */
  function startRequest(mode) {
    state.mode = mode;
    state.step = 'request';
    state.copied = false;
    state.message = '';
    if (mode === 'scene' || mode === 'panel') {
      const page = editor.currentPage;
      const panels = Array.isArray(page.panels) ? page.panels : [];
      const selected = editor.selection
        .map((id) => page.objects.find((object) => object.id === id))
        .filter(Boolean);
      const found = panelForPaste(page, selected, rememberedPanel(editor.currentPageId));
      if (found) state.panelId = found.id;
      else if (panels.length === 1) state.panelId = panels[0].id;
      else state.panelId = 'whole';
      state.useStory = true;
      const story = storyFor(editor.comic, page, panelOf(state.panelId));
      state.ticked = new Set((story && Array.isArray(story.characters) ? story.characters : []).map((c) => c.id));
    }
    render();
  }

  /**
   * One row of light or camera buttons. The pressed one wins; pressing it
   * again clears it, so only the realism sentence is asked for.
   * @param {string} title
   * @param {Array<[string, string]>} options
   * @param {'light' | 'camera'} field
   * @returns {HTMLElement[]}
   */
  function lookRow(title, options, field) {
    const out = [el('p', 'aipic-question', title)];
    const row = el('div', 'aipic-toggles');
    /** @type {Array<[string, HTMLButtonElement]>} */
    const buttons = [];
    for (const [key, label] of options) {
      const b = el('button', 'aipic-btn', label);
      b.type = 'button';
      b.setAttribute('aria-pressed', String(state[field] === key));
      b.addEventListener('click', () => {
        state[field] = state[field] === key ? null : key;
        for (const [id, other] of buttons) other.setAttribute('aria-pressed', String(id === state[field]));
        refreshWords();
      });
      buttons.push([key, b]);
      row.append(b);
    }
    out.push(row);
    return out;
  }

  function sceneFields() {
    const out = [];
    const page = editor.currentPage;
    const panels = Array.isArray(page.panels) ? page.panels : [];
    /** @type {Array<[string, HTMLButtonElement]>} */
    const toggles = [];
    const choose = (id) => {
      state.panelId = id;
      for (const [panelId, b] of toggles) b.setAttribute('aria-pressed', String(panelId === id));
      refreshWords();
    };

    out.push(el('p', 'aipic-question', 'Which panel?'));
    const row = el('div', 'aipic-toggles');
    panels.forEach((panel, index) => {
      const b = el('button', 'aipic-btn', String(index + 1));
      b.type = 'button';
      b.setAttribute('aria-pressed', String(state.panelId === panel.id));
      b.addEventListener('click', () => choose(panel.id));
      toggles.push([panel.id, b]);
      row.append(b);
    });
    const whole = button('📄 Whole page', () => choose('whole'));
    whole.setAttribute('aria-pressed', String(state.panelId === 'whole'));
    toggles.push(['whole', whole]);
    row.append(whole);
    out.push(row);

    const what = textInput(
      state.what,
      MAX_WHAT,
      state.mode === 'panel' ? 'Zed jumps over a puddle' : 'a castle on a hill at sunset',
      (value) => {
        state.what = value;
        refreshWords();
      },
    );
    out.push(field('What should be in it?', what));
    out.push(el('p', 'aipic-tip', "Don't type real names, your school or where you live."));

    const storyToggle = /** @type {HTMLInputElement} */ (el('input'));
    storyToggle.type = 'checkbox';
    storyToggle.checked = state.useStory;
    storyToggle.addEventListener('change', () => {
      state.useStory = storyToggle.checked;
      refreshWords();
    });
    const storyLabel = /** @type {HTMLLabelElement} */ (el('label', 'aipic-toggle'));
    storyLabel.append(storyToggle, el('span', '', 'Use my story words'));
    out.push(storyLabel);

    for (const node of lookRow('☀️ Light', LIGHT_BUTTONS, 'light')) out.push(node);
    for (const node of lookRow('📷 Camera', CAMERA_BUTTONS, 'camera')) out.push(node);

    if (state.mode === 'panel') {
      const story = storyFor(editor.comic, page, panelOf(state.panelId));
      const names = story && Array.isArray(story.characters) ? story.characters : [];
      if (names.length > 0) {
        const who = el('div', 'aipic-toggles');
        for (const character of names) {
          const tick = /** @type {HTMLInputElement} */ (el('input'));
          tick.type = 'checkbox';
          tick.checked = state.ticked.has(character.id);
          tick.addEventListener('change', () => {
            if (tick.checked) state.ticked.add(character.id);
            else state.ticked.delete(character.id);
            refreshWords();
          });
          const label = /** @type {HTMLLabelElement} */ (el('label', 'aipic-toggle'));
          label.append(tick, el('span', '', character.name));
          who.append(label);
        }
        out.push(who);
      }
    }
    return out;
  }

  function characterFields() {
    const out = [el('p', 'aipic-question', '🧑 A character')];
    out.push(field('Who is it?', textInput(state.who, MAX_PROMPT_FIELD, 'a made-up hero, animal or robot', (value) => {
      state.who = value;
      refreshWords();
    })));
    out.push(el('p', 'aipic-tip', "Don't type real names, your school or where you live."));
    out.push(field('Clothes', textInput(state.clothes, MAX_PROMPT_FIELD, 'a blue hoodie', (value) => {
      state.clothes = value;
      refreshWords();
    })));
    out.push(field('Colours', textInput(state.colours, MAX_PROMPT_FIELD, 'green and red', (value) => {
      state.colours = value;
      refreshWords();
    })));
    const pose = selectInput(POSES, (value) => {
      state.pose = value;
      refreshWords();
    });
    pose.value = state.pose;
    out.push(field('Pose', pose));
    const style = selectInput(STYLES, (value) => {
      state.style = value;
      refreshWords();
    });
    style.value = state.style;
    out.push(field('Style', style));
    out.push(el('p', 'aipic-tip', 'More poses later: open 🧺 My stuff, pick the character and press ➕ Add a pose.'));
    return out;
  }

  function objectFields() {
    const out = [el('p', 'aipic-question', '📦 An object'), el('p', 'aipic-question', 'What kind of thing?')];
    const what = textInput(state.what, MAX_WHAT, exampleFor(state.kind), (value) => {
      state.what = value;
      refreshWords();
    });
    /** @type {Array<[string, HTMLButtonElement]>} */
    const toggles = [];
    const row = el('div', 'aipic-toggles');
    for (const kind of OBJECT_KINDS) {
      const b = el('button', 'aipic-btn', kind.label);
      b.type = 'button';
      b.setAttribute('aria-pressed', String(state.kind === kind.id));
      b.addEventListener('click', () => {
        state.kind = kind.id;
        for (const [id, buttonEl] of toggles) buttonEl.setAttribute('aria-pressed', String(id === kind.id));
        what.placeholder = exampleFor(kind.id);
        refreshWords();
      });
      toggles.push([kind.id, b]);
      row.append(b);
    }
    out.push(row);
    out.push(field('What is it?', what));
    out.push(el('p', 'aipic-tip', "Don't type real names, your school or where you live."));
    return out;
  }

  /**
   * The sticker step: what the sticker is. The picture itself comes back later,
   * through the file picker under the words.
   * @returns {HTMLElement[]}
   */
  function stickerFields() {
    const out = [el('p', 'aipic-question', '⭐ A sticker')];
    out.push(field('What is your sticker?', textInput(state.what, MAX_WHAT, 'a happy dragon', (value) => {
      state.what = value;
      refreshWords();
    })));
    out.push(el('p', 'aipic-tip', "Don't type real names, your school or where you live."));
    return out;
  }

  /**
   * Hold the made sticker, letting go of the last preview's picture so a child
   * who tries five pictures does not keep five of them in memory.
   * @param {{ blob: Blob, width: number, height: number, url: string } | null} next
   */
  function setSticker(next) {
    if (state.sticker && state.sticker.url) URL.revokeObjectURL(state.sticker.url);
    state.sticker = next;
  }

  /**
   * A picked picture becomes a sticker: the app cuts the white away, shrinks it
   * to sticker size and adds the white edge, then shows it for a yes or a no.
   * @param {File} file
   */
  async function takeStickerFile(file) {
    state.stickerProblem = '';
    state.stickerBusy = true;
    setSticker(null);
    render();
    try {
      const made = await makeStickerFromPicture(file);
      if (!current || current.dialog !== dialog) return;
      setSticker({ ...made, url: URL.createObjectURL(made.blob) });
    } catch (error) {
      if (!current || current.dialog !== dialog) return;
      state.stickerProblem = error && error.message
        ? error.message
        : 'That picture could not be made into a sticker. Please try another one.';
    }
    state.stickerBusy = false;
    render();
  }

  /**
   * Yes: the sticker goes onto the page where the child is working, as one
   * undo step, and the dialog steps out of the way so the sticker is seen.
   */
  async function useThisSticker() {
    const made = state.sticker;
    if (!made) return;
    state.stickerProblem = '';
    try {
      const object = await placeSticker(editor, made);
      if (!current || current.dialog !== dialog) return;
      setSticker(null);
      if (object) closeDialog();
    } catch (error) {
      if (!current || current.dialog !== dialog) return;
      state.stickerProblem = error && error.message
        ? error.message
        : 'The sticker could not be put on the page. Please try again in a moment.';
      render();
    }
  }

  /**
   * What the sticker step shows under the words: the picture the app made,
   * with its yes and no, or the line saying what went wrong.
   * @returns {DocumentFragment}
   */
  function stickerPreview() {
    const frag = document.createDocumentFragment();
    if (state.stickerBusy) {
      frag.append(el('p', 'aipic-tip', 'Making your sticker…'));
      return frag;
    }
    if (state.stickerProblem) frag.append(el('p', 'aipic-message', state.stickerProblem));
    if (!state.sticker) return frag;

    const wrap = el('div', 'aipic-sticker-preview');
    const img = /** @type {HTMLImageElement} */ (el('img', 'aipic-sticker-pic'));
    img.src = state.sticker.url;
    img.alt = 'The sticker the app made';
    const choose = el('div', 'aipic-sticker-choose');
    choose.append(button('✔️ Use this sticker', () => { void useThisSticker(); }));
    choose.append(button('✖️ Not this one', () => {
      setSticker(null);
      state.stickerProblem = '';
      render();
    }));
    wrap.append(el('p', 'aipic-question', 'Is this your sticker?'), img, choose);
    frag.append(wrap);
    return frag;
  }

  /** What the history keeps as the child's own words, per mode. */
  function historyWhat() {
    return state.mode === 'character' ? state.who : state.what;
  }

  /**
   * Copy the words, then save them and show the steps. The panel is
   * remembered for Ctrl+V, and a moment later the dialog steps out of the
   * way, so the child can paste straight onto the comic (review fix 1).
   * @param {MouseEvent} event
   * @param {HTMLTextAreaElement} box
   * @param {string} text
   * @param {'scene' | 'panel' | 'character' | 'object'} mode
   * @param {string} what
   * @param {HTMLElement} status
   */
  function copyRequest(event, box, text, mode, what, status) {
    copyFirst(event, text, box, () => {
      addToHistory(storage, editor.comic.id, {
        mode,
        what,
        text,
        character: mode === 'character'
          ? { who: state.who, clothes: state.clothes, colours: state.colours, pose: state.pose, style: state.style }
          : undefined,
      });
      if (mode === 'scene' || mode === 'panel') {
        const panel = panelOf(state.panelId);
        rememberPanel(editor.currentPageId, panel ? panel.id : null);
      }
      state.copied = true;
      state.message = '';
      paintStatus(status);
      clearTimeout(autoCloseTimer);
      autoCloseTimer = setTimeout(() => {
        autoCloseTimer = 0;
        if (current && current.dialog === dialog) closeDialog();
      }, 1500);
    }, () => {
      state.copied = false;
      state.message = COPY_AGAIN;
      selectWords(box, text);
      paintStatus(status);
    });
  }

  /**
   * The steps after a copy, the button back to the comic, or the line that
   * says to press Ctrl+C.
   * @param {HTMLElement} status
   */
  function paintStatus(status) {
    status.textContent = '';
    if (state.copied) {
      const list = el('ol', 'aipic-steps');
      for (const line of STEPS_FOR[state.mode] || []) list.append(el('li', '', line));
      const done = button('✅ Done, back to my comic', () => closeDialog());
      done.classList.add('aipic-done');
      status.append(list, done);
    } else if (state.message) {
      status.append(el('p', 'aipic-message', state.message));
    }
    // The footer grew or shrank, so the body may now have more to scroll.
    updateScrollHint();
  }

  function requestStep() {
    const frag = document.createDocumentFragment();
    if (state.mode === 'character') for (const node of characterFields()) frag.append(node);
    else if (state.mode === 'object') for (const node of objectFields()) frag.append(node);
    else if (state.mode === 'sticker') for (const node of stickerFields()) frag.append(node);
    else for (const node of sceneFields()) frag.append(node);

    frag.append(el('p', 'aipic-question', 'The words to give ChatGPT:'), wordsBox);
    refreshWords();
    if (state.mode === 'sticker') frag.append(stickerPreview());

    const actions = el('div', 'aipic-actions');
    const status = el('div', 'aipic-status');
    status.setAttribute('role', 'status');
    actions.append(chatGptLink('📋 Copy and open ChatGPT', (event) => {
      const text = wordsBox.value;
      copyRequest(event, wordsBox, text, state.mode, historyWhat(), status);
    }));
    if (state.mode === 'sticker') {
      // The picker lives beside the words it belongs to: make the picture in
      // ChatGPT, save it, then bring it back in here.
      const picker = /** @type {HTMLInputElement} */ (el('input'));
      picker.type = 'file';
      picker.accept = 'image/*';
      picker.hidden = true;
      picker.setAttribute('aria-hidden', 'true');
      picker.className = 'aipic-sticker-file';
      picker.addEventListener('change', () => {
        const file = picker.files && picker.files[0];
        if (file) void takeStickerFile(file);
        picker.value = '';
      });
      actions.append(picker, button('⭐ Bring in my sticker', () => picker.click()));
    }
    actions.append(button('🕘 My past requests', () => {
      state.step = 'history';
      state.confirmingClear = false;
      render();
    }));
    actions.append(button('⬅️ Back', () => {
      state.step = 'pick';
      render();
    }));
    frag.append(actions);
    paintStatus(status);
    frag.append(status);
    frag.append(tipsBlock());
    return frag;
  }

  // ---- the past requests ----

  /**
   * @param {number} at
   * @returns {string} "today 4:12 pm" or a date
   */
  function whenLabel(at) {
    const when = new Date(at);
    const now = new Date();
    const time = when.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
    if (when.toDateString() === now.toDateString()) return `today ${time}`;
    return when.toLocaleDateString();
  }

  /**
   * Load a past request into step 2, for the current panel, style and story.
   * A character request also brings its picker answers back; an old entry
   * without them opens with the defaults (review fix 9).
   * @param {{ mode: string, what: string, text: string, character?: object }} entry
   */
  function openFromHistory(entry) {
    const mode = /** @type {'scene' | 'panel' | 'character' | 'object'} */ (entry.mode);
    startRequest(mode);
    if (mode === 'object') state.kind = objectKindIn(entry.text || '');
    if (mode === 'character') {
      const saved = entry.character && typeof entry.character === 'object' ? entry.character : {};
      const pick = (key) => (typeof saved[key] === 'string' ? saved[key] : '');
      state.who = pick('who') || entry.what || '';
      state.clothes = pick('clothes');
      state.colours = pick('colours');
      state.pose = POSES.includes(pick('pose')) ? pick('pose') : POSES[0];
      state.style = STYLES.includes(pick('style')) ? pick('style') : STYLES[0];
    } else {
      state.what = entry.what || '';
    }
    render();
  }

  /**
   * Copy a saved request again, with its own status line so a failure to
   * copy shows here too (review fix 5).
   * @param {MouseEvent} event
   * @param {{ text: string }} entry
   * @param {HTMLElement} status
   */
  function copySaved(event, entry, status) {
    const text = entry.text || '';
    copyFirst(event, text, savedBox, () => {
      status.textContent = '';
      status.append(el('p', 'aipic-tip', 'Copied ✔ Paste the words in ChatGPT.'));
    }, () => {
      status.textContent = '';
      status.append(el('p', 'aipic-message', COPY_AGAIN));
      selectWords(savedBox, text);
    });
  }

  /**
   * @param {{ id: string, at: number, mode: string, what: string, text: string, character?: object }} entry
   * @param {HTMLElement} status
   * @returns {HTMLLIElement}
   */
  function historyRow(entry, status) {
    const li = el('li', 'aipic-row');
    li.append(el('span', 'aipic-row-emoji', MODE_EMOJI[entry.mode] || '✨'));
    li.append(el('span', 'aipic-row-words', entry.what || (entry.text || '').slice(0, 60)));
    li.append(el('span', 'aipic-row-when', whenLabel(entry.at)));
    li.append(chatGptLink('📋 Copy again', (event) => {
      copySaved(event, entry, status);
    }));
    li.append(button('✏️ Change it', () => openFromHistory(entry)));
    const remove = button('🗑️', () => {
      removeFromHistory(storage, editor.comic.id, entry.id);
      render();
    });
    remove.setAttribute('aria-label', 'Remove');
    li.append(remove);
    return li;
  }

  function historyStep() {
    const frag = document.createDocumentFragment();
    const list = readHistory(storage, editor.comic.id);
    const status = el('div', 'aipic-status');
    status.setAttribute('role', 'status');
    frag.append(el('h2', 'aipic-question', '🕘 My past requests'));

    if (list.length === 0) {
      frag.append(el('p', 'aipic-tip', 'No requests yet.'));
    } else {
      const ul = el('ul', 'aipic-history');
      for (const entry of list) ul.append(historyRow(entry, status));
      frag.append(ul);
      frag.append(savedBox);
      frag.append(status);

      if (state.confirmingClear) {
        const row = el('div', 'aipic-actions');
        row.append(el('span', 'aipic-question', 'Sure?'));
        row.append(button('✔️ Yes', () => {
          clearHistory(storage, editor.comic.id);
          state.confirmingClear = false;
          render();
        }));
        row.append(button('✖️ No', () => {
          state.confirmingClear = false;
          render();
        }));
        frag.append(row);
      } else {
        const row = el('div', 'aipic-actions');
        row.append(button('Clear my list', () => {
          state.confirmingClear = true;
          render();
        }));
        frag.append(row);
      }
    }

    const row = el('div', 'aipic-actions');
    row.append(button('⬅️ Back', () => {
      state.step = 'pick';
      render();
    }));
    frag.append(row);
    return frag;
  }

  // ---- the whole dialog ----

  /** The fade under the body says there is more to read when there is. */
  function updateScrollHint() {
    const more = body.scrollTop + body.clientHeight < body.scrollHeight - 2;
    bodyWrap.classList.toggle('more-below', more);
  }
  listen(body, 'scroll', updateScrollHint);
  listen(window, 'resize', updateScrollHint);

  /**
   * A step is built whole, then its action rows (and its status line) are
   * lifted out of the scrolling body into the footer: the row is rebuilt on
   * every render, it simply lives somewhere the child can always press it.
   * @param {DocumentFragment} frag
   */
  function pinActions(frag) {
    const statuses = [...frag.querySelectorAll('.aipic-status')];
    const rows = [...frag.querySelectorAll('.aipic-actions')];
    for (const node of statuses) foot.append(node);
    for (const node of rows) foot.append(node);
  }

  function render() {
    // A new screen is a new decision: a pending auto-close must not take it away.
    clearTimeout(autoCloseTimer);
    autoCloseTimer = 0;
    body.textContent = '';
    foot.textContent = '';
    const frag = document.createDocumentFragment();
    if (state.step === 'history') frag.append(historyStep());
    else if (state.step === 'request') frag.append(requestStep());
    else frag.append(pickStep());
    pinActions(frag);
    body.append(frag);
    foot.hidden = foot.childElementCount === 0;
    updateScrollHint();
  }

  /** A new comic or a new page while the dialog is open: start again. */
  function onChanged() {
    if (state.step === 'pick') return;
    state.step = 'pick';
    state.copied = false;
    state.message = '';
    render();
  }

  dialog.addEventListener('close', () => closeDialog());

  offs.push(
    editor.on('comic', onChanged),
    editor.on('page', onChanged),
    () => clearTimeout(autoCloseTimer),
  );
  render();
  document.body.append(dialog);
  if (typeof dialog.showModal === 'function') dialog.showModal();
  else dialog.setAttribute('open', '');
}

/**
 * @param {import('../../core/editor.js').Editor} editor
 */
function activate(editor) {
  openDialog(editor);
}

/**
 * Once the editor exists: nothing to set up until the button is pressed. The
 * returned function takes the dialog, the style and the listeners away.
 * @param {import('../../core/editor.js').Editor} editor
 * @returns {() => void}
 */
export function setup(editor) {
  void editor;
  return () => {
    closeDialog();
    removeStyle();
  };
}

registry.register({
  id: 'ai-picture',
  label: 'Make with ChatGPT',
  icon: '✨',
  group: 'add',
  order: 44,
  oneShot: true,
  activate,
});
