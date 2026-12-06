import { describe, it, expect } from 'vitest';
import { readFileSync, existsSync, readdirSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';
import { sanitizeSvg } from '../../src/assets/sanitizeSvg.js';
import { buildEffect } from '../../scripts/bw-stickers/effects.mjs';

const dir = new URL('../../public/packs/blockworld-stickers/', import.meta.url);
const script = new URL('../../scripts/bw-stickers/effects.mjs', import.meta.url);
const read = (file) => readFileSync(new URL(file, dir), 'utf8');

const EFFECTS = ['sparkle', 'heart-up', 'star-burst', 'smoke-puff', 'speed-dash', 'question', 'exclaim', 'zzz', 'splash', 'flame'];
const OUTLINE = '#2a2430';
const FORBIDDEN = /minecraft|creeper|mojang|enderman|steve|notch|zombie|skeleton|slime|ghast|villager|herobrine|netherite|redstone|diamond-pick/i;

const { window } = new JSDOM('');
const env = {
  parse: (text) => new window.DOMParser().parseFromString(text, 'image/svg+xml'),
  serialize: (node) => new window.XMLSerializer().serializeToString(node),
};
const elementNames = (doc) => [...doc.getElementsByTagName('*')].map((el) => el.localName.toLowerCase());
const fills = (svg) => new Set([...svg.matchAll(/fill="(#[0-9a-fA-F]{6})"/g)].map((m) => m[1].toLowerCase()));

describe('block-world effect stickers', () => {
  it('has exactly the 10 effects, each a small 160 x 160 SVG', () => {
    expect(existsSync(new URL('fx-sparkle.svg', dir))).toBe(true);
    expect(readdirSync(dir).filter((f) => f.startsWith('fx-')).sort()).toEqual(EFFECTS.map((id) => `fx-${id}.svg`).sort());
    for (const id of EFFECTS) {
      const svg = read(`fx-${id}.svg`);
      expect(Buffer.byteLength(svg, 'utf8'), id).toBeLessThan(5 * 1024);
      expect(svg, id).toMatch(/^<svg [^>]*xmlns="http:\/\/www\.w3\.org\/2000\/svg"/);
      expect(svg, id).toContain('viewBox="0 0 160 160"');
      expect(svg, id).toContain(OUTLINE);
      expect(fills(svg).size, id).toBeGreaterThanOrEqual(2);
      expect(svg, id).not.toMatch(/<script|<image|href=|on[a-z]+=/i);
    }
  });

  it('sanitising leaves the drawing unchanged', () => {
    for (const id of EFFECTS) {
      const svg = read(`fx-${id}.svg`);
      const before = elementNames(env.parse(svg));
      expect(before[0], id).toBe('svg');
      expect(elementNames(env.parse(sanitizeSvg(svg, env))), id).toEqual(before);
    }
  });

  it('is deterministic: building twice, and running the script twice, gives the same bytes', () => {
    for (const id of EFFECTS) expect(buildEffect(id)).toBe(buildEffect(id));
    const first = EFFECTS.map((id) => read(`fx-${id}.svg`));
    execFileSync(process.execPath, [fileURLToPath(script)], { stdio: 'ignore', cwd: fileURLToPath(new URL('../..', import.meta.url)) });
    const second = EFFECTS.map((id) => read(`fx-${id}.svg`));
    expect(second).toEqual(first);
  });

  it('names nothing after a game', () => {
    const source = readFileSync(script, 'utf8');
    expect(source).not.toMatch(FORBIDDEN);
    for (const id of EFFECTS) {
      expect(id).not.toMatch(FORBIDDEN);
      expect(read(`fx-${id}.svg`)).not.toMatch(FORBIDDEN);
    }
  });
});
