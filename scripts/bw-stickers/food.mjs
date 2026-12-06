/**
 * Block-world food: eight original sticker pictures drawn as 8 px blocks on a
 * 160 x 160 sheet, in the same shared look as the tools (voxel.mjs, piece 10).
 *
 * Usage: node scripts/bw-stickers/food.mjs   (rewrites the food-*.svg files)
 */
/* global process, console, URL */

import { mkdirSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { buildSticker, dark, light } from './tools.mjs';

/** Every food sticker, in the order the picker shows them. */
export const FOOD_IDS = ['apple', 'bread', 'carrot', 'melon-slice', 'cheese', 'pie', 'fish-snack', 'cookie'];

const APPLE = '#d9503f';
const CRUST = '#c98a3a';
const CARROT = '#e8833a';
const LEAF = '#5f9e4f';
const RIND = '#3b6f3b';
const FLESH = '#e2555a';
const CHEESE = '#f2c14e';
const PASTRY = '#d9a05b';
const FISH = '#6f9fb8';
const COOKIE = '#c98f5a';

const ART = {
  apple: () => [
    { fill: dark(APPLE), cells: [[5, 6, 10, 8], [6, 14, 8, 2], [7, 16, 6, 1]] },
    { fill: APPLE, cells: [[5, 6, 10, 7], [6, 13, 8, 2]] },
    { fill: light(APPLE), cells: [[5, 6, 10, 2], [6, 8, 2, 4]] },
    { fill: dark('#7a4a2a'), cells: [[9, 2, 2, 4]] },
    { fill: dark(LEAF), cells: [[11, 3, 3, 3]] },
    { fill: light(LEAF), cells: [[11, 3, 3, 1]] },
  ],
  bread: () => [
    { fill: dark(CRUST), cells: [[3, 8, 14, 7], [16, 8, 1, 6]] },
    { fill: CRUST, cells: [[3, 8, 14, 5]] },
    { fill: light(CRUST), cells: [[4, 4, 12, 4]] },
    { fill: light('#e0a85a'), cells: [[4, 4, 12, 1]] },
    { fill: dark('#a86b26'), cells: [[6, 6, 2, 3], [10, 6, 2, 3], [13, 6, 2, 2]] },
  ],
  carrot: () => [
    { fill: dark(CARROT), cells: [[7, 5, 6, 3], [7, 8, 6, 3], [8, 11, 4, 3], [8, 14, 4, 2], [9, 16, 2, 1]] },
    { fill: CARROT, cells: [[7, 5, 3, 3], [7, 8, 3, 3], [8, 11, 2, 3], [8, 14, 2, 2]] },
    { fill: light(CARROT), cells: [[7, 5, 2, 6], [8, 11, 1, 3]] },
    { fill: dark(LEAF), cells: [[5, 2, 2, 3], [9, 1, 2, 4], [12, 2, 3, 3]] },
    { fill: light(LEAF), cells: [[5, 2, 1, 1], [9, 1, 1, 1], [12, 2, 1, 1]] },
  ],
  'melon-slice': () => [
    { fill: dark(RIND), cells: [[3, 12, 14, 2], [4, 14, 12, 1], [6, 15, 8, 1]] },
    { fill: RIND, cells: [[4, 11, 12, 2]] },
    { fill: FLESH, cells: [[4, 7, 12, 5]] },
    { fill: light(FLESH), cells: [[6, 7, 6, 2]] },
    { fill: dark(FLESH), cells: [[4, 7, 1, 5], [15, 7, 1, 5]] },
    { fill: '#3a2b2b', cells: [[7, 9, 2, 2], [11, 10, 2, 1], [13, 8, 1, 1]] },
  ],
  cheese: () => [
    { fill: dark(CHEESE), cells: [[3, 9, 14, 6]] },
    { fill: CHEESE, cells: [[3, 9, 14, 4]] },
    { fill: light(CHEESE), cells: [[4, 6, 12, 3]] },
    { fill: light('#f7d684'), cells: [[4, 6, 12, 1]] },
    { fill: dark('#c8912c'), cells: [[6, 10, 2, 2], [10, 11, 2, 2], [8, 13, 2, 1]] },
  ],
  pie: () => [
    { fill: dark('#b9a08a'), cells: [[2, 11, 16, 3], [2, 14, 16, 1]] },
    { fill: '#b9a08a', cells: [[2, 11, 16, 2]] },
    { fill: dark(PASTRY), cells: [[3, 6, 14, 5]] },
    { fill: PASTRY, cells: [[3, 6, 14, 3]] },
    { fill: light('#e8be82'), cells: [[3, 5, 14, 1], [3, 6, 14, 1]] },
    { fill: dark('#a8722f'), cells: [[5, 7, 1, 3], [8, 7, 1, 3], [11, 7, 1, 3], [14, 7, 1, 3]] },
    { fill: '#8a3b2e', cells: [[4, 10, 12, 1]] },
  ],
  'fish-snack': () => [
    { fill: dark(FISH), cells: [[4, 7, 10, 6], [14, 5, 2, 4], [14, 11, 2, 4], [16, 7, 2, 4]] },
    { fill: FISH, cells: [[4, 7, 10, 5]] },
    { fill: light(FISH), cells: [[4, 7, 10, 2]] },
    { fill: '#ffffff', cells: [[6, 8, 2, 2]] },
    { fill: '#2a2430', cells: [[6, 8, 1, 1], [4, 11, 1, 1]] },
    { fill: dark('#c94f4f'), cells: [[7, 6, 2, 1], [12, 12, 2, 1]] },
  ],
  cookie: () => [
    { fill: dark(COOKIE), cells: [[5, 4, 10, 12], [4, 5, 12, 10]] },
    { fill: COOKIE, cells: [[5, 4, 10, 10], [4, 5, 12, 8]] },
    { fill: light(COOKIE), cells: [[5, 4, 10, 3]] },
    { fill: '#5b3a22', cells: [[6, 6, 2, 2], [11, 7, 2, 2], [8, 10, 2, 2], [12, 12, 2, 2], [6, 13, 2, 2]] },
  ],
};

/**
 * @param {string} id one of FOOD_IDS
 * @returns {string} the sticker's SVG source
 */
export function buildFood(id) {
  if (!Object.prototype.hasOwnProperty.call(ART, id)) throw new Error(`Unknown food sticker: ${id}`);
  return buildSticker(ART[id]());
}

const OUT_DIR = new URL('../../public/packs/blockworld-stickers/', import.meta.url);

/** Write every food sticker; returns the file names written. */
export function writeFoods() {
  mkdirSync(OUT_DIR, { recursive: true });
  const written = [];
  for (const id of FOOD_IDS) {
    const name = `food-${id}.svg`;
    writeFileSync(new URL(name, OUT_DIR), buildFood(id));
    written.push(name);
  }
  return written;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  console.log(`wrote ${writeFoods().length} food stickers`);
}
