#!/usr/bin/env node
/**
 * Build the block-world sticker pack index (public/packs/blockworld-stickers/pack.json).
 *
 * The 48 stickers are drawn by the other scripts in this folder; this one only
 * looks at the SVG files that are there, so the index can never name art that
 * does not exist. Category comes from the file prefix (block-, ore-, tool-,
 * food-, critter-, fx-), the item id is the file name without ".svg", and the
 * label is the same words with the first letter up ("meadow-turf" -> "Meadow turf").
 * Output is plain JSON with one space of indent, sorted by category and id, so
 * building twice gives the same bytes.
 *
 * Local model: node scripts/bw-stickers/build-pack.mjs
 */
/* global process, console, URL */
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

/** Where the art and the index live. */
export const PACK_DIR = fileURLToPath(new URL('../../public/packs/blockworld-stickers/', import.meta.url));

/** A label is the words a child reads on a tab: plain letters and spaces, short. */
const MAX_LABEL = 18;

/**
 * File prefix -> the category tag the picker groups by, in tab order.
 * @type {Record<string, string>}
 */
export const CATEGORY_BY_PREFIX = Object.freeze({
  block: 'blocks',
  ore: 'ores',
  tool: 'tools',
  critter: 'critters',
  food: 'food',
  fx: 'effects',
});

/** Tab order of the six categories, as the picker and this index list them. */
export const CATEGORY_ORDER = Object.freeze(['blocks', 'ores', 'tools', 'critters', 'food', 'effects']);

/** @param {string} id @returns {string} */
function labelOf(id, prefix) {
  const words = id.slice(prefix.length + 1).split('-').filter(Boolean);
  const label = words.map((word, i) => (i === 0 ? word[0].toUpperCase() + word.slice(1) : word)).join(' ');
  if (!/^[A-Za-z]+( [A-Za-z]+)*$/.test(label) || label.length > MAX_LABEL) {
    throw new Error(`Sticker "${id}" needs a plain label of at most ${MAX_LABEL} letters, got "${label}"`);
  }
  return label;
}

/**
 * The width and height the SVG itself declares, so the picker draws no guess.
 * @param {string} svg @param {string} file @returns {{width: number, height: number}}
 */
function boxOf(svg, file) {
  const root = /<svg\b[^>]*>/.exec(svg);
  if (!root) throw new Error(`${file}: no <svg> root`);
  const width = /\swidth="([0-9.]+)"/.exec(root[0]);
  const height = /\sheight="([0-9.]+)"/.exec(root[0]);
  if (!width || !height) throw new Error(`${file}: the <svg> root needs width and height`);
  return { width: Number(width[1]), height: Number(height[1]) };
}

/**
 * Read every sticker SVG in one folder and describe it as a pack item.
 * @param {string} dir
 * @returns {object[]}
 */
export function readItems(dir = PACK_DIR) {
  const files = readdirSync(dir).filter((file) => file.endsWith('.svg')).sort();
  const items = files.map((file) => {
    const id = file.slice(0, -'.svg'.length);
    const prefix = id.split('-')[0];
    const category = CATEGORY_BY_PREFIX[prefix];
    if (!category) throw new Error(`${file}: the name must start with one of ${Object.keys(CATEGORY_BY_PREFIX).join(', ')}`);
    const { width, height } = boxOf(readFileSync(path.join(dir, file), 'utf8'), file);
    return {
      id,
      kind: 'sticker',
      file,
      width,
      height,
      tags: ['blockworld', category],
      recolourable: false,
      label: labelOf(id, prefix),
    };
  });
  // Category tab order first, then the file name, so the index reads like the picker.
  const order = CATEGORY_ORDER;
  return items.sort((a, b) => order.indexOf(a.tags[1]) - order.indexOf(b.tags[1]) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

/**
 * The whole pack index for a folder of stickers.
 * @param {string} [dir]
 * @returns {object}
 */
export function buildPack(dir = PACK_DIR) {
  return {
    formatVersion: 1,
    id: 'blockworld-stickers',
    name: 'Block stickers',
    style: 'blockworld',
    licence: {
      id: 'CC0-1.0',
      author: 'Comic Studio contributors',
      url: 'https://creativecommons.org/publicdomain/zero/1.0/',
    },
    items: readItems(dir),
  };
}

/** Write pack.json next to the art and say how many stickers it lists. */
export function writePack(dir = PACK_DIR) {
  const pack = buildPack(dir);
  writeFileSync(path.join(dir, 'pack.json'), `${JSON.stringify(pack, null, 1)}\n`, 'utf8');
  return pack;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const pack = writePack();
  console.log(`wrote pack.json: ${pack.items.length} stickers`);
}
