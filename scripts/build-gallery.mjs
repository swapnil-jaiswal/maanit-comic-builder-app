/**
 * Build the public gallery of published comics (plan B8 and item D3).
 *
 * A parent uploads a publication zip's files into `comics/<slug>/` on main. The
 * deploy workflow then builds the app into `dist/` and runs this script, which
 * copies each valid comic folder to `dist/comics/<slug>/` and writes
 * `dist/gallery/index.html`.
 *
 * The uploaded `index.html` is never published: this script writes its own
 * reader page from the checked title, credit and page list, and copies only
 * `cover.jpg`, `publication.json`, the page pictures and the flipbook sprite
 * pictures (`flip/sNNN.png`, a real PNG of at most 256 KB each) that
 * publication.json names. An uploaded file that carries a script therefore
 * cannot end up on the site.
 *
 * Usage: node scripts/build-gallery.mjs [comicsDir] [distDir]
 * Node built-ins only. Pure helpers are exported for the unit tests.
 */
/* global process, console */

import { readdir, readFile, mkdir, writeFile, copyFile, rm, stat, lstat, open } from 'node:fs/promises';
import { join, basename } from 'node:path';
import { pathToFileURL } from 'node:url';
import { pageFileNames } from '../src/packages/publish/names.js';
import { readerHtml, scriptJson } from '../src/packages/publish/reader.js';
import { cleanSpots, SOUND_IDS, MAX_SPOTS_PER_PAGE } from '../src/packages/publish/soundSpots.js';
import {
  cleanFlipBooks,
  cleanFlipSprites,
  isPngStart,
  MAX_SPRITE_BYTES,
  missingSprites,
} from '../src/packages/publish/flipData.js';
import { isKnownPageSize } from '../src/format/shapes.js';

/** Folder names we accept. Keeps paths and URLs simple and safe. */
export const SLUG_RE = /^[a-z0-9-]{1,40}$/;

/** No single file may be bigger than this (pages are compressed JPEGs). */
export const MAX_FILE_BYTES = 12 * 1024 * 1024;

/** No one comic folder may be bigger than this in total (plan B8). */
export const MAX_FOLDER_BYTES = 150 * 1024 * 1024;

/** The only files a published comic may contain, besides `pages/page-N.jpg`. */
const ALLOWED_FILES = new Set(['index.html', 'publication.json', 'cover.jpg']);
const PAGE_FILE_RE = /^pages\/page-\d{1,4}\.jpg$/;
/** A sprite picture a flipbook needs: `flip/s001.png`, three digits (plan P9). */
const FLIP_FILE_RE = /^flip\/s\d{3}\.png$/;

const PUBLICATION_FORMAT = 'comic-studio-publication';

/** The kinds of reading stop the reader knows. */
const STOP_KINDS = new Set(['title', 'panel', 'story', 'whole']);

/** No page is read in more pieces than this; more is a broken file. */
export const MAX_STOPS = 16;

/**
 * One reading stop as the reader may see it, or null when it is not sound.
 *
 * A stop is a fraction of the page: x and y inside 0..1, a width and height
 * above 0, and one of the three kinds. Only those five numbers travel on, so a
 * hand-edited publication.json cannot smuggle anything else into the page.
 * Numbers are checked as numbers, so a null (what JSON turns NaN into) or a
 * string is refused rather than read as 0.
 * @param {unknown} stop
 * @returns {{x: number, y: number, w: number, h: number,
 *   kind: 'title'|'panel'|'story'} | null}
 */
export function cleanStop(stop) {
  if (!stop || typeof stop !== 'object' || Array.isArray(stop)) return null;
  const numbers = [stop.x, stop.y, stop.w, stop.h];
  if (numbers.some((value) => typeof value !== 'number' || !Number.isFinite(value))) return null;
  const { x, y, w, h } = stop;
  if (x < 0 || x > 1 || y < 0 || y > 1) return null;
  if (w <= 0 || h <= 0) return null;
  if (!STOP_KINDS.has(stop.kind)) return null;
  return { x, y, w, h, kind: stop.kind };
}

/**
 * One page's reading stops, or null to read the page whole.
 *
 * A list with one unsound stop is refused as a whole rather than trimmed: a
 * trimmed list would silently hide part of the child's page, while a whole-page
 * stop hides nothing (plan v2 section 7: "invalid -> dropped -> whole pages").
 * @param {unknown} list
 * @returns {Array<{x: number, y: number, w: number, h: number, kind: string}> | null}
 */
export function cleanStops(list) {
  if (!Array.isArray(list) || list.length > MAX_STOPS) return null;
  const stops = [];
  for (const stop of list) {
    const clean = cleanStop(stop);
    if (!clean) return null;
    stops.push(clean);
  }
  return stops;
}

/**
 * The page size and the reading stops a publication.json carries, or null.
 *
 * The two travel together: the stops are fractions of that very page, so a
 * size this build does not know makes them meaningless. An old publication
 * (no size, no stops) gets null and is read page by page, as before.
 * @param {{pageSize?: unknown, stops?: unknown, pages: number}} data
 * @returns {{pageSize: {width: number, height: number}, stops: object[][]} | null}
 */
export function shapeDataOf(data) {
  if (!isKnownPageSize(data.pageSize) || !Array.isArray(data.stops)) return null;
  const pageSize = { width: data.pageSize.width, height: data.pageSize.height };
  const stops = [];
  for (let index = 0; index < data.pages; index += 1) {
    stops.push(cleanStops(data.stops[index]) || []);
  }
  return { pageSize, stops };
}

const ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

/**
 * Escape text for HTML. Everything that came from publication.json goes
 * through this, even when a check already limits its shape.
 * @param {unknown} value
 * @returns {string}
 */
export function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (c) => ESCAPES[c]);
}

/**
 * Tell the parent (in the Action log) why a folder was left out.
 * @param {string} message
 */
function warn(message) {
  console.warn(`build-gallery: ${message}`);
}

/**
 * Why cleanSpots() refused a spot, in words a parent can read in the Action
 * log. Only used to explain a drop that already happened; it never decides it.
 * @param {unknown} spot
 * @returns {string}
 */
function whyDropped(spot) {
  if (!spot || typeof spot !== 'object' || Array.isArray(spot)) return 'it is not a sound spot';
  if (typeof spot.sound !== 'string' || !SOUND_IDS.includes(spot.sound)) {
    return `the sound ${JSON.stringify(spot.sound)} is not one of ${SOUND_IDS.join(', ')}`;
  }
  const places = [spot.x, spot.y, spot.w, spot.h];
  if (places.some((value) => typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 1)) {
    return 'its place on the page is not four numbers from 0 to 1';
  }
  return 'its page is not a whole number from 0 up';
}

/**
 * The sound spots a publication.json carries, as the reader may see them
 * (next wave piece 25, plan section 2.3).
 *
 * The reader puts one 🔊 button over each sound word, so the gallery must hand
 * the spots on unchanged after a rebuild. They are checked with piece 7's
 * cleanSpots(): a whole page number, four fractions inside the page, a sound
 * the reader knows, at most 30 per page. A spot that fails is DROPPED with one
 * warning line, never repaired and never fatal, so a hand-edited publication
 * still publishes, with one button fewer. The list itself is left alone.
 *
 * An absent list (an old publication) or an empty one is no sounds, silently;
 * a page built then holds not one byte of the sounds' code.
 * @param {unknown} list the `sounds` from publication.json
 * @param {string} [slug] the comic, for the warning line
 * @returns {{ page: number, x: number, y: number, w: number, h: number, sound: string }[]}
 */
export function cleanSounds(list, slug = '') {
  if (list === undefined || list === null) return [];
  const where = slug ? `"${slug}"` : 'a comic';
  if (!Array.isArray(list)) {
    warn(`${where} has sounds that are not a list, so it gets no sound buttons.`);
    return [];
  }
  const spots = [];
  /** @type {Map<number, number>} */
  const perPage = new Map();
  list.forEach((spot, index) => {
    const one = cleanSpots([spot]);
    if (one.length === 0) {
      warn(`${where} has a sound spot (number ${index + 1}) dropped: ${whyDropped(spot)}.`);
      return;
    }
    const { page } = one[0];
    const count = perPage.get(page) || 0;
    if (count >= MAX_SPOTS_PER_PAGE) {
      warn(`${where} has a sound spot (number ${index + 1}) dropped: page ${page + 1} already has ${MAX_SPOTS_PER_PAGE} sounds.`);
      return;
    }
    perPage.set(page, count + 1);
    spots.push(one[0]);
  });
  return spots;
}

/**
 * Does this file start like a JPEG picture? Every page and the cover must
 * begin with the three bytes FF D8 FF (SOI and the first marker), so a
 * renamed text file can never be published as a page.
 * @param {Uint8Array | null | undefined} bytes the first bytes of the file
 * @returns {boolean}
 */
export function isJpegStart(bytes) {
  return Boolean(bytes) && bytes.length >= 3
    && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
}

/**
 * Read the first bytes of a file and check them.
 * @param {string} full
 * @returns {Promise<boolean>}
 */
async function readsAsJpeg(full) {
  const handle = await open(full, 'r');
  try {
    const head = new Uint8Array(3);
    const { bytesRead } = await handle.read(head, 0, 3, 0);
    return bytesRead === 3 && isJpegStart(head);
  } finally {
    await handle.close();
  }
}

/**
 * Read the first eight bytes of a file and check they are a PNG's. A sprite is
 * the one picture in a publication that is not a JPEG, and a renamed text file
 * must never be published as one (flipbook plan P9).
 * @param {string} full
 * @returns {Promise<boolean>}
 */
async function readsAsPng(full) {
  const handle = await open(full, 'r');
  try {
    const head = new Uint8Array(8);
    const { bytesRead } = await handle.read(head, 0, 8, 0);
    return bytesRead === 8 && isPngStart(head);
  } finally {
    await handle.close();
  }
}

/**
 * The flip data a publication.json carries, as the reader may have it (flipbook
 * plan P9, "Publish and gallery").
 *
 * The books and the sprite names are checked with piece P9's own cleaner, the
 * same one the publisher wrote them with, so a rebuilt reader page plays what
 * the child published and nothing else. A book that needs a picture the map
 * does not name is left out with one warning line: its page then shows the
 * still picture of frame 1, which is what a comic without a flipbook shows, so
 * nothing is drawn as a hole. Nothing here is ever fatal — an absent or broken
 * flipbook costs the animation, not the comic.
 * @param {unknown} flipbooks the `flipbooks` from publication.json
 * @param {unknown} flipSprites the `flipSprites` from publication.json
 * @param {number} pages the page count from publication.json
 * @param {string} [slug] the comic, for the warning lines
 * @returns {{flipbooks?: object[], flipSprites?: Record<string, string>}}
 */
export function cleanFlipData(flipbooks, flipSprites, pages, slug = '') {
  if (flipbooks === undefined && flipSprites === undefined) return {};
  const where = slug ? `"${slug}"` : 'a comic';
  const sprites = cleanFlipSprites(flipSprites);
  let books = cleanFlipBooks(flipbooks, pages);

  if (Array.isArray(flipbooks) && books.length < flipbooks.length) {
    warn(`${where} has ${flipbooks.length - books.length} flipbook(s) dropped: the data is not a flipbook this reader can play.`);
  }

  for (let i = books.length - 1; i >= 0; i -= 1) {
    const missing = missingSprites([books[i]], sprites);
    if (missing.length === 0) continue;
    warn(`${where} has a flipbook on page ${books[i].page + 1} dropped: its picture ${missing[0]} is not in publication.json.`);
    books = books.slice(0, i).concat(books.slice(i + 1));
  }

  // A file that names no sprite at all needs none; one that names sprites the
  // books do not use keeps them (they are its own files and are copied on).
  if (!books.length && !Object.keys(sprites).length) return {};
  const out = /** @type {{flipbooks?: object[], flipSprites?: Record<string, string>}} */ ({});
  if (books.length) out.flipbooks = books;
  if (Object.keys(sprites).length) out.flipSprites = sprites;
  return out;
}

/**
 * Read and check one comic folder's publication.json.
 *
 * Returns null (after a warning) unless the folder name, the JSON and the two
 * files the gallery needs are all present and sane.
 * @param {string} dir Absolute path to `comics/<slug>`.
 * @returns {Promise<null | {slug: string, title: string, credit: string, pages: number, published: string, dir: string}>}
 */
export async function readPublication(dir) {
  const slug = basename(dir);
  if (!SLUG_RE.test(slug)) {
    warn(`"${slug}" is skipped: the folder name must match /^[a-z0-9-]{1,40}$/.`);
    return null;
  }

  let raw;
  try {
    raw = await readFile(join(dir, 'publication.json'), 'utf8');
  } catch {
    warn(`"${slug}" is skipped: publication.json is missing.`);
    return null;
  }

  let data;
  try {
    data = JSON.parse(raw);
  } catch {
    warn(`"${slug}" is skipped: publication.json is not valid JSON.`);
    return null;
  }

  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    warn(`"${slug}" is skipped: publication.json must be an object.`);
    return null;
  }
  if (data.format !== PUBLICATION_FORMAT) {
    warn(`"${slug}" is skipped: format must be "${PUBLICATION_FORMAT}".`);
    return null;
  }
  if (data.version !== 1) {
    warn(`"${slug}" is skipped: version must be 1.`);
    return null;
  }
  if (typeof data.title !== 'string' || data.title.length < 1 || data.title.length > 80) {
    warn(`"${slug}" is skipped: title must be text of 1 to 80 characters.`);
    return null;
  }
  if (typeof data.credit !== 'string' || data.credit.length > 30) {
    warn(`"${slug}" is skipped: credit must be text of at most 30 characters.`);
    return null;
  }
  if (!Number.isInteger(data.pages) || data.pages < 1 || data.pages > 200) {
    warn(`"${slug}" is skipped: pages must be a whole number from 1 to 200.`);
    return null;
  }

  for (const name of ['index.html', 'cover.jpg']) {
    try {
      const info = await stat(join(dir, name));
      if (!info.isFile()) throw new Error('not a file');
    } catch {
      warn(`"${slug}" is skipped: ${name} is missing.`);
      return null;
    }
  }

  // Optional, and only used to sort the gallery: a bad date sorts last.
  const published = typeof data.published === 'string' && !Number.isNaN(Date.parse(data.published))
    ? data.published
    : '';

  // Page shapes (piece 12, plan v2 section 7): the phone reader needs the size
  // of a page and, per page, the pieces to show. Both are checked here, and
  // the keys are only present when they are sound, so an old publication looks
  // exactly as it did before.
  const shape = shapeDataOf({ pageSize: data.pageSize, stops: data.stops, pages: data.pages });

  // Sound spots (next wave piece 25): the reader can only make a noise if the
  // spot survives this rebuild, so the list is carried through, cleaned. Like
  // the shape data it is only present when it is sound, so a comic without
  // sounds is published as exactly the page it was before.
  const sounds = cleanSounds(data.sounds, slug);

  // Flipbooks (flipbook plan P9): the books and their sprite pictures, checked
  // with the same cleaner the publisher used. Both keys are only present when
  // there is something to play, so a comic without a flipbook is rebuilt as
  // exactly the page it was before.
  const flip = cleanFlipData(data.flipbooks, data.flipSprites, data.pages, slug);

  return {
    slug,
    title: data.title,
    credit: data.credit,
    pages: data.pages,
    published,
    dir,
    ...(shape || {}),
    ...(sounds.length ? { sounds } : {}),
    ...flip,
  };
}

/**
 * List every file in a comic folder, relative to it, with forward slashes.
 * Symlinked folders are listed as entries too, so they can be refused.
 * @param {string} dir
 * @returns {Promise<Array<{path: string, size: number, symlink: boolean}>>}
 */
async function listFiles(dir) {
  const out = [];
  const walk = async (current, prefix) => {
    const entries = await readdir(current, { withFileTypes: true });
    for (const entry of entries) {
      const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
      const full = join(current, entry.name);
      if (entry.isDirectory()) {
        await walk(full, rel);
        continue;
      }
      const info = await lstat(full);
      out.push({ path: rel, size: info.size, symlink: info.isSymbolicLink() });
    }
  };
  await walk(dir, '');
  return out;
}

/**
 * Check that a comic folder carries exactly the pages it says it does, the
 * sprite pictures it names, and nothing else.
 *
 * A published comic must never ship scripts or other files, a symlink could
 * point at something outside the folder, and every picture must really be a
 * JPEG (or, for a sprite, a real PNG), so any of those makes the comic
 * skipped. The page list must match `pageFileNames(pages)` exactly: no page
 * missing, no extra picture. The flip folder must match the sprite names
 * publication.json gives, exactly: no sprite missing, no extra picture, no
 * sprite bigger than 256 KB (flipbook plan P9).
 * @param {string} dir Absolute path to `comics/<slug>`.
 * @param {number} pages the page count from publication.json
 * @param {string[]} [spriteFiles] the sprite names from publication.json
 * @returns {Promise<{ok: boolean, problems: string[]}>}
 */
export async function checkFiles(dir, pages, spriteFiles = []) {
  const problems = [];
  let files;
  try {
    files = await listFiles(dir);
  } catch {
    return { ok: false, problems: ['the folder could not be read'] };
  }

  const expected = new Set(pageFileNames(pages));
  const expectedSprites = new Set(Array.isArray(spriteFiles) ? spriteFiles : []);
  const foundPages = [];
  const foundSprites = [];
  let totalBytes = 0;

  for (const file of files) {
    totalBytes += file.size;
    const isPage = PAGE_FILE_RE.test(file.path);
    const isSprite = FLIP_FILE_RE.test(file.path);
    const isPicture = isPage || isSprite || file.path === 'cover.jpg';
    if (file.symlink) {
      problems.push(`${file.path} is a symlink`);
      continue;
    }
    if (!isPicture && !ALLOWED_FILES.has(file.path)) {
      problems.push(`${file.path} is not part of a publication`);
    }
    if (file.size > MAX_FILE_BYTES) {
      problems.push(`${file.path} is bigger than ${MAX_FILE_BYTES / (1024 * 1024)} MB`);
    }
    if (isPage) foundPages.push(file.path);
    if (isSprite) {
      foundSprites.push(file.path);
      if (file.size > MAX_SPRITE_BYTES) {
        problems.push(`${file.path} is bigger than ${MAX_SPRITE_BYTES / 1024} KB`);
      }
      if (!(await readsAsPng(join(dir, file.path)))) {
        problems.push(`${file.path} is not a PNG picture`);
      }
      continue;
    }
    if (isPicture && !(await readsAsJpeg(join(dir, file.path)))) {
      problems.push(`${file.path} is not a JPEG picture (it must start with FF D8 FF)`);
    }
  }

  if (files.length === 0) problems.push('the folder is empty');
  if (totalBytes > MAX_FOLDER_BYTES) {
    problems.push(`the folder is bigger than ${MAX_FOLDER_BYTES / (1024 * 1024)} MB`);
  }
  for (const want of expected) {
    if (!foundPages.includes(want)) problems.push(`${want} is missing`);
  }
  for (const got of foundPages) {
    if (!expected.has(got)) problems.push(`${got} is not one of this comic's pages`);
  }
  for (const want of expectedSprites) {
    if (!foundSprites.includes(want)) problems.push(`${want} is missing`);
  }
  for (const got of foundSprites) {
    if (!expectedSprites.has(got)) problems.push(`${got} is not one of this comic's flip pictures`);
  }

  return { ok: problems.length === 0, problems };
}

/**
 * Order comics newest published date first; undated ones go last, by title.
 * Times are compared as numbers, and a missing date is -Infinity, which is
 * checked explicitly: subtracting two -Infinity values would give NaN.
 * @param {Array<{title: string, published: string}>} items
 */
function newestFirst(items) {
  const timeOf = (item) => {
    const time = Date.parse(item.published || '');
    return Number.isNaN(time) ? -Infinity : time;
  };
  return [...items].sort((a, b) => {
    const timeA = timeOf(a);
    const timeB = timeOf(b);
    if (timeA !== timeB) {
      if (timeA === -Infinity) return 1;
      if (timeB === -Infinity) return -1;
      return timeB - timeA;
    }
    return String(a.title).localeCompare(String(b.title));
  });
}

/**
 * The gallery index page: one self-contained HTML file, no JavaScript.
 * @param {Array<{slug: string, title: string, credit: string, published: string}>} items
 * @param {string} basePath Prefix for links, e.g. `../` from `dist/gallery/`.
 * @returns {string} HTML
 */
export function galleryHtml(items, basePath = '../') {
  const cards = newestFirst(items).map((item) => {
    const href = `${basePath}comics/${encodeURIComponent(item.slug)}/`;
    const cover = `${basePath}comics/${encodeURIComponent(item.slug)}/cover.jpg`;
    const credit = item.credit ? `<p class="credit">by ${escapeHtml(item.credit)}</p>` : '';
    return [
      `      <li class="card">`,
      `        <a href="${escapeHtml(href)}">`,
      `          <img src="${escapeHtml(cover)}" alt="" loading="lazy" decoding="async">`,
      `          <h2>${escapeHtml(item.title)}</h2>`,
      `          ${credit}`,
      `        </a>`,
      `      </li>`,
    ].join('\n');
  }).join('\n');

  const body = items.length === 0
    ? '      <p class="empty">No comics yet.</p>'
    : `      <ul class="grid">\n${cards}\n      </ul>`;

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src 'self'; style-src 'unsafe-inline'">
<title>Comic gallery</title>
<style>
  * { box-sizing: border-box; }
  body {
    margin: 0;
    padding: 24px;
    background: #fdf6e8;
    color: #2b2118;
    font: 18px/1.4 system-ui, sans-serif;
  }
  h1 { font-size: 30px; margin: 0 0 20px; }
  .grid, .card { margin: 0; padding: 0; list-style: none; }
  .grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(200px, 1fr));
    gap: 20px;
  }
  .card a {
    display: block;
    height: 100%;
    padding: 12px;
    border: 3px solid #2b2118;
    border-radius: 12px;
    background: #fff;
    color: inherit;
    text-decoration: none;
  }
  .card a:hover, .card a:focus { border-color: #d4553b; }
  .card img {
    display: block;
    width: 100%;
    aspect-ratio: 3 / 4;
    object-fit: cover;
    border-radius: 8px;
    background: #eee;
  }
  .card h2 { font-size: 20px; margin: 10px 0 4px; }
  .credit { margin: 0; font-size: 18px; color: #5a4a3c; }
  .empty { font-size: 18px; }
</style>
</head>
<body>
  <h1>Comic gallery</h1>
${body}
</body>
</html>
`;
}

/**
 * The shape-data block this file writes, found by its id so it can be replaced
 * rather than added next to the old one (review fix 5).
 */
const SHAPE_DATA_BLOCK = /[ \t]*<script type="application\/json" id="reader-shape-data">[\s\S]*?<\/script>\n?/;

/**
 * A reader page that carries the page size and the reading stops.
 *
 * readerHtml() embeds them itself from page shapes piece 11 on. Until that
 * lands in this build it is given them and quietly drops them, which would
 * publish stops that never reach the phone; so the numbers are also written
 * into the page as a JSON block, through scriptJson(), so a value can never
 * close the tag.
 *
 * The block is found by its id and REPLACED (review fix 5): the old version
 * skipped the work whenever the HTML already held the stops JSON anywhere in
 * it, which it always does once the reader script is in the page, so a comic
 * re-published at another page size kept the old size for ever. Replacing by id
 * also means the block is never written twice.
 * @param {string} html the reader page as readerHtml() made it
 * @param {{width: number, height: number}} pageSize
 * @param {object[][]} stops
 * @returns {string}
 */
export function withReaderData(html, pageSize, stops) {
  const block = `  <script type="application/json" id="reader-shape-data">${scriptJson({ pageSize, stops })}</script>\n`;
  if (SHAPE_DATA_BLOCK.test(html)) return html.replace(SHAPE_DATA_BLOCK, () => block);
  const end = html.lastIndexOf('</body>');
  if (end < 0) return html + block;
  return `${html.slice(0, end)}${block}${html.slice(end)}`;
}

/**
 * Publish one checked comic: cover, publication.json, the page pictures and any
 * flipbook sprite pictures are copied, and the reader page is written from the
 * checked values. The uploaded `index.html` is left behind on purpose.
 * @param {{slug: string, title: string, credit: string, pages: number, dir: string,
 *   pageSize?: {width: number, height: number}, stops?: object[][],
 *   sounds?: object[], flipbooks?: object[], flipSprites?: Record<string, string>}} item
 * @param {string} distDir
 */
async function publishComic(item, distDir) {
  const target = join(distDir, 'comics', item.slug);
  await rm(target, { recursive: true, force: true });
  await mkdir(join(target, 'pages'), { recursive: true });
  await copyFile(join(item.dir, 'cover.jpg'), join(target, 'cover.jpg'));
  await copyFile(join(item.dir, 'publication.json'), join(target, 'publication.json'));
  const pageFiles = pageFileNames(item.pages);
  for (const page of pageFiles) {
    await copyFile(join(item.dir, page), join(target, page));
  }
  // Flipbook sprites (flipbook plan P9) are the only new picture kind; each is
  // copied under the very name publication.json gives it, so the reader's
  // lookup and the file on the site can never drift apart.
  const flipSprites = item.flipSprites && typeof item.flipSprites === 'object' ? item.flipSprites : {};
  const spriteFiles = [...new Set(Object.values(flipSprites))];
  if (spriteFiles.length) {
    await mkdir(join(target, 'flip'), { recursive: true });
    for (const name of spriteFiles) {
      await copyFile(join(item.dir, name), join(target, name));
    }
  }
  // The gallery writes its own reader page. With a page size and stops it is a
  // phone reader that shows one picture at a time; without them it is exactly
  // the page it was before page shapes.
  const shape = item.pageSize && item.stops ? { pageSize: item.pageSize, stops: item.stops } : {};
  // The sound spots travel with them (next wave piece 25) and are only handed
  // on when there are some, so a comic without sounds gets the page it had.
  const sounds = Array.isArray(item.sounds) && item.sounds.length ? { sounds: item.sounds } : {};
  // The flip data travels on unchanged in kind: a comic without a flipbook gets
  // the page it had, not one byte more (flipbook plan P9).
  const flip = Array.isArray(item.flipbooks) && item.flipbooks.length
    ? { flipbooks: item.flipbooks, spriteFiles: flipSprites }
    : {};
  let html = readerHtml({ title: item.title, credit: item.credit, pageFiles, ...shape, ...sounds, ...flip });
  if (shape.pageSize) html = withReaderData(html, shape.pageSize, shape.stops);
  await writeFile(join(target, 'index.html'), html, 'utf8');
}

/**
 * Find the comics in `comicsDir`, read them, publish the good ones to
 * `distDir/comics/` and write `distDir/gallery/index.html`.
 * @param {string} comicsDir Folder of `<slug>/` publication folders.
 * @param {string} distDir The built site.
 * @returns {Promise<{built: string[], skipped: string[]}>}
 */
export async function main(comicsDir, distDir) {
  let entries = [];
  try {
    entries = await readdir(comicsDir, { withFileTypes: true });
  } catch (error) {
    if (error.code !== 'ENOENT' && error.code !== 'ENOTDIR') throw error;
    warn(`no ${comicsDir} folder, so the gallery will be empty.`);
  }

  const items = [];
  const skipped = [];
  const names = entries.filter((e) => e.isDirectory()).map((e) => e.name).sort();

  for (const name of names) {
    const dir = join(comicsDir, name);
    const publication = await readPublication(dir);
    if (!publication) {
      skipped.push(name);
      continue;
    }
    const files = await checkFiles(
      dir,
      publication.pages,
      publication.flipSprites ? Object.values(publication.flipSprites) : [],
    );
    if (!files.ok) {
      warn(`"${name}" is skipped: ${files.problems.join('; ')}.`);
      skipped.push(name);
      continue;
    }
    items.push(publication);
  }

  for (const item of items) {
    await publishComic(item, distDir);
  }

  await mkdir(join(distDir, 'gallery'), { recursive: true });
  await writeFile(join(distDir, 'gallery', 'index.html'), galleryHtml(items, '../'), 'utf8');

  console.log(`build-gallery: ${items.length} comic(s) in the gallery, ${skipped.length} skipped.`);
  return { built: items.map((item) => item.slug), skipped };
}

/** Run only when this file is executed directly, not when a test imports it. */
const runDirectly = process.argv[1] !== undefined
  && import.meta.url === pathToFileURL(process.argv[1]).href;

if (runDirectly) {
  const [comicsDir = 'comics', distDir = 'dist'] = process.argv.slice(2);
  main(comicsDir, distDir).catch((error) => {
    console.error(`build-gallery: ${error && error.message ? error.message : error}`);
    process.exitCode = 1;
  });
}
