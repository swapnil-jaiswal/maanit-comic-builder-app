#!/usr/bin/env node
/**
 * Draw every block-world sticker once, in a grid, for a grown-up to look at:
 * scripts/bw-stickers/contact-sheet.svg.
 *
 * Each cell nests the sticker's own drawing (its inner markup, same viewBox) so
 * the sheet shows exactly the art the pack ships, with the label the child will
 * read underneath. Grouped by category, eight to a row, plain SVG with no
 * external links, deterministic bytes.
 *
 * Local model: node scripts/bw-stickers/contact-sheet.mjs
 */
/* global process, console, URL, Buffer */
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { buildPack, PACK_DIR, CATEGORY_ORDER } from './build-pack.mjs';

/** Where the sheet is written: beside the scripts, not in the shipped pack. */
export const SHEET_FILE = fileURLToPath(new URL('./contact-sheet.svg', import.meta.url));

const PAD = 28;
const GAP = 12;
const CELL = 190;
const LABEL_H = 26;
const HEAD_H = 46;
const TITLE_H = 104;
const COLS = 8;
const INK = '#2a2430';

/** Category headings keep the same order as the picker's tabs. */
const HEADINGS = {
  blocks: 'Blocks',
  ores: 'Ores',
  tools: 'Tools',
  critters: 'Critters',
  food: 'Food',
  effects: 'Effects',
};

/** The drawing inside a sticker file: its root <svg> becomes the cell instead. */
function innerOf(svg) {
  return svg.replace(/^[\s\S]*?<svg\b[^>]*>/, '').replace(/<\/svg>\s*$/, '');
}

/**
 * One sheet for the whole pack.
 * @param {string} [dir]
 * @returns {{ svg: string, width: number, height: number }}
 */
export function buildSheet(dir = PACK_DIR) {
  const pack = buildPack(dir);
  const byCategory = new Map(CATEGORY_ORDER.map((category) => [category, []]));
  for (const item of pack.items) byCategory.get(item.tags[1]).push(item);

  const width = PAD * 2 + COLS * CELL + (COLS - 1) * GAP;
  const body = [];
  let y = TITLE_H;

  for (const [category, items] of byCategory) {
    body.push(
      `<text x="${PAD}" y="${y - 14}" font-family="sans-serif" font-size="26" font-weight="bold" fill="${INK}">${HEADINGS[category]} (${items.length})</text>`,
    );
    for (let start = 0; start < items.length; start += COLS) {
      const row = items.slice(start, start + COLS);
      row.forEach((item, column) => {
        const x = PAD + column * (CELL + GAP);
        const svg = readFileSync(path.join(dir, item.file), 'utf8');
        body.push(
          `<svg x="${x}" y="${y}" width="${CELL}" height="${CELL}" viewBox="0 0 ${item.width} ${item.height}">${innerOf(svg)}</svg>`,
          `<text x="${x + CELL / 2}" y="${y + CELL + 18}" font-family="sans-serif" font-size="17" text-anchor="middle" fill="${INK}">${item.label}</text>`,
        );
      });
      y += CELL + LABEL_H;
    }
    y += HEAD_H;
  }

  const height = y + PAD;
  const svg = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">`,
    `<rect width="${width}" height="${height}" fill="#f6f2ea"/>`,
    `<text x="${PAD}" y="54" font-family="sans-serif" font-size="34" font-weight="bold" fill="${INK}">Block stickers: ${pack.items.length} stickers, CC0</text>`,
    ...body,
    '</svg>',
    '',
  ].join('\n');
  return { svg, width, height };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { svg } = buildSheet();
  writeFileSync(SHEET_FILE, svg, 'utf8');
  console.log(`wrote ${path.basename(SHEET_FILE)}: ${(Buffer.byteLength(svg, 'utf8') / 1024).toFixed(1)} KB`);
}
