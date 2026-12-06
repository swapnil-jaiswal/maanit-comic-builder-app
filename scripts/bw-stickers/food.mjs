/**
 * Eight cartoon food stickers: a pizza slice, a cupcake, an ice cream, a
 * sandwich, a smiling melon wedge, a honey jar, popcorn and a lollipop. Drawn
 * as soft rounded shapes, not as copies of another game's food icons.
 *
 * Usage: node scripts/bw-stickers/food.mjs   (rewrites food-*.svg)
 */
/* global process, console, URL */

import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { disc, line, oval, plate, polygon, shade, svgDoc, twinkle } from './chunky.mjs';

/** Every food sticker, in the order the picker shows them. */
export const FOOD_IDS = Object.freeze([
  'pizza-slice', 'cupcake', 'ice-cream', 'sandwich', 'melon-wedge', 'honey-jar', 'popcorn', 'lollipop',
]);

const B = 160;

/** @type {Record<string, () => string>} */
const ART = {
  'pizza-slice': () => {
    const cheese = '#f7d47e';
    return polygon([[28, 40], [132, 40], [80, 140]], cheese)
      + plate(24, 30, 112, 20, '#d9a25b', { r: 10 })
      + disc(62, 62, 12, '#d4574a')
      + disc(100, 66, 10, '#d4574a')
      + disc(80, 102, 11, '#d4574a')
      + line('M40 44l16 6M104 44l14 8M52 84l12 4', 4, shade(cheese).dark);
  },

  cupcake: () => {
    const liner = '#e8748f';
    const icing = '#f7c6d4';
    return polygon([[44, 96], [116, 96], [106, 142], [54, 142]], liner)
      + line('M56 96l10 46M74 96l4 46M92 96l-4 46M108 96l-8 46', 4, shade(liner).dark)
      + plate(42, 88, 76, 16, shade(liner).light, { r: 8, bevel: false })
      + disc(62, 74, 22, icing)
      + disc(98, 74, 22, icing)
      + disc(80, 54, 24, icing)
      + disc(80, 34, 10, '#d4574a')
      + line('M80 24c2 -8 8 -10 12 -10', 4, '#5f8a4a');
  },

  'ice-cream': () => {
    const cone = '#d9a25b';
    return polygon([[54, 82], [106, 82], [80, 144]], cone)
      + line('M62 96l14 10M76 96l14 10M58 112l26 18M88 96l14 10', 4, shade(cone).dark)
      + disc(80, 62, 32, '#f2a8bc')
      + `<path d="M56 66c6 12 12 14 18 6 6 10 14 10 20 0 6 8 12 4 16 -6" fill="none" stroke="${shade('#f2a8bc').dark}" stroke-width="5" stroke-linecap="round"/>`
      + disc(80, 30, 9, '#d4574a')
      + line('M84 22c2 -6 8 -8 12 -6', 4, '#5f8a4a');
  },

  sandwich: () => {
    const bread = '#e8bd7d';
    return plate(26, 44, 108, 24, bread, { r: 12 })
      + `<path d="M32 74c10 -10 20 10 30 0s20 10 30 0 20 10 30 0" fill="none" stroke="#6fae5c" stroke-width="9" stroke-linecap="round"/>`
      + disc(52, 88, 9, '#d4574a')
      + disc(80, 88, 9, '#d4574a')
      + disc(108, 88, 9, '#d4574a')
      + plate(26, 96, 108, 20, '#f2c14e', { r: 8 })
      + plate(26, 106, 108, 26, bread, { r: 12 });
  },

  'melon-wedge': () => {
    const rind = '#6aa84f';
    const flesh = '#f2717f';
    return `<path d="M20 126a60 60 0 0 1 120 0Z" fill="${rind}" stroke="#2a2430" stroke-width="5" stroke-linejoin="round"/>`
      + `<path d="M33 126a47 47 0 0 1 94 0Z" fill="${flesh}" stroke="${shade(flesh).dark}" stroke-width="4" stroke-linejoin="round"/>`
      + oval(58, 100, 5, 7, '#2b2333', 0)
      + oval(80, 92, 5, 7, '#2b2333', 0)
      + oval(102, 100, 5, 7, '#2b2333', 0)
      + `<path d="M64 108c10 10 22 10 32 0" fill="none" stroke="#2b2333" stroke-width="5" stroke-linecap="round"/>`
      + disc(44, 112, 7, '#f9a7b2', 0)
      + disc(116, 112, 7, '#f9a7b2', 0);
  },

  'honey-jar': () => {
    const honey = '#e9b74e';
    return plate(44, 56, 72, 80, honey, { r: 18 })
      + plate(38, 40, 84, 22, '#c9922f', { r: 10 })
      + plate(56, 84, 48, 34, '#fff3d2', { r: 9 })
      + line('M64 96h32M64 106h32', 5, shade(honey).dark)
      + oval(116, 96, 7, 12, shade(honey).light, 3)
      + line('M120 84l10 -30', 7, '#a9743f');
  },

  popcorn: () => {
    const box = '#d45f4f';
    return polygon([[46, 76], [114, 76], [106, 140], [54, 140]], box)
      + line('M62 78l-4 61M80 78v62M98 78l4 61', 6, '#fff3d2')
      + disc(58, 68, 16, '#f7ecc8')
      + disc(80, 56, 18, '#fff8e2')
      + disc(104, 68, 16, '#f7ecc8')
      + disc(80, 78, 14, '#f7ecc8')
      + disc(66, 46, 5, '#fff3d2', 0)
      + disc(96, 44, 4, '#fff3d2', 0);
  },

  lollipop: () => disc(80, 64, 42, '#f2a8bc')
    + `<path d="M80 34a30 30 0 1 1 -18 54 20 20 0 1 0 12 -36 10 10 0 1 1 -6 18" fill="none" stroke="#fff6f8" stroke-width="8" stroke-linecap="round"/>`
    + plate(74, 100, 12, 50, '#e6d9c2', { r: 6, bevel: false })
    + twinkle(40, 34, 11),
};

/**
 * @param {string} id one of FOOD_IDS
 * @returns {string} the sticker's SVG source
 */
export function buildFood(id) {
  if (!Object.prototype.hasOwnProperty.call(ART, id)) throw new Error(`Unknown food sticker: ${id}`);
  return svgDoc(B, B, ART[id]());
}

const OUT_DIR = new URL('../../public/packs/blockworld-stickers/', import.meta.url);

/** Write every food sticker; returns the file names written. */
export function writeFoods(dir = OUT_DIR) {
  const base = typeof dir === 'string' ? dir : fileURLToPath(dir);
  mkdirSync(base, { recursive: true });
  const written = [];
  for (const id of FOOD_IDS) {
    const name = `food-${id}.svg`;
    writeFileSync(new URL(name, dir), buildFood(id));
    written.push(name);
  }
  return written;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  console.log(`wrote ${writeFoods().length} food stickers`);
}
