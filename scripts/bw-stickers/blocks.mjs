/**
 * The eight block stickers: one rounded, bevelled block each, decorated with a
 * pattern of its own (planks, brick courses, tiles, puffs, a pane, a quilt, a
 * crate, coral bumps). Front view, soft outline, no block-face shading and no
 * "dirt sides with a green top" anywhere.
 *
 * Usage: node scripts/bw-stickers/blocks.mjs   (rewrites block-*.svg)
 */
/* global process, console, URL */

import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { disc, line, plate, rrPath, shade, svgDoc, twinkle } from './chunky.mjs';

/** Behind every sticker: nothing. The drawing sits on a 160 x 160 sheet. */
const B = 160;
const X = 20;
const Y = 32;
const S = 120;

/** One inner square, drawn without an outline so it reads as a pattern. */
const inner = (x, y, w, h, fill, r = 8) => plate(x, y, w, h, fill, { r, bevel: false, width: 0 });

/** Every block, in picker order: an id and a drawing function. */
export const BLOCKS = [
  {
    id: 'wood-plank',
    draw: () => {
      const wood = '#bd8143';
      return plate(X, Y, S, S, wood, { r: 20 })
        + line(`M${X + 10} ${Y + 42}h100`, 6, shade(wood).dark)
        + line(`M${X + 10} ${Y + 78}h100`, 6, shade(wood).dark)
        + line(`M${X + 22} ${Y + 18}v86`, 4, shade(wood).dark)
        + disc(X + 30, Y + 30, 5, shade(wood).light, 3)
        + disc(X + 90, Y + 96, 5, shade(wood).light, 3);
    },
  },
  {
    id: 'brick-wall',
    draw: () => {
      const clay = '#c4684f';
      const mortar = '#f3dfc8';
      return plate(X, Y, S, S, clay, { r: 18 })
        + line(`M${X + 8} ${Y + 40}h104`, 7, mortar)
        + line(`M${X + 8} ${Y + 78}h104`, 7, mortar)
        + line(`M${X + 46} ${Y + 8}v32`, 7, mortar)
        + line(`M${X + 88} ${Y + 40}v38`, 7, mortar)
        + line(`M${X + 40} ${Y + 78}v34`, 7, mortar)
        + line(`M${X + 84} ${Y + 78}v34`, 7, mortar);
    },
  },
  {
    id: 'blue-tile',
    draw: () => {
      const base = '#5b8fd4';
      const pale = '#9cc4ef';
      const deep = '#3f6aa6';
      return plate(X, Y, S, S, base, { r: 18 })
        + inner(X + 16, Y + 16, 42, 42, pale)
        + inner(X + 62, Y + 16, 42, 42, deep)
        + inner(X + 16, Y + 62, 42, 42, deep)
        + inner(X + 62, Y + 62, 42, 42, pale);
    },
  },
  {
    id: 'cloud-puff',
    draw: () => {
      const sky = '#ddebf9';
      const puff = '#f7fbff';
      return plate(X, Y, S, S, sky, { r: 22 })
        + disc(X + 40, Y + 52, 26, puff, 0)
        + disc(X + 76, Y + 40, 30, puff, 0)
        + disc(X + 96, Y + 72, 24, puff, 0)
        + disc(X + 52, Y + 86, 20, puff, 0)
        + disc(X + 74, Y + 84, 22, puff, 0)
        + disc(X + 58, Y + 66, 18, puff, 0)
        + `<path d="M${X + 30} ${Y + 108}h64" fill="none" stroke="${shade(sky).dark}" stroke-width="6" stroke-linecap="round"/>`;
    },
  },
  {
    id: 'glass-pane',
    draw: () => {
      const glass = '#bfeaf0';
      const frame = '#8fd2dd';
      return plate(X, Y, S, S, glass, { r: 16 })
        + `<path d="${rrPath(X + 14, Y + 14, S - 28, S - 28, 10)}" fill="none" stroke="${frame}" stroke-width="7" stroke-linejoin="round"/>`
        + line(`M${X + 30} ${Y + 92}l52 -52`, 9, '#ffffff')
        + line(`M${X + 30} ${Y + 70}l30 -30`, 6, '#ffffff')
        + twinkle(X + 96, Y + 30, 12);
    },
  },
  {
    id: 'patch-quilt',
    draw: () => {
      const calico = '#f3e6cd';
      return plate(X, Y, S, S, calico, { r: 18 })
        + inner(X + 10, Y + 10, 48, 48, '#ef9fb0')
        + inner(X + 62, Y + 10, 48, 48, '#8fc2a9')
        + inner(X + 10, Y + 62, 48, 48, '#f2c86b')
        + inner(X + 62, Y + 62, 48, 48, '#9db4e0')
        + `<path d="M${X + 34} ${Y + 34}l6 6M${X + 86} ${Y + 86}l6 6" fill="none" stroke="${shade(calico).dark}" stroke-width="4" stroke-linecap="round"/>`;
    },
  },
  {
    id: 'wood-crate',
    draw: () => {
      const crate = '#c08a4e';
      const rail = shade(crate).dark;
      return plate(X, Y, S, S, crate, { r: 12 })
        + inner(X + 8, Y + 8, S - 16, S - 16, '#d09a5e', 8)
        + line(`M${X + 12} ${Y + 12}l96 96`, 9, rail)
        + line(`M${X + 108} ${Y + 12}l-96 96`, 9, rail)
        + line(`M${X + 12} ${Y + 12}h96v96h-96Z`, 9, rail)
        + disc(X + 22, Y + 22, 5, '#8d6a45', 3)
        + disc(X + 98, Y + 22, 5, '#8d6a45', 3)
        + disc(X + 22, Y + 98, 5, '#8d6a45', 3)
        + disc(X + 98, Y + 98, 5, '#8d6a45', 3);
    },
  },
  {
    id: 'bubble-block',
    draw: () => {
      const bubble = '#ef8fa5';
      const bump = '#f9b7c7';
      return plate(X, Y, S, S, bubble, { r: 24 })
        + disc(X + 26, Y + 30, 17, bump, 4)
        + disc(X + 60, Y + 24, 15, bump, 4)
        + disc(X + 92, Y + 36, 18, bump, 4)
        + disc(X + 34, Y + 68, 14, bump, 4)
        + disc(X + 72, Y + 62, 17, bump, 4)
        + disc(X + 100, Y + 92, 14, bump, 4)
        + disc(X + 56, Y + 100, 12, bump, 4);
    },
  },
];

/** Where the pack lives, relative to this script. */
export const OUT_DIR = new URL('../../public/packs/blockworld-stickers/', import.meta.url);

/**
 * @param {{id: string, draw: () => string}} block
 * @returns {string} the sticker's SVG source
 */
export function renderBlock(block) {
  return svgDoc(B, B, block.draw());
}

/**
 * Write the eight SVGs.
 * @param {string|URL} [dir]
 * @returns {string[]} file names written
 */
export function writeBlocks(dir = OUT_DIR) {
  const base = typeof dir === 'string' ? dir : fileURLToPath(dir);
  mkdirSync(base, { recursive: true });
  return BLOCKS.map((block) => {
    const file = `block-${block.id}.svg`;
    writeFileSync(join(base, file), renderBlock(block));
    return file;
  });
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  console.log(writeBlocks().join('\n'));
}
