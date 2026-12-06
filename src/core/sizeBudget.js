/**
 * Exact byte counting for the compact comic.json (plan 6.3).
 *
 * The 8,000,000-byte cap is an EDIT limit: a comic over it must still open, so
 * the editor keeps a running total instead of resetting the whole file. This
 * module is pure (no DOM); flip-2 wires it into the shared commands.
 *
 * Everything here counts the compact JSON form, which is what the app writes.
 * A key whose value is undefined counts as absent (JSON.stringify drops it).
 */

import { FLIP_LIMITS } from '../format/flipbook.js';

/** A refused edit because the comic.json would pass the byte ceiling. */
export class ComicFullError extends Error {
  constructor(message = 'This comic is full. Rub something out or delete a frame or a page.') {
    super(message);
    this.name = 'ComicFullError';
  }
}

/**
 * Count the UTF-8 bytes of a string without building a TextEncoder per call.
 * A surrogate pair counts 4 bytes; an unpaired surrogate counts 4 too, as a
 * JSON escape would take 6.
 * @param {string} str
 * @returns {number}
 */
export function utf8Length(str) {
  let bytes = 0;
  for (let i = 0; i < str.length; i++) {
    const code = str.charCodeAt(i);
    if (code < 0x80) bytes += 1;
    else if (code < 0x800) bytes += 2;
    else if (code >= 0xd800 && code <= 0xdbff) {
      bytes += 4;
      i += 1;
    } else bytes += 3;
  }
  return bytes;
}

/**
 * The compact UTF-8 size of any JSON value; 0 for undefined.
 * @param {unknown} value
 * @returns {number}
 */
export function jsonBytes(value) {
  if (value === undefined) return 0;
  return utf8Length(JSON.stringify(value));
}

/** Running compact byte totals, one entry per comic object. */
const totals = new WeakMap();

/**
 * Count the comic exactly and remember the total.
 * @param {object} comic
 * @returns {number} the compact byte size
 */
export function recount(comic) {
  const size = jsonBytes(comic);
  totals.set(comic, size);
  return size;
}

/**
 * The running compact byte size, counted on first use.
 * @param {object} comic
 * @returns {number}
 */
export function comicBytes(comic) {
  if (!totals.has(comic)) return recount(comic);
  return totals.get(comic);
}

/**
 * Add a change's exact byte delta to the running total.
 * @param {object} comic
 * @param {number} delta
 */
export function chargeGrowth(comic, delta) {
  totals.set(comic, comicBytes(comic) + delta);
}

/**
 * Refuse growth past the byte ceiling. Shrinking and zero are always allowed,
 * even for an oversized older comic that the child is trying to shrink.
 * @param {object} comic
 * @param {number} delta
 * @throws {ComicFullError}
 */
export function guardGrowth(comic, delta) {
  if (delta > 0 && comicBytes(comic) + delta > FLIP_LIMITS.maxComicBytes) {
    throw new ComicFullError();
  }
}

/**
 * Apply a patch to a plain object the way a command does: a key set to
 * undefined is removed, and a key that is absent or undefined counts as absent.
 * @param {object} target
 * @param {object} patch
 * @returns {object} a new object (the target is not changed)
 */
function patched(target, patch) {
  const after = { ...target };
  for (const key of Object.keys(patch)) {
    if (patch[key] === undefined) delete after[key];
    else after[key] = patch[key];
  }
  return after;
}

/**
 * The exact compact-size change of applying a patch to a plain object.
 * @param {object} target
 * @param {object} patch
 * @returns {number}
 */
export function patchDelta(target, patch) {
  return jsonBytes(patched(target, patch)) - jsonBytes(target);
}

/**
 * The exact compact-size change of pushing an item onto an array: the item's
 * own bytes plus its comma when the array is not empty.
 * @param {unknown[]} array
 * @param {unknown} item
 * @returns {number}
 */
export function insertDelta(array, item) {
  return jsonBytes(item) + (array.length > 0 ? 1 : 0);
}

/**
 * The exact compact-size change of removing one item from an array: the
 * negative of inserting it into the array without it, so the comma is lost
 * only when the array becomes empty.
 * @param {unknown[]} array the array before the removal (it holds the item once)
 * @param {unknown} item
 * @returns {number}
 */
export function removeDelta(array, item) {
  return -(jsonBytes(item) + (array.length > 1 ? 1 : 0));
}

/**
 * The exact compact-size change of adding a new key to a plain object.
 * @param {object} object
 * @param {string} key
 * @param {unknown} value
 * @returns {number}
 */
export function keyInsertDelta(object, key, value) {
  return jsonBytes({ ...object, [key]: value }) - jsonBytes(object);
}
