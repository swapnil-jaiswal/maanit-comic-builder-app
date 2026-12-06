/**
 * The six "treasure" stickers that take the old ore cubes' place: loose gems
 * and crystals, a pebble, a gold pile, a chest and a coin stack. Nothing is set
 * into a stone cube, so there is no ore-block silhouette to copy.
 *
 * Usage: node scripts/bw-stickers/ores.mjs   (rewrites ore-*.svg)
 */
/* global process, console, URL */

import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { disc, heart, line, oval, plate, shade, star, svgDoc, twinkle } from './chunky.mjs';

const B = 160;

/** Every treasure sticker, in picker order. */
export const ORES = [
  { id: 'heart-gem', draw: () => heart(80, 72, 104, '#e874a0') + heart(80, 74, 56, '#f6b4c8', 0) + line('M80 30v58M60 54l20 34M100 54l-20 34', 4, shade('#e874a0').dark) + twinkle(122, 36, 13) },
  {
    id: 'star-crystal',
    draw: () => star(80, 80, 58, 26, 5, '#efc04e')
      + star(80, 80, 34, 15, 5, '#f9dd93', 0)
      + twinkle(122, 40, 11),
  },
  {
    id: 'round-pebble',
    draw: () => oval(80, 86, 54, 44, '#7fb7c9')
      + oval(64, 72, 22, 13, '#bfe3ee', 0)
      + disc(98, 98, 5, shade('#7fb7c9').dark, 0)
      + disc(74, 104, 4, shade('#7fb7c9').dark, 0),
  },
  {
    id: 'gold-pile',
    draw: () => oval(56, 104, 32, 22, '#e0ab3e')
      + oval(102, 100, 34, 24, '#f2c866')
      + oval(78, 70, 28, 20, '#f7d98a')
      + line('M44 112h26M92 110h22M66 78h18', 4, shade('#c9922f').dark)
      + twinkle(122, 48, 12),
  },
  {
    id: 'treasure-chest',
    draw: () => {
      const wood = '#a86b3f';
      return plate(24, 74, 112, 54, wood, { r: 10 })
        + plate(24, 44, 112, 38, '#c08a4e', { r: 16 })
        + plate(72, 46, 16, 82, '#efc04e', { r: 5, bevel: false })
        + disc(80, 88, 12, '#f7d98a')
        + disc(80, 88, 4, shade('#c9922f').dark, 0)
        + disc(34, 86, 5, '#8d5a35', 3)
        + disc(126, 86, 5, '#8d5a35', 3);
    },
  },
  {
    id: 'coin-stack',
    draw: () => oval(72, 118, 40, 14, '#e0ab3e')
      + oval(72, 104, 40, 14, '#f2c866')
      + oval(72, 90, 40, 14, '#f7d98a')
      + oval(72, 90, 28, 8, '#fff0bd', 0)
      + disc(112, 62, 30, '#efc04e')
      + star(112, 62, 16, 7, 5, '#f9dd93', 0),
  },
];

/** Where the pack lives, relative to this script. */
export const OUT_DIR = new URL('../../public/packs/blockworld-stickers/', import.meta.url);

/**
 * @param {{id: string, draw: () => string}} ore
 * @returns {string} the sticker's SVG source
 */
export function renderOre(ore) {
  return svgDoc(B, B, ore.draw());
}

/**
 * Write the six SVGs.
 * @param {string|URL} [dir]
 * @returns {string[]} file names written
 */
export function writeOres(dir = OUT_DIR) {
  const base = typeof dir === 'string' ? dir : fileURLToPath(dir);
  mkdirSync(base, { recursive: true });
  return ORES.map((ore) => {
    const file = `ore-${ore.id}.svg`;
    writeFileSync(join(base, file), renderOre(ore));
    return file;
  });
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  console.log(writeOres().join('\n'));
}
