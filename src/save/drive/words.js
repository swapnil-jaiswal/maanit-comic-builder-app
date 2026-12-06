/**
 * The words the Drive block shows, in plain English (plan section 3; piece D).
 *
 * Pure functions only: no DOM, no clock of their own (`nowMs` is passed in), so
 * they can be tested in Node. The strings are for `textContent`, never HTML,
 * and an error's own `message` is never shown: it may hold a URL with a
 * secret in it.
 */

/** Shown instead of the last-synced line when there is no internet. */
export const OFFLINE_TEXT = 'Needs the internet';

/** Shown under the Connect button while Google's app is still in Testing. */
export const UNVERIFIED_HINT = 'Google may say this app is not verified. A grown-up presses "Continue".';

const MINUTE_MS = 60 * 1000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

/**
 * @param {Date} a
 * @param {Date} b
 * @returns {boolean} the same calendar day, in local time
 */
function sameDay(a, b) {
  return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
}

/**
 * A short local time, such as "4:12 pm".
 * @param {Date} date
 * @returns {string}
 */
function timeOf(date) {
  return date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}

/**
 * A short local date, such as "5 Dec".
 * @param {Date} date
 * @returns {string}
 */
function dateOf(date) {
  return date.toLocaleDateString([], { day: 'numeric', month: 'short' });
}

/**
 * When something happened: "today 4:12 pm", "yesterday 9:05 am" or "1 Dec 9:05 am".
 * @param {string} iso a time from Drive
 * @param {number} nowMs the clock, in milliseconds
 * @returns {string}
 */
export function whenText(iso, nowMs) {
  const when = new Date(iso);
  const now = new Date(nowMs);
  if (sameDay(when, now)) return `today ${timeOf(when)}`;
  const before = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
  if (sameDay(when, before)) return `yesterday ${timeOf(when)}`;
  return `${dateOf(when)} ${timeOf(when)}`;
}

/**
 * How long ago something happened, in words a child reads easily.
 * @param {string} iso
 * @param {number} nowMs
 * @returns {string}
 */
export function agoText(iso, nowMs) {
  const gap = nowMs - new Date(iso).getTime();
  if (gap < MINUTE_MS) return 'saved just now';
  if (gap < HOUR_MS) {
    const minutes = Math.floor(gap / MINUTE_MS);
    return `saved ${minutes} minute${minutes === 1 ? '' : 's'} ago`;
  }
  if (gap < DAY_MS) {
    const hours = Math.floor(gap / HOUR_MS);
    return `saved ${hours} hour${hours === 1 ? '' : 's'} ago`;
  }
  if (gap < 2 * DAY_MS) return 'saved yesterday';
  const days = Math.floor(gap / DAY_MS);
  return `saved ${days} days ago`;
}

/**
 * The line under the two big buttons for the comic that is open.
 * @param {{ updatedAt: string, syncedAt: string, fileId?: string, version?: number } | undefined} record
 *   what was last synced on this laptop, from `comic-studio:drive`
 * @param {{ id: string, updatedAt: string }} comic the open comic
 * @param {number} nowMs
 * @returns {string}
 */
export function lastSyncedText(record, comic, nowMs) {
  if (!record) return 'Not on Drive yet';
  if (record.updatedAt !== comic.updatedAt) return 'Changed since your last Drive save';
  return `Last saved to Drive: ${whenText(record.syncedAt, nowMs)}`;
}

/**
 * A progress line, such as "Saving to Drive… 37%".
 * @param {'Saving to' | 'Opening from'} verb
 * @param {number} done bytes or steps so far
 * @param {number} total bytes or steps altogether, 0 when Drive does not say
 * @returns {string}
 */
export function progressText(verb, done, total) {
  const pct = total ? Math.floor((done * 100) / total) : 0;
  return `${verb} Drive… ${pct}%`;
}

/**
 * A Drive failure in plain words. Only `error.code` is read, never
 * `error.message`, which could hold a URL.
 * @param {{ code?: string } | null | undefined} error
 * @returns {string}
 */
export function driveMessage(error) {
  const code = error && error.code;
  if (code === 'auth') return 'Ask a grown-up to connect Drive again.';
  if (code === 'offline') return 'No internet. Your comic is still safe on this laptop.';
  if (code === 'too-big') return 'This comic is too big for Drive. Use "💾 Save file" instead.';
  if (code === 'not-found') return 'That comic is not on Drive any more.';
  return 'Drive did not answer. Your comic is still safe on this laptop. Try again later.';
}

/**
 * The question in the conflict dialog: which copy does the family want?
 * @param {string} title the comic's title (user text: textContent only)
 * @param {{ modifiedTime?: string }} remote the Drive file
 * @returns {string}
 */
export function conflictText(title, remote) {
  const when = new Date((remote && remote.modifiedTime) || Date.now());
  return `Drive has a newer copy of "${title}", saved from another laptop on ${dateOf(when)}.`;
}
