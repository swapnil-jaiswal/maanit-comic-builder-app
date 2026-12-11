/**
 * One picture holding four poses, split back into four pictures (plan B2).
 *
 * ChatGPT draws a 2x2 sheet for a character: four poses on one plain white
 * picture. This module cuts that sheet into its four cells, takes the plain
 * background off each cell and trims every one to the pose itself, so each
 * picture lands in a panel the way a single pose always did.
 *
 * Pure, with no DOM and no Fabric: plain RGBA arrays only, so
 * test/packages/pose-sheet.test.js can check the whole thing in a node
 * environment. Nothing here sends anything anywhere: the app has no key, no
 * account and no network call.
 */

import { removeBackground, trimTransparent } from './background.js';
import { POSES, MAX_PROMPT_FIELD } from './prompt.js';

/** How many poses a sheet holds across and down (the sheet ChatGPT is asked for). */
export const SHEET_COLS = 2;
export const SHEET_ROWS = 2;

/**
 * The picture's cells, in reading order (left to right, then down).
 *
 * Every edge is worked out with floor(i * size / count), so the cells cover
 * the whole picture with no gap and no overlap, and an odd size (401 wide,
 * two cells) leaves the spare pixel in the last cell rather than dropping it.
 * @param {number} width  picture width in px
 * @param {number} height picture height in px
 * @param {number} [cols] how many cells across
 * @param {number} [rows] how many cells down
 * @returns {{ x: number, y: number, w: number, h: number }[]} whole numbers
 */
export function gridCells(width, height, cols = SHEET_COLS, rows = SHEET_ROWS) {
  const w = Math.floor(Number(width));
  const h = Math.floor(Number(height));
  const across = Math.max(1, Math.floor(Number(cols)) || 1);
  const down = Math.max(1, Math.floor(Number(rows)) || 1);
  if (!(w > 0) || !(h > 0)) return [];
  const cells = [];
  for (let row = 0; row < down; row++) {
    const y = Math.floor((row * h) / down);
    const yEnd = Math.floor(((row + 1) * h) / down);
    if (yEnd - y < 1) continue; // a picture too short for this many rows
    for (let col = 0; col < across; col++) {
      const x = Math.floor((col * w) / across);
      const xEnd = Math.floor(((col + 1) * w) / across);
      if (xEnd - x < 1) continue;
      cells.push({ x, y, w: xEnd - x, h: yEnd - y });
    }
  }
  return cells;
}

/**
 * The pixels of one cell, as a picture of its own.
 *
 * `width` is the stride of the whole sheet, which is why it is needed even
 * though the cell knows its own width. The sheet handed in is never changed.
 * @param {Uint8ClampedArray | Uint8Array} data RGBA bytes of the whole sheet, 4 per pixel
 * @param {number} width sheet width in px
 * @param {{ x: number, y: number, w: number, h: number }} cell
 * @returns {Uint8ClampedArray} the cell's pixels, row by row
 * @throws {Error} when the sheet data does not hold those pixels
 */
export function cellPixels(data, width, cell) {
  const w = Math.floor(Number(width));
  const x = Math.floor(Number(cell && cell.x));
  const y = Math.floor(Number(cell && cell.y));
  const cw = Math.floor(Number(cell && cell.w));
  const ch = Math.floor(Number(cell && cell.h));
  if (!data || !(cw > 0) || !(ch > 0)) return new Uint8ClampedArray(0);
  if (!(w > 0) || !(x >= 0) || !(y >= 0) || x + cw > w) return new Uint8ClampedArray(0);
  const last = ((y + ch - 1) * w + x + cw) * 4;
  if (data.length < last) throw new Error('The picture data is smaller than its size.');
  return cropBox(data, w, { x, y, w: cw, h: ch });
}

/**
 * A box cut out of a picture, copied into an array of its own.
 * @param {Uint8ClampedArray | Uint8Array} data RGBA bytes, 4 per pixel
 * @param {number} width stride of the picture the box lies in
 * @param {{ x: number, y: number, w: number, h: number }} box
 * @returns {Uint8ClampedArray}
 */
function cropBox(data, width, box) {
  const out = new Uint8ClampedArray(box.w * box.h * 4);
  const rowBytes = box.w * 4;
  for (let row = 0; row < box.h; row++) {
    const from = ((box.y + row) * width + box.x) * 4;
    out.set(data.subarray(from, from + rowBytes), row * rowBytes);
  }
  return out;
}

/**
 * The four poses of a sheet, ready to add: each cell with its plain
 * background taken off and trimmed to the pose itself.
 *
 * A cell with no subject left (a blank corner of the sheet, or a picture
 * that was not a sheet at all) comes back `empty: true` with its pixels
 * untouched in size, so the caller can show it switched off instead of
 * adding it. The sheet handed in is never changed.
 * @param {Uint8ClampedArray | Uint8Array} data RGBA bytes, 4 per pixel
 * @param {number} width
 * @param {number} height
 * @returns {{ cell: { x: number, y: number, w: number, h: number },
 *   data: Uint8ClampedArray, width: number, height: number, empty: boolean }[]}
 */
export function splitSheet(data, width, height) {
  if (!data) return [];
  return gridCells(width, height).map((cell) => splitCell(data, width, cell));
}

/**
 * ONE cell of a sheet, wanded and trimmed: the same work splitSheet does, for
 * a caller that shows progress and yields to the page between cells (four
 * whole wands in one go froze the tab for about half a second).
 * @param {Uint8ClampedArray | Uint8Array} data RGBA bytes of the whole sheet
 * @param {number} width sheet width in px
 * @param {{ x: number, y: number, w: number, h: number }} cell
 * @returns {{ cell: { x: number, y: number, w: number, h: number },
 *   data: Uint8ClampedArray, width: number, height: number, empty: boolean }}
 */
export function splitCell(data, width, cell) {
  const pixels = cellPixels(data, width, cell);
  removeBackground(pixels, cell.w, cell.h);
  const box = trimTransparent(pixels, cell.w, cell.h);
  if (!box) return { cell, data: pixels, width: cell.w, height: cell.h, empty: true };
  return { cell, data: cropBox(pixels, cell.w, box), width: box.w, height: box.h, empty: false };
}

/** How much of the centre cross must be plain background for a sheet (0-1). */
export const SHEET_CROSS_SHARE = 0.8;
/** How far a pixel may be from the plain colour and still count as background. */
const PLAIN_TOLERANCE = 40;

/** Is this pixel the plain background colour (see-through counts as plain)? */
function isPlain(data, at, plain) {
  if (data[at + 3] < 16) return true;
  return Math.abs(data[at] - plain[0]) <= PLAIN_TOLERANCE
    && Math.abs(data[at + 1] - plain[1]) <= PLAIN_TOLERANCE
    && Math.abs(data[at + 2] - plain[2]) <= PLAIN_TOLERANCE;
}

/**
 * Is the picture a 2x2 sheet at all, rather than one pose?
 *
 * A sheet is four pictures with plain space between them, so the row and the
 * column through the middle are (nearly) all plain background. A single hero
 * stands across that cross, and cutting it into quarters would give four
 * pieces of one pose. The plain colour is read from the picture's own corner,
 * so a sheet on a coloured page still counts.
 * @param {Uint8ClampedArray | Uint8Array} data RGBA bytes, 4 per pixel
 * @param {number} width
 * @param {number} height
 * @returns {boolean} true when the cross is mostly plain, so it can be split
 */
export function looksLikeSheet(data, width, height) {
  const w = Math.floor(Number(width));
  const h = Math.floor(Number(height));
  if (!data || !(w > 1) || !(h > 1)) return false;
  if (data.length < w * h * 4) return false;
  const corner = 0; // the top-left pixel: the sheet's own plain colour
  const plain = [data[corner], data[corner + 1], data[corner + 2]];
  const middleX = Math.floor(w / 2);
  const middleY = Math.floor(h / 2);
  let alongRow = 0;
  let alongColumn = 0;
  for (let x = 0; x < w; x++) {
    if (isPlain(data, (middleY * w + x) * 4, plain)) alongRow++;
  }
  for (let y = 0; y < h; y++) {
    if (isPlain(data, (y * w + middleX) * 4, plain)) alongColumn++;
  }
  return alongRow / w >= SHEET_CROSS_SHARE && alongColumn / h >= SHEET_CROSS_SHARE;
}

/**
 * A name made safe to put in a sentence, the way prompt.js does it: control
 * characters become spaces, runs of spaces collapse, the ends are trimmed and
 * the result is capped.
 * @param {unknown} value
 * @returns {string}
 */
function cleanName(value) {
  if (typeof value !== 'string') return '';
  const text = value.replace(/[\p{Cc}\p{Cf}]/gu, ' ').replace(/\s+/g, ' ').trim();
  return text.slice(0, MAX_PROMPT_FIELD).trim();
}

/**
 * The four poses a sheet asks for: the first four of prompt.js POSES that the
 * character does not have yet, in POSES order.
 *
 * A character who already has "standing" is asked for waving, running,
 * jumping and sitting instead, so the words and the four tiles never disagree
 * with a line saying the pose is already there (item 11).
 * @param {string[]} [taken] pose names the character already has, any case
 * @returns {string[]} four pose names, while four are left in POSES
 */
export function sheetPoses(taken = []) {
  const has = new Set((Array.isArray(taken) ? taken : [])
    .map((name) => cleanName(name).toLowerCase())
    .filter(Boolean));
  const wanted = [];
  for (const pose of POSES) {
    if (has.has(pose.toLowerCase())) continue;
    wanted.push(pose);
    if (wanted.length >= SHEET_COLS * SHEET_ROWS) break;
  }
  return wanted;
}

/**
 * The words to paste into ChatGPT to get a sheet of four poses of the same
 * character: a 2x2 grid, one pose per cell, plain white background, no text,
 * so every cell cuts and imports cleanly.
 * @param {string} [name] the character's name
 * @param {{ taken?: string[] }} [options] the poses the character already has
 * @returns {string}
 */
export function posePrompt(name, options = {}) {
  const who = cleanName(name) || 'your character';
  // A character that already has all eight named poses has nothing left to
  // ask for; the words still have to make a picture, so they fall back to the
  // first four and the tiles are named by hand.
  const fresh = sheetPoses(options && options.taken);
  const poses = fresh.length ? fresh : POSES.slice(0, SHEET_COLS * SHEET_ROWS);
  const cells = SHEET_COLS * SHEET_ROWS;
  // Fewer than four new poses (a character with 5+ already): the sheet is
  // still cut in four, so the words fill only that many cells, in reading
  // order, and say the rest stay empty. The tiles then match the poses asked.
  if (poses.length < cells) {
    const left = cells - poses.length;
    return `A 2x2 picture grid of ${who}, the same character in the first ${poses.length} `
      + `${poses.length === 1 ? 'cell' : 'cells'} (left to right, then down), same look and colours: `
      + `${poses.join(', ')}. `
      + 'One pose per cell, full body, facing the viewer. '
      + `Leave the other ${left} ${left === 1 ? 'cell' : 'cells'} plain white and empty. `
      + 'Plain white background, no shadow, no text.';
  }
  return `A 2x2 picture grid of ${who}, the same character in all four cells, same look and colours: `
    + `${poses.join(', ')}. `
    + 'One pose per cell, full body, facing the viewer. Plain white background, no shadow, no text.';
}
