import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, mkdtempSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { JSDOM } from 'jsdom';
import { sanitizeSvg } from '../../src/assets/sanitizeSvg.js';
import { OUTLINE, plate, rrPath } from '../../scripts/bw-stickers/chunky.mjs';
import { BLOCKS, writeBlocks } from '../../scripts/bw-stickers/blocks.mjs';
import { ORES, writeOres } from '../../scripts/bw-stickers/ores.mjs';

const packDir = new URL('../../public/packs/blockworld-stickers/', import.meta.url);
const scriptDir = new URL('../../scripts/bw-stickers/', import.meta.url);
const read = (url) => readFileSync(url, 'utf8');

const BLOCK_NAMES = [
  'wood-plank', 'brick-wall', 'blue-tile', 'cloud-puff', 'glass-pane', 'patch-quilt', 'wood-crate', 'bubble-block',
];
const ORE_NAMES = [
  'heart-gem', 'star-crystal', 'round-pebble', 'gold-pile', 'treasure-chest', 'coin-stack',
];
const FILES = [...BLOCK_NAMES.map((n) => `block-${n}.svg`), ...ORE_NAMES.map((n) => `ore-${n}.svg`)];

// The plan's forbidden-word list: no game names in ids, labels, files or scripts.
const FORBIDDEN = /minecraft|creeper|mojang|enderman|steve|notch|zombie|skeleton|slime|ghast|villager|herobrine|netherite|redstone|diamond-pick/i;

const { window } = new JSDOM('');
const env = {
  parse: (text) => new window.DOMParser().parseFromString(text, 'image/svg+xml'),
  serialize: (node) => new window.XMLSerializer().serializeToString(node),
};
const elementNames = (doc) => [...doc.getElementsByTagName('*')].map((el) => el.localName.toLowerCase());
const fillColours = (svg) => new Set([...svg.matchAll(/fill="(#[0-9a-fA-F]{6})"/g)].map((m) => m[1].toLowerCase()));

describe('block-world sticker art (blocks and ores)', () => {
  it('has exactly the 14 block and ore files', () => {
    const found = readdirSync(packDir).filter((f) => /^(block|ore)-.*\.svg$/.test(f)).sort();
    expect(found).toEqual([...FILES].sort());
  });

  it('writes small standalone 160x160 SVGs', () => {
    for (const file of FILES) {
      const svg = read(new URL(file, packDir));
      expect(Buffer.byteLength(svg, 'utf8'), `${file} size`).toBeLessThan(6 * 1024);
      expect(svg, file).toMatch(/^<svg /);
      expect(svg, file).toContain('xmlns="http://www.w3.org/2000/svg"');
      expect(svg, file).toContain('viewBox="0 0 160 160"');
    }
  });

  it('uses the approved look: dark outline and at least three shades per sticker', () => {
    for (const file of FILES) {
      const svg = read(new URL(file, packDir));
      expect(svg, file).toContain(OUTLINE);
      expect(fillColours(svg).size, `${file} fill colours`).toBeGreaterThanOrEqual(3);
    }
  });

  it('survives sanitising unchanged and carries no script, link or handler', () => {
    for (const file of FILES) {
      const svg = read(new URL(file, packDir));
      expect(svg, file).not.toMatch(/<script|\shref=|xlink:href=|\son[a-z]+\s*=/i);
      const before = elementNames(env.parse(svg));
      expect(before[0], file).toBe('svg');
      expect(elementNames(env.parse(sanitizeSvg(svg, env))), file).toEqual(before);
    }
  });

  it('draws the same bytes every time it runs', () => {
    const one = mkdtempSync(join(tmpdir(), 'bw-one-'));
    const two = mkdtempSync(join(tmpdir(), 'bw-two-'));
    try {
      writeBlocks(one);
      writeBlocks(two);
      writeOres(one);
      writeOres(two);
      for (const file of FILES) {
        expect(readFileSync(join(one, file)), file).toEqual(readFileSync(join(two, file)));
      }
    } finally {
      rmSync(one, { recursive: true, force: true });
      rmSync(two, { recursive: true, force: true });
    }
  });

  it('keeps forbidden game words out of the art and the scripts', () => {
    const scripts = ['chunky.mjs', 'blocks.mjs', 'ores.mjs'];
    for (const file of FILES) {
      expect(read(new URL(file, packDir)), file).not.toMatch(FORBIDDEN);
    }
    for (const file of scripts) {
      expect(read(new URL(file, scriptDir)), file).not.toMatch(FORBIDDEN);
    }
  });

  it('exports the shared rounded-block contract', () => {
    expect(OUTLINE).toBe('#2a2430');
    expect(typeof plate).toBe('function');
    expect(typeof rrPath).toBe('function');
    expect(rrPath(0, 0, 20, 20, 4)).toMatch(/^M4 0H16A4 4/);
    expect(BLOCKS.map((b) => b.id)).toEqual(BLOCK_NAMES);
    expect(ORES.map((o) => o.id)).toEqual(ORE_NAMES);
    for (const url of [new URL('chunky.mjs', scriptDir), ...FILES.map((f) => new URL(f, packDir))]) {
      expect(statSync(url).isFile()).toBe(true);
    }
  });
});
