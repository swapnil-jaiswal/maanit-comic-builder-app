/**
 * publication.json: the little note that tells the gallery what this folder
 * is (plan B7). It names no project file, no picture bytes and no characters,
 * only what a visitor may see.
 *
 * Since page shapes v3 it also carries the two things the phone reader needs
 * and cannot know without the comic: the size of a page (Tall, Wide or Square
 * — one size for the whole publication) and, for every page, the reading
 * stops (page shapes piece 10, plan v2 section 7).
 */
import { PAGE_SIZES } from '../../format/shapes.js';
import { readingStops } from './panelOrder.js';

/**
 * A date as YYYY-MM-DD, in the family's own timezone (that is the day the
 * child pressed Publish). A broken Date falls back to today.
 * @param {Date} [date]
 * @returns {string}
 */
export function isoDate(date) {
  const when = date instanceof Date && !Number.isNaN(date.getTime()) ? date : new Date();
  const pad = (n) => (n < 10 ? `0${n}` : String(n));
  return `${when.getFullYear()}-${pad(when.getMonth() + 1)}-${pad(when.getDate())}`;
}

/**
 * The page size of a comic, as plain numbers for the file. A comic without a
 * usable size is written as Tall, which is what an old publication is.
 * @param {{ page?: { width: number, height: number } }} comic
 * @returns {{ width: number, height: number }}
 */
export function pageSizeOf(comic) {
  const page = comic && comic.page;
  if (page && Number(page.width) > 0 && Number(page.height) > 0) {
    return { width: Number(page.width), height: Number(page.height) };
  }
  return { width: PAGE_SIZES.tall.width, height: PAGE_SIZES.tall.height };
}

/**
 * The shape facts of a whole comic for publication.json: the page size once,
 * and one list of reading stops per page, in page order.
 *
 * Publishing must never change the comic, and the reading stops work on a page
 * (they may flag one `uncovered`), so every page is copied before it is asked.
 *
 * A page the reader flagged `uncovered` has something on it that no stop shows.
 * The pictures are still read first, and the whole page is added at the very
 * end, so the child is never shown a page with part of their drawing missing.
 * @param {{ page?: { width: number, height: number }, pages?: object[] }} comic
 * @returns {{ pageSize: { width: number, height: number }, stops: object[][] }}
 */
export function publicationStops(comic) {
  const pages = comic && Array.isArray(comic.pages) ? comic.pages : [];
  return {
    pageSize: pageSizeOf(comic),
    stops: pages.map((page) => {
      const copy = { ...page };
      const stops = readingStops(comic, copy);
      return copy.uncovered ? withWholePage(stops) : stops;
    }),
  };
}

/** The whole page, as the last stop a phone reader shows. */
const WHOLE_PAGE_STOP = Object.freeze({ x: 0, y: 0, w: 1, h: 1, kind: 'whole' });

/**
 * Append the whole page as the last stop, unless the page is already shown
 * whole (a splash page, or any page whose one stop is the whole page).
 * @param {Array<{ x: number, y: number, w: number, h: number, kind: string }>} stops
 * @returns {Array<{ x: number, y: number, w: number, h: number, kind: string }>}
 */
function withWholePage(stops) {
  const last = stops[stops.length - 1];
  if (last && last.x === 0 && last.y === 0 && last.w === 1 && last.h === 1) return stops;
  return stops.concat([{ ...WHOLE_PAGE_STOP }]);
}

/**
 * The text of publication.json.
 *
 * `sounds` (piece 24) are the reader's 🔊 spots. A sound is a version 4
 * field, written only when there is one: without a spot the text is exactly
 * what it was before, so an old publication keeps its size.
 *
 * `flipbooks` and `flipSprites` (flipbook plan P9) are the two optional fields
 * that let the gallery rebuild a reader which plays the comic's flipbooks: the
 * books (page, box and playbook each) and the sprite key → `flip/sNNN.png`
 * map. Both are written only when there are books, and the file stays version
 * 1; a comic with no flipbook is byte-for-byte the file it was before.
 * @param {{ title?: string, credit?: string, pages?: number, date?: Date,
 *   pageSize?: { width: number, height: number }, stops?: object[][],
 *   sounds?: object[], flipbooks?: object[], flipSprites?: Record<string, string> }} info
 * @returns {string}
 */
export function publicationJson({
  title, credit, pages, date, pageSize, stops, sounds, flipbooks, flipSprites,
} = {}) {
  const count = Math.floor(Number(pages));
  const doc = {
    format: 'comic-studio-publication',
    version: 1,
    title: String(title === undefined || title === null ? '' : title),
    credit: String(credit === undefined || credit === null ? '' : credit),
    pages: Number.isFinite(count) && count > 0 ? count : 0,
    published: isoDate(date),
  };
  const size = usablePageSize(pageSize);
  if (size) {
    doc.pageSize = size;
    // Reading stops belong to the page size they were worked out for, so the
    // two travel together; a file without a size keeps the old shape.
    const lists = Array.isArray(stops) ? stops : [];
    doc.stops = doc.pages === 0 ? [] : lists.slice(0, doc.pages).map((list) => (Array.isArray(list) ? list : []));
    while (doc.stops.length < doc.pages) doc.stops.push([]);
  }
  const spots = Array.isArray(sounds) ? sounds : [];
  if (spots.length) doc.sounds = spots;
  const books = Array.isArray(flipbooks) ? flipbooks : [];
  if (books.length) {
    doc.flipbooks = books;
    /** @type {Record<string, string>} */
    const sprites = {};
    if (flipSprites && typeof flipSprites === 'object' && !Array.isArray(flipSprites)) {
      for (const [key, file] of Object.entries(flipSprites)) {
        if (typeof file === 'string' && file) sprites[key] = file;
      }
    }
    if (Object.keys(sprites).length) doc.flipSprites = sprites;
  }
  return `${JSON.stringify(doc, null, 2)}\n`;
}

/**
 * A page size as the reader may see it, or null when it is not two positive
 * numbers.
 * @param {{ width?: unknown, height?: unknown } | undefined} pageSize
 * @returns {{ width: number, height: number } | null}
 */
function usablePageSize(pageSize) {
  if (!pageSize || typeof pageSize !== 'object') return null;
  const width = Number(pageSize.width);
  const height = Number(pageSize.height);
  if (!(width > 0) || !(height > 0)) return null;
  return { width, height };
}
