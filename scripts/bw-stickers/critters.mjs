#!/usr/bin/env node
/**
 * Build the eight friendly block-world critters: little square animals made of
 * iso cubes, in the same approved look as the rest of the pack (three flat
 * shades, chunky 4 px outline, 8 x 8 detail squares).
 *
 * Every design is original, drawn from plain numbers, and friendly rather than
 * scary: each one faces the reader with a pair of eye squares. The shared cube
 * drawing lives in voxel.mjs (piece 10 of the wave); the critters use it without
 * its random texture pass and place their own 8 px details, so the art is
 * readable at sticker size and the files stay small.
 *
 * Usage: node scripts/bw-stickers/critters.mjs
 * Node built-ins only; same input, same bytes.
 */
/* global process, console */
import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { OUTLINE, isoCube, shade, svgDoc } from './voxel.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.join(HERE, '../../public/packs/blockworld-stickers');
const SIZE = 200;
/** The sticker's centre line: every face is mirror-symmetric about it. */
const MID = 100;
/** Local ink for tiny details that are too small for a cube. */
const INK = OUTLINE;

/** One plain iso cube in a base colour. */
const cube = (x, y, size, colour) => isoCube(x, y, size, shade(colour));

/** An iso cube centred on the sticker's middle line. */
const at = (y, size, colour) => cube(Math.round(MID - (size + Math.round(size * 0.22)) / 2), y, size, colour);

/** One detail square (8 px, like the pack's texture squares). */
const sq = (x, y, w, h, fill) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${fill}"/>`;

/** A stroked detail line, drawn in the pack's outline ink. */
const line = (d, width = 4) => `<path d="${d}" fill="none" stroke="${INK}" stroke-width="${width}" stroke-linecap="round"/>`;

/**
 * A friendly pair of eyes, mirrored about the centre line.
 * @param {number} y top edge @param {number} gap clear space between them @param {number} size eye square
 * @param {string} [sclera] @param {string} [pupil]
 * @returns {string}
 */
function eyes(y, gap, size, sclera = '#fff8ee', pupil = '#2b2333') {
  const left = MID - gap / 2 - size;
  const right = MID + gap / 2;
  const p = Math.max(6, Math.round(size * 0.45));
  const inset = Math.round((size - p) / 2);
  return (
    sq(left, y, size, size, sclera) + sq(right, y, size, size, sclera) +
    sq(left + inset, y + inset, p, p, pupil) + sq(right + inset, y + inset, p, p, pupil)
  );
}

/** A cheeky pair of blushes. */
const blush = (y, offset, colour) => sq(MID - offset - 8, y, 8, 8, colour) + sq(MID + offset, y, 8, 8, colour);

/** Little feet under a body. */
const feet = (y, spread, w, h, colour) => sq(MID - spread - w, y, w, h, colour) + sq(MID + spread, y, w, h, colour);

/** @type {Record<string, () => string>} */
const DESIGNS = {
  // A round bat with square wings and big ears; it hugs itself like a soft toy.
  boxbat: () =>
    cube(10, 112, 38, '#5c5687') + cube(152, 112, 38, '#4a4570') +
    cube(56, 56, 24, '#8b85c4') + cube(120, 56, 24, '#8b85c4') +
    at(88, 84, '#6f6aa0') +
    feet(176, 16, 18, 10, '#3c3757') +
    eyes(116, 30, 16) + sq(92, 148, 6, 10, '#fff8ee') + sq(102, 148, 6, 10, '#fff8ee'),

  // Two smooth pebbles stacked on four stubby legs, with claws held out wide.
  'pebble-crab': () =>
    sq(36, 168, 8, 26, '#8a8378') + sq(52, 174, 8, 20, '#8a8378') +
    sq(140, 174, 8, 20, '#8a8378') + sq(156, 168, 8, 26, '#8a8378') +
    cube(14, 124, 34, '#9c9488') + cube(152, 124, 34, '#8d8579') +
    sq(26, 140, 8, 8, '#6d6760') + sq(166, 140, 8, 8, '#6d6760') +
    at(98, 76, '#a89f93') + at(56, 62, '#c0b6a8') +
    sq(74, 74, 10, 30, '#b3a99b') + sq(116, 74, 10, 30, '#b3a99b') +
    eyes(58, 30, 18),

  // A shy beetle that carries its own lantern: warm squares glow on a dark shell.
  'glow-beetle': () =>
    sq(52, 164, 8, 20, '#37304f') + sq(140, 164, 8, 20, '#37304f') +
    cube(14, 116, 30, '#6d5e97') + cube(156, 116, 30, '#5d5085') +
    sq(78, 64, 6, 28, '#37304f') + sq(116, 64, 6, 28, '#37304f') +
    at(92, 86, '#4e4270') +
    sq(66, 112, 8, 8, '#d9f47a') + sq(84, 104, 8, 8, '#c6ea5f') +
    sq(112, 116, 8, 8, '#eaf9a6') + sq(78, 142, 8, 8, '#c6ea5f') + sq(120, 148, 8, 8, '#d9f47a') +
    eyes(120, 28, 14),

  // A cloud that grew four legs; it is mostly wool and only partly awake.
  'puff-sheep-cloud': () =>
    sq(60, 158, 10, 26, '#d9d4c9') + sq(130, 158, 10, 26, '#d9d4c9') +
    cube(48, 96, 42, '#e9e5db') + cube(140, 100, 36, '#ece8df') +
    cube(84, 76, 48, '#f7f4ed') +
    at(120, 54, '#f2eee5') +
    sq(70, 174, 10, 22, '#d9d4c9') + sq(118, 174, 10, 22, '#d9d4c9') +
    eyes(138, 22, 16) + sq(96, 146, 8, 8, '#d8b8bf') + blush(140, 32, '#f0c4cd'),

  // A rabbit with two tall ears and one small green sprout it is very proud of.
  'sprout-bunny': () =>
    cube(64, 40, 20, '#e8d8cb') + cube(112, 40, 20, '#e8d8cb') +
    sq(70, 46, 8, 26, '#e7b6c0') + sq(118, 46, 8, 26, '#e7b6c0') +
    sq(96, 60, 8, 12, '#6fae5c') + sq(84, 52, 14, 8, '#7fc46b') + sq(102, 52, 14, 8, '#7fc46b') +
    at(86, 84, '#f4e7db') +
    eyes(112, 30, 16) +
    sq(96, 136, 8, 8, '#e9a7ae') + blush(140, 42, '#f2cdd3') +
    feet(172, 18, 20, 10, '#e4d2c4'),

  // A slow stone snail: a spiral carved into a pebble shell, riding a rocky foot.
  'rock-snail': () =>
    sq(88, 52, 8, 8, '#a49fa8') + sq(104, 52, 8, 8, '#a49fa8') +
    sq(88, 60, 8, 16, '#8d8892') + sq(104, 60, 8, 16, '#8d8892') +
    at(74, 80, '#8d8892') +
    sq(62, 88, 12, 12, '#6d6875') + sq(74, 88, 12, 12, '#6d6875') + sq(86, 88, 12, 12, '#6d6875') +
    sq(86, 100, 12, 12, '#6d6875') + sq(86, 112, 12, 12, '#6d6875') + sq(74, 112, 12, 12, '#6d6875') +
    sq(62, 112, 12, 12, '#6d6875') + sq(62, 100, 12, 12, '#6d6875') + sq(100, 76, 8, 8, '#a49fa8') +
    cube(36, 154, 40, '#cdc4b4') + cube(80, 154, 44, '#d6cdbc') + cube(128, 154, 40, '#c3baa9') +
    eyes(164, 10, 14),

  // A square owl: two big eye plates, a small beak and soft ear tufts.
  'cube-owl': () =>
    cube(60, 56, 22, '#7a5f49') + cube(118, 56, 22, '#7a5f49') +
    cube(20, 120, 28, '#6f5540') + cube(152, 120, 28, '#6f5540') +
    at(84, 94, '#8a6d54') +
    sq(65, 104, 30, 30, '#f5ecdd') + sq(105, 104, 30, 30, '#f5ecdd') +
    sq(74, 113, 12, 12, '#2b2333') + sq(114, 113, 12, 12, '#2b2333') +
    `<path d="M88 140 h24 l-12 20 Z" fill="#e8b34f" stroke="${INK}" stroke-width="3" stroke-linejoin="round"/>` +
    line('M65 104 v30 h30 v-30') + line('M105 104 v30 h30 v-30') +
    feet(172, 20, 16, 10, '#6f5540'),

  // A see-through jelly cube that swims; its fins are little floating plates.
  'jelly-cube-fish': () =>
    cube(150, 128, 32, '#6fc3d8') + cube(72, 50, 26, '#7ed0e2') + cube(58, 160, 24, '#7ed0e2') +
    at(88, 84, '#8ed6e6') +
    sq(28, 74, 8, 8, '#dff4f9') + sq(16, 96, 8, 8, '#cfedf5') +
    eyes(116, 26, 16) + sq(90, 146, 20, 8, '#5fa9bd'),
};

/** The eight critters, in pack order. */
export const CRITTER_IDS = Object.freeze([
  'boxbat', 'pebble-crab', 'glow-beetle', 'puff-sheep-cloud',
  'sprout-bunny', 'rock-snail', 'cube-owl', 'jelly-cube-fish',
]);

/**
 * One critter sticker as SVG source.
 * @param {string} id one of CRITTER_IDS
 * @returns {string}
 */
export function buildCritter(id) {
  const design = DESIGNS[id];
  if (!design) throw new Error(`Unknown critter: ${id}`);
  return svgDoc(SIZE, SIZE, design());
}

/** Write every critter next to the rest of the pack. */
export function writeCritters() {
  mkdirSync(OUT, { recursive: true });
  for (const id of CRITTER_IDS) writeFileSync(path.join(OUT, `critter-${id}.svg`), buildCritter(id));
  console.log(`wrote ${CRITTER_IDS.length} critters to ${path.relative(process.cwd(), OUT)}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) writeCritters();
