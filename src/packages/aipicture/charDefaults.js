/**
 * CONTRACT (owner B1). Character-form defaults (F2). Device-only (localStorage);
 * never in the comic, an export or a publication. "last" and the chips come from
 * aipicture/history.js ('comic-studio:ai-requests' character entries, recorded on
 * a SUCCESSFUL "Copy the words" only); the star lives under STAR_KEY.
 *
 * Nothing here talks to the DOM or the network: the storage is passed in on every
 * call (localStorage in the app, a Map-backed fake in the tests), and a storage
 * that refuses a write simply reports false, so the form keeps working and claims
 * no saving.
 */
import { POSES, STYLES } from '../mychars/prompt.js';
import { characterForms, forgetCharacterForms } from './history.js';

export const STAR_KEY = 'comic-studio:ai-character-star';
export const FIELDS = Object.freeze(['who', 'clothes', 'colours', 'pose', 'style']);
/** pose and style '' = the empty "Choose…" state. */
export const EMPTY_FORM = Object.freeze({ who: '', clothes: '', colours: '', pose: '', style: '' });
/**
 * What the form opens with when the child has neither a ⭐ start nor a last
 * character request in this comic: exactly what main opened with — no words
 * typed, the first pose and the first style already picked (standing, cartoon).
 * The empty "Choose…" choice stays in both lists; it is just not the default.
 */
export const DEFAULT_FORM = Object.freeze({
  who: '',
  clothes: '',
  colours: '',
  pose: /** @type {string[]} */ (POSES)[0],
  style: /** @type {string[]} */ (STYLES)[0],
});
export const MAX_FIELD = 60;

/** The key a test write uses, so `canStore` never touches the star itself. */
const PROBE_KEY = 'comic-studio:ai-character-probe';

/**
 * @param {unknown} value
 * @returns {value is Record<string, unknown>} true for a plain object (not null, not an array)
 */
function isPlainObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * @param {unknown} storage
 * @returns {storage is { getItem: Function, setItem: Function, removeItem: Function }} true for a usable storage
 */
function usable(storage) {
  return (
    typeof storage === 'object' &&
    storage !== null &&
    typeof (/** @type {Record<string, unknown>} */ (storage).getItem) === 'function' &&
    typeof (/** @type {Record<string, unknown>} */ (storage).setItem) === 'function' &&
    typeof (/** @type {Record<string, unknown>} */ (storage).removeItem) === 'function'
  );
}

/**
 * @param {unknown} value
 * @returns {string} the text, cut to MAX_FIELD, or '' when it is not a string
 */
function text(value) {
  return typeof value === 'string' ? value.slice(0, MAX_FIELD) : '';
}

/**
 * Re-check stored values: every field a string cut to MAX_FIELD; pose not in
 * POSES -> ''; style not in STYLES -> '' (mychars/prompt.js). Non-object -> EMPTY copy.
 * @param {unknown} value
 * @returns { { who: string, clothes: string, colours: string, pose: string, style: string } }
 */
export function cleanForm(value) {
  if (!isPlainObject(value)) return { ...EMPTY_FORM };
  const pose = text(value.pose);
  const style = text(value.style);
  return {
    who: text(value.who),
    clothes: text(value.clothes),
    colours: text(value.colours),
    pose: /** @type {string[]} */ (POSES).includes(pose) ? pose : '',
    style: /** @type {string[]} */ (STYLES).includes(style) ? style : '',
  };
}

/**
 * @param {Storage | null} storage
 * @returns {object | null} the star form, cleaned, or null
 */
export function readStar(storage) {
  if (!usable(storage)) return null;
  let raw;
  try {
    raw = storage.getItem(STAR_KEY);
  } catch {
    // Blocked storage: no star rather than a crash.
    return null;
  }
  if (typeof raw !== 'string' || raw === '') return null;

  /** @type {unknown} */
  let data;
  try {
    data = JSON.parse(raw);
  } catch {
    // Hand-edited or half-written value: no star.
    return null;
  }
  if (!isPlainObject(data)) return null;
  return cleanForm(data);
}

/**
 * Save (replace) the star.
 * @param {Storage | null} storage
 * @param {object} form
 * @returns {boolean} false when storage refused
 */
export function saveStar(storage, form) {
  if (!usable(storage)) return false;
  try {
    storage.setItem(STAR_KEY, JSON.stringify(cleanForm(form)));
    return true;
  } catch {
    // Full disk or private mode: the form still works, it just is not kept.
    return false;
  }
}

/**
 * The newest character request of this comic, cleaned, or null.
 * @param {Storage | null} storage
 * @param {string} comicId
 * @returns {object | null}
 */
function lastOfComic(storage, comicId) {
  if (typeof comicId !== 'string' || comicId === '') return null;
  const forms = characterForms(storage, comicId);
  if (forms.length === 0) return null;
  return cleanForm(forms[0].character);
}

/**
 * The form a NEW character request opens with:
 *  no star -> the DEFAULT_FORM copy (main's opening: standing, cartoon);
 *  star and this comic has a character request -> the newest one's five values;
 *  star and none in this comic -> the star.
 *  Always cleaned, always a fresh object.
 * @param {Storage | null} storage
 * @param {string} comicId
 * @returns {object}
 */
export function startForm(storage, comicId) {
  const star = readStar(storage);
  if (!star) return { ...DEFAULT_FORM };
  return lastOfComic(storage, comicId) || star;
}

/**
 * Up to `n` newest character forms of this comic (newest first, exact duplicates
 * dropped); when this comic has none, from his other comics.
 * @param {Storage | null} storage
 * @param {string} comicId
 * @param {number} [n]
 * @returns {object[]}
 */
export function recentForms(storage, comicId, n = 3) {
  const want = typeof n === 'number' && Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
  if (want === 0) return [];

  let forms = characterForms(storage, comicId);
  if (forms.length === 0) forms = characterForms(storage);

  /** @type {object[]} */
  const out = [];
  /** @type {Set<string>} */
  const seen = new Set();
  for (const item of forms) {
    const form = cleanForm(item.character);
    const key = FIELDS.map((field) => form[field]).join('\u0000');
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(form);
    if (out.length >= want) break;
  }
  return out;
}

/**
 * "Forget my saved character details": removes the star and every character entry
 * from the history (all comics); other modes' history stays.
 * @param {Storage | null} storage
 * @returns {boolean}
 */
export function forgetAll(storage) {
  if (!usable(storage)) return false;
  let ok = true;
  try {
    storage.removeItem(STAR_KEY);
  } catch {
    ok = false;
  }
  try {
    forgetCharacterForms(storage);
  } catch {
    ok = false;
  }
  return ok;
}

/**
 * @param {Storage | null} storage
 * @returns {boolean} true when a test write and remove works
 */
export function canStore(storage) {
  if (!usable(storage)) return false;
  try {
    storage.setItem(PROBE_KEY, '1');
    storage.removeItem(PROBE_KEY);
    return true;
  } catch {
    return false;
  }
}
