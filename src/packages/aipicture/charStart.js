/**
 * CONTRACT (owner B4). The row above the character form: star Keep as my start,
 * Use star start, up to 3 recent chips (their "who" words), Start blank, and the
 * "Forget my saved character details" link. Existing aipic-* classes only.
 *
 * The row is drawn once and then kept true by refresh(): pressing the star (or
 * forgetting) changes what the row offers, so the caller never has to rebuild it.
 *
 * The star and the chips are device-only: they live in localStorage and never
 * reach the comic, an export or a published comic. A storage that refuses the
 * write (private mode, a full disk) leaves the form working: the star press then
 * says it could not keep it and claims no saving.
 *
 * Everything read back is checked again (a child can type in the developer tools,
 * and the value may come from an older version): text cut to 60 letters, and a
 * pose or style that is no longer offered reads as the empty "Choose…" state.
 * The pose and style lists come from ../mychars/prompt.js, so the row and the
 * request the child copies agree on the same words.
 */
import { POSES, STYLES } from '../mychars/prompt.js';
import { HISTORY_KEY, MAX_PER_COMIC, MODES, readHistory } from './history.js';

export const START_TEXT = Object.freeze({
  keep: '⭐ Keep as my start',
  use: 'Use ⭐ start',
  blank: '🧹 Start blank',
  forget: 'Forget my saved character details',
  kept: 'Kept as your start.',
  noSave: 'This device cannot keep it, but the form still works.',
});

/** The one key the star lives under (device only; never in the comic). */
const STAR_KEY = 'comic-studio:ai-character-star';

/** Written once to find out whether this device can keep anything. */
const PROBE_KEY = 'comic-studio:ai-character-star-probe';

/** The five fields of a character request, in the form's own order. */
const FIELDS = Object.freeze(['who', 'clothes', 'colours', 'pose', 'style']);

/** The longest one field may be, in letters (the same cap ./history.js keeps). */
const MAX_FIELD = 60;

/** How many chips the row shows at most. */
const MAX_CHIPS = 3;

/**
 * @param {unknown} value
 * @returns {value is Record<string, unknown>} true for a plain object
 */
function isPlainObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * One of the listed words, matched loosely, else ''.
 * @param {string[]} list
 * @param {unknown} value
 * @returns {string}
 */
function listed(list, value) {
  if (typeof value !== 'string') return '';
  const wanted = value.replace(/\s+/g, ' ').trim().toLowerCase();
  return list.find((item) => item === wanted) || '';
}

/**
 * Every key always present, in the form's own order.
 * @returns {{ who: string, clothes: string, colours: string, pose: string, style: string }}
 */
function emptyForm() {
  return { who: '', clothes: '', colours: '', pose: '', style: '' };
}

/**
 * Stored values are re-checked: text cut to MAX_FIELD; a pose or style that is
 * not on today's list becomes '' (the empty "Choose…" state).
 * @param {unknown} value
 * @returns {{ who: string, clothes: string, colours: string, pose: string, style: string }}
 */
function cleanForm(value) {
  const out = emptyForm();
  if (!isPlainObject(value)) return out;
  for (const key of FIELDS) {
    const field = value[key];
    if (typeof field === 'string') out[key] = field.slice(0, MAX_FIELD);
  }
  out.pose = listed(POSES, out.pose);
  out.style = listed(STYLES, out.style);
  return out;
}

/**
 * @param {Storage | null | undefined} storage
 * @param {string} key
 * @returns {string | null}
 */
function safeGet(storage, key) {
  if (!storage || typeof storage.getItem !== 'function') return null;
  try {
    const raw = storage.getItem(key);
    return typeof raw === 'string' ? raw : null;
  } catch {
    return null;
  }
}

/**
 * @param {Storage | null | undefined} storage
 * @returns {boolean} true when a test write and remove works
 */
function canStore(storage) {
  if (!storage || typeof storage.setItem !== 'function' || typeof storage.getItem !== 'function') {
    return false;
  }
  try {
    storage.setItem(PROBE_KEY, '1');
    const read = storage.getItem(PROBE_KEY);
    if (typeof storage.removeItem === 'function') storage.removeItem(PROBE_KEY);
    return read === '1';
  } catch {
    return false;
  }
}

/**
 * The star as it is kept: the five values, cleaned.
 * @param {Storage | null | undefined} storage
 * @returns {{ who: string, clothes: string, colours: string, pose: string, style: string } | null}
 */
function readStar(storage) {
  const raw = safeGet(storage, STAR_KEY);
  if (raw === null || raw === '') return null;
  let data;
  try {
    data = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!isPlainObject(data)) return null;
  // Tolerate a wrapped copy (`{ v: 1, form: {...} }`), so a value written by an
  // older build still opens the form.
  if (isPlainObject(data.form)) return cleanForm(data.form);
  if (isPlainObject(data.values)) return cleanForm(data.values);
  return cleanForm(data);
}

/**
 * Save (replace) the star. A refused storage returns false and keeps nothing new.
 * @param {Storage | null | undefined} storage
 * @param {object} form
 * @returns {boolean}
 */
function saveStar(storage, form) {
  if (!storage || typeof storage.setItem !== 'function') return false;
  try {
    storage.setItem(STAR_KEY, JSON.stringify(cleanForm(form)));
    return true;
  } catch {
    // Private mode or a full disk: the form still works, nothing is claimed.
    return false;
  }
}

/**
 * The character answers one history entry keeps, or null when it has none.
 * @param {unknown} entry
 * @returns {{ who: string, clothes: string, colours: string, pose: string, style: string } | null}
 */
function entryForm(entry) {
  if (!isPlainObject(entry)) return null;
  if (entry.mode !== 'character') return null;
  if (!isPlainObject(entry.character)) return null;
  return cleanForm(entry.character);
}

/**
 * Character answers of one comic, newest first.
 * @param {Storage | null | undefined} storage
 * @param {string} comicId
 * @returns {{ who: string, clothes: string, colours: string, pose: string, style: string }[]}
 */
function formsOfComic(storage, comicId) {
  const out = [];
  for (const entry of readHistory(storage, comicId)) {
    const form = entryForm(entry);
    if (form) out.push(form);
  }
  return out;
}

/**
 * Character answers from his other comics, newest first. This reads the one
 * history key ./history.js owns and writes nothing, so the row never changes
 * what the history list shows.
 * @param {Storage | null | undefined} storage
 * @param {string} comicId
 * @returns {{ who: string, clothes: string, colours: string, pose: string, style: string }[]}
 */
function otherComicsForms(storage, comicId) {
  const raw = safeGet(storage, HISTORY_KEY);
  if (raw === null || raw === '') return [];
  let data;
  try {
    data = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!isPlainObject(data) || data.v !== 1 || !isPlainObject(data.comics)) return [];

  /** @type {{ at: number, form: object }[]} */
  const found = [];
  for (const id of Object.keys(data.comics)) {
    if (id === comicId) continue;
    const list = data.comics[id];
    if (!Array.isArray(list)) continue;
    for (const entry of list.slice(0, MAX_PER_COMIC)) {
      if (!isPlainObject(entry) || typeof entry.at !== 'number') continue;
      if (!MODES.includes(entry.mode)) continue;
      const form = entryForm(entry);
      if (form) found.push({ at: entry.at, form });
    }
  }
  found.sort((a, b) => b.at - a.at);
  return found.map((item) => item.form);
}

/**
 * Up to `n` newest character forms, newest first, exact duplicates dropped.
 * @param {Storage | null | undefined} storage
 * @param {string} comicId
 * @param {number} [n]
 * @returns {{ who: string, clothes: string, colours: string, pose: string, style: string }[]}
 */
function recentForms(storage, comicId, n = MAX_CHIPS) {
  const own = formsOfComic(storage, comicId);
  const pool = own.length > 0 ? own : otherComicsForms(storage, comicId);
  const out = [];
  const seen = new Set();
  for (const form of pool) {
    const key = JSON.stringify(form);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(form);
    if (out.length >= n) break;
  }
  return out;
}

/**
 * "Forget my saved character details": the star goes, and every character entry
 * leaves the history (all comics); the other kinds of request stay.
 * @param {Storage | null | undefined} storage
 * @returns {boolean}
 */
function forgetAll(storage) {
  if (!storage || typeof storage.removeItem !== 'function') return false;
  let ok = true;
  try {
    storage.removeItem(STAR_KEY);
  } catch {
    ok = false;
  }

  const raw = safeGet(storage, HISTORY_KEY);
  if (raw === null || raw === '' || typeof storage.setItem !== 'function') return ok;
  let data;
  try {
    data = JSON.parse(raw);
  } catch {
    return ok;
  }
  if (!isPlainObject(data) || data.v !== 1 || !isPlainObject(data.comics)) return ok;

  /** @type {Record<string, unknown[]>} */
  const byComic = {};
  let left = 0;
  for (const id of Object.keys(data.comics)) {
    const list = data.comics[id];
    if (!Array.isArray(list)) continue;
    const kept = list.filter((entry) => !(isPlainObject(entry) && entry.mode === 'character'));
    if (kept.length === 0) continue;
    byComic[id] = kept;
    left += 1;
  }

  try {
    if (left === 0) storage.removeItem(HISTORY_KEY);
    else storage.setItem(HISTORY_KEY, JSON.stringify({ v: 1, comics: byComic }));
  } catch {
    ok = false;
  }
  return ok;
}

/**
 * @param {Document} doc
 * @param {string} tag
 * @param {string} className
 * @param {string} [text]
 * @returns {HTMLElement}
 */
function el(doc, tag, className, text) {
  const node = doc.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

/**
 * setForm then onFilled run after every fill (Use star, a chip, Start blank); index.js
 * selects the "Who is it?" words in onFilled. "Use star start" is hidden with no star.
 * When canStore is false: the star press shows START_TEXT.noSave and claims no saving.
 * Chip buttons carry data-chip and show the form's "who" words.
 * @param { doc: Document, storage: Storage | null, comicId: string,
 *   getForm: () => object, setForm: (form: object) => void, onFilled: () => void } opts
 * @returns { element: HTMLElement, refresh: () => void }
 */
export function buildStartRow(opts) {
  const { doc, storage, comicId, getForm, setForm, onFilled } = opts;

  const element = el(doc, 'div', 'aipic-actions');

  const keepBtn = el(doc, 'button', 'aipic-btn', START_TEXT.keep);
  keepBtn.type = 'button';

  const useBtn = el(doc, 'button', 'aipic-btn', START_TEXT.use);
  useBtn.type = 'button';

  const blankBtn = el(doc, 'button', 'aipic-btn', START_TEXT.blank);
  blankBtn.type = 'button';

  const forgetBtn = el(doc, 'button', 'aipic-btn', START_TEXT.forget);
  forgetBtn.type = 'button';

  /** The outcome of the last star press: "Kept…" or why it could not be kept. */
  const message = el(doc, 'p', 'aipic-tip');

  /** The recent chips, in their own wrapping row so they stay together. */
  const chips = el(doc, 'span', 'aipic-actions');

  element.append(keepBtn, useBtn, blankBtn, chips, forgetBtn, message);

  /** @param {object} form */
  function fill(form) {
    setForm(cleanForm(form));
    onFilled();
  }

  function drawChips() {
    chips.textContent = '';
    for (const form of recentForms(storage, comicId, MAX_CHIPS)) {
      const words = form.who || '';
      const chip = el(doc, 'button', 'aipic-btn', words);
      chip.type = 'button';
      chip.setAttribute('data-chip', '');
      chip.addEventListener('click', () => {
        fill(form);
        refresh();
      });
      chips.append(chip);
    }
    chips.hidden = chips.childElementCount === 0;
  }

  function refresh() {
    useBtn.hidden = readStar(storage) === null;
    drawChips();
  }

  keepBtn.addEventListener('click', () => {
    // A device that will not take even a probe keeps nothing, and says so.
    const stored = canStore(storage) && saveStar(storage, getForm());
    message.textContent = stored ? START_TEXT.kept : START_TEXT.noSave;
    refresh();
  });

  useBtn.addEventListener('click', () => {
    const star = readStar(storage);
    if (star === null) return;
    fill(star);
    refresh();
  });

  blankBtn.addEventListener('click', () => {
    fill(emptyForm());
    refresh();
  });

  forgetBtn.addEventListener('click', () => {
    const ok = forgetAll(storage);
    message.textContent = ok ? '' : START_TEXT.noSave;
    refresh();
  });

  refresh();

  return { element, refresh };
}
