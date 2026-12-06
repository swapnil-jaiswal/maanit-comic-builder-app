/**
 * Colours for the drawing bar (wave piece 17): a 24-swatch palette, the
 * child's own saved colours in this browser, and the eyedropper rule.
 *
 * Pure data and pure functions: no DOM, no Fabric, no comic, so it is tested
 * directly in Vitest (test/packages/drawing-colours.test.js). The drawing bar
 * (drawing/bar.js) and the eyedropper tool (drawing/index.js) call these.
 *
 * Colours are always `#rrggbb` lower case, the form the comic format keeps.
 */
import { segmentDistance } from './geometry.js';

/** Any case, for input from a picker or an older saved list. */
const HEX_ANY = /^#[0-9a-fA-F]{6}$/;

/**
 * The 24 colours a child chooses from. Names are one plain word (two at
 * most) so they read out well as a button label.
 *
 * The colours the drawing bar already offered are all kept, unchanged, so
 * nobody loses a favourite: black, red, blue, green, yellow, purple, orange,
 * brown (drawing/index.js COLORS).
 * @type {{ color: string, name: string }[]}
 */
export const PALETTE = [
  { color: '#000000', name: 'Black' },
  { color: '#ffffff', name: 'White' },
  { color: '#9e9e9e', name: 'Grey' },
  { color: '#cfd8dc', name: 'Silver' },
  { color: '#e53935', name: 'Red' },
  { color: '#f06292', name: 'Pink' },
  { color: '#c2185b', name: 'Rose' },
  { color: '#ffab91', name: 'Peach' },
  { color: '#fb8c00', name: 'Orange' },
  { color: '#f0b429', name: 'Gold' },
  { color: '#fdd835', name: 'Yellow' },
  { color: '#fff8e1', name: 'Cream' },
  { color: '#d7b899', name: 'Tan' },
  { color: '#6d4c41', name: 'Brown' },
  { color: '#c0ca33', name: 'Lime' },
  { color: '#43a047', name: 'Green' },
  { color: '#1b5e20', name: 'Dark green' },
  { color: '#a5d6a7', name: 'Mint' },
  { color: '#00897b', name: 'Teal' },
  { color: '#81d4fa', name: 'Sky' },
  { color: '#1e88e5', name: 'Blue' },
  { color: '#283593', name: 'Navy' },
  { color: '#8e24aa', name: 'Purple' },
  { color: '#b39ddb', name: 'Lilac' },
];

/** How many of the child's own colours are remembered (newest first). */
export const MAX_SAVED = 12;
/** The localStorage key for saved colours; this browser only, never the comic. */
export const SAVED_KEY = 'cs-saved-colours';

/** How near, in page units, a tap must be to a line to take its colour. */
const LINE_REACH = 12;
/** A pixel fainter than this (0..255 alpha) counts as "nothing there". */
const MIN_ALPHA = 10;

/**
 * One channel of a canvas pixel as two hex digits.
 * @param {number} n
 * @returns {string}
 */
function channel(n) {
  const value = Math.max(0, Math.min(255, Math.round(Number(n) || 0)));
  return value.toString(16).padStart(2, '0');
}

/**
 * `[r, g, b, a]` from a canvas, or three numbers, as `#rrggbb`.
 * Out-of-range values (a canvas may hand back 0..255 floats) are rounded and
 * clamped, so the result always matches the format.
 * @param {number[]|number} r red 0..255, or the whole pixel as a list
 * @param {number} [g]
 * @param {number} [b]
 * @returns {string} lower-case `#rrggbb`
 */
export function rgbToHex(r, g, b) {
  if (Array.isArray(r)) return `#${channel(r[0])}${channel(r[1])}${channel(r[2])}`;
  return `#${channel(r)}${channel(g)}${channel(b)}`;
}

/**
 * A colour in the one form everything else uses, or null when it is not a
 * colour at all (a half-typed hex, a colour name, undefined).
 * @param {unknown} value
 * @returns {string|null} lower-case `#rrggbb`, or null
 */
export function cleanHex(value) {
  if (typeof value !== 'string') return null;
  const text = value.trim();
  return HEX_ANY.test(text) ? text.toLowerCase() : null;
}

/**
 * Keep only real colours, in order, without repeats, at most MAX_SAVED.
 * @param {unknown} list anything that came out of localStorage
 * @returns {string[]}
 */
function cleanList(list) {
  if (!Array.isArray(list)) return [];
  const out = [];
  for (const item of list) {
    const hex = cleanHex(item);
    if (hex && !out.includes(hex)) out.push(hex);
    if (out.length >= MAX_SAVED) break;
  }
  return out;
}

/**
 * The browser's localStorage, or null when there is none or it is blocked.
 * @returns {Storage|null}
 */
function defaultStorage() {
  try {
    return typeof globalThis !== 'undefined' && globalThis.localStorage ? globalThis.localStorage : null;
  } catch {
    // Touching localStorage throws when the browser blocks it.
    return null;
  }
}

/**
 * The child's saved colours, newest first.
 * Broken JSON, a list that is not a list, junk entries and a blocked storage
 * all give `[]`; nothing here ever throws.
 * @param {Storage|null} [storage] defaults to this browser's localStorage
 * @returns {string[]} up to MAX_SAVED `#rrggbb` colours
 */
export function savedColours(storage = defaultStorage()) {
  if (!storage || typeof storage.getItem !== 'function') return [];
  try {
    const raw = storage.getItem(SAVED_KEY);
    if (!raw) return [];
    return cleanList(JSON.parse(raw));
  } catch {
    return [];
  }
}

/**
 * Remember a colour: newest first, no repeats, at most MAX_SAVED (the oldest
 * falls off the end). A value that is not `#rrggbb` is ignored and the list
 * stays as it was. Saving to a blocked storage still returns the new list, so
 * the swatch shows this session even when it cannot be remembered.
 * @param {Storage|null} [storage] defaults to this browser's localStorage
 * @param {string} hex the colour to remember
 * @returns {string[]} the list after saving
 */
export function saveColour(storage = defaultStorage(), hex) {
  // Called as saveColour(hex) by mistake: treat it as (storage, hex).
  if (typeof storage === 'string' && hex === undefined) {
    hex = storage;
    storage = defaultStorage();
  }
  const colour = cleanHex(hex);
  if (!colour) return savedColours(storage);
  const next = [colour, ...savedColours(storage).filter((c) => c !== colour)].slice(0, MAX_SAVED);
  try {
    if (storage && typeof storage.setItem === 'function') storage.setItem(SAVED_KEY, JSON.stringify(next));
  } catch {
    // Private window or full disk: the colour is used now but not remembered.
  }
  return next;
}

/**
 * Is the point inside the stroke's closed outline? Even-odd ray casting, the
 * same rule a filled path follows when it crosses itself.
 * @param {number[]} points flat [x, y, ...] in the same units as x and y
 * @param {number} x
 * @param {number} y
 * @returns {boolean}
 */
function insideStroke(points, x, y) {
  if (!Array.isArray(points) || points.length < 8) return false;
  let inside = false;
  const n = points.length;
  for (let i = 0, j = n - 2; i < n; j = i, i += 2) {
    const xi = points[i];
    const yi = points[i + 1];
    const xj = points[j];
    const yj = points[j + 1];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/**
 * How far the point is from the stroke's ink, in page units. A one-point dot
 * is just that point.
 * @param {{ width?: number, points: number[] }} stroke
 * @param {number} x
 * @param {number} y
 * @returns {number} distance to the nearest piece, or Infinity when empty
 */
function distanceToStroke(stroke, x, y) {
  const points = stroke.points;
  if (!Array.isArray(points) || points.length < 2) return Infinity;
  if (points.length === 2) return Math.hypot(x - points[0], y - points[1]);
  let best = Infinity;
  for (let i = 0; i + 3 < points.length; i += 2) {
    const d = segmentDistance(x, y, points[i], points[i + 1], points[i + 2], points[i + 3]);
    if (d < best) best = d;
  }
  return best;
}

/**
 * The colour under a tap, in the eyedropper's order:
 *   1. the fill of a filled closed stroke the tap is inside (a fill beats a
 *      line drawn over it, whatever the stacking order);
 *   2. the colour of the nearest-by-stacking stroke within 12 page units
 *      (topmost stroke wins when two are equally near);
 *   3. the page pixel under the tap, when one was read and it is not nearly
 *      transparent.
 * Nothing there gives null, so the child's colour stays as it was.
 *
 * `hit.strokes` are the page's strokes in stacking order, bottom first, in
 * page units (what drawing/session.js pageStrokes() builds); `hit.pixel` is
 * `[r, g, b, a]` from the lower canvas at the tap, or null when the caller
 * did not read one (the drawing bar can pass null when it already has a hit).
 * @param {{ strokes?: {color: string, width?: number, points: number[], fill?: string}[],
 *   x?: number, y?: number, pixel?: number[]|null }|null} hit
 * @returns {string|null} lower-case `#rrggbb`, or null
 */
export function pickColour(hit) {
  if (!hit) return null;
  const strokes = Array.isArray(hit.strokes) ? hit.strokes : [];
  const x = Number(hit.x);
  const y = Number(hit.y);

  // 1. A fill, topmost first.
  for (let i = strokes.length - 1; i >= 0; i -= 1) {
    const stroke = strokes[i];
    if (!stroke || !stroke.fill) continue;
    const fill = cleanHex(stroke.fill);
    if (fill && insideStroke(stroke.points, x, y)) return fill;
  }

  // 2. A line, topmost first, within reach of the tap.
  for (let i = strokes.length - 1; i >= 0; i -= 1) {
    const stroke = strokes[i];
    if (!stroke) continue;
    const colour = cleanHex(stroke.color);
    if (!colour) continue;
    const width = typeof stroke.width === 'number' && stroke.width > 0 ? stroke.width : 0;
    if (distanceToStroke(stroke, x, y) <= LINE_REACH + width / 2) return colour;
  }

  // 3. The pixel itself.
  const pixel = hit.pixel;
  if (!Array.isArray(pixel) || pixel.length < 3) return null;
  const alpha = pixel.length > 3 ? Number(pixel[3]) : 255;
  if (!(alpha >= MIN_ALPHA)) return null;
  return rgbToHex(pixel);
}
