#!/usr/bin/env node
/**
 * Build the ten block-world effect stickers (public/packs/blockworld-stickers/fx-*.svg).
 *
 * Each effect is a 16 x 16 grid of chunky cells (10 px each), drawn flat:
 * same-colour cells merge into rectangles, and the whole silhouette gets one
 * 4 px #2a2430 outline, the same weight as the approved block-world sample.
 * Transparent background, no text, no links, deterministic.
 *
 * Local model: node scripts/bw-stickers/effects.mjs
 */
/* global process, console */
import { writeFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { OUTLINE, svgDoc } from './chunky.mjs';

const SIZE = 160;
const CELLS = 16;
const CELL = SIZE / CELLS;
const STROKE = 4;

/** @typedef {{a: string, b: string, c: string}} Palette */

/** @type {Record<string, Palette>} */
const PALETTES = {
  sparkle: { a: '#f2c14e', b: '#fff1b8', c: '#ffffff' },
  'heart-up': { a: '#e0555f', b: '#ffb3b3', c: '#b83b46' },
  'star-burst': { a: '#f7c948', b: '#f08c2e', c: '#fff1b8' },
  'smoke-puff': { a: '#cfcad9', b: '#efeaf5', c: '#a49dba' },
  'speed-dash': { a: '#4fc3c7', b: '#9fe7e9', c: '#2f8c90' },
  question: { a: '#6f8fd8', b: '#a9c0f0', c: '#ffffff' },
  exclaim: { a: '#e04f4f', b: '#ff9a9a', c: '#ffe9a8' },
  zzz: { a: '#b39ddb', b: '#e0d6f5', c: '#8a74b8' },
  splash: { a: '#4aa3df', b: '#a8d8f7', c: '#2b6f9e' },
  flame: { a: '#f08c2e', b: '#d94b3d', c: '#f7c948' },
};

/** @type {Record<string, string[]>} 16 rows of 16 cells; '.' is empty. */
const ART = {
  sparkle: [
    '................',
    '.......aa.......',
    '.......aa.......',
    '.......aa.......',
    '.......aa.......',
    '.......aa.......',
    '.....aaaaaa.....',
    '..aaaabbbbaaaa..',
    '..aaaabbbbaaaa..',
    '.....aaaaaa.....',
    '.......aa.......',
    '.......aa.......',
    '.......aa.......',
    '.......aa.......',
    '.......aa.......',
    '................',
  ],
  'heart-up': [
    '................',
    '...aa......aa...',
    '..aaaa....aaaa..',
    '.abbaaaaaaaaaab.',
    '.aaaaaaaaaaaaaa.',
    '.aaaaaaaaaaaaaa.',
    '..aaaaaaaaaaaa..',
    '...aaaaaaaaaa...',
    '....aaaaaaaa....',
    '.....aaaaaa.....',
    '......aaaa......',
    '.......aa.......',
    '................',
    '................',
    '................',
    '................',
  ],
  'star-burst': [
    '................',
    '.......aa.......',
    '.....aaaaaa.....',
    '..aa..aaaa..aa..',
    '..aaa.aaaa.aaa..',
    '...aaaaaaaaaa...',
    '..aaaaaaaaaaaa..',
    '.aaaaaccccaaaaa.',
    '.aaaaaccccaaaaa.',
    '..aaaaaaaaaaaa..',
    '...aaaaaaaaaa...',
    '..aaa.aaaa.aaa..',
    '..aa..aaaa..aa..',
    '.....aaaaaa.....',
    '.......aa.......',
    '................',
  ],
  'smoke-puff': [
    '................',
    '......bbbb......',
    '....bbaaaaaa....',
    '...bbaaaaaaaa...',
    '..aaaaaaaaaaaa..',
    '.aaaaaaaaaaaaaa.',
    '.aaaaaaaaaaaaaa.',
    '..aaaaaaaaaaaa..',
    '...aaaaaaaaaccc.',
    '....aaaa..aaaa..',
    '................',
    '................',
    '................',
    '................',
    '................',
    '................',
  ],
  'speed-dash': [
    '................',
    '................',
    '...aaaaaaaaaaaa.',
    '...cccccccccccc.',
    '................',
    '.....aaaaaaaaaa.',
    '.....cccccccccc.',
    '................',
    '................',
    '.......aaaaaaaa.',
    '.......cccccccc.',
    '................',
    '................',
    '................',
    '................',
    '................',
  ],
  question: [
    '................',
    '.....aaaaaa.....',
    '....abbbaaaa....',
    '...aaa..aaaa....',
    '...aaa...aaa....',
    '.........aaa....',
    '........aaa.....',
    '.......aaaa.....',
    '......aaaa......',
    '......aaa.......',
    '................',
    '......aaaa......',
    '......aaaa......',
    '................',
    '................',
    '................',
  ],
  exclaim: [
    '................',
    '.....baaaa......',
    '.....baaaa......',
    '.....baaaa......',
    '.....baaaa......',
    '.....baaaa......',
    '.....baaaa......',
    '.....baaaa......',
    '......aa........',
    '................',
    '................',
    '......aaaa......',
    '......aaaa......',
    '................',
    '................',
    '................',
  ],
  zzz: [
    '................',
    '.......aaaa.....',
    '.........aa.....',
    '.......aaaa.....',
    '................',
    '..........aaaa..',
    '............aa..',
    '..........aaaa..',
    '................',
    '..bbaaaaaaaa....',
    '.........aa.....',
    '.......aa.......',
    '.....aa.........',
    '..aaaaaaaaaa....',
    '................',
    '................',
  ],
  splash: [
    '................',
    '.......aa.......',
    '..aa...aa...aa..',
    '..aaa.aaaa.aaa..',
    '...aaaaaaaaaa...',
    '..aaaaaaaaaaaa..',
    '.aaaaaaaaaaaaaa.',
    '.aaaaaaaaaaaaaa.',
    '..aaaaaaaaaaaa..',
    '...aaaccccaaa...',
    '....aaaaaaaa....',
    '................',
    '................',
    '................',
    '................',
    '................',
  ],
  flame: [
    '................',
    '.......bb.......',
    '......abba......',
    '......abba......',
    '.....aaaaaa.....',
    '....aaaaaaaa....',
    '...aaaaaaaaaa...',
    '..aaaaaaaaaaaa..',
    '..aaaaaaaaaaaa..',
    '..aaaaccccaaaa..',
    '..aaccccccccaa..',
    '...aaccccccaa...',
    '....aaccccaa....',
    '.....aaaaaa.....',
    '................',
    '................',
  ],
};

/** @param {string} id @returns {Palette} */
function palette(id) {
  const p = PALETTES[id];
  if (!p) throw new Error(`unknown effect: ${id}`);
  return p;
}

/** One effect's art as a grid of hex colours (null = transparent). */
function colourGrid(id) {
  const art = ART[id];
  const p = palette(id);
  if (art.length !== CELLS) throw new Error(`${id}: expected ${CELLS} rows, got ${art.length}`);
  return art.map((row, r) => {
    if (row.length !== CELLS) throw new Error(`${id}: row ${r} has ${row.length} cells`);
    return [...row].map((ch, c) => {
      if (ch === '.') return null;
      const hex = p[ch];
      if (!hex) throw new Error(`${id}: row ${r} cell ${c} has unknown "${ch}"`);
      return hex;
    });
  });
}

/** Merge same-colour cells into maximal rectangles (fewer nodes, smaller files). */
function rects(grid) {
  const used = grid.map((row) => row.map(() => false));
  const out = [];
  for (let r = 0; r < CELLS; r += 1) {
    for (let c = 0; c < CELLS; c += 1) {
      const colour = grid[r][c];
      if (!colour || used[r][c]) continue;
      let w = 1;
      while (c + w < CELLS && grid[r][c + w] === colour && !used[r][c + w]) w += 1;
      let h = 1;
      for (;;) {
        if (r + h >= CELLS) break;
        let fits = true;
        for (let i = 0; i < w; i += 1) {
          if (grid[r + h][c + i] !== colour || used[r + h][c + i]) { fits = false; break; }
        }
        if (!fits) break;
        h += 1;
      }
      for (let rr = r; rr < r + h; rr += 1) {
        for (let cc = c; cc < c + w; cc += 1) used[rr][cc] = true;
      }
      out.push(`<rect x="${c * CELL}" y="${r * CELL}" width="${w * CELL}" height="${h * CELL}" fill="${colour}"/>`);
    }
  }
  return out;
}

/** Join 1-D runs, keeping the drawing compact. */
function runs(values) {
  const out = [];
  const sorted = [...values].sort((x, y) => x - y);
  for (const v of sorted) {
    const last = out[out.length - 1];
    if (last && v <= last[1]) last[1] = Math.max(last[1], v + 1);
    else out.push([v, v + 1]);
  }
  return out;
}

/** The silhouette as horizontal and vertical edges, in one stroked path. */
function silhouette(grid) {
  /** @type {Map<number, number[]>} */
  const horizontals = new Map();
  /** @type {Map<number, number[]>} */
  const verticals = new Map();
  const add = (map, key, value) => {
    if (!map.has(key)) map.set(key, []);
    map.get(key).push(value);
  };
  for (let r = 0; r < CELLS; r += 1) {
    for (let c = 0; c < CELLS; c += 1) {
      if (!grid[r][c]) continue;
      if (!grid[r - 1] || !grid[r - 1][c]) add(horizontals, r, c);
      if (!grid[r + 1] || !grid[r + 1][c]) add(horizontals, r + 1, c);
      if (!grid[r][c - 1]) add(verticals, c, r);
      if (!grid[r][c + 1]) add(verticals, c + 1, r);
    }
  }
  const parts = [];
  for (const [y, xs] of horizontals) {
    for (const [x1, x2] of runs(xs)) parts.push(`M${x1 * CELL} ${y * CELL}H${x2 * CELL}`);
  }
  for (const [x, ys] of verticals) {
    for (const [y1, y2] of runs(ys)) parts.push(`M${x * CELL} ${y1 * CELL}V${y2 * CELL}`);
  }
  return `<path d="${parts.join('')}" fill="none" stroke="${OUTLINE}" stroke-width="${STROKE}" stroke-linecap="square"/>`;
}

/**
 * @param {string} id one of the ten effect names
 * @returns {string} the complete SVG document
 */
export function buildEffect(id) {
  const grid = colourGrid(id);
  return svgDoc(SIZE, SIZE, rects(grid).join('') + silhouette(grid));
}

function main() {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const out = path.join(here, '../../public/packs/blockworld-stickers');
  mkdirSync(out, { recursive: true });
  for (const id of Object.keys(ART)) {
    const file = path.join(out, `fx-${id}.svg`);
    writeFileSync(file, buildEffect(id));
    console.log(`wrote ${path.basename(file)}`);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
