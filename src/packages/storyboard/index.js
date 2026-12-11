/**
 * Storyboard tool (plan B2 point 4, item C2, milestone M3).
 *
 * The child types the story beats and the dialogue, and this tool lays out
 * the pages, panels, captions, bubbles and characters. The draft is kept per
 * comic in localStorage, so closing the dialog loses nothing.
 *
 * The maths lives in ./plan.js and the page building in ./build.js; this file
 * is only the <dialog> and its buttons. Every change to the comic goes through
 * editor.stack.execute(), inside one transaction, so undo works.
 */
import { registry } from '../../core/registry.js';
import { LIMITS, createObject, createPage, newId } from '../../format/comic.js';
import { shapeOf } from '../../format/shapes.js';
import { CastStore } from '../../core/castStore.js';
import { addAssetCommand } from '../../core/assetEdits.js';
import { discardIfUnused } from '../../core/castGuard.js';
import { addObject, addPage, putCharacter } from '../../core/edits.js';
import { applyLayout } from '../panels/apply.js';
import { effectivePanels } from '../panels/effective.js';
import { layoutFor } from '../panels/layouts.js';
import { cropToCover } from '../images/cropCover.js';
import { ensureMycharsStyles } from '../mychars/index.js';
import { MAX_NAME, PICTURE_STYLE, cleanLabel } from '../mychars/poses.js';
import { makeStoryboardPages } from './build.js';
import { adventureBoard, kitArt, kitHeroOf, kitHeroes, kitPlaces, readableCastHero } from './kit.js';
import {
  DEFAULT_PANELS_PER_PAGE,
  MAX_BEATS,
  MAX_LINES_PER_BEAT,
  MAX_WHAT,
  PANEL_COUNTS,
  formatLines,
  normaliseBoard,
  newBeat,
  pageCount,
  parseLines,
  spokenLineCount,
  summaryText,
} from './plan.js';

const STYLE_ID = 'storyboard-style';
/** The draft of one comic, so two comics never share a storyboard. */
const DRAFT_PREFIX = 'comic-studio:storyboard:';

/** @type {null | { open: () => void, close: () => void, destroy: () => void }} */
let ui = null;
/** Warn about a full or blocked localStorage only once, not on every keystroke. */
let storageWarned = false;
const STORAGE_WARNING = 'This browser will not keep the storyboard after you close it. Make the pages before you leave. 💾';

const CSS = `
.storyboard-dialog {
  width: min(880px, 94vw);
  max-width: 94vw;
  max-height: 90vh;
  padding: 0;
  border: 4px solid #222222;
  border-radius: 24px;
  background: #fffdf5;
  color: #141414;
  font-family: system-ui, sans-serif;
  font-size: 18px;
  box-shadow: 0 18px 50px rgba(0, 0, 0, 0.35);
}
.storyboard-dialog[open] { display: flex; flex-direction: column; }
.storyboard-dialog::backdrop { background: rgba(20, 20, 30, 0.55); }
.storyboard-head { padding: 18px 24px 4px; }
.storyboard-title { margin: 0; font-size: 28px; line-height: 1.2; }
.storyboard-hint { margin: 6px 0 0; font-size: 18px; color: #444444; }
.storyboard-count {
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
  align-items: center;
  padding: 14px 24px 6px;
}
.storyboard-count-label { font-weight: 700; margin-right: 4px; }
.storyboard-toggle {
  min-width: 68px;
  min-height: 54px;
  font: 700 24px/1 system-ui, sans-serif;
  color: #141414;
  background: #f2f2f2;
  border: 3px solid #222222;
  border-radius: 14px;
  cursor: pointer;
}
.storyboard-toggle[aria-pressed='true'] { background: #ffd23f; color: #1d1d1d; border-width: 4px; }
.storyboard-list {
  flex: 1 1 auto;
  min-height: 120px;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 14px;
  padding: 10px 24px 4px;
  overscroll-behavior: contain;
}
.storyboard-empty { margin: 4px 0; color: #555555; }
.storyboard-warn { margin: 2px 0 0; font-weight: 700; color: #8a4b00; }
.storyboard-warn[hidden] { display: none; }
.storyboard-beat {
  border: 3px solid #9aa7b4;
  border-radius: 18px;
  padding: 10px 12px 12px;
  background: #ffffff;
}
.storyboard-beat-head { display: flex; align-items: center; gap: 8px; }
.storyboard-num {
  display: grid;
  place-items: center;
  width: 40px;
  height: 40px;
  border-radius: 999px;
  background: #e8f1ff;
  font-weight: 800;
  font-size: 20px;
}
.storyboard-beat-head .storyboard-icon-btn:first-of-type { margin-left: auto; }
.storyboard-label { display: block; margin: 10px 0 4px; font-weight: 700; }
.storyboard-field {
  display: block;
  width: 100%;
  box-sizing: border-box;
  min-height: 62px;
  padding: 10px 12px;
  font: 18px/1.4 system-ui, sans-serif;
  color: #141414;
  background: #fbfbff;
  border: 2px solid #333333;
  border-radius: 12px;
  resize: vertical;
}
.storyboard-field:focus { outline: 3px solid #2f6bd8; outline-offset: 1px; }
.storyboard-icon-btn {
  min-width: 50px;
  min-height: 50px;
  font: 20px/1 system-ui, sans-serif;
  background: #f2f2f2;
  border: 2px solid #222222;
  border-radius: 12px;
  cursor: pointer;
}
.storyboard-icon-btn:disabled { opacity: 0.35; cursor: default; }
.storyboard-icon-btn:hover:enabled { background: #e6f0ff; }
.storyboard-add {
  min-height: 54px;
  margin: 4px 24px 8px;
  padding: 0 18px;
  font: 700 18px/1 system-ui, sans-serif;
  color: #141414;
  background: #d9f2dc;
  border: 3px solid #222222;
  border-radius: 14px;
  cursor: pointer;
}
.storyboard-add:disabled { opacity: 0.4; cursor: default; }
.storyboard-msg { min-height: 26px; margin: 0; padding: 0 24px; font-weight: 700; color: #b00020; }
.storyboard-foot {
  display: flex;
  flex-wrap: wrap;
  gap: 12px;
  align-items: center;
  justify-content: flex-end;
  padding: 10px 24px 18px;
  border-top: 3px solid #e4e4e4;
}
.storyboard-summary { margin-right: auto; font-weight: 700; }
.storyboard-primary, .storyboard-secondary {
  min-height: 54px;
  padding: 0 20px;
  font: 700 18px/1 system-ui, sans-serif;
  border: 3px solid #222222;
  border-radius: 14px;
  cursor: pointer;
}
.storyboard-primary { background: #2f8f46; color: #ffffff; }
.storyboard-secondary { background: #f2f2f2; color: #141414; }
`;

function injectStyle() {
  if (document.getElementById(STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent = CSS;
  document.head.append(style);
}

function removeStyle() {
  const style = document.getElementById(STYLE_ID);
  if (style) style.remove();
}

/** @param {string} tag @param {string} className @param {string} [text] */
function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

/** @param {string} text @param {string} label */
function iconButton(text, label) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'storyboard-icon-btn';
  button.textContent = text;
  button.title = label;
  button.setAttribute('aria-label', label);
  return button;
}

/**
 * A free name for a copy of a My cast character: the item's own name when this
 * comic has not taken it, else "Name 2", "Name 3"… and never past MAX_NAME.
 * @param {unknown} name
 * @param {{ name?: string }[]} others  the characters this comic already has
 * @returns {string}
 */
function freeCastName(name, others) {
  const taken = new Set((others || []).map((one) => (one && typeof one.name === 'string' ? one.name : '')));
  const stem = (cleanLabel(typeof name === 'string' ? name : '') || 'Hero').slice(0, MAX_NAME);
  if (!taken.has(stem)) return stem;
  for (let n = 2; n < 100; n += 1) {
    const next = `${stem} ${n}`.slice(0, MAX_NAME);
    if (!taken.has(next)) return next;
  }
  return stem;
}

/**
 * Copy a My cast picture character into this comic, so the 4-page adventure can
 * draw it exactly like a character the child made here. The pictures are already
 * in the store every comic reads them from, so only their records come along.
 * The copy keeps the item's `castId`: a second kit finds it and copies nothing.
 * @param {import('../../core/editor.js').Editor} editor
 * @param {object} item  a My cast character (its poses and their pictures)
 * @returns {string} the id of the character now in this comic
 * @throws {Error} when the item has no picture this comic can use
 */
function copyCastCharacter(editor, item) {
  const comic = editor.comic;
  const pictures = item && item.assets && typeof item.assets === 'object' ? item.assets : {};
  const poses = (Array.isArray(item.poses) ? item.poses : [])
    .filter((pose) => pose && typeof pose.hash === 'string' && pose.hash && pictures[pose.hash]);
  if (!poses.length) throw new Error('That character has no picture yet.');
  const made = {
    id: newId('char'),
    name: freeCastName(item.name, comic.characters || []),
    style: PICTURE_STYLE,
    parts: {},
    colors: {},
    poses: poses.map((pose) => {
      const one = { name: cleanLabel(pose.name) || 'pose', hash: pose.hash };
      if (typeof pose.scale === 'number' && Number.isFinite(pose.scale)) one.scale = pose.scale;
      return one;
    }),
    castId: item.castId,
  };
  for (const pose of made.poses) {
    if (comic.assets && comic.assets[pose.hash]) continue;
    const entry = pictures[pose.hash];
    editor.stack.execute(addAssetCommand(comic, {
      hash: pose.hash, mime: entry.mime, width: entry.width, height: entry.height,
    }));
  }
  editor.stack.execute(putCharacter(comic, made, `add ${made.name}`));
  return made.id;
}

/**
 * The setting's pixels cut to each panel shape, one picture per shape: the
 * format has no crop, so a background that fills a panel without squashing is
 * the centred part of the picture that has the panel's shape (A2's cropToCover,
 * src/packages/images/cropCover.js). The picture's own type goes in, as
 * mychars/save.js placeBackgroundOnFrame does, so a JPEG photo stays a JPEG
 * instead of a PNG several times its size.
 * A shape the picture already has, and a picture that cannot be read, keep the
 * setting itself (the same rule save.js applies: no copy to store).
 * @param {import('../../core/editor.js').Editor} editor
 * @param {object} comic
 * @param {object[]} pages the 4 pages, before they join the comic
 * @param {{ hash: string, width: number, height: number, mime?: string } | null} setting
 * @returns {Promise<Map<string, { hash: string, mime: string, width: number, height: number } | null>>}
 */
async function kitCropEntries(editor, comic, pages, setting) {
  /** @type {Map<string, object | null>} */
  const found = new Map();
  if (!setting || !editor.assets) return found;
  const type = typeof setting.mime === 'string' && setting.mime ? setting.mime : 'image/png';
  let blob = null;
  try {
    blob = await editor.assets.get(setting.hash);
  } catch (error) {
    // A picture read from the store did not come: the kit still paints with it.
    console.warn('A background could not be read for the kit:', error);
  }
  if (!blob) return found;
  for (const page of pages) {
    for (const frame of effectivePanels(comic, page)) {
      const key = `${Math.round(frame.w)}x${Math.round(frame.h)}`;
      if (found.has(key)) continue;
      found.set(key, null);
      try {
        const cut = await cropToCover(blob, setting.width, setting.height, frame, type);
        const whole = cut && cut.width === setting.width && cut.height === setting.height;
        found.set(key, whole ? null : await editor.assets.put(cut.blob, { width: cut.width, height: cut.height }));
      } catch (error) {
        console.warn('A background could not be cropped for the kit:', error);
      }
    }
  }
  return found;
}

/**
 * Take the kit's cropped pictures out of the store again, for a run that stops
 * before it puts them on a page: no comic and no cast refers to them, so the
 * bytes would only take room (review C2-3). A picture another comic already
 * shows is left alone by the check inside discardIfUnused.
 * @param {import('../../core/editor.js').Editor} editor
 * @param {Map<string, { hash: string } | null>} crops
 * @param {object} comic the comic the crops were made for
 * @returns {Promise<void>}
 */
async function freeCrops(editor, crops, comic) {
  if (!crops || !editor.assets) return;
  const hashes = new Set();
  for (const entry of crops.values()) {
    if (entry && typeof entry.hash === 'string' && entry.hash) hashes.add(entry.hash);
  }
  for (const hash of hashes) {
    try {
      await discardIfUnused(editor.assets, hash, comic, editor.comic);
    } catch (error) {
      // A picture that cannot be deleted is a few bytes, never a broken comic.
      console.warn('A background cut for the kit could not be removed:', error);
    }
  }
}

/**
 * @param {import('../../core/editor.js').Editor} editor
 * @returns {{ open: () => void, close: () => void, destroy: () => void }}
 */
function createUI(editor) {
  /** @type {import('./plan.js').Storyboard} */
  let board = { panelsPerPage: DEFAULT_PANELS_PER_PAGE, beats: [] };
  /** The comic this board belongs to, so two comics never mix drafts. */
  let boardComicId = null;
  /** False after a save failed: the board in memory is then newer than storage. */
  let saved = true;

  const dialog = document.createElement('dialog');
  dialog.className = 'storyboard-dialog';
  dialog.setAttribute('aria-label', 'Storyboard');

  const head = element('div', 'storyboard-head');
  head.append(element('h2', 'storyboard-title', '📋 Storyboard'));
  head.append(element('p', 'storyboard-hint', 'Type what happens in each panel. The app draws the pages, bubbles and people.'));

  const countRow = element('div', 'storyboard-count');
  countRow.setAttribute('role', 'group');
  countRow.setAttribute('aria-label', 'Panels on each page');
  countRow.append(element('span', 'storyboard-count-label', 'Panels on each page'));
  /** @type {HTMLButtonElement[]} */
  const toggles = [];
  for (const count of PANEL_COUNTS) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'storyboard-toggle';
    button.textContent = String(count);
    button.dataset.count = String(count);
    button.setAttribute('aria-label', `${count} ${count === 1 ? 'panel' : 'panels'} on each page`);
    button.addEventListener('click', () => {
      board.panelsPerPage = count;
      commit();
    });
    toggles.push(button);
    countRow.append(button);
  }

  const list = element('div', 'storyboard-list');

  const addButton = document.createElement('button');
  addButton.type = 'button';
  addButton.className = 'storyboard-add';
  addButton.textContent = '➕ Add a beat';
  addButton.addEventListener('click', () => {
    if (board.beats.length >= MAX_BEATS) return;
    board.beats.push(newBeat());
    commitAndRender();
    const fields = list.querySelectorAll('.storyboard-field');
    const last = fields[fields.length - 1];
    if (last && typeof last.focus === 'function') last.focus();
  });

  // ------------------------------------------- 📖 4-page adventure ---
  /** The hero and the place the kit will use: a character id here, or cast:<id>. */
  let kitHero = '';
  let kitPlace = '';
  /** True from the press until the pages are made: one press is one undo step. */
  let kitBusy = false;
  /** My cast's picture characters, read once per dialog. */
  let kitCast = [];
  let kitCastAsked = false;

  const kitPanel = element('div', 'storyboard-list');
  kitPanel.style.display = 'none';
  const heroRow = element('div', 'storyboard-count');
  const placeRow = element('div', 'storyboard-count');
  // A row with nothing in it says why, in the dialog's own quiet line, so the
  // child is never left pressing a button that never turns on.
  const heroNote = element('p', 'storyboard-empty', '');
  const placeNote = element('p', 'storyboard-empty', '');
  heroNote.hidden = true;
  placeNote.hidden = true;
  const kitRow = element('div', 'storyboard-count');
  const makeKit = document.createElement('button');
  makeKit.type = 'button';
  // The same green as "➕ Add a beat": the dialog's one primary button stays
  // "📄 Make pages", which the storyboard's own tests press.
  makeKit.className = 'storyboard-add';
  makeKit.textContent = '✅ Make my 4 pages';
  makeKit.disabled = true;
  makeKit.addEventListener('click', () => { makeKitPages(); });
  kitRow.append(makeKit);
  kitPanel.append(heroRow, heroNote, placeRow, placeNote, kitRow);

  const kitButton = document.createElement('button');
  kitButton.type = 'button';
  kitButton.className = 'storyboard-add';
  kitButton.textContent = '📖 4-page adventure';
  kitButton.setAttribute('aria-expanded', 'false');
  kitButton.addEventListener('click', () => {
    const on = kitPanel.style.display === 'none';
    kitPanel.style.display = on ? '' : 'none';
    countRow.style.display = on ? 'none' : '';
    list.style.display = on ? 'none' : '';
    addButton.style.display = on ? 'none' : '';
    kitButton.setAttribute('aria-expanded', String(on));
    if (on) {
      renderKit();
      readCast();
    }
  });

  /**
   * A pick: the same look as the panel-count buttons, pressed when chosen.
   * `key` is the pick itself, so a rebuilt row can find the chip again and keep
   * the focus on it (review C2-6).
   */
  function kitChip(label, pressed, onPick, key = '') {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'storyboard-toggle';
    button.textContent = label;
    button.setAttribute('aria-pressed', String(Boolean(pressed)));
    if (key) button.dataset.key = key;
    button.addEventListener('click', onPick);
    return button;
  }

  /** This comic's picture characters with a picture, then My cast's, by name. */
  function heroChoices() {
    const comic = editor.comic;
    const characters = Array.isArray(comic.characters) ? comic.characters : [];
    const choices = kitHeroes(comic).map((one) => ({ key: one.id, label: one.name, castId: '' }));
    for (const item of kitCast) {
      if (!item || typeof item.castId !== 'string' || !item.castId) continue;
      if (characters.some((one) => one && one.castId === item.castId)) continue;
      // A cast character whose picture cannot be read would paint nothing.
      if (!readableCastHero(item)) continue;
      choices.push({ key: `cast:${item.castId}`, label: cleanLabel(item.name) || 'Hero', castId: item.castId });
    }
    return choices;
  }

  /**
   * Draw the two pick rows. `focus` is the chip just pressed: the row is built
   * again, so the new button takes the old one's focus, and the child who
   * presses a chip keeps their place on the keyboard.
   * @param {{ row: HTMLElement, key: string } | null} [focus]
   */
  function renderKit(focus = null) {
    const heroes = heroChoices();
    heroRow.textContent = '';
    heroRow.append(element('span', 'storyboard-count-label', '🦸 Pick your hero'));
    for (const hero of heroes) {
      heroRow.append(kitChip(hero.label, kitHero === hero.key, () => {
        kitHero = hero.key;
        renderKit({ row: heroRow, key: hero.key });
      }, hero.key));
    }
    heroNote.hidden = heroes.length > 0;
    heroNote.textContent = heroes.length ? '' : 'Make a character with 🧺 My stuff first.';
    const places = kitPlaces(editor.comic);
    placeRow.textContent = '';
    placeRow.append(element('span', 'storyboard-count-label', '🏞️ Pick a place'));
    for (const entry of places) {
      placeRow.append(kitChip(entry.label || '🏞️', kitPlace === entry.hash, () => {
        kitPlace = entry.hash;
        renderKit({ row: placeRow, key: entry.hash });
      }, entry.hash));
    }
    placeNote.hidden = places.length > 0;
    placeNote.textContent = places.length ? '' : 'Paste or drop a background picture first.';
    makeKit.disabled = kitBusy || !kitHero || !kitPlace;
    if (focus) {
      const picked = [...focus.row.querySelectorAll('.storyboard-toggle')]
        .find((button) => button.dataset.key === focus.key);
      if (picked && typeof picked.focus === 'function') picked.focus();
    }
  }

  /** My cast is a bonus: a slow or blocked database never blocks the kit. */
  function readCast() {
    if (kitCastAsked) return;
    kitCastAsked = true;
    CastStore.open(undefined, { assets: editor.assets })
      .then((castStore) => castStore.list({ kind: 'character' }))
      .then((rows) => {
        kitCast = Array.isArray(rows) ? rows : [];
        if (kitPanel.style.display !== 'none') renderKit();
      })
      .catch((error) => console.warn('Could not read My cast for the kit:', error));
  }

  /** Is the picked hero still one the panel offers, with a picture to draw? */
  function heroStillThere() {
    if (!kitHero) return false;
    if (kitHero.startsWith('cast:')) {
      const castId = kitHero.slice(5);
      return kitCast.some((one) => one && one.castId === castId && readableCastHero(one));
    }
    return Boolean(kitHeroOf(editor.comic, kitHero));
  }

  /** Is the picked place still a picture this comic holds? */
  function placeStillThere() {
    return kitPlaces(editor.comic).some((one) => one.hash === kitPlace);
  }

  /**
   * A pick that went away under the child's fingers: it is cleared, the row is
   * drawn again without it, and nothing is made.
   * @param {'hero' | 'place'} which
   */
  function clearPick(which) {
    if (which === 'hero') kitHero = '';
    else kitPlace = '';
    renderKit();
    message.textContent = which === 'hero'
      ? 'That hero is gone. Pick your hero again.'
      : 'That place is gone. Pick a place again.';
  }

  /**
   * Is one page's art the thing the child asked for: the hero standing once,
   * and one background per panel? A page that is missing either is a page the
   * kit did not paint, and "Pages made!" must never be said about it.
   * @param {object[]} objects
   * @param {string} heroId
   * @param {string} settingHash
   * @param {number} panels
   * @returns {boolean}
   */
  function artComplete(objects, heroId, settingHash, panels) {
    const list = Array.isArray(objects) ? objects : [];
    const heroes = list.filter((one) => one.type === 'character' && one.characterId === heroId);
    const backgrounds = list.filter((one) => one.type === 'image' && one.assetHash === settingHash);
    return heroes.length === 1 && backgrounds.length === panels;
  }

  /** The 4 pages, after the current one, painted with the two picks — one undo. */
  async function makeKitPages() {
    // The button is off while this runs; this guard keeps a stray press (a
    // double click, a fast key) from starting a second run (review C2-1).
    if (kitBusy) return;
    const comic = editor.comic;
    if (!kitHero || !kitPlace) return;
    message.textContent = '';
    // Both picks are checked again before anything is read or stored: a picture
    // can be taken away while the panel is open (review C2-2).
    if (!heroStillThere()) {
      clearPick('hero');
      return;
    }
    if (!placeStillThere()) {
      clearPick('place');
      return;
    }
    const castId = kitHero.startsWith('cast:') ? kitHero.slice(5) : '';
    const entry = comic.assets && comic.assets[kitPlace] ? comic.assets[kitPlace] : null;
    // The hash is the key it was found under, whatever the entry itself says.
    const setting = entry && typeof entry === 'object' ? { ...entry, hash: kitPlace } : null;
    if (!setting || !(Number(setting.width) > 0) || !(Number(setting.height) > 0)) {
      clearPick('place');
      return;
    }
    const shape = shapeOf(comic.page);
    const board = adventureBoard({ settingHash: kitPlace });
    const planned = board.layouts.map((layout, i) => createPage(board.kinds[i] || 'story', layoutFor(layout, shape)));
    const total = comic.pages.length + planned.length;
    if (total > LIMITS.maxPages) {
      message.textContent = `That would make ${total} pages, and a comic can have up to ${LIMITS.maxPages}.`;
      return;
    }
    kitBusy = true;
    makeKit.disabled = true;
    /**
     * The comic and the dialog this press began in. Reading and cutting the
     * place takes a moment, and a page turn, another comic or a closed dialog
     * must leave the comic exactly as it was (review C2-3).
     */
    const stillWanted = () => editor.comic === comic && dialog.open;
    let crops = new Map();
    try {
      crops = await kitCropEntries(editor, comic, planned, setting);
      if (!stillWanted()) {
        await freeCrops(editor, crops, comic);
        return;
      }
      // The picks are asked a second time, now that the slow part is done.
      if (!heroStillThere()) {
        await freeCrops(editor, crops, comic);
        clearPick('hero');
        return;
      }
      if (!placeStillThere()) {
        await freeCrops(editor, crops, comic);
        clearPick('place');
        return;
      }
      const current = comic.pages.findIndex((page) => page.id === editor.currentPageId);
      let index = current < 0 ? comic.pages.length : current + 1;
      const created = [];
      let heroId = castId ? '' : kitHero;
      try {
        editor.stack.transaction('4-page adventure', () => {
          if (castId) {
            const known = (comic.characters || []).find((one) => one && one.castId === castId);
            const item = kitCast.find((one) => one && one.castId === castId);
            if (known) heroId = known.id;
            else if (item) heroId = copyCastCharacter(editor, item);
          }
          if (!heroId) throw new Error('That hero is gone. Pick your hero again.');
          for (const page of planned) {
            editor.stack.execute(addPage(comic, page, index));
            index += 1;
            created.push(page.id);
            // applyLayout joins this transaction: the panels get their real ids.
            applyLayout(editor, page.id, page.layout, null);
          }
          const pages = created.map((id) => comic.pages.find((page) => page.id === id));
          const art = kitArt(comic, pages, { heroId, settingHash: kitPlace });
          pages.forEach((page, i) => {
            const panels = effectivePanels(comic, page).length;
            if (!artComplete(art[i], heroId, setting.hash, panels)) {
              throw new Error('The pages could not be painted. Nothing was made.');
            }
            for (const spec of art[i]) {
              const { type, crop, index: at, ...props } = spec;
              // The picture was cut to this panel's shape: use that copy, and
              // keep the shelf picture out of the comic's own pictures.
              const cut = crop ? crops.get(`${Math.round(props.w)}x${Math.round(props.h)}`) : null;
              if (cut && !(comic.assets && comic.assets[cut.hash])) {
                editor.stack.execute(addAssetCommand(comic, {
                  hash: cut.hash, mime: cut.mime, width: cut.width, height: cut.height,
                }));
              }
              const object = createObject(type, cut ? { ...props, assetHash: cut.hash } : props);
              editor.stack.execute(addObject(comic, page.id, object, at));
            }
          });
        });
      } catch (error) {
        message.textContent = error && error.message ? error.message : 'The pages could not be made.';
        return;
      }
      if (created.length > 0) editor.setCurrentPage(created[0]);
      close();
      const made = created.length;
      document.dispatchEvent(new CustomEvent('app-message', { detail: `Pages made! ✔ ${made} new ${made === 1 ? 'page' : 'pages'}. Press ↩️ Undo to take them away.` }));
    } finally {
      kitBusy = false;
      // The dialog closes itself when the pages are made; when it is still
      // open the button goes back to what the two picks allow.
      if (dialog.open) makeKit.disabled = !kitHero || !kitPlace;
    }
  }

  const message = element('p', 'storyboard-msg', '');
  message.setAttribute('role', 'status');
  message.setAttribute('aria-live', 'polite');

  const foot = element('div', 'storyboard-foot');
  const summary = element('span', 'storyboard-summary', '');
  const closeButton = document.createElement('button');
  closeButton.type = 'button';
  closeButton.className = 'storyboard-secondary';
  closeButton.textContent = 'Close';
  closeButton.addEventListener('click', () => close());
  const makeButton = document.createElement('button');
  makeButton.type = 'button';
  makeButton.className = 'storyboard-primary';
  makeButton.textContent = '📄 Make pages';
  makeButton.addEventListener('click', () => makePages());
  foot.append(summary, closeButton, makeButton);

  dialog.append(head, countRow, list, addButton, kitButton, kitPanel, message, foot);

  function save() {
    if (boardComicId !== editor.comic.id) return;
    try {
      window.localStorage.setItem(`${DRAFT_PREFIX}${boardComicId}`, JSON.stringify({
        panelsPerPage: board.panelsPerPage,
        beats: board.beats,
      }));
      saved = true;
    } catch (error) {
      saved = false;
      // localStorage can be full or blocked in private windows; the tool still works.
      if (!storageWarned) {
        storageWarned = true;
        console.warn('The storyboard draft could not be saved.', error);
        message.textContent = STORAGE_WARNING;
      }
    }
  }

  function load() {
    try {
      const raw = window.localStorage.getItem(`${DRAFT_PREFIX}${editor.comic.id}`);
      if (!raw) return null;
      return normaliseBoard(JSON.parse(raw));
    } catch (error) {
      console.warn('The storyboard draft could not be read.', error);
      return null;
    }
  }

  function refresh() {
    summary.textContent = summaryText(board);
    for (const toggle of toggles) {
      const on = Number(toggle.dataset.count) === board.panelsPerPage;
      toggle.setAttribute('aria-pressed', String(on));
    }
    addButton.disabled = board.beats.length >= MAX_BEATS;
  }

  /** Every edit: remember it, and tell the child how big the story is. */
  function commit() {
    save();
    refresh();
  }

  /** Structure changed (a beat added, removed or moved): rebuild the cards. */
  function commitAndRender() {
    save();
    render();
  }

  /** @param {import('./plan.js').Beat} beat @param {number} index */
  function beatCard(beat, index) {
    const card = element('div', 'storyboard-beat');
    card.dataset.beat = beat.id;
    const headRow = element('div', 'storyboard-beat-head');
    headRow.append(element('span', 'storyboard-num', String(index + 1)));

    const up = iconButton('⬆️', 'Move this beat up');
    up.disabled = index === 0;
    up.addEventListener('click', () => {
      if (index === 0) return;
      const [moved] = board.beats.splice(index, 1);
      board.beats.splice(index - 1, 0, moved);
      commitAndRender();
    });

    const down = iconButton('⬇️', 'Move this beat down');
    down.disabled = index === board.beats.length - 1;
    down.addEventListener('click', () => {
      if (index >= board.beats.length - 1) return;
      const [moved] = board.beats.splice(index, 1);
      board.beats.splice(index + 1, 0, moved);
      commitAndRender();
    });

    const remove = iconButton('🗑️', 'Remove this beat');
    remove.addEventListener('click', () => {
      board.beats.splice(index, 1);
      commitAndRender();
    });
    headRow.append(up, down, remove);

    const whatId = `storyboard-what-${beat.id}`;
    const whatLabel = element('label', 'storyboard-label', `What happens? (up to ${MAX_WHAT} letters)`);
    whatLabel.htmlFor = whatId;
    const what = document.createElement('textarea');
    what.id = whatId;
    what.className = 'storyboard-field';
    what.rows = 2;
    // A short caption keeps big, readable letters in the panel.
    what.maxLength = MAX_WHAT;
    what.value = beat.what;
    what.setAttribute('placeholder', 'Mikey finds a treasure map');
    what.addEventListener('input', () => {
      beat.what = what.value;
      save();
      summary.textContent = summaryText(board);
    });

    const linesId = `storyboard-lines-${beat.id}`;
    const linesLabel = element('label', 'storyboard-label', 'Who says what?');
    linesLabel.htmlFor = linesId;
    const lines = document.createElement('textarea');
    lines.id = linesId;
    lines.className = 'storyboard-field';
    lines.rows = 3;
    lines.value = typeof beat.text === 'string' ? beat.text : formatLines(beat.lines);
    lines.setAttribute('placeholder', 'JJ: Look, a map!');
    const tooMany = element('p', 'storyboard-warn', `Only ${MAX_LINES_PER_BEAT} lines fit in one panel. ✂️`);
    tooMany.hidden = spokenLineCount(lines.value) <= MAX_LINES_PER_BEAT;
    lines.addEventListener('input', () => {
      beat.text = lines.value;
      beat.lines = parseLines(lines.value);
      tooMany.hidden = spokenLineCount(lines.value) <= MAX_LINES_PER_BEAT;
      save();
      summary.textContent = summaryText(board);
    });

    card.append(headRow, whatLabel, what, linesLabel, lines, tooMany);
    return card;
  }

  function render() {
    list.textContent = '';
    board.beats.forEach((beat, index) => list.append(beatCard(beat, index)));
    if (board.beats.length === 0) {
      list.append(element('p', 'storyboard-empty', 'No beats yet. Press “➕ Add a beat” to start.'));
    }
    refresh();
  }

  function makePages() {
    if (pageCount(board) === 0) {
      message.textContent = 'Write a beat first, then press “📄 Make pages”. ✍️';
      return;
    }
    message.textContent = '';
    let created;
    try {
      created = makeStoryboardPages(editor, board);
    } catch (error) {
      message.textContent = error && error.message ? error.message : 'The pages could not be made.';
      return;
    }
    if (created.length > 0) editor.setCurrentPage(created[0]);
    // The story is on the pages now, so the next storyboard starts fresh.
    try {
      window.localStorage.removeItem(`${DRAFT_PREFIX}${editor.comic.id}`);
    } catch {
      // Nothing to clear when storage is blocked.
    }
    close();
    const made = created.length;
    document.dispatchEvent(new CustomEvent('app-message', { detail: `Pages made! ✔ ${made} new ${made === 1 ? 'page' : 'pages'}. Press ↩️ Undo to take them away.` }));
  }

  function open() {
    // The 4-page kit is drawn in My stuff's own classes (the picks are its
    // toggles, the panels its grid), so its stylesheet goes on the page before
    // the dialog opens — even when 🧺 My stuff was never opened.
    ensureMycharsStyles();
    // When storage failed, the board still in memory is the newest copy.
    const keep = !saved && boardComicId === editor.comic.id;
    const draft = keep ? board : load();
    boardComicId = editor.comic.id;
    board = draft || { panelsPerPage: DEFAULT_PANELS_PER_PAGE, beats: [newBeat(), newBeat(), newBeat()] };
    // The two kit picks belong to the comic they were made in, so they start
    // empty every time the dialog opens (review C2-3).
    kitHero = '';
    kitPlace = '';
    message.textContent = storageWarned ? STORAGE_WARNING : '';
    // The beats are what the dialog is for: a kit left open last time closes.
    kitPanel.style.display = 'none';
    countRow.style.display = '';
    list.style.display = '';
    addButton.style.display = '';
    kitButton.setAttribute('aria-expanded', 'false');
    render();
    if (!dialog.open) {
      if (typeof dialog.showModal === 'function') dialog.showModal();
      else dialog.setAttribute('open', '');
    }
    const first = list.querySelector('.storyboard-field');
    if (first && typeof first.focus === 'function') first.focus();
  }

  function close() {
    if (dialog.open && typeof dialog.close === 'function') dialog.close();
    else dialog.removeAttribute('open');
  }

  document.body.append(dialog);

  // Another comic was opened: this board belongs to the old one, so close
  // the dialog (its draft is already saved under the old comic's name). The
  // kit's picks belong to the old comic too (review C2-3).
  const stopWatching = editor.on('comic', () => {
    if (boardComicId !== null && boardComicId !== editor.comic.id) {
      kitHero = '';
      kitPlace = '';
      close();
    }
  });

  return {
    open,
    close,
    destroy() {
      stopWatching();
      close();
      dialog.remove();
    },
  };
}

registry.register({
  id: 'storyboard',
  label: 'Storyboard',
  icon: '📋',
  group: 'page',
  order: 5,
  oneShot: true,
  activate() {
    if (ui) ui.open();
  },
});

/**
 * Build the dialog once and hand back a clean-up function.
 * @param {import('../../core/editor.js').Editor} editor
 * @returns {() => void}
 */
export function setup(editor) {
  injectStyle();
  ui = createUI(editor);
  return () => {
    if (ui) {
      ui.destroy();
      ui = null;
    }
    removeStyle();
  };
}
