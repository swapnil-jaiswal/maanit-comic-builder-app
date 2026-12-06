/**
 * Names for exported pictures (plan A5).
 *
 * A child may export the same comic many times, so the names must be plain,
 * lowercase and safe on Windows, macOS and Linux: letters, digits and dashes
 * only, with a two-digit page number so pages sort in the right order.
 */

/** Longest part taken from the title, so a name never gets silly. */
const MAX_BASE = 40;

/**
 * A safe, lowercase name made from a comic title.
 * "JJ & Mikey!" becomes "jj-mikey"; an empty or unusable title becomes "comic".
 * @param {string} [title]
 * @returns {string}
 */
export function safeName(title) {
  const base = String(title === undefined || title === null ? '' : title)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return base.slice(0, MAX_BASE).replace(/-+$/g, '') || 'comic';
}

/**
 * A two-digit page number for a zero-based page index: 0 gives "01".
 * Page 100 and up keeps every digit, so no two pages share a name.
 * @param {number} index zero-based page index
 * @returns {string}
 */
export function pageNumber(index) {
  const n = Math.floor(Number(index));
  const page = Number.isFinite(n) && n >= 0 ? n + 1 : 1;
  return page < 10 ? `0${page}` : String(page);
}

/**
 * The file name for one exported page: "my-comic-page-03.png".
 * @param {{ title?: string }} comic
 * @param {number} index zero-based page index
 * @returns {string}
 */
export function pngFileName(comic, index) {
  return `${safeName(comic && comic.title)}-page-${pageNumber(index)}.png`;
}

/**
 * The file name for the zip of every page: "my-comic-pages.zip".
 * @param {{ title?: string }} comic
 * @returns {string}
 */
export function zipFileName(comic) {
  return `${safeName(comic && comic.title)}-pages.zip`;
}

/**
 * The name of one page inside that zip: "page-01.png", "page-02.png"...
 * Short names keep the zip tidy and in order on every computer.
 * @param {number} index zero-based page index
 * @returns {string}
 */
export function zipEntryName(index) {
  return `page-${pageNumber(index)}.png`;
}
