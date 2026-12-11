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
import { DEFAULT_CHOICE, nextCamera } from './continuity/words.js';
import { artLookFrom, continueBox, lastScene } from './continuity/scenes.js';
import { notePending } from './continuity/pending.js';
import { setArtLookCommand } from './continuity/commands.js';
import { clipboardMode, copyPicture, copyPictureAndWords } from './continuity/clipboard.js';
import { referencePicture } from './continuity/reference.js';
import { renderContinueBox } from './continuity/box.js';
import { pendingFor, requestOptions } from './continuity/flow.js';
import { addToHistory, clearHistory, readHistory, removeFromHistory } from './history.js';
import { DEFAULT_FORM, startForm } from './charDefaults.js';
import { buildStartRow } from './charStart.js';
import { POSE_EVENT } from './poseRequest.js';
import { chatUrlFor, forgetChat, hasChat, keepChat } from './chat/link.js';
import { renderChatCard, SAVED_CHAT_TIP } from './chat/card.js';
import { panelForPaste, rememberPanel, rememberedPanel } from '../images/paste.js';
import { MAX_PROMPT_FIELD, POSES, STYLES } from '../mychars/prompt.js';
import { makeStickerFromPicture } from '../stickers/makeSticker.js';
import { forgetLastDrop, placePictureSticker } from '../stickers/pictureSticker.js';
import { saveToCast } from '../mychars/cast.js';
import { CastStore } from '../../core/castStore.js';
import { MAX_NAME } from '../mychars/poses.js';

/** The three lines every request shows, so the child knows the rules. */
const TIPS = [
  'Use made-up characters, not real people.',
  'Never put your real name, school or address in the words.',
  'Ask a grown-up to sign in to ChatGPT first.',
];

/** The emoji a past request shows, one per mode. */
const MODE_EMOJI = { scene: '🏞️', panel: '🎬', character: '🧑', object: '📦', sticker: '⭐' };

/**
 * The ⭐ sticker step, as the child's three moves: copy the words, make the
 * picture in ChatGPT, bring it back in here. The numbers are said in the words
 * as well as drawn by the list, so a screen reader reads "1 Copy the words…"
 * the same way the child counts them on the screen.
 */
const STICKER_STEPS = Object.freeze([
  Object.freeze({ step: 1, words: '1 Copy the words and open ChatGPT' }),
  Object.freeze({ step: 2, words: '2 Make it in ChatGPT' }),
  Object.freeze({ step: 3, words: '3 ⭐ Bring in my sticker' }),
]);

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

/**
 * The dialog's whole stylesheet, as text. `setup` puts it in the page once and
 * takes it out again when the last copy of the dialog closes. Exported so a
 * test can inject the same rules the app uses and ask the browser what it
 * computes: an author `display` outranks the browser's own `[hidden]` rule,
 * which is what the explicit `[hidden]` rules below are for.
 */
export const DIALOG_CSS = `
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
/* The ⭐ sticker step's own 1-2-3: the step the dialog is on is bold, so the
   child sees which of the three they are being asked for. No colour of its
   own: it is the dialog's own text, only heavier. The numbers are in the words
   ("1 Copy the words…"), so the list draws no numbers of its own. */
.aipic-sticker-steps { list-style: none; padding-left: 0; }
.aipic-sticker-steps li[aria-current='step'] { font-weight: bold; }
/* The long guiding words of ./request.js, shown when "Show the words" is
   pressed. They stay in the dialog either way: they are its own words. */
.aipic-sticker-words { padding-left: 1.4rem; }
/* The sticker step says less in the box and more in its three steps: the words
   are copied whole, so two lines of them are enough to see, and the three
   safety lines stay on the screen. */
.aipic-words.aipic-words-short { min-height: 4.5rem; }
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
/* The "Continue from the last scene" block: layout only. It borrows the
   dialog's own text and its one small grey, and adds no colour, border or
   shadow of its own. */
.aipic-continue { display: flex; flex-direction: column; gap: .35rem; }
.aipic-continue-thumb { width: 96px; height: auto; display: block; }
/* A rule of this file's own would outrank the browser's [hidden], so an
   unticked box needs these two to actually go away (review FY2 1). */
.aipic-continue-thumb[hidden] { display: none; }
.aipic-continue-choice { display: flex; flex-direction: column; gap: .2rem; }
.aipic-continue-choice[hidden] { display: none; }
.aipic-continue-steps { margin: 0; padding-left: 1.4rem; font-size: 18px; }
.aipic-continue-why, .aipic-continue-msg { margin: 0; font-size: 15px; color: #555; }
`;

function injectStyle() {
  if (styleEl) return;
  styleEl = document.createElement('style');
  styleEl.textContent = DIALOG_CSS;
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
 * The address is the comic's own chat (./chat/link.js), asked for again as the
 * press starts, so a chat kept or forgotten since the button was drawn is
 * honoured before the browser leaves (plan risk: pop-up blockers).
 * @param {string} label
 * @param {() => string} urlOf the address right now
 * @param {(event: MouseEvent) => void} onClick
 * @returns {HTMLAnchorElement}
 */
function chatGptLink(label, urlOf, onClick) {
  const a = /** @type {HTMLAnchorElement} */ (el('a', 'aipic-btn', label));
  a.href = urlOf();
  a.target = '_blank';
  a.rel = 'noopener noreferrer';
  a.addEventListener('click', (event) => {
    a.href = urlOf();
    onClick(event);
  });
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
 * A picker that offers the empty "Choose…" state first (F2): a child can take
 * back a pose or a style, and the words then leave it out. The empty choice is
 * in the list for both pickers but it is not the opening value: with no ⭐ start
 * and no last request the form opens on main's pick (charDefaults.DEFAULT_FORM).
 * @param {string[]} options
 * @param {string} value the chosen value, '' for nothing
 * @param {(value: string) => void} onChange
 * @returns {HTMLSelectElement}
 */
function chooseInput(options, value, onChange) {
  const select = /** @type {HTMLSelectElement} */ (el('select', 'aipic-select'));
  const none = /** @type {HTMLOptionElement} */ (el('option', '', 'Choose…'));
  none.value = '';
  select.append(none);
  for (const option of options) {
    const o = /** @type {HTMLOptionElement} */ (el('option', '', option));
    o.value = option;
    select.append(o);
  }
  select.value = value;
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
 * copies after all, the tab is opened by hand — at the same address the link
 * carries (the comic's own chat, or ChatGPT's home page).
 * @param {MouseEvent} event
 * @param {string} text
 * @param {HTMLTextAreaElement} box
 * @param {string} chatUrl the address the tab must open, decided at the press
 * @param {() => void} onCopied
 * @param {() => void} onFailed
 */
function copyFirst(event, text, box, chatUrl, onCopied, onFailed) {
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
      const tab = window.open(chatUrl, '_blank');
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

/**
 * Put a made sticker on the page as a sticker of the child's own — one picture
 * with a white edge, `{ type: 'sticker', assetHash }`, longest side 200 page
 * units in the middle of the panel the child is working in. The picture, its
 * asset entry and the object go in as one undo step (./pictureSticker.js), so
 * one Ctrl+Z takes the sticker away whole.
 *
 * The returned object's `assetHash` is what "🌟 Keep as my sticker" hands to My
 * cast: the bytes are already in the comic by then.
 * @param {import('../../core/editor.js').Editor} editor
 * @param {{ blob: Blob, width: number, height: number }} made from makeStickerFromPicture
 * @returns {Promise<object | null>} the new object, or null when the comic or
 *   page changed while the picture was being saved
 */
export async function placeSticker(editor, made) {
  return placePictureSticker(editor, { blob: made.blob, width: made.width, height: made.height });
}

/** The My cast store, opened once per page by this dialog. */
let castOpening = null;

/**
 * My cast, opened beside the pictures it names. A refused open is not
 * remembered, so the next press may work.
 * @param {import('../../core/editor.js').Editor} editor
 * @returns {Promise<CastStore>}
 */
function castStoreFor(editor) {
  if (!castOpening) {
    castOpening = CastStore.open(undefined, { assets: editor ? editor.assets : null })
      .catch((error) => {
        castOpening = null;
        throw error;
      });
  }
  return castOpening;
}

// ---------------------------------------------------------------- dialog ---

/** The one open dialog, or null. */
let current = null;

/**
 * The comics in which a request has already been copied, by comic id. The ✨
 * dialog offers to keep the chat the NEXT time it opens for such a comic: by
 * then ChatGPT has given the new chat its own address, and the saved link is
 * worth pasting. Kept in memory only, so the comic file is untouched; the
 * per-comic request history in storage is the durable half of the same fact,
 * and askAboutChat() reads both, so a reload or a closed tab still asks.
 * @type {Set<string>}
 */
const copiedComics = new Set();

/**
 * Note that a request was copied in this comic, so the next opening of the
 * dialog can offer to keep the ChatGPT chat that copy opened.
 * @param {{ id?: string } | null | undefined} comic
 */
function noteCopied(comic) {
  if (comic && typeof comic.id === 'string' && comic.id) copiedComics.add(comic.id);
}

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
 * @param {{ mode?: string, pose?: string }} [opening] open straight on a request
 *   (the Turn pad's "➕ Add a pose" asks for a character with that pose)
 */
function openDialog(editor, opening) {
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
    /**
     * '' is the empty "Choose…" state: nothing is asked for. A character form
     * opens with main's pick (POSES[0] / STYLES[0]) unless a ⭐ start or the
     * last request fills all five (F2, S1).
     */
    pose: POSES[0],
    style: STYLES[0],
    kind: 'other',
    /** the sticker the app just made: { blob, width, height, url } or null */
    sticker: null,
    /** where the sticker was put: { hash, width, height } or null */
    placed: null,
    /** what My cast said when the sticker was kept, or '' */
    kept: '',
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
    /** true once the child picks a camera, so the suggestion stops moving it */
    cameraTouched: false,
    /**
     * The scene this request follows, and the child's answers about it
     * ({ last, ticked, choice, reason, pictureCopied, message }) or null.
     * @type {null | { last: object | null, ticked: boolean,
     *   choice: 'moment'|'newTime'|'newPlace', reason: string | null,
     *   pictureCopied: boolean, message: string | null }}
     */
    cont: null,
    /** 'one' | 'two', the clipboard flow the browser can do */
    clipMode: 'two',
    copied: false,
    /** the sticker step's long words, shown behind "Show the words" */
    wordsOpen: false,
    message: '',
    confirmingClear: false,
    /** the comic's own chat: asked at most once per opening (plan a) */
    chatAsked: false,
    /** the id of the comic this opening asked about: a different comic asks afresh */
    chatComicId: editor.comic ? editor.comic.id : null,
    /** true while the paste card is on the screen */
    chatAsking: false,
    /** the one sentence a wrong paste gets, else null */
    chatMessage: null,
    /** what the child has typed into the paste box */
    chatDraft: '',
  };

  /** The 1.5 s wait before the closed dialog gets out of the way (0: none). */
  let autoCloseTimer = 0;

  /**
   * The "Who is it?" box of the form on the screen, so a fill (⭐ start, a
   * recent chip, Start blank) can select its words (F2: typing replaces them).
   * @type {HTMLInputElement | null}
   */
  let whoInput = null;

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
  forgetLastDrop(editor);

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

  // ---- the comic's own chat (one chat per comic) ----

  /**
   * The address every ChatGPT button goes to: the comic's own chat when it has
   * one, else ChatGPT's home page. ./chat/link.js decides, never this file.
   * @returns {string}
   */
  function urlOf() {
    return chatUrlFor(editor.comic);
  }

  /**
   * Has a request ever been copied in this comic? The in-memory Set knows this
   * tab's copies; the comic's own request history knows every earlier one, so a
   * child who copies at the end of the day and closes the tab is still asked
   * when the comic comes back. A history that cannot be read says no.
   * @returns {boolean}
   */
  function copiedBefore() {
    const comic = editor.comic;
    if (!comic || typeof comic.id !== 'string' || !comic.id) return false;
    if (copiedComics.has(comic.id)) return true;
    try {
      return readHistory(storage, comic.id).length > 0;
    } catch (error) {
      console.warn('Could not read the past requests of this comic:', error);
      return false;
    }
  }

  /**
   * The dialog offers to keep the comic's chat the next time it opens, in a
   * comic whose request was copied earlier and which still has no chat of its
   * own: the copy's tab is a brand-new chat then, and only after the child has
   * sent the first message does ChatGPT give it an address to paste. Asked at
   * most once per opening, and nothing at all while the comic has its chat
   * (decision 3, lead's timing).
   * @returns {boolean} true when the asking card is now on the screen
   */
  function askAboutChat() {
    const comic = editor.comic;
    if (!comic || hasChat(comic) || state.chatAsked) return false;
    if (!copiedBefore()) return false;
    state.chatAsked = true;
    state.chatComicId = comic.id;
    state.chatAsking = true;
    state.chatMessage = null;
    return true;
  }

  /**
   * The one chat card of the dialog, at its top: the paste card while it is
   * being asked, else the saved line once the comic has its own chat, else
   * nothing. The dialog keeps the answers, the card keeps the words.
   * @returns {HTMLElement | null}
   */
  function chatCard() {
    const saved = hasChat(editor.comic);
    if (!saved && !state.chatAsking) return null;
    return renderChatCard({
      saved,
      asking: !saved,
      message: state.chatMessage,
      draft: state.chatDraft,
    }, {
      onKeep(text) {
        const result = keepChat(editor, text);
        if (result.ok) {
          state.chatAsking = false;
          state.chatMessage = null;
          state.chatDraft = '';
        } else {
          // One clear sentence; the box keeps what the child pasted, so a
          // small slip is one character away from being right.
          state.chatMessage = result.message;
          state.chatDraft = String(text || '');
        }
        render();
      },
      onNotNow() {
        state.chatAsking = false;
        render();
      },
      onNewChat() {
        // Forgetting is one undoable step, and the next copy asks again only
        // after the next opening (chatAsked is left as it was). A refused
        // command (a full comic) shows its sentence on the saved card.
        const result = forgetChat(editor);
        if (result && result.message) state.chatMessage = result.message;
        else if (result && result.ok) state.chatMessage = null;
        render();
      },
      onDraft(text) {
        state.chatDraft = String(text || '');
      },
    });
  }

  // ---- continuing from the last scene (plan C7) ----

  /** Said after the picture step worked, per flow. */
  const PICTURE_COPIED_TWO = 'The picture is copied ✔ Now copy the words below.';
  const PICTURE_COPIED_ONE = 'The picture and the words are copied ✔';

  /** The thumbnail's picture: one object URL per opening, let go on close. */
  const thumb = { hash: null, url: null };
  offs.push(() => {
    if (thumb.url) URL.revokeObjectURL(thumb.url);
    thumb.url = null;
    thumb.hash = null;
  });

  /** The last scene, or null: a comic being written has no scene yet. */
  function safeLastScene() {
    try {
      return lastScene(editor.comic);
    } catch (error) {
      console.warn('Could not read the last scene of this comic:', error);
      return null;
    }
  }

  /**
   * The child's answers about the last scene, as ./continuity/flow.js wants them.
   * @returns {{ ticked: boolean, choice: 'moment'|'newTime'|'newPlace', pictureCopied: boolean }}
   */
  function continueState() {
    const cont = state.cont;
    return {
      ticked: Boolean(cont && cont.ticked),
      choice: cont ? cont.choice : DEFAULT_CHOICE,
      pictureCopied: Boolean(cont && cont.pictureCopied),
    };
  }

  /**
   * The last scene's picture, shrunk, as a promise made inside the click: the
   * browser keeps the child's gesture while the shrinking finishes.
   * @param {string} hash
   * @returns {Promise<Blob>} image/png
   */
  function picturePromise(hash) {
    const store = editor.assets;
    if (!store || typeof store.get !== 'function') return Promise.reject(new Error('That picture could not be read.'));
    return store.get(hash).then((blob) => {
      if (!blob) throw new Error('That picture could not be read.');
      return referencePicture(blob);
    });
  }

  /**
   * The first picture character of My cast, with its first pose: the hero
   * whose picture a whole panel offers to copy (idea 2).
   * @returns {{ name: string, hash: string } | null}
   */
  function heroPicture() {
    const characters = Array.isArray(editor.comic.characters) ? editor.comic.characters : [];
    for (const character of characters) {
      if (!character || character.style !== 'picture') continue;
      const pose = Array.isArray(character.poses) ? character.poses[0] : null;
      if (!pose || typeof pose.hash !== 'string' || !pose.hash) continue;
      return { name: character.name || 'my hero', hash: pose.hash };
    }
    return null;
  }

  /**
   * Read the last scene for the request being written, and start the box the
   * way ./continuity/scenes.js says: ticked, unless the last scene is a photo.
   */
  function startContinue() {
    state.cont = null;
    state.clipMode = 'two';
    const last = safeLastScene();
    let start;
    try {
      start = continueBox(last);
    } catch (error) {
      // The words are what the child came for: a scene they cannot read is no
      // reason to lose the dialog.
      console.warn('Could not work out what this request continues from:', error);
      return;
    }
    state.cont = {
      last: start.show ? last : null,
      ticked: start.ticked === true,
      choice: DEFAULT_CHOICE,
      reason: start.reason || null,
      pictureCopied: false,
      message: null,
    };
    if (!state.cont.last) return;
    try {
      state.clipMode = clipboardMode();
    } catch (error) {
      console.warn('Could not ask what this browser can copy:', error);
    }
    // A different shot from the last one, until the child picks their own.
    const camera = state.cont.last.scene && state.cont.last.scene.camera;
    if (!state.cameraTouched && typeof camera === 'string' && camera) {
      try {
        state.camera = nextCamera(camera);
      } catch (error) {
        console.warn('Could not suggest the next camera:', error);
      }
    }
    void loadThumb(state.cont.last.hash);
  }

  /**
   * Show the last scene's picture in the box. The URL is made once and the
   * picture is put into the box already on the screen, so a child who has
   * started typing does not lose what they typed.
   * @param {string} hash
   */
  async function loadThumb(hash) {
    if (thumb.hash === hash && thumb.url) return;
    const store = editor.assets;
    if (!store || typeof store.get !== 'function') return;
    try {
      const blob = await store.get(hash);
      if (!blob || !current || current.dialog !== dialog) return;
      if (thumb.url) URL.revokeObjectURL(thumb.url);
      thumb.hash = hash;
      thumb.url = URL.createObjectURL(blob);
      const img = body.querySelector('img.aipic-continue-thumb');
      if (img && state.cont && state.cont.last && state.cont.last.hash === hash) {
        img.src = thumb.url;
        return;
      }
      // The box is on the screen without the picture yet: draw the step again,
      // unless the child is already typing in it.
      const active = document.activeElement;
      const typing = active && (active.tagName === 'INPUT' || active.tagName === 'TEXTAREA');
      if (!typing && state.cont && state.cont.last && state.cont.last.hash === hash) render();
    } catch (error) {
      console.warn('Could not show the last scene:', error);
    }
  }

  /**
   * The "Continue from the last scene" block, or nothing when there is
   * nothing to continue from (decision 6).
   * @returns {HTMLElement | null}
   */
  function continueBlock() {
    const cont = state.cont;
    if (!cont || !cont.last) return null;
    const hero = state.mode === 'panel' ? heroPicture() : null;
    /** Say how the copy went, on the box's own line. */
    const copied = (result) => {
      if (!current || current.dialog !== dialog) return;
      state.cont.pictureCopied = result.ok === true;
      state.cont.message = result.ok === true
        ? (state.clipMode === 'one' ? PICTURE_COPIED_ONE : PICTURE_COPIED_TWO)
        : result.reason;
      render();
    };
    return renderContinueBox({
      ticked: cont.ticked,
      choice: cont.choice,
      reason: cont.reason,
      thumbUrl: thumb.url,
      mode: state.clipMode,
      heroName: hero ? hero.name : null,
      message: cont.message,
      // With a chat saved the comic's own chat opens by itself, so the box's
      // "stay in the same chat" tip changes (continuity/box.js, plan a).
      tip: hasChat(editor.comic) ? SAVED_CHAT_TIP : null,
    }, {
      onTick(ticked) {
        state.cont.ticked = ticked === true;
        if (!state.cont.ticked) state.cont.message = null;
        render();
      },
      onChoice(choice) {
        state.cont.choice = choice;
        render();
      },
      onCopyPicture() {
        copyPicture(picturePromise(state.cont.last.hash), navigator.clipboard).then(copied);
      },
      onCopyBoth() {
        // The words that go with the picture are the ones on the screen now:
        // the box is redrawn afterwards, and that must not change what was
        // copied or what the next background is told (review FY2 5).
        const text = wordsBox.value;
        copyPictureAndWords(picturePromise(state.cont.last.hash), text, navigator.clipboard).then((result) => {
          copied(result);
          if (result.ok !== true) return;
          notePendingNow(text);
          saveArtLook();
        });
      },
      onCopyHero() {
        copyHeroPicture();
      },
    });
  }

  /**
   * Copy the hero's picture for a whole panel. It is the comic's character,
   * never the last scene, so `pictureCopied` is left alone and the words keep
   * saying that no picture came through: the clipboard holds the hero, not the
   * background just made (review FY2 2).
   */
  function copyHeroPicture() {
    const picture = heroPicture();
    if (!picture) return;
    copyPicture(picturePromise(picture.hash), navigator.clipboard).then((result) => {
      if (!current || current.dialog !== dialog) return;
      contMessage(result.ok === true ? `${picture.name}'s picture is copied ✔` : result.reason);
      render();
    });
  }

  /**
   * One line on the continue block, making the block's state if this dialog
   * opening never had one (the words can still be asked for).
   * @param {string | null} text
   */
  function contMessage(text) {
    if (!state.cont) {
      state.cont = {
        last: null, ticked: false, choice: DEFAULT_CHOICE, reason: null, pictureCopied: false, message: null,
      };
    }
    state.cont.message = text;
  }

  /**
   * The hero's picture on its own, for a whole panel with nothing to continue
   * from: the first request needs the character just as much (review FY2 3).
   * @returns {HTMLElement | null}
   */
  function heroBlock() {
    if (state.mode !== 'panel') return null;
    const picture = heroPicture();
    if (!picture) return null;
    const wrap = el('div', 'aipic-continue');
    const copy = button(`📋 Copy ${picture.name}'s picture`, () => copyHeroPicture());
    wrap.append(copy);
    const message = state.cont ? state.cont.message : null;
    if (message) wrap.append(el('p', 'aipic-continue-msg', message));
    return wrap;
  }

  /**
   * Remember the words just copied, so the next background in this comic
   * knows it was made as a continuation (./continuity/pending.js).
   * @param {string} text
   */
  function notePendingNow(text) {
    try {
      notePending(pendingFor({
        comicId: editor.comic.id,
        words: text,
        mode: state.mode,
        camera: state.camera,
        now: Date.now(),
      }, continueState(), state.cont ? state.cont.last : null));
    } catch (error) {
      console.warn('Could not remember the request for the next background:', error);
    }
  }

  /**
   * Save the comic's look the first time a scene or panel is asked for, so
   * even "New place" keeps it (idea 1). One undoable step, like any other.
   */
  function saveArtLook() {
    const comic = editor.comic;
    if (comic.artLook !== undefined && comic.artLook !== null) return;
    let look = null;
    try {
      look = artLookFrom({ style: styleOf(comic, editor.currentPage), light: state.light || undefined });
    } catch (error) {
      console.warn('Could not work out the comic look:', error);
    }
    if (!look) return;
    try {
      const command = setArtLookCommand(comic, look);
      if (editor.stack && typeof editor.stack.execute === 'function') editor.stack.execute(command);
      else command.do();
    } catch (error) {
      console.warn('Could not remember the comic look:', error);
    }
  }

  /** The three choices a saved request may carry. */
  const SAVED_CHOICES = ['moment', 'newTime', 'newPlace'];

  /**
   * A saved scene or panel request copied again is what the next background in
   * this comic follows on from, so it takes the pending slot — with the entry's
   * own words and mode, not the dialog's current ones, which the child may be
   * looking at a different step of (review FY2 4). A saved request is not a
   * continuation unless the entry itself says it was.
   * @param {{ text: string, mode: string, continued?: unknown, choice?: unknown }} entry
   */
  function notePendingSaved(entry) {
    const continued = entry.continued === true;
    try {
      notePending({
        comicId: editor.comic.id,
        words: entry.text,
        mode: entry.mode === 'panel' ? 'panel' : 'scene',
        choice: continued && SAVED_CHOICES.includes(entry.choice) ? entry.choice : null,
        continued,
        camera: null,
        at: Date.now(),
      });
    } catch (error) {
      console.warn('Could not remember the saved request for the next background:', error);
    }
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
    // The last scene and the comic's look travel with a scene or a panel
    // request: what makes the new picture follow on from the old one.
    const extra = state.mode === 'scene' || state.mode === 'panel'
      ? requestOptions(state.mode, continueState(), state.cont ? state.cont.last : null, comic.artLook)
      : { continuity: null, artLook: null };
    return buildRequest({ mode: state.mode, what: state.what, shape, style, story, characters, ...look, ...extra });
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
      // What this request follows on from, read again every time: a background
      // pasted while the dialog was last open counts now.
      startContinue();
    } else {
      state.cont = null;
      // A character form opens with the child's own start (F2): the last
      // character request of this comic, else the ⭐ start, else main's opening.
      if (mode === 'character') openWithStart();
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
        // The child has chosen a shot: the suggestion stops moving it (idea 3).
        if (field === 'camera') state.cameraTouched = true;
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

  /** The comic's id: what the saved character details are kept under, never a field of the comic. */
  function comicId() {
    return editor.comic && typeof editor.comic.id === 'string' ? editor.comic.id : '';
  }

  /** Put a whole character form into the open request (who, clothes, colours, pose, style). */
  function fillForm(form) {
    const values = form && typeof form === 'object' ? form : DEFAULT_FORM;
    for (const key of ['who', 'clothes', 'colours', 'pose', 'style']) {
      state[key] = typeof values[key] === 'string' ? values[key] : '';
    }
  }

  /**
   * What a NEW character request opens with (F2, S1): the newest character
   * request of this comic, else the ⭐ start, else main's opening — nothing
   * typed, the first pose and the first style picked (standing, cartoon). A
   * browser that will not let the app read them opens the form the same way,
   * never with a half-filled form.
   */
  function openWithStart() {
    let form = null;
    try {
      form = startForm(storage, comicId());
    } catch (error) {
      console.warn('Could not read the saved character details:', error);
    }
    fillForm(form);
  }

  /**
   * Select the "Who is it?" words, so typing replaces them (F2: after any fill).
   * The form is drawn again first, so this is the box on the screen.
   */
  function selectWho() {
    if (!whoInput) return;
    whoInput.focus();
    if (typeof whoInput.select === 'function') whoInput.select();
  }

  /**
   * The row above the character form (F2): ⭐ Keep as my start, Use ⭐ start, the
   * newest characters, Start blank and Forget, drawn by ./charStart.js. A dialog
   * that cannot offer the row still opens the fields, so a child can always
   * make a character.
   * @returns {HTMLElement | null}
   */
  function startRowEl() {
    try {
      const row = buildStartRow({
        doc: document,
        storage,
        comicId: comicId(),
        getForm: () => ({
          who: state.who,
          clothes: state.clothes,
          colours: state.colours,
          pose: state.pose,
          style: state.style,
        }),
        setForm: (form) => {
          fillForm(form);
          render();
        },
        onFilled: () => selectWho(),
      });
      return row && row.element ? row.element : null;
    } catch (error) {
      console.warn('Could not offer the saved character details:', error);
      return null;
    }
  }

  function characterFields() {
    const out = [];
    const start = startRowEl();
    if (start) out.push(start);
    out.push(el('p', 'aipic-question', '🧑 A character'));
    const who = textInput(state.who, MAX_PROMPT_FIELD, 'a made-up hero, animal or robot', (value) => {
      state.who = value;
      refreshWords();
    });
    whoInput = who;
    out.push(field('Who is it?', who));
    out.push(el('p', 'aipic-tip', "Don't type real names, your school or where you live."));
    out.push(field('Clothes', textInput(state.clothes, MAX_PROMPT_FIELD, 'a blue hoodie', (value) => {
      state.clothes = value;
      refreshWords();
    })));
    out.push(field('Colours', textInput(state.colours, MAX_PROMPT_FIELD, 'green and red', (value) => {
      state.colours = value;
      refreshWords();
    })));
    const pose = chooseInput(POSES, state.pose, (value) => {
      state.pose = value;
      refreshWords();
    });
    out.push(field('Pose', pose));
    const style = chooseInput(STYLES, state.style, (value) => {
      state.style = value;
      refreshWords();
    });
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
   * The ⭐ sticker step, as a child's three moves: copy the words, make the
   * picture in ChatGPT, bring it in here.
   *
   * The three lines are always in the dialog, and the one the child is on is
   * bold (the same words are on the buttons below). The long guiding words of
   * ./request.js are kept in the dialog too — hidden behind "Show the words" —
   * because they are what a grown-up reads when the child is stuck, and the
   * end-to-end checks read them there.
   * @returns {DocumentFragment}
   */
  function stickerSteps() {
    const frag = document.createDocumentFragment();
    // Before the copy the child is on step 1; after it, the only button left
    // for them here is step 3, so that is the step the dialog is on.
    const now = state.copied || state.sticker ? 3 : 1;
    const list = el('ol', 'aipic-steps aipic-sticker-steps');
    list.setAttribute('aria-label', 'How to make a sticker');
    for (const { step, words } of STICKER_STEPS) {
      const item = el('li', '', words);
      item.setAttribute('data-step', String(step));
      if (step === now) item.setAttribute('aria-current', 'step');
      list.append(item);
    }
    const words = el('ol', 'aipic-steps aipic-sticker-words');
    for (const line of STEPS_FOR.sticker) words.append(el('li', '', line));
    words.hidden = !state.wordsOpen;
    const toggle = button(state.wordsOpen ? 'Hide the words' : 'Show the words', () => {
      state.wordsOpen = !state.wordsOpen;
      render();
    });
    toggle.setAttribute('aria-expanded', String(state.wordsOpen));
    frag.append(list, toggle, words);
    return frag;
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
    // A new picture (or none) is a new sticker: nothing is placed or kept yet.
    state.placed = null;
    state.kept = '';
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
   * undo step. The dialog stays for a moment to offer "🌟 Keep as my sticker":
   * the sticker is on the page already, so the child may also be done.
   */
  async function useThisSticker() {
    const made = state.sticker;
    if (!made) return;
    state.stickerProblem = '';
    try {
      const object = await placeSticker(editor, made);
      if (!current || current.dialog !== dialog) return;
      if (!object) { setSticker(null); closeDialog(); return; }
      state.placed = { hash: object.assetHash, width: made.width, height: made.height };
      render();
    } catch (error) {
      if (!current || current.dialog !== dialog) return;
      state.stickerProblem = error && error.message
        ? error.message
        : 'The sticker could not be put on the page. Please try again in a moment.';
      render();
    }
  }

  /**
   * "🌟 Keep as my sticker": the sticker that was just placed is saved in My
   * cast as a sticker of its own, named after the words the child asked for —
   * so it is in the library's 🌟 tab next time, in every comic.
   *
   * The words are cut to the name limit here, and My cast cleans them again.
   * When 50 stickers are already kept, My cast's own words are what the child
   * reads: nothing was saved.
   */
  async function keepThisSticker() {
    const placed = state.placed;
    if (!placed) return;
    state.kept = '';
    try {
      const store = await castStoreFor(editor);
      const name = String(state.what || '').trim().slice(0, MAX_NAME);
      await saveToCast(editor, store, { kind: 'sticker', id: placed.hash, name });
      if (!current || current.dialog !== dialog) return;
      state.kept = 'Kept in 🌟 My stickers.';
    } catch (error) {
      if (!current || current.dialog !== dialog) return;
      state.kept = error && error.message
        ? error.message
        : 'That sticker could not be kept just now. Please try again in a moment.';
    }
    render();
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
    if (state.placed) {
      // The sticker is on the page: offer to keep it in My cast, or be done.
      wrap.append(el('p', 'aipic-question', 'Your sticker is on the page.'), img);
      if (state.kept) {
        wrap.append(el('p', 'aipic-message', state.kept));
      } else {
        const keep = el('div', 'aipic-sticker-choose');
        keep.append(button('🌟 Keep as my sticker', () => { void keepThisSticker(); }));
        wrap.append(keep);
      }
      const done = button('✅ Done, back to my comic', () => closeDialog());
      done.classList.add('aipic-done');
      wrap.append(done);
      frag.append(wrap);
      return frag;
    }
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
    copyFirst(event, text, box, urlOf(), () => {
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
        // The words just copied are what the next background here follows on
        // from, and the comic keeps its look from the first one onwards.
        notePendingNow(text);
        saveArtLook();
      }
      state.copied = true;
      state.message = '';
      // The chat this copy opened gets its link only after the first message,
      // so the dialog offers to keep it the NEXT time it opens (no card now,
      // and the dialog steps aside below exactly as it always did).
      noteCopied(editor.comic);
      if (mode === 'sticker') {
        // The sticker step does not step out of the way: it stays with its
        // next move highlighted, because the child comes back to this very
        // dialog with the picture. The whole step is drawn again so the 1-2-3
        // and the highlighted button move on together.
        render();
        return;
      }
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
      // The sticker step's long words are in the body, behind "Show the
      // words": here the child gets the one line that says what is next.
      if (state.mode === 'sticker') {
        status.append(el('p', 'aipic-tip', 'Copied ✔ Paste it in ChatGPT. Then save the picture and press ⭐ Bring in my sticker.'));
      } else {
        const list = el('ol', 'aipic-steps');
        for (const line of STEPS_FOR[state.mode] || []) list.append(el('li', '', line));
        status.append(list);
      }
      const done = button('✅ Done, back to my comic', () => closeDialog());
      // One primary button per screen: on the sticker step it is the one that
      // carries the next move, so Done is drawn plainly here.
      if (state.mode !== 'sticker') done.classList.add('aipic-done');
      status.append(done);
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

    // The sticker step says what to do in three moves before it says anything
    // else: the wall of grown-up text is one press away, behind "Show the
    // words" (./request.js keeps the words themselves).
    if (state.mode === 'sticker') frag.append(stickerSteps());

    // The box that carries the last scene on into this one, above the words
    // it adds to (decision 2). Nothing to continue from: no box at all — but a
    // whole panel still offers the hero's picture on its own (review FY2 3).
    const cont = continueBlock();
    if (cont) frag.append(cont);
    else {
      const hero = heroBlock();
      if (hero) frag.append(hero);
    }

    frag.append(el('p', 'aipic-question', 'The words to give ChatGPT:'), wordsBox);
    // The sticker step's words are one press away from being copied whole, so
    // the box is shorter here and the three safety lines stay on the screen.
    wordsBox.classList.toggle('aipic-words-short', state.mode === 'sticker');
    refreshWords();
    if (state.mode === 'sticker') frag.append(stickerPreview());

    const actions = el('div', 'aipic-actions');
    const status = el('div', 'aipic-status');
    status.setAttribute('role', 'status');
    const copy = chatGptLink('📋 Copy and open ChatGPT', urlOf, (event) => {
      const text = wordsBox.value;
      copyRequest(event, wordsBox, text, state.mode, historyWhat(), status);
    });
    // The next move is the highlighted one: copy first, and after it the only
    // button the sticker step still wants is "Bring in my sticker". The look
    // is the dialog's own primary button (no new colour).
    if (state.mode === 'sticker' && !state.copied) copy.classList.add('aipic-done');
    actions.append(copy);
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
      const bring = button('⭐ Bring in my sticker', () => picker.click());
      if (state.copied) {
        bring.classList.add('aipic-done');
        bring.setAttribute('aria-current', 'step');
      }
      actions.append(picker, bring);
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
   * A character request also brings its picker answers back, a pose or
   * style left on "Choose…" included; only an entry with no pose or style at
   * all opens with main's pick (standing, cartoon), the way main opened it.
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
      // A saved '' is "Choose…" picked on purpose: keep it. Only a missing key
      // (an entry from before the pickers were saved) falls back to main's pick.
      state.pose = 'pose' in saved ? (POSES.includes(pick('pose')) ? pick('pose') : '') : DEFAULT_FORM.pose;
      state.style = 'style' in saved ? (STYLES.includes(pick('style')) ? pick('style') : '') : DEFAULT_FORM.style;
    } else {
      state.what = entry.what || '';
    }
    render();
  }

  /**
   * Copy a saved request again, with its own status line so a failure to
   * copy shows here too (review fix 5).
   * @param {MouseEvent} event
   * @param {{ mode: string, text: string, continued?: boolean, choice?: string }} entry
   * @param {HTMLElement} status
   */
  function copySaved(event, entry, status) {
    const text = entry.text || '';
    copyFirst(event, text, savedBox, urlOf(), () => {
      status.textContent = '';
      status.append(el('p', 'aipic-tip', 'Copied ✔ Paste the words in ChatGPT.'));
      // A saved background or panel request copied again is what the next
      // background follows on from, even though the dialog is on the history
      // step and its own choices are not the ones copied (review FY2 4).
      if (entry.mode === 'scene' || entry.mode === 'panel') {
        notePendingSaved(entry);
        saveArtLook();
      }
      // The next opening of the dialog offers to keep this chat, when the
      // comic has none yet: the chat has its link by then.
      noteCopied(editor.comic);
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
    li.append(chatGptLink('📋 Copy again', urlOf, (event) => {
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
   * The chat card brings its own row of buttons, which travels with the card
   * (a paste box in the body and its buttons in the footer would be two
   * halves of one question), so a row inside the card stays where it is.
   * @param {DocumentFragment} frag
   */
  function pinActions(frag) {
    const statuses = [...frag.querySelectorAll('.aipic-status')];
    const rows = [...frag.querySelectorAll('.aipic-actions')]
      .filter((node) => !(node.closest && node.closest('[data-chat]')));
    for (const node of statuses) foot.append(node);
    for (const node of rows) foot.append(node);
  }

  function render() {
    // A new screen is a new decision: a pending auto-close must not take it away.
    clearTimeout(autoCloseTimer);
    autoCloseTimer = 0;
    // The old body's boxes go with the old body: a fill must select the new one.
    whoInput = null;
    body.textContent = '';
    foot.textContent = '';
    const frag = document.createDocumentFragment();
    if (state.step === 'history') frag.append(historyStep());
    else if (state.step === 'request') frag.append(requestStep());
    else frag.append(pickStep());
    // The comic's own chat. The saved line is not a question, so it sits at the
    // top of whichever step is open. The ask waits until the child is writing a
    // request: on the first screen the four "what do you want to make?" cards
    // are the question (plan a: request and history steps), so there the card
    // goes below them instead of pushing them down — it stays on the screen
    // because the paste box is part of the ask and chat-integration.spec.js
    // reaches it from this step.
    const chat = chatCard();
    if (chat) {
      if (chat.dataset.chat === 'asking' && state.step === 'pick') frag.append(chat);
      else frag.insertBefore(chat, frag.firstChild);
    }
    pinActions(frag);
    body.append(frag);
    foot.hidden = foot.childElementCount === 0;
    updateScrollHint();
  }

  /** A new comic or a new page while the dialog is open: start again. */
  function onChanged() {
    // "Not now" answers this comic for this opening: only a different comic
    // asks again (a page change or an undo must not bring the card back).
    const id = editor.comic ? editor.comic.id : null;
    const otherComic = id !== state.chatComicId;
    if (otherComic) {
      state.chatComicId = id;
      state.chatAsked = false;
      state.chatAsking = false;
      state.chatMessage = null;
      state.chatDraft = '';
      askAboutChat();
    }
    if (state.step === 'pick') {
      if (otherComic) render();
      return;
    }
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
  // The Turn pad's "➕ Add a pose" (objects/turns.js asks through
  // ./poseRequest.js): the character form opens at once, with that pose, so the
  // child never has to find "A character" and pick the pose again.
  if (opening && opening.mode === 'character') {
    state.mode = 'character';
    state.step = 'request';
    state.cont = null;
    openWithStart();
    if (typeof opening.pose === 'string' && opening.pose) state.pose = opening.pose;
  }
  // A comic whose request was copied earlier, reopened with no chat of its
  // own yet: ask now, while the dialog opens, at the top of it.
  askAboutChat();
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
 * Once the editor exists: the one listener the dialog needs before it is open
 * is the Turn pad's "➕ Add a pose". The returned function takes the dialog, the
 * style and the listener away.
 * @param {import('../../core/editor.js').Editor} editor
 * @returns {() => void}
 */
export function setup(editor) {
  /**
   * The Turn pad asked for a pose (./poseRequest.js): open the dialog in "A
   * character" mode with that pose already picked.
   * @param {Event} event
   */
  const onPose = (event) => {
    const detail = event && typeof event === 'object' ? event.detail : null;
    const pose = detail && typeof detail.pose === 'string' ? detail.pose : '';
    openDialog(editor, { mode: 'character', pose });
  };
  document.addEventListener(POSE_EVENT, onPose);
  return () => {
    document.removeEventListener(POSE_EVENT, onPose);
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
