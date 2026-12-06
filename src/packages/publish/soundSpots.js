/**
 * Sound spots: where the published reader puts its 🔊 buttons (next wave,
 * piece 7; plan NEXT-WAVE-PLAN section 2.3).
 *
 * A sound word (sfx) may carry a `sound` from a fixed list. The editor plays
 * nothing; only the published reader makes a noise, and only when the child
 * taps the word. This file works out where those taps are, from the comic
 * alone: one small rectangle per sound word, in fractions of the page (0..1,
 * four decimals), so the reader needs no page units and no knowledge of
 * shapes. The same numbers are carried in publication.json, which the gallery
 * builder reads back and checks with cleanSpots().
 *
 * Pure: no DOM, no Fabric.js, no editor, no audio.
 */
import { PAGE_SIZES, isKnownPageSize, shapeOf } from '../../format/shapes.js';
import { SOUND_IDS } from '../../format/look.js';

/**
 * The sounds a sound word can make, from the one list the format owns
 * (src/format/look.js, sfx.sound). Re-exported here so this module keeps its
 * own import and there is only ever one list.
 */
export { SOUND_IDS };

/** A published page carries no more than this many sound spots. */
export const MAX_SPOTS_PER_PAGE = 30;

/** The spots are no finer than this on a published page. */
const PLACES = 4;

/**
 * The page size of a comic, from the shapes module. A comic without a usable
 * size is read as Tall, which is what an old comic is.
 * @param {{ page?: { width: number, height: number } }} comic
 * @returns {{ width: number, height: number }}
 */
function pageSizeOf(comic) {
  const page = comic && comic.page;
  if (isKnownPageSize(page)) return PAGE_SIZES[shapeOf(page)];
  if (page && Number(page.width) > 0 && Number(page.height) > 0) {
    return { width: Number(page.width), height: Number(page.height) };
  }
  return PAGE_SIZES.tall;
}

/** Four decimals, never negative zero. @param {number} value @returns {number} */
function round(value) {
  const rounded = Math.round(value * 10 ** PLACES) / 10 ** PLACES;
  return Object.is(rounded, -0) ? 0 : rounded;
}

/** @param {unknown} value @returns {number} */
function num(value) {
  const number = Number(value);
  return Number.isFinite(number) ? number : 0;
}

/**
 * The box an object covers once it is turned about its top-left corner, the
 * same corner Fabric.js uses (the maths of panels/effective.js and
 * publish/panelOrder.js).
 * @param {object} object
 * @returns {{ x: number, y: number, w: number, h: number }}
 */
function rotatedBounds(object) {
  const w = num(object.w);
  const h = num(object.h);
  const x = num(object.x);
  const y = num(object.y);
  const degrees = num(object.rotation);
  if (!degrees) return { x, y, w, h };
  const rad = (degrees * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  /** @type {number[]} */
  const xs = [];
  /** @type {number[]} */
  const ys = [];
  for (const [px, py] of [[0, 0], [w, 0], [w, h], [0, h]]) {
    xs.push(x + px * cos - py * sin);
    // Each corner's y comes from y, not from x: reading x here put a rotated
    // word's button up to a whole page away from the word.
    ys.push(y + px * sin + py * cos);
  }
  const minX = Math.min(...xs);
  const minY = Math.min(...ys);
  return { x: minX, y: minY, w: Math.max(...xs) - minX, h: Math.max(...ys) - minY };
}

/**
 * One box as fractions of the page, clamped so a word that hangs off the page
 * still reads as 0..1.
 * @param {{ x: number, y: number, w: number, h: number }} box
 * @param {{ width: number, height: number }} pageSize
 * @param {number} pageIndex
 * @param {string} sound
 * @returns {{ page: number, x: number, y: number, w: number, h: number, sound: string }}
 */
function toSpot(box, pageSize, pageIndex, sound) {
  const clamp = (value) => Math.min(Math.max(value, 0), 1);
  const left = clamp(box.x / pageSize.width);
  const top = clamp(box.y / pageSize.height);
  const right = clamp((box.x + box.w) / pageSize.width);
  const bottom = clamp((box.y + box.h) / pageSize.height);
  return {
    page: pageIndex,
    x: round(left),
    y: round(top),
    w: round(Math.max(right - left, 0)),
    h: round(Math.max(bottom - top, 0)),
    sound,
  };
}

/**
 * Every sound word on one page that has a known sound, in page order, as the
 * box the published reader puts its button on.
 *
 * @param {{ page?: { width: number, height: number }, pages?: object[] }} comic
 * @param {number} pageIndex
 * @returns {{ page: number, x: number, y: number, w: number, h: number, sound: string }[]}
 */
export function soundSpots(comic, pageIndex) {
  const pages = comic && Array.isArray(comic.pages) ? comic.pages : [];
  const page = pages[pageIndex];
  if (!page || !Array.isArray(page.objects)) return [];
  const pageSize = pageSizeOf(comic);
  /** @type {{ page: number, x: number, y: number, w: number, h: number, sound: string }[]} */
  const spots = [];
  for (const object of page.objects) {
    if (spots.length >= MAX_SPOTS_PER_PAGE) break;
    if (!object || object.type !== 'sfx') continue;
    if (typeof object.sound !== 'string' || !SOUND_IDS.includes(object.sound)) continue;
    const box = rotatedBounds(object);
    if (![box.x, box.y, box.w, box.h].every(Number.isFinite)) continue;
    spots.push(toSpot(box, pageSize, pageIndex, object.sound));
  }
  return spots;
}

/**
 * @param {unknown} value
 * @returns {boolean} a plain object (not an array, not null)
 */
function isObj(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** @param {unknown} value @returns {boolean} */
function inUnit(value) {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 1;
}

/**
 * Check a `sounds` list read back from publication.json, for the gallery
 * builder: keep only well-formed spots (whole page number, known sound, four
 * numbers between 0 and 1) and at most 30 per page, in the order they came.
 *
 * Anything else is dropped rather than repaired: a publication with a broken
 * spot is still readable, it just has one button fewer. The list is never
 * changed and the kept spots are copied.
 *
 * @param {unknown} list
 * @returns {{ page: number, x: number, y: number, w: number, h: number, sound: string }[]}
 */
export function cleanSpots(list) {
  if (!Array.isArray(list)) return [];
  /** @type {{ page: number, x: number, y: number, w: number, h: number, sound: string }[]} */
  const spots = [];
  /** @type {Map<number, number>} */
  const perPage = new Map();
  for (const spot of list) {
    if (!isObj(spot)) continue;
    const { page, x, y, w, h, sound } = /** @type {Record<string, unknown>} */ (spot);
    if (typeof page !== 'number' || !Number.isInteger(page) || page < 0) continue;
    if (![x, y, w, h].every(inUnit)) continue;
    if (typeof sound !== 'string' || !SOUND_IDS.includes(sound)) continue;
    const count = perPage.get(page) || 0;
    if (count >= MAX_SPOTS_PER_PAGE) continue;
    perPage.set(page, count + 1);
    spots.push({ page, x, y, w, h, sound });
  }
  return spots;
}
