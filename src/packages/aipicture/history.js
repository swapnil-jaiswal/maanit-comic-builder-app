/**
 * The last 20 AI picture requests of each comic (plan section 7).
 *
 * Pure module: no DOM and no network. The storage (localStorage in the app, a
 * Map-backed fake in the tests) is passed in on every call, so this file can be
 * tested without a browser.
 *
 * Stored value, under one key, shared by every comic:
 *
 * ```json
 * { "v": 1, "comics": { "<comicId>": [ { "id", "at", "mode", "what", "text" } ] } }
 * ```
 *
 * Each list is newest first. Anything unexpected in storage is treated as an
 * empty history, and a failed write is ignored: a browser in private mode or
 * with a full disk must still let the child make a picture.
 */

/** The one localStorage key this package owns. */
export const HISTORY_KEY = 'comic-studio:ai-requests';

/** How many requests each comic keeps (newest first). */
export const MAX_PER_COMIC = 20;

/** How many comics keep requests; the least recently used one is dropped. */
export const MAX_COMICS = 30;

/** The longest request kept, in letters (about 1.5 KB each worst case). */
export const MAX_TEXT = 2000;

/** The longest "what should be in it?" words kept. */
export const MAX_WHAT = 200;

/** The longest one character-picker answer kept. */
export const MAX_CHOICE = 60;

/**
 * The four kinds of request the dialog offers (lead step L3).
 */
export const MODES = Object.freeze(['scene', 'panel', 'character', 'object', 'sticker']);

/**
 * A request as the dialog and the history list hand it around.
 * @typedef {object} HistoryEntry
 * @property {string} id unique, non-empty
 * @property {number} at when it was made, in milliseconds
 * @property {'scene' | 'panel' | 'character' | 'object' | 'sticker'} mode
 * @property {string} what the child's own words, at most MAX_WHAT letters
 * @property {string} text the whole request, at most MAX_TEXT letters
 * @property {{ who: string, clothes: string, colours: string, pose: string, style: string }} [character]
 *   the My characters picker answers, so "Change it" opens on the same cast
 */

/**
 * A storage with the three methods of localStorage, as passed in.
 * @typedef {object} HistoryStorage
 * @property {(key: string) => (string | null)} getItem
 * @property {(key: string, value: string) => void} setItem
 * @property {(key: string) => void} removeItem
 */

/** Told apart per call, so two requests in the same millisecond differ. */
let idCounter = 0;

/**
 * @param {unknown} value
 * @returns {boolean} true for a usable comic id
 */
function validComicId(value) {
  return typeof value === 'string' && value.length > 0;
}

/**
 * @param {unknown} value
 * @returns {value is Record<string, unknown>} true for a plain object (not null, not an array)
 */
function isPlainObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Everything the app writes is checked again when it is read: a child can type
 * in the developer tools, and the value may come from an older version.
 * @param {unknown} value
 * @returns {boolean} true for one usable entry
 */
function validEntry(value) {
  if (!isPlainObject(value)) return false;
  if (typeof value.id !== 'string' || value.id.length === 0) return false;
  if (typeof value.at !== 'number' || !Number.isFinite(value.at)) return false;
  if (typeof value.mode !== 'string' || !MODES.includes(value.mode)) return false;
  if (typeof value.what !== 'string') return false;
  if (typeof value.text !== 'string' || value.text.length === 0) return false;
  return true;
}

/**
 * The character-picker answers a request keeps, or null when it has none.
 * Every key is always present, so "Change it" can restore each picker.
 * @param {unknown} value
 * @returns {{ who: string, clothes: string, colours: string, pose: string, style: string } | null}
 */
function cleanCharacter(value) {
  if (!isPlainObject(value)) return null;
  /** @type {{ who: string, clothes: string, colours: string, pose: string, style: string }} */
  const out = { who: '', clothes: '', colours: '', pose: '', style: '' };
  for (const key of Object.keys(out)) {
    const field = value[key];
    if (typeof field === 'string') out[key] = field.slice(0, MAX_CHOICE);
  }
  return out;
}

/**
 * A fresh object, so callers cannot change what the next read returns.
 * @param {HistoryEntry} entry
 * @returns {HistoryEntry}
 */
function copyEntry(entry) {
  /** @type {HistoryEntry} */
  const copy = { id: entry.id, at: entry.at, mode: entry.mode, what: entry.what, text: entry.text };
  const character = cleanCharacter(entry.character);
  if (character) copy.character = character;
  return copy;
}

/**
 * @param {HistoryEntry[]} list
 * @returns {HistoryEntry[]} the same entries, newest first
 */
function newestFirst(list) {
  return list.slice().sort((a, b) => b.at - a.at);
}

/**
 * The whole stored history, cleaned up: a Map of comic id to its valid entries,
 * newest first. Comics with no valid entry are left out.
 * @param {HistoryStorage | null | undefined} storage
 * @returns {Map<string, HistoryEntry[]>}
 */
function readStore(storage) {
  /** @type {Map<string, HistoryEntry[]>} */
  const comics = new Map();
  if (!storage || typeof storage.getItem !== 'function') return comics;

  let raw;
  try {
    raw = storage.getItem(HISTORY_KEY);
  } catch {
    // Private mode or blocked storage: read as empty rather than crash.
    return comics;
  }
  if (typeof raw !== 'string' || raw === '') return comics;

  let data;
  try {
    data = JSON.parse(raw);
  } catch {
    // Hand-edited or half-written JSON.
    return comics;
  }
  if (!isPlainObject(data) || data.v !== 1 || !isPlainObject(data.comics)) return comics;

  for (const comicId of Object.keys(data.comics)) {
    if (!validComicId(comicId)) continue;
    const list = data.comics[comicId];
    if (!Array.isArray(list)) continue;
    const entries = [];
    for (const item of list) {
      if (validEntry(item)) entries.push(copyEntry(/** @type {HistoryEntry} */ (item)));
    }
    if (entries.length > 0) comics.set(comicId, newestFirst(entries).slice(0, MAX_PER_COMIC));
  }
  return comics;
}

/**
 * Save the whole history, or remove the key when nothing is left. A full disk
 * or a blocked storage is ignored: the child still gets the list back.
 * @param {HistoryStorage | null | undefined} storage
 * @param {Map<string, HistoryEntry[]>} comics
 * @returns {void}
 */
function writeStore(storage, comics) {
  if (!storage) return;

  if (typeof storage.removeItem !== 'function' || typeof storage.setItem !== 'function') return;

  /** @type {Record<string, HistoryEntry[]>} */
  const byComic = Object.create(null);
  let count = 0;
  for (const [comicId, entries] of comics) {
    if (entries.length === 0) continue;
    byComic[comicId] = entries;
    count += 1;
  }

  try {
    if (count === 0) {
      storage.removeItem(HISTORY_KEY);
      return;
    }
    const data = Object.create(null);
    data.v = 1;
    data.comics = byComic;
    storage.setItem(HISTORY_KEY, JSON.stringify(data));
  } catch {
    // Full disk or private mode: the picture can still be made.
  }
}

/**
 * A new id like `rs-1-4f3k2a`: the time in base 36, a counter, and a little
 * randomness, so two requests never share one.
 * @param {number} at
 * @returns {string}
 */
function newId(at) {
  idCounter += 1;
  const stamp = Number.isFinite(at) ? at.toString(36) : '0';
  const random = Math.random().toString(36).slice(2, 8);
  return `${stamp}-${idCounter.toString(36)}-${random}`;
}

/**
 * Keep at most MAX_COMICS comics: drop the one whose newest entry is oldest,
 * never the comic just added to.
 * @param {Map<string, HistoryEntry[]>} comics
 * @param {string} keepComicId
 * @returns {void}
 */
function dropOldestComic(comics, keepComicId) {
  while (comics.size > MAX_COMICS) {
    /** @type {string | null} */
    let oldestId = null;
    /** @type {number} */
    let oldestAt = Infinity;
    for (const [comicId, entries] of comics) {
      if (comicId === keepComicId) continue;
      const newest = entries.length > 0 ? entries[0].at : -Infinity;
      if (newest < oldestAt) {
        oldestAt = newest;
        oldestId = comicId;
      }
    }
    if (oldestId === null) return;
    comics.delete(oldestId);
  }
}

/**
 * The comic's requests, newest first, as fresh copies.
 * @param {HistoryStorage | null | undefined} storage
 * @param {string} comicId
 * @returns {HistoryEntry[]} [] for a bad id, no history, broken JSON or broken storage
 */
export function readHistory(storage, comicId) {
  if (!validComicId(comicId)) return [];
  const comics = readStore(storage);
  const entries = comics.get(/** @type {string} */ (comicId));
  if (!entries) return [];
  return entries.map(copyEntry);
}

/**
 * Two requests count as the same words when the text matches and, for a
 * character request, the five answers match too: copying the same request again
 * moves it up rather than keeping a duplicate, while a different cast of the
 * same words (the same pose, say) keeps its own place in the list.
 * @param {string} text
 * @param {{ who: string, clothes: string, colours: string, pose: string, style: string } | null} character
 * @returns {string}
 */
function requestKey(text, character) {
  if (!character) return text;
  return [text, character.who, character.clothes, character.colours, character.pose, character.style].join('\u0000');
}

/**
 * Keep a request: newest at the top, the same words moved up rather than
 * copied, the list cut to MAX_PER_COMIC and the whole store to MAX_COMICS.
 * Bad input writes nothing and returns the comic's history unchanged.
 * @param {HistoryStorage | null | undefined} storage
 * @param {string} comicId
 * @param {{ mode?: unknown, what?: unknown, text?: unknown } | null | undefined} request
 * @param {number} [now] milliseconds; Date.now() by default
 * @returns {HistoryEntry[]} the comic's new list, newest first
 */
export function addToHistory(storage, comicId, request, now = Date.now()) {
  if (!validComicId(comicId)) return readHistory(storage, comicId);

  const mode = isPlainObject(request) ? request.mode : undefined;
  const rawText = isPlainObject(request) ? request.text : undefined;
  if (typeof mode !== 'string' || !MODES.includes(mode)) return readHistory(storage, comicId);
  if (typeof rawText !== 'string' || rawText.trim().length === 0) return readHistory(storage, comicId);

  /** @type {unknown} */
  const rawWhat = isPlainObject(request) ? request.what : undefined;
  const what = typeof rawWhat === 'string' ? rawWhat.slice(0, MAX_WHAT) : '';
  const text = rawText.slice(0, MAX_TEXT);
  const at = typeof now === 'number' && Number.isFinite(now) ? now : Date.now();
  const character = isPlainObject(request) ? cleanCharacter(request.character) : null;

  const comics = readStore(storage);
  const existing = comics.get(comicId) || [];
  const key = requestKey(text, character);
  const kept = existing.filter((entry) => requestKey(entry.text, cleanCharacter(entry.character)) !== key);

  /** @type {HistoryEntry} */
  const entry = { id: newId(at), at, mode, what, text };
  if (character) entry.character = character;
  const list = [entry, ...kept].slice(0, MAX_PER_COMIC);

  comics.delete(comicId);
  comics.set(comicId, list);
  dropOldestComic(comics, comicId);
  writeStore(storage, comics);

  return list.map(copyEntry);
}

/**
 * Forget one request of a comic.
 * @param {HistoryStorage | null | undefined} storage
 * @param {string} comicId
 * @param {string} id
 * @returns {HistoryEntry[]} the comic's list without that id, newest first
 */
export function removeFromHistory(storage, comicId, id) {
  if (!validComicId(comicId) || typeof id !== 'string') return readHistory(storage, comicId);

  const comics = readStore(storage);
  const existing = comics.get(comicId);
  if (!existing) return [];

  const list = existing.filter((entry) => entry.id !== id);
  if (list.length === existing.length) return list.map(copyEntry);

  comics.delete(comicId);
  if (list.length > 0) comics.set(comicId, list);
  writeStore(storage, comics);

  return list.map(copyEntry);
}

/**
 * Forget every request of a comic. The whole key goes when no comic is left.
 * @param {HistoryStorage | null | undefined} storage
 * @param {string} comicId
 * @returns {HistoryEntry[]} always []
 */
export function clearHistory(storage, comicId) {
  if (!validComicId(comicId)) return [];

  const comics = readStore(storage);
  if (!comics.has(comicId)) return [];

  comics.delete(comicId);
  writeStore(storage, comics);

  return [];
}

/**
 * One character request as the defaults store hands it around (F2).
 * @typedef {object} CharacterRequest
 * @property {string} comicId which comic it was made in
 * @property {number} at when it was made, in milliseconds
 * @property {{ who: string, clothes: string, colours: string, pose: string, style: string }} character
 */

/**
 * The character requests kept in the history, newest first, as fresh copies:
 * all comics when no comicId is given, otherwise just that comic. Only entries
 * recorded as characters with their five answers are returned, and the answers
 * are re-checked on the way out, so a hand-edited value cannot leak into a form.
 * @param {HistoryStorage | null | undefined} storage
 * @param {string} [comicId]
 * @returns {CharacterRequest[]} [] for a bad id, no history, broken JSON or broken storage
 */
export function characterForms(storage, comicId) {
  if (comicId !== undefined && !validComicId(comicId)) return [];

  /** @type {CharacterRequest[]} */
  const out = [];
  for (const [id, entries] of readStore(storage)) {
    if (comicId !== undefined && id !== comicId) continue;
    for (const entry of entries) {
      const character = cleanCharacter(entry.character);
      if (entry.mode !== 'character' || !character) continue;
      out.push({ comicId: id, at: entry.at, character });
    }
  }
  return out.sort((a, b) => b.at - a.at);
}

/**
 * "Forget my saved character details" (F2): drops every character request of
 * every comic from the history and keeps the other kinds. The whole key goes
 * when no request is left, so a cleared store reads as empty.
 * @param {HistoryStorage | null | undefined} storage
 * @returns {boolean} true when something was removed; false for a broken or refusing storage
 */
export function forgetCharacterForms(storage) {
  const comics = readStore(storage);
  let changed = false;

  for (const [comicId, entries] of [...comics]) {
    const kept = entries.filter((entry) => entry.mode !== 'character' && !entry.character);
    if (kept.length === entries.length) continue;
    changed = true;
    if (kept.length > 0) comics.set(comicId, kept);
    else comics.delete(comicId);
  }

  if (changed) writeStore(storage, comics);
  return changed;
}
