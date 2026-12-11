/**
 * The request the child just copied, held in this tab's memory only (owner:
 * C3) until the next background lands in the same comic. Never stored, never sent.
 */

/** The one request held for now, if any (tab memory only). */
let held = null;

/**
 * @typedef {object} Pending
 * @property {string} comicId
 * @property {string} words  the full request words copied
 * @property {'scene'|'panel'} mode
 * @property {'moment'|'newTime'|'newPlace'|null} choice  null when not continuing
 * @property {boolean} continued  the box was ticked
 * @property {'eye'|'above'|'close'|'far'|null} camera
 * @property {number} at  ms time it was copied
 */

/** A copied request older than this is forgotten. */
export const PENDING_MS = 30 * 60 * 1000;

/**
 * Remember the request just copied (replaces any earlier one).
 * @param {Pending} pending stored as a copy
 * @throws {TypeError} when comicId or words is not a non-empty string
 */
export function notePending(pending) {
  if (!pending || typeof pending.comicId !== 'string' || !pending.comicId) throw new TypeError('A pending request needs a comic id.');
  if (typeof pending.words !== 'string' || !pending.words) throw new TypeError('A pending request needs its words.');
  held = { ...pending };
}

/**
 * Take (and forget) the pending request for this comic.
 * @param {string} comicId
 * @param {number} [now=Date.now()]
 * @returns {Pending | null} null for none, another comic (kept), or older than
 *   PENDING_MS (forgotten)
 */
export function takePending(comicId, now = Date.now()) {
  if (!held || held.comicId !== comicId) return null;
  const taken = held;
  held = null;
  if (now - taken.at > PENDING_MS) return null;
  return taken;
}

/** Forget everything (tests, closing a comic). */
export function clearPending() {
  held = null;
}
