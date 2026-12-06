/**
 * Draws the six ore stickers of the block-world pack (plan 2.5): three gems in
 * stone, two lumps and one crystal cluster. Same bytes on every run.
 */

/* global process, console, URL */

import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { isoCube, OUTLINE, shade, svgDoc } from './voxel.mjs';

/** The six ores, in picker order. */
export const ORES = [
  { id: 'ruby-ore', kind: 'gem', stone: '#7d838c', gem: '#d94f5c', seed: 21 },
  { id: 'skystone-ore', kind: 'gem', stone: '#7d838c', gem: '#4f86d9', seed: 22 },
  { id: 'sunstone-ore', kind: 'gem', stone: '#7d838c', gem: '#e8a13c', seed: 23 },
  { id: 'coal-lump', kind: 'lump', base: '#4a4f58', chunk: '#2a2e35', seed: 24 },
  { id: 'gold-nugget', kind: 'lump', base: '#e0b44a', chunk: '#f7d787', seed: 25 },
  { id: 'moon-crystal', kind: 'crystal', base: '#5c6a86', gem: '#cfe6f2', seed: 26 },
];

/** Where the pack lives, relative to this script. */
export const OUT_DIR = new URL('../../public/packs/blockworld-stickers/', import.meta.url);

const num = (n) => Math.round(n * 10) / 10;

/** A small four-point sparkle, for a treasure look. */
function sparkle(cx, cy, r) {
  const a = num(r * 0.3);
  return `<path d="M${num(cx)} ${num(cy - r)} L${num(cx) + a} ${num(cy) - a} L${num(cx + r)} ${num(cy)} L${num(cx) + a} ${num(cy) + a} L${num(cx)} ${num(cy + r)} L${num(cx) - a} ${num(cy) + a} L${num(cx - r)} ${num(cy)} L${num(cx) - a} ${num(cy) - a} Z" fill="#fff8e9"/>`;
}

/** One tall crystal: two shaded facets and a dark outline. */
function shard(cx, y0, w, h, value) {
  const c = shade(value);
  const half = w / 2;
  const shoulder = y0 + h * 0.3;
  const waist = y0 + h * 0.82;
  const foot = y0 + h;
  const inner = y0 + h * 0.88;
  const left = `M${num(cx)} ${num(y0)} L${num(cx - half)} ${num(shoulder)} L${num(cx - half)} ${num(waist)} L${num(cx)} ${num(foot)} L${num(cx)} ${num(inner)} Z`;
  const right = `M${num(cx)} ${num(y0)} L${num(cx + half)} ${num(shoulder)} L${num(cx + half)} ${num(waist)} L${num(cx)} ${num(foot)} L${num(cx)} ${num(inner)} Z`;
  const outline = `M${num(cx)} ${num(y0)} L${num(cx + half)} ${num(shoulder)} L${num(cx + half)} ${num(waist)} L${num(cx)} ${num(foot)} L${num(cx - half)} ${num(waist)} L${num(cx - half)} ${num(shoulder)} Z`;
  return `<path d="${left}" fill="${c.top}"/><path d="${right}" fill="${c.side}"/>`
    + `<path d="${outline}" fill="none" stroke="${OUTLINE}" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/>`;
}

/** Stone with two gem cubes growing out of it. */
function gemOre(ore) {
  return isoCube(30, 56, 90, shade(ore.stone), { texture: true, seed: ore.seed })
    + isoCube(48, 34, 34, shade(ore.gem), { texture: true, seed: ore.seed + 1 })
    + isoCube(92, 58, 26, shade(ore.gem), { texture: false })
    + sparkle(36, 42, 11);
}

/** A pile of three chunks of the same stuff. */
function lump(ore) {
  return isoCube(30, 52, 88, shade(ore.base), { texture: true, seed: ore.seed })
    + isoCube(44, 30, 30, shade(ore.base), { texture: true, seed: ore.seed + 1 })
    + isoCube(96, 66, 24, shade(ore.chunk), { texture: true, seed: ore.seed + 2 })
    + isoCube(38, 98, 22, shade(ore.chunk), { texture: false });
}

/** Three pale crystals standing on a darker base cube. */
function crystalCluster(ore) {
  return isoCube(44, 82, 70, shade(ore.base), { texture: true, seed: ore.seed })
    + shard(70, 26, 26, 62, ore.gem)
    + shard(92, 44, 20, 46, ore.gem)
    + shard(55, 56, 16, 34, ore.gem)
    + sparkle(120, 40, 9);
}

/** @param {{kind: string} & Record<string, any>} ore */
export function renderOre(ore) {
  const body = ore.kind === 'gem' ? gemOre(ore) : ore.kind === 'lump' ? lump(ore) : crystalCluster(ore);
  return svgDoc(160, 160, body);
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
