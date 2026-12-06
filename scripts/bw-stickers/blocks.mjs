/**
 * Draws the eight block stickers of the block-world pack (plan 2.5).
 * Run with `node scripts/bw-stickers/blocks.mjs`; the same bytes come out
 * every time because every texture uses a fixed seed.
 */

/* global process, console, URL */

import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { isoCube, shade, svgDoc } from './voxel.mjs';

/** The eight blocks, in picker order. */
export const BLOCKS = [
  { id: 'meadow-turf', faces: { top: '#7fc251', front: '#8b6b47', side: '#6a5138' }, seed: 11 },
  { id: 'cobble', hex: '#8b9199', seed: 12 },
  { id: 'sand', hex: '#e3c98a', seed: 13 },
  { id: 'timber-log', faces: { top: '#c9a06a', front: '#9a6b43', side: '#79512f' }, seed: 14 },
  { id: 'brick', hex: '#b85b4e', seed: 15 },
  { id: 'frost', hex: '#a9d6e8', seed: 16 },
  { id: 'glass', hex: '#a7dfe6', seed: 17 },
  { id: 'cloud-block', hex: '#e6eef8', seed: 18 },
];

/** Where the pack lives, relative to this script. */
export const OUT_DIR = new URL('../../public/packs/blockworld-stickers/', import.meta.url);

/** @param {{faces?: {top: string, front: string, side: string}, hex?: string, seed: number}} block */
export function renderBlock(block) {
  const colours = block.faces || shade(block.hex);
  return svgDoc(160, 160, isoCube(16, 40, 104, colours, { texture: true, seed: block.seed }));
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
