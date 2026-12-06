/**
 * Names for a publication (plan B7, B8).
 *
 * The zip is uploaded by hand into `comics/<slug>/`, so the slug is also the
 * folder name: lowercase letters, digits and single dashes, never empty.
 * The credit is a nickname (plan B8), never a real name, so it is kept to
 * plain characters that are safe in HTML, in a file and on a screen.
 */

/** Longest folder name taken from the title. */
const MAX_SLUG = 40;

/** Used when a title has nothing usable in it. */
const FALLBACK_SLUG = 'my-comic';

/** Longest nickname kept in the publication. */
const MAX_CREDIT = 30;

/**
 * A safe, lowercase folder name from a comic title.
 * "JJ & Mikey!" becomes "jj-mikey"; "!!!" becomes "my-comic".
 * @param {string} [title]
 * @returns {string}
 */
export function slugify(title) {
  const base = String(title === undefined || title === null ? '' : title)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+/, '')
    // Cutting at 40 can leave a dash at the end; a name never ends with one.
    .slice(0, MAX_SLUG)
    .replace(/-+$/, '');
  return base || FALLBACK_SLUG;
}

/**
 * A nickname with only letters, digits, spaces, "-", "_" and "." kept.
 * Trimmed, and at most 30 characters.
 * @param {string} [text]
 * @returns {string}
 */
export function cleanCredit(text) {
  const kept = String(text === undefined || text === null ? '' : text).replace(/[^A-Za-z0-9 _.-]/g, '');
  return kept.trim().slice(0, MAX_CREDIT).trim();
}

/**
 * The name of one page inside the zip, for a zero-based page index:
 * "pages/page-01.jpg". Two digits, or three once there are more than 99
 * pages, so the files sort in reading order on every computer.
 * @param {number} index zero-based page index
 * @param {number} total how many pages the comic has
 * @returns {string}
 */
export function pageFileName(index, total) {
  const count = Math.floor(Number(total));
  const digits = Number.isFinite(count) && count > 99 ? 3 : 2;
  const at = Math.floor(Number(index));
  const page = Number.isFinite(at) && at >= 0 ? at + 1 : 1;
  return `pages/page-${String(page).padStart(digits, '0')}.jpg`;
}

/** Every page's file name, in reading order. @param {number} total */
export function pageFileNames(total) {
  const count = Number.isFinite(Math.floor(Number(total))) ? Math.max(0, Math.floor(Number(total))) : 0;
  const out = [];
  for (let i = 0; i < count; i++) out.push(pageFileName(i, count));
  return out;
}
