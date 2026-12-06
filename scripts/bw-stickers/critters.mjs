#!/usr/bin/env node
/**
 * The eight friendly critters: round and pear-shaped bodies, blocky legs and
 * big round eyes. Nothing here is a cube with a face on it, so the animals read
 * as their own cartoon characters rather than as another game's mobs.
 *
 * Every design is drawn from plain numbers and the shared look in chunky.mjs,
 * so the art is deterministic and the files stay small.
 *
 * Usage: node scripts/bw-stickers/critters.mjs
 */
/* global process, console */
import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import {
  disc, eyes, legs, line, oval, plate, polygon, shade, shape, svgDoc,
} from './chunky.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.join(HERE, '../../public/packs/blockworld-stickers');
const SIZE = 200;
/** The sticker's centre line: every face is mirror-symmetric about it. */
const MID = 100;

/** A pear body: narrow shoulders, wide hips, soft everywhere. */
const pear = (fill) => shape(
  'M100 38C122 38 134 62 136 96C139 138 122 168 100 168C78 168 61 138 64 96C66 62 78 38 100 38Z',
  fill,
);

/** A round body. */
const ball = (fill) => oval(MID, 112, 52, 54, fill);

/** A tall ear, with a pale inner ear of its own. */
const ear = (x, y, w, h, fill, inner) => plate(x, y, w, h, fill, { r: w / 2 })
  + plate(x + w * 0.28, y + h * 0.18, w * 0.44, h * 0.6, inner, { r: w / 4, bevel: false, width: 0 });

/** @type {Record<string, () => string>} */
const DESIGNS = {
  // A round owl with tufts, a pale tummy and a small gold beak.
  'round-owl': () => {
    const feather = '#a67c52';
    return polygon([[62, 52], [76, 40], [80, 62]], shade(feather).dark)
      + polygon([[138, 52], [124, 40], [120, 62]], shade(feather).dark)
      + ball(feather)
      + oval(MID, 132, 30, 38, '#f7efe0')
      + oval(62, 124, 14, 26, shade(feather).dark)
      + oval(138, 124, 14, 26, shade(feather).dark)
      + eyes(MID, 96, 21, 14)
      + polygon([[92, 118], [108, 118], [100, 132]], '#e8b34f')
      + legs(MID, 160, 18, 26, 22, '#8a6440');
  },

  // A puff bunny: a pear body, two long ears, a pink nose.
  'puff-bunny': () => {
    const fur = '#f2e7da';
    return ear(76, 12, 20, 70, fur, '#f0bfc8')
      + ear(104, 12, 20, 70, fur, '#f0bfc8')
      + pear(fur)
      + eyes(MID, 106, 20, 16)
      + oval(MID, 138, 9, 7, '#e58d9c', 0)
      + `<path d="M92 148c4 6 12 6 16 0" fill="none" stroke="#2a2430" stroke-width="4" stroke-linecap="round"/>`
      + disc(64, 130, 8, '#f2c3cb', 0)
      + disc(136, 130, 8, '#f2c3cb', 0)
      + legs(MID, 158, 18, 28, 20, '#ddcfbe');
  },

  // A fox kit with pointed ears, a cream muzzle and a big brush tail.
  'fox-kit': () => {
    const fur = '#e08a4a';
    return polygon([[64, 56], [72, 22], [92, 52]], fur)
      + polygon([[136, 56], [128, 22], [108, 52]], fur)
      + polygon([[72, 48], [76, 32], [86, 50]], '#f0b8a6', 0)
      + polygon([[128, 48], [124, 32], [114, 50]], '#f0b8a6', 0)
      + `<path d="M152 148c22 -4 26 -26 12 -34 -12 -7 -22 6 -14 16" fill="${shade(fur).dark}" stroke="#2a2430" stroke-width="5" stroke-linejoin="round"/>`
      + pear(fur)
      + oval(MID, 138, 30, 24, '#f7e3cd')
      + eyes(MID, 100, 20, 16)
      + disc(MID, 132, 8, '#3a2b2b', 0)
      + line(`M${MID} 140v6`, 4)
      + legs(MID, 158, 18, 26, 22, '#b96a33');
  },

  // A frog: a round body, two eyes up on top and a wide smile.
  'frog-hop': () => {
    const skin = '#7fb069';
    return legs(MID, 152, 20, 30, 24, shade(skin).dark)
      + ball(skin)
      + oval(MID, 138, 34, 26, '#cfe0b0')
      + disc(70, 66, 24, skin)
      + disc(130, 66, 24, skin)
      + disc(70, 64, 17, '#fffaf0')
      + disc(130, 64, 17, '#fffaf0')
      + disc(72, 66, 8, '#2b2333', 0)
      + disc(128, 66, 8, '#2b2333', 0)
      + `<path d="M72 122c10 12 46 12 56 0" fill="none" stroke="#2a2430" stroke-width="5" stroke-linecap="round"/>`
      + disc(64, 112, 7, '#f3a7b4', 0)
      + disc(136, 112, 7, '#f3a7b4', 0);
  },

  // A grey cat cub with triangle ears and whiskers.
  'cat-cub': () => {
    const fur = '#9aa7b4';
    return polygon([[64, 54], [72, 20], [94, 50]], fur)
      + polygon([[136, 54], [128, 20], [106, 50]], fur)
      + pear(fur)
      + oval(MID, 138, 26, 20, '#e8eef4')
      + eyes(MID, 102, 20, 16)
      + polygon([[94, 128], [106, 128], [100, 136]], '#e58d9c')
      + line('M78 132l-18 -4M78 140l-18 4M122 132l18 -4M122 140l18 4', 4)
      + legs(MID, 158, 18, 26, 22, '#7d8b99');
  },

  // A turtle: a patterned shell, a small head and four blocky feet.
  turtle: () => {
    const shell = '#8fa86a';
    const skin = '#c8c2a0';
    return plate(52, 158, 18, 22, skin, { r: 6, bevel: false })
      + plate(130, 158, 18, 22, skin, { r: 6, bevel: false })
      + plate(66, 174, 18, 22, skin, { r: 6, bevel: false })
      + plate(116, 174, 18, 22, skin, { r: 6, bevel: false })
      + disc(100, 62, 30, skin)
      + oval(MID, 130, 62, 48, shell)
      + plate(72, 108, 30, 30, '#a8c07f', { r: 10, bevel: false, width: 0 })
      + plate(100, 108, 30, 30, '#a8c07f', { r: 10, bevel: false, width: 0 })
      + plate(86, 134, 30, 30, '#a8c07f', { r: 10, bevel: false, width: 0 })
      + eyes(MID, 52, 12, 10)
      + `<path d="M92 70c5 5 11 5 16 0" fill="none" stroke="#2a2430" stroke-width="4" stroke-linecap="round"/>`;
  },

  // A lilac mouse with two big round ears and a curly tail.
  mouse: () => {
    const fur = '#b0a2cf';
    return `<path d="M148 158c18 2 22 -16 10 -20" fill="none" stroke="${shade(fur).dark}" stroke-width="7" stroke-linecap="round"/>`
      + disc(62, 54, 26, fur)
      + disc(138, 54, 26, fur)
      + disc(62, 54, 16, '#f0d9e6', 0)
      + disc(138, 54, 16, '#f0d9e6', 0)
      + pear(fur)
      + eyes(MID, 100, 20, 16)
      + disc(MID, 130, 8, '#e58d9c', 0)
      + line('M74 128l-20 -4M74 136l-20 4M126 128l20 -4M126 136l20 4', 3)
      + legs(MID, 158, 18, 26, 22, '#9385b4');
  },

  // A little penguin: dark pear body, cream belly, orange beak and feet.
  'penguin-pip': () => {
    const coat = '#4a5c78';
    return plate(74, 160, 22, 16, '#e8a33c', { r: 6, bevel: false })
      + plate(104, 160, 22, 16, '#e8a33c', { r: 6, bevel: false })
      + oval(56, 122, 14, 30, shade(coat).dark)
      + oval(144, 122, 14, 30, shade(coat).dark)
      + pear(coat)
      + oval(MID, 136, 30, 38, '#f7f1e4')
      + eyes(MID, 100, 20, 14)
      + polygon([[92, 124], [108, 124], [100, 138]], '#e8a33c')
      + disc(64, 116, 6, '#f0a8b4', 0)
      + disc(136, 116, 6, '#f0a8b4', 0);
  },
};

/** The eight critters, in pack order. */
export const CRITTER_IDS = Object.freeze([
  'round-owl', 'puff-bunny', 'fox-kit', 'frog-hop', 'cat-cub', 'turtle', 'mouse', 'penguin-pip',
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
export function writeCritters(dir = OUT) {
  const base = typeof dir === 'string' ? dir : fileURLToPath(dir);
  mkdirSync(base, { recursive: true });
  for (const id of CRITTER_IDS) writeFileSync(path.join(base, `critter-${id}.svg`), buildCritter(id));
  console.log(`wrote ${CRITTER_IDS.length} critters to ${path.relative(process.cwd(), base)}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) writeCritters();
