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

/** Longest title the gallery accepts, in characters. */
const MAX_TITLE = 80;

/** The title used when the name box is empty. */
const FALLBACK_TITLE = 'My comic';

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
 * The title a publication really carries: trimmed, at most 80 characters (the
 * gallery refuses anything longer) and never empty, because the name box may
 * be left blank.
 * @param {string} [text]
 * @returns {string}
 */
export function publishTitle(text) {
  const clean = String(text === undefined || text === null ? '' : text).trim().slice(0, MAX_TITLE).trim();
  return clean || FALLBACK_TITLE;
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

/**
 * The name of one sprite picture inside the zip, from its 1-based number:
 * "flip/s001.png". Three digits, so one publication names up to 999 sprites
 * and they sort in the order the flipbooks ask for them (flipbook plan P9).
 * @param {number} index 1 for the first sprite
 * @returns {string}
 */
export function spriteFileName(index) {
  const at = Math.floor(Number(index));
  const number = Number.isFinite(at) ? Math.min(999, Math.max(1, at)) : 1;
  return `flip/s${String(number).padStart(3, '0')}.png`;
}

/** Every page's file name, in reading order. @param {number} total */
export function pageFileNames(total) {
  const count = Number.isFinite(Math.floor(Number(total))) ? Math.max(0, Math.floor(Number(total))) : 0;
  const out = [];
  for (let i = 0; i < count; i++) out.push(pageFileName(i, count));
  return out;
}

/**
 * Every zip entry name, in the order they are written.
 *
 * Each entry sits inside one folder named after the slug, so unzipping gives a
 * single `<slug>` folder the parent can drag onto `comics/` (GitHub's "Upload
 * files" page keeps the folders of a dragged folder, and has no box for a
 * folder name).
 *
 * Sprite pictures come last and only when a flipbook needs them, so a comic
 * without one has exactly the entry names it had before (flipbook plan P9).
 * @param {string} slug the folder name, from slugify()
 * @param {string[]} pageFiles from pageFileNames()
 * @param {string[]} [spriteFiles] from spriteFileName(), in the order to write them
 * @returns {string[]}
 */
export function zipEntryNames(slug, pageFiles, spriteFiles) {
  const folder = String(slug === undefined || slug === null ? '' : slug) || FALLBACK_SLUG;
  const pages = Array.isArray(pageFiles) ? pageFiles : [];
  const sprites = Array.isArray(spriteFiles) ? spriteFiles : [];
  return [
    `${folder}/index.html`,
    `${folder}/cover.jpg`,
    `${folder}/publication.json`,
    ...pages.map((name) => `${folder}/${name}`),
    ...sprites.map((name) => `${folder}/${name}`),
  ];
}
