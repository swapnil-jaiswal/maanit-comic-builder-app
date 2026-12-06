/**
 * Block-world tools: eight original sticker pictures drawn as 8 px blocks on a
 * 160 x 160 sheet. The shared look lives in voxel.mjs (piece 10): chunky
 * four-pixel #2a2430 outline, three shades per colour, small square texture.
 *
 * Usage: node scripts/bw-stickers/tools.mjs   (rewrites the tool-*.svg files)
 */
/* global process, console, URL */

import { mkdirSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { OUTLINE, shade, svgDoc } from './voxel.mjs';

/** One block square is 8 px, so the sheet is a 20 x 20 block grid. */
export const PX = 8;
const SHEET = 160;
/** Half a block of outline around every shape, as in the approved sample. */
const OUTLINE_WIDTH = 8;

/** Every tool sticker, in the order the picker shows them. */
export const TOOL_IDS = ['pick', 'shovel', 'axe', 'mallet', 'fishing-rod', 'pail', 'lantern', 'shield'];

export const light = (hex) => shade(hex).top;
export const dark = (hex) => shade(hex).side;

const STONE = '#8d95a0';
const STEEL = '#a9b2bd';
const WOOD = '#a9743f';
const WARM_WOOD = '#8a6a4f';
const IRON = '#6b6470';
const BRASS = '#c9a53a';

/** A grid rect [x, y, w, h] in block squares -> one subpath at 8 px a square. */
function subpath([x, y, w, h]) {
  return `M${x * PX} ${y * PX}h${w * PX}v${h * PX}h-${w * PX}z`;
}

/** All rects of one part as a single path. */
function pathOf(cells) {
  return cells.map(subpath).join('');
}

/**
 * Draw a sticker: the outline under the colours, then each colour in turn
 * (later parts sit on top), then any thin detail that is not a whole block.
 * @param {{fill: string, cells: number[][]}[]} parts
 * @param {string} [detail] extra SVG put on top (fishing line, hooks)
 */
export function buildSticker(parts, detail = '') {
  const silhouette = parts.flatMap((part) => part.cells);
  const body = [
    `<path fill="${OUTLINE}" stroke="${OUTLINE}" stroke-width="${OUTLINE_WIDTH}" stroke-linejoin="round" d="${pathOf(silhouette)}"/>`,
    ...parts.map((part) => `<path fill="${part.fill}" d="${pathOf(part.cells)}"/>`),
    detail,
  ].join('');
  return svgDoc(SHEET, SHEET, body);
}

const ART = {
  pick: () => [
    { fill: dark(WOOD), cells: [[9, 6, 2, 11]] },
    { fill: light(WOOD), cells: [[9, 6, 1, 9]] },
    { fill: dark(STONE), cells: [[2, 4, 16, 3], [2, 7, 2, 2], [16, 7, 2, 2], [8, 2, 4, 3]] },
    { fill: STONE, cells: [[2, 4, 16, 2], [8, 2, 4, 2]] },
    { fill: light(STONE), cells: [[2, 4, 16, 1], [8, 2, 4, 1]] },
  ],
  shovel: () => [
    { fill: dark(WOOD), cells: [[9, 2, 2, 9]] },
    { fill: light(WOOD), cells: [[9, 2, 1, 8]] },
    { fill: WARM_WOOD, cells: [[8, 1, 4, 2]] },
    { fill: dark(STEEL), cells: [[5, 10, 10, 6]] },
    { fill: STEEL, cells: [[5, 10, 10, 5]] },
    { fill: light(STEEL), cells: [[5, 10, 10, 2]] },
  ],
  axe: () => [
    { fill: dark(WOOD), cells: [[9, 4, 3, 13]] },
    { fill: light(WOOD), cells: [[9, 4, 1, 11]] },
    { fill: dark(STONE), cells: [[6, 2, 7, 7], [3, 1, 3, 9]] },
    { fill: STONE, cells: [[6, 3, 6, 5], [4, 3, 2, 5]] },
    { fill: light(STONE), cells: [[3, 2, 1, 7], [6, 2, 6, 1], [3, 1, 3, 1]] },
  ],
  mallet: () => [
    { fill: dark(WOOD), cells: [[8, 6, 4, 11]] },
    { fill: light(WOOD), cells: [[8, 6, 1, 9]] },
    { fill: dark(WARM_WOOD), cells: [[3, 2, 14, 6]] },
    { fill: WARM_WOOD, cells: [[3, 2, 14, 4]] },
    { fill: light(WARM_WOOD), cells: [[3, 2, 14, 2]] },
  ],
  'fishing-rod': () => [
    { fill: dark(WOOD), cells: [[3, 15, 3, 3], [5, 13, 3, 3], [7, 11, 3, 3], [9, 9, 3, 3], [11, 7, 3, 3], [13, 5, 3, 3]] },
    { fill: light(WOOD), cells: [[3, 15, 1, 2], [5, 13, 1, 2], [7, 11, 1, 2], [9, 9, 1, 2], [11, 7, 1, 2], [13, 5, 1, 2]] },
    { fill: IRON, cells: [[10, 10, 2, 2]] },
    { fill: '#d9503f', cells: [[13, 11, 2, 2]] },
    { fill: '#fff6f0', cells: [[13, 13, 2, 1]] },
  ],
  pail: () => [
    { fill: STEEL, cells: [[5, 3, 2, 3], [13, 3, 2, 3]] },
    { fill: light(STEEL), cells: [[7, 2, 6, 1]] },
    { fill: dark(STEEL), cells: [[4, 7, 12, 9]] },
    { fill: STEEL, cells: [[4, 7, 12, 7]] },
    { fill: light(STEEL), cells: [[3, 6, 14, 2]] },
    { fill: dark(STEEL), cells: [[5, 8, 10, 1]] },
    { fill: '#5d8fb5', cells: [[6, 10, 8, 2]] },
  ],
  lantern: () => [
    { fill: IRON, cells: [[9, 1, 2, 3], [7, 4, 6, 2], [5, 6, 10, 2], [3, 8, 2, 6], [15, 8, 2, 6], [3, 14, 14, 2]] },
    { fill: light(IRON), cells: [[5, 6, 10, 1], [3, 8, 1, 6], [9, 1, 2, 1]] },
    { fill: '#f3c96b', cells: [[5, 8, 10, 6]] },
    { fill: '#fff0b8', cells: [[7, 9, 6, 4]] },
    { fill: dark(IRON), cells: [[3, 16, 3, 1], [14, 16, 3, 1]] },
  ],
  shield: () => [
    { fill: dark('#4f7fb8'), cells: [[4, 2, 12, 8], [5, 10, 10, 3], [7, 13, 6, 2], [9, 15, 2, 2]] },
    { fill: '#4f7fb8', cells: [[4, 2, 12, 6], [5, 10, 10, 3], [7, 13, 6, 1]] },
    { fill: light('#4f7fb8'), cells: [[4, 2, 12, 2], [5, 10, 2, 2]] },
    { fill: BRASS, cells: [[5, 7, 10, 2]] },
    { fill: dark(BRASS), cells: [[9, 3, 2, 3], [8, 10, 4, 3]] },
    { fill: light(BRASS), cells: [[5, 7, 10, 1], [9, 3, 2, 1]] },
  ],
};

/**
 * @param {string} id one of TOOL_IDS
 * @returns {string} the sticker's SVG source
 */
export function buildTool(id) {
  if (!Object.prototype.hasOwnProperty.call(ART, id)) throw new Error(`Unknown tool sticker: ${id}`);
  const extras = id === 'fishing-rod'
    ? '<path d="M132 40v40" fill="none" stroke="#4a4350" stroke-width="3"/>'
      + '<path d="M132 80v6a7 7 0 0 1-14 0" fill="none" stroke="#4a4350" stroke-width="3"/>'
    : '';
  return buildSticker(ART[id](), extras);
}

const OUT_DIR = new URL('../../public/packs/blockworld-stickers/', import.meta.url);

/** Write every tool sticker; returns the file names written. */
export function writeTools() {
  mkdirSync(OUT_DIR, { recursive: true });
  const written = [];
  for (const id of TOOL_IDS) {
    const name = `tool-${id}.svg`;
    writeFileSync(new URL(name, OUT_DIR), buildTool(id));
    written.push(name);
  }
  return written;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  console.log(`wrote ${writeTools().length} tool stickers`);
}
