import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import { sanitizeSvg } from '../../src/assets/sanitizeSvg.js';
import { CRITTER_IDS, buildCritter } from '../../scripts/bw-stickers/critters.mjs';

const dir = new URL('../../public/packs/blockworld-stickers/', import.meta.url);
const read = (file) => readFileSync(new URL(file, dir), 'utf8');

const CRITTERS = ['round-owl', 'puff-bunny', 'fox-kit', 'frog-hop', 'cat-cub', 'turtle', 'mouse', 'penguin-pip'];

const { window } = new JSDOM('');
const env = {
  parse: (text) => new window.DOMParser().parseFromString(text, 'image/svg+xml'),
  serialize: (node) => new window.XMLSerializer().serializeToString(node),
};
const elementNames = (doc) => [...doc.getElementsByTagName('*')].map((el) => el.localName.toLowerCase());
const fills = (svg) => new Set((svg.match(/fill="(#[0-9a-fA-F]{3,8})"/g) || []).map((f) => f.toLowerCase()));
/** Every path's geometry; the colour maths around it may come from another chunky.mjs. */
const geometry = (svg) => (svg.match(/ d="([^"]+)"/g) || []).sort().join('');
/** The plain rects the critter itself draws, in the order the module writes them. */
const rects = (svg) =>
  [...svg.matchAll(/<rect x="(\d+)" y="(\d+)" width="(\d+)" height="(\d+)" fill="(#[0-9a-fA-F]{3,8})"\/>/g)].map((m) => ({
    x: Number(m[1]), y: Number(m[2]), w: Number(m[3]), h: Number(m[4]), fill: m[5].toLowerCase(),
  }));

/** The circles a critter draws (round eyes and cheeks). */
const circles = (svg) =>
  [...svg.matchAll(/<circle cx="([0-9.]+)" cy="([0-9.]+)" r="([0-9.]+)" fill="(#[0-9a-fA-F]{3,8})"/g)].map((m) => {
    const [cx, cy, r] = [Number(m[1]), Number(m[2]), Number(m[3])];
    return { x: cx - r, y: cy - r, w: r * 2, h: r * 2, fill: m[4].toLowerCase() };
  });

/** Two same-size eyes side by side at the same height, mirrored about the sticker's centre line. */
const eyePairs = (svg) => {
  const all = [
    ...rects(svg).filter((r) => r.w >= 10 && r.h >= 10 && r.fill !== '#2a2430'),
    ...circles(svg).filter((c) => c.w >= 8 && c.fill !== '#2a2430'),
  ];
  const pairs = [];
  for (const a of all) {
    for (const b of all) {
      if (a === b || a.y !== b.y || a.w !== b.w || a.h !== b.h || b.x <= a.x) continue;
      if (Math.abs(a.x + a.w / 2 + (b.x + b.w / 2) - 200) <= 2) pairs.push([a, b]);
    }
  }
  return pairs;
};

const FORBIDDEN = /minecraft|creeper|mojang|enderman|\bsteve\b|\bnotch\b|zombie|skeleton|slime|ghast|villager|herobrine|netherite|redstone|diamond-pick/i;

describe('block-world critters', () => {
  it('has the 8 critters, in the agreed order', () => {
    expect([...CRITTER_IDS]).toEqual(CRITTERS);
  });

  it('writes one 200 x 200 SVG per critter and nothing else under that prefix', () => {
    const onDisk = readdirSync(dir).filter((f) => f.startsWith('critter-')).sort();
    expect(onDisk).toEqual(CRITTERS.map((id) => `critter-${id}.svg`).sort());
  });

  it('keeps every critter small, chunky-outlined and at least four colours', () => {
    for (const id of CRITTERS) {
      const svg = read(`critter-${id}.svg`);
      expect(Buffer.byteLength(svg, 'utf8'), id).toBeLessThan(8 * 1024);
      expect(svg, id).toMatch(/^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg"/);
      expect(svg, id).toContain('viewBox="0 0 200 200"');
      expect(svg, id).toContain('width="200" height="200"');
      expect(svg.toLowerCase(), id).toContain('#2a2430');
      expect(fills(svg).size, id).toBeGreaterThanOrEqual(4);
      expect(svg, id).not.toMatch(/script|href|on[a-z]+\s*=/i);
      expect(svg, id).not.toMatch(FORBIDDEN);
    }
  });

  it('gives every critter a friendly face: a pair of big round eyes', () => {
    for (const id of CRITTERS) {
      const svg = read(`critter-${id}.svg`);
      expect(eyePairs(svg).length, id).toBeGreaterThanOrEqual(1);
    }
  });

  it('sanitising leaves every critter as it is', () => {
    for (const id of CRITTERS) {
      const svg = read(`critter-${id}.svg`);
      const before = elementNames(env.parse(svg));
      expect(before[0], id).toBe('svg');
      expect(elementNames(env.parse(sanitizeSvg(svg, env))), id).toEqual(before);
    }
  });

  it('is deterministic and matches the files on disk', () => {
    for (const id of CRITTERS) {
      const first = buildCritter(id);
      expect(buildCritter(id), id).toBe(first);
      const svg = read(`critter-${id}.svg`);
      expect(geometry(svg), id).toBe(geometry(first));
      expect(fills(svg), id).toEqual(fills(first));
      expect(rects(svg), id).toEqual(rects(first));
      expect(circles(svg), id).toEqual(circles(first));
    }
  });

  it('refuses an unknown id', () => {
    expect(() => buildCritter('green-cube')).toThrow(/unknown|critter/i);
  });

  it('keeps the build script free of forbidden words', () => {
    const src = readFileSync(new URL('../../scripts/bw-stickers/critters.mjs', import.meta.url), 'utf8');
    expect(src).not.toMatch(FORBIDDEN);
  });
});
