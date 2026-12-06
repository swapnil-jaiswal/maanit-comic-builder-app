/**
 * Eight tool stickers in the pack's own look: a round star shield, a watering
 * can, a toolbox, a magnifier, a torch, a rope ladder, a paintbrush and a
 * compass. Each one is built from round and rounded shapes with soft outlines;
 * none of them is a copy of another game's item icon.
 *
 * Usage: node scripts/bw-stickers/tools.mjs   (rewrites tool-*.svg)
 */
/* global process, console, URL */

import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { disc, line, oval, plate, polygon, shade, star, svgDoc, twinkle } from './chunky.mjs';

/** Every tool sticker, in the order the picker shows them. */
export const TOOL_IDS = Object.freeze([
  'star-shield', 'watering-can', 'toolbox', 'magnifier', 'torch', 'rope-ladder', 'paintbrush', 'compass',
]);

const B = 160;
const WOOD = '#b3803f';
const STEEL = '#a9b2bd';
const GOLD = '#efc04e';

/** @type {Record<string, () => string>} */
const ART = {
  // A round shield with a big star: no blue field with a brown band.
  'star-shield': () => disc(80, 80, 58, '#4f7fb8')
    + disc(80, 80, 45, '#7db2e2')
    + star(80, 82, 32, 14, 5, '#fbe6a8')
    + disc(44, 46, 6, '#cfe4f7', 3)
    + disc(116, 46, 6, '#cfe4f7', 3)
    + disc(44, 114, 6, '#cfe4f7', 3)
    + disc(116, 114, 6, '#cfe4f7', 3),

  // A fat green can with a long rose and two drops.
  'watering-can': () => {
    const green = '#5aa06c';
    return plate(48, 64, 74, 58, green, { r: 16 })
      + polygon([[48, 96], [22, 74], [22, 60], [52, 82]], green)
      + polygon([[22, 74], [30, 66], [34, 72], [26, 80]], shade(green).light)
      + line('M108 68c16 -4 24 8 16 22', 9, shade(green).dark)
      + oval(60, 88, 12, 8, shade(green).light, 0)
      + disc(18, 92, 6, '#8fd2ee', 3)
      + disc(30, 106, 4, '#8fd2ee', 3);
  },

  // A red box with a handle and a gold clasp.
  toolbox: () => {
    const red = '#d45f4f';
    return line('M58 66c0 -20 44 -20 44 0', 9)
      + plate(22, 62, 116, 62, red, { r: 14 })
      + line('M22 84h116', 6, shade(red).dark)
      + plate(70, 72, 20, 34, GOLD, { r: 6, bevel: false })
      + disc(80, 84, 5, shade('#c9922f').dark, 0)
      + disc(38, 106, 5, shade(red).dark, 0)
      + disc(122, 106, 5, shade(red).dark, 0);
  },

  // A round lens with a fat wooden grip.
  magnifier: () => disc(66, 62, 38, '#4f7fb8')
    + disc(66, 62, 27, '#d8f0fa')
    + line('M50 48l14 14', 7, '#ffffff')
    + polygon([[88, 92], [112, 116], [102, 128], [78, 104]], WOOD)
    + disc(66, 62, 4, shade('#4f7fb8').dark, 0),

  // A torch with a soft flame, not a glass lantern.
  torch: () => plate(68, 78, 24, 58, WOOD, { r: 7 })
    + plate(62, 70, 36, 16, '#8a6a45', { r: 6, bevel: false })
    + `<path d="M80 18c14 14 20 26 20 38a20 20 0 0 1 -40 0c0 -12 6 -22 20 -38Z" fill="#f2913c" stroke="#2a2430" stroke-width="5" stroke-linejoin="round"/>`
    + `<path d="M80 40c7 8 10 15 10 21a10 10 0 0 1 -20 0c0 -6 3 -13 10 -21Z" fill="#ffd66b"/>`
    + twinkle(122, 32, 11),

  // Two ropes with four rungs, and a knot at each end.
  'rope-ladder': () => line('M46 26v112', 7, '#a9743f')
    + line('M114 26v112', 7, '#a9743f')
    + plate(46, 34, 68, 12, '#c08a4e', { r: 5 })
    + plate(46, 66, 68, 12, '#c08a4e', { r: 5 })
    + plate(46, 98, 68, 12, '#c08a4e', { r: 5 })
    + plate(46, 130, 68, 12, '#c08a4e', { r: 5 })
    + disc(46, 26, 9, '#8d5a35')
    + disc(114, 26, 9, '#8d5a35'),

  // A brush standing on its bristles with a blob of paint.
  paintbrush: () => polygon([[92, 20], [108, 28], [70, 100], [54, 92]], WOOD)
    + plate(48, 92, 28, 24, STEEL, { r: 5, bevel: false })
    + polygon([[46, 116], [78, 116], [70, 142], [54, 142]], '#efc04e')
    + disc(64, 146, 8, '#e874a0', 4)
    + disc(96, 38, 8, '#e874a0', 3),

  // A round dial with a two-tone needle and four ticks.
  compass: () => disc(80, 80, 56, '#f3e6cd')
    + disc(80, 80, 44, '#fffaf0')
    + line('M80 34v10M80 116v10M34 80h10M116 80h10', 6, '#a08055')
    + polygon([[80, 46], [90, 84], [80, 92]], '#d45f4f')
    + polygon([[80, 46], [70, 84], [80, 92]], '#ffffff')
    + disc(80, 88, 7, '#4f7fb8'),
};

/**
 * @param {string} id one of TOOL_IDS
 * @returns {string} the sticker's SVG source
 */
export function buildTool(id) {
  if (!Object.prototype.hasOwnProperty.call(ART, id)) throw new Error(`Unknown tool sticker: ${id}`);
  return svgDoc(B, B, ART[id]());
}

const OUT_DIR = new URL('../../public/packs/blockworld-stickers/', import.meta.url);

/** Write every tool sticker; returns the file names written. */
export function writeTools(dir = OUT_DIR) {
  const base = typeof dir === 'string' ? dir : fileURLToPath(dir);
  mkdirSync(base, { recursive: true });
  const written = [];
  for (const id of TOOL_IDS) {
    const name = `tool-${id}.svg`;
    writeFileSync(new URL(name, dir), buildTool(id));
    written.push(name);
  }
  return written;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  console.log(`wrote ${writeTools().length} tool stickers`);
}
