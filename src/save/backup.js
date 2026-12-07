/**
 * Keep a copy of a comic before it is changed (plan C10).
 *
 * "Keep a copy" is the child's safety net for Change shape: the comic is saved
 * under a NEW id, untouched, so the old shape is never lost even if the change
 * is not what they wanted. The save is awaited and read back before the caller
 * changes anything, so a full disk or a browser that says no stops the change
 * instead of losing work.
 *
 * The copy shares the asset hashes of the original: image bytes live once in
 * the asset store, keyed by hash, so both comics point at the same pictures.
 *
 * This file is a plain service (no DOM, no editor): the shapes package gets it
 * through `editor.services.backup`.
 *
 * The same save-and-read-back also keeps the comic "Copy this page as a <Shape>
 * comic" made (Change shape F2), through `editor.services.saveNewComic`: that
 * caller already has its own new id and title, so everything here but the id
 * and the words is shared.
 */
import { newId } from '../format/comic.js';
import { shapeOf } from '../format/shapes.js';

/** Titles are cut at the same length as the rest of the app's made-up titles. */
const TITLE_MAX = 120;

/** The shape names as a child reads them in a title, "My comic (Tall)". */
const SHAPE_LABELS = Object.freeze({ tall: 'Tall', wide: 'Wide', square: 'Square' });

/**
 * A copy could not be kept, so nothing may be changed. The message is written
 * to be shown as it is: no file names, no error codes.
 */
export class BackupFailed extends Error {
  /** @param {string} [message] */
  constructor(message = "I couldn't keep a copy. Your comic is unchanged.") {
    super(message);
    this.name = 'BackupFailed';
  }
}

/**
 * The title a kept copy gets: the comic's own title and the shape it has, so
 * two copies of the same comic can be told apart in My comics.
 *
 * The title is cut to leave room for the label and only then is the label
 * added (review fix 4): slicing the whole thing at 120 cut " (Square)" off a
 * long title, and the copy then had no shape in its name at all. A cut that
 * lands on a space leaves no doubled space before the label.
 * @param {object} comic
 * @returns {string}
 */
export function copyTitle(comic) {
  const shape = shapeOf(comic.page);
  const label = ` (${SHAPE_LABELS[shape]})`;
  const title = String(comic.title === undefined || comic.title === null ? '' : comic.title)
    .slice(0, Math.max(0, TITLE_MAX - label.length))
    .replace(/\s+$/, '');
  return `${title}${label}`;
}

/**
 * Save a comic the caller already made — a copy with its own new id and title —
 * wait for the write, and read it back to prove it is there.
 *
 * "Copy this page as a <Shape> comic" makes its comic first and only then hands
 * it here, so this is the same promise as "keep a copy" (written once, in one
 * place): either the comic is on disk and is what was handed in, or nothing is
 * left behind and the caller is told, in the child's words, that the copy could
 * not be saved. A comic that came back different is removed again: a half-saved
 * comic is worse than none, because it would show in My comics and lose
 * pictures later.
 *
 * @param {{ save: (comic: object) => Promise<unknown>, load: (id: string) => Promise<object | null>, delete?: (id: string) => Promise<unknown> }} store
 *   a ComicStore (or anything with the same three methods)
 * @param {object} comic the comic to save, as the caller made it
 * @param {string} [message] what to say if it cannot be saved
 * @returns {Promise<string>} the comic's id
 */
export async function saveNewComic(
  store,
  comic,
  message = "I couldn't save the copy. Your comic is unchanged.",
) {
  try {
    await store.save(comic);
  } catch {
    // The browser refused (a full disk, a read-only profile, a blocked store).
    // A write that half happened is removed again so "nothing changed" is true.
    await removeQuietly(store, comic.id);
    throw new BackupFailed(message);
  }

  const readBack = await readQuietly(store, comic.id);
  if (!readBack || !sameContent(readBack, comic)) {
    // Something came back that is not what was saved.
    await removeQuietly(store, comic.id);
    throw new BackupFailed(message);
  }
  return comic.id;
}

/** What "keep a copy" says when its copy cannot be kept. */
const KEEP_FAILED = "I couldn't keep a copy. Your comic is unchanged.";

/**
 * Save an untouched copy of `comic` under a new id, wait for the write, and read
 * it back to prove it is there. The original comic is not changed.
 *
 * Resolves with the new comic's id. Throws BackupFailed (and leaves the store
 * as it was, as far as it can) when the write is refused or the read-back does
 * not match. Two calls at once make two comics: every call takes a new id, so
 * neither can overwrite the other.
 * @param {{ save: (comic: object) => Promise<unknown>, load: (id: string) => Promise<object | null>, delete?: (id: string) => Promise<unknown> }} store
 *   a ComicStore (or anything with the same three methods)
 * @param {object} comic the comic to copy, as it is now
 * @returns {Promise<string>} the copy's id
 */
export async function keepCopy(store, comic) {
  const now = new Date().toISOString();
  const copy = structuredClone(comic);
  copy.id = newId('comic');
  copy.title = copyTitle(comic);
  copy.createdAt = now;
  copy.updatedAt = now;
  // The same save-and-read-back as everything else; only the words differ, and
  // they stay the ones this button has always said.
  return saveNewComic(store, copy, KEEP_FAILED);
}

/**
 * Read the copy back. A store that throws on the read is reported the same as a
 * missing copy: either way there is no proof it was kept, so the caller must not
 * change the comic.
 * @param {{ load: (id: string) => Promise<object | null> }} store
 * @param {string} id
 * @returns {Promise<object | null>}
 */
async function readQuietly(store, id) {
  try {
    return await store.load(id);
  } catch {
    return null;
  }
}

/**
 * Best-effort removal of a copy that failed. Never throws: the caller is
 * already reporting the failure, and a store that cannot delete is not worth a
 * second error on top of the first.
 * @param {{ delete?: (id: string) => Promise<unknown> }} store
 * @param {string} id
 */
async function removeQuietly(store, id) {
  if (typeof store.delete !== 'function') return;
  try {
    await store.delete(id);
  } catch {
    // Nothing more can be done from here.
  }
}

/**
 * Is the comic the store handed back the comic that was saved? Compares the
 * content as it is stored (a JSON round trip drops keys whose value is
 * undefined, and that is not a difference), with object keys in any order.
 * @param {unknown} a
 * @param {unknown} b
 * @returns {boolean}
 */
function sameContent(a, b) {
  return asStored(a) === asStored(b);
}

/**
 * A string that is the same for two values holding the same content.
 * @param {unknown} value
 * @returns {string}
 */
function asStored(value) {
  if (Array.isArray(value)) return `[${value.map((item) => asStored(item === undefined ? null : item)).join(',')}]`;
  if (value && typeof value === 'object') {
    const keys = Object.keys(value).filter((key) => value[key] !== undefined).sort();
    return `{${keys.map((key) => `${JSON.stringify(key)}:${asStored(value[key])}`).join(',')}}`;
  }
  return JSON.stringify(value);
}
