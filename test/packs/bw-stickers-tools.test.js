import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import { sanitizeSvg } from '../../src/assets/sanitizeSvg.js';
import { TOOL_IDS, buildTool } from '../../scripts/bw-stickers/tools.mjs';
import { FOOD_IDS, buildFood } from '../../scripts/bw-stickers/food.mjs';

const dir = new URL('../../public/packs/blockworld-stickers/', import.meta.url);
const read = (file) => readFileSync(new URL(file, dir), 'utf8');

const TOOLS = ['star-shield', 'watering-can', 'toolbox', 'magnifier', 'torch', 'rope-ladder', 'paintbrush', 'compass'];
const FOODS = ['pizza-slice', 'cupcake', 'ice-cream', 'sandwich', 'melon-wedge', 'honey-jar', 'popcorn', 'lollipop'];

const ITEMS = [
  ...TOOL_IDS.map((id) => ({ file: `tool-${id}.svg`, build: () => buildTool(id) })),
  ...FOOD_IDS.map((id) => ({ file: `food-${id}.svg`, build: () => buildFood(id) })),
];

const { window } = new JSDOM('');
const env = {
  parse: (text) => new window.DOMParser().parseFromString(text, 'image/svg+xml'),
  serialize: (node) => new window.XMLSerializer().serializeToString(node),
};
const elementNames = (doc) => [...doc.getElementsByTagName('*')].map((el) => el.localName.toLowerCase());
const fills = (svg) => new Set((svg.match(/fill="(#[0-9a-fA-F]{3,8})"/g) || []).map((f) => f.toLowerCase()));
/** Every path's geometry; the wrapper and colour maths around it may differ from another chunky.mjs. */
const geometry = (svg) => (svg.match(/ d="([^"]+)"/g) || []).sort().join('');
const FORBIDDEN = /minecraft|creeper|mojang|enderman|\bsteve\b|\bnotch\b|zombie|skeleton|slime|ghast|villager|herobrine|netherite|redstone|diamond-pick/i;

describe('block-world tools and food', () => {
  it('has the 8 tools and 8 foods, in the agreed order', () => {
    expect([...TOOL_IDS]).toEqual(TOOLS);
    expect([...FOOD_IDS]).toEqual(FOODS);
  });

  it('writes one 160 x 160 SVG per sticker and nothing else under those prefixes', () => {
    expect(ITEMS.map((i) => i.file).length).toBe(16);
    const onDisk = readdirSync(dir).filter((f) => /^(tool|food)-/.test(f)).sort();
    expect(onDisk).toEqual(ITEMS.map((i) => i.file).sort());
  });

  it('keeps every sticker small, chunky-outlined and at least three colours', () => {
    for (const { file } of ITEMS) {
      const svg = read(file);
      expect(Buffer.byteLength(svg, 'utf8'), file).toBeLessThan(6 * 1024);
      expect(svg, file).toMatch(/^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg"/);
      expect(svg, file).toContain('viewBox="0 0 160 160"');
      expect(svg, file).toContain('width="160" height="160"');
      expect(svg.toLowerCase(), file).toContain('#2a2430');
      expect(fills(svg).size, file).toBeGreaterThanOrEqual(3);
      expect(svg, file).not.toMatch(/script|href|on[a-z]+\s*=/i);
      expect(svg, file).not.toMatch(FORBIDDEN);
    }
  });

  it('sanitising leaves every sticker as it is', () => {
    for (const { file } of ITEMS) {
      const svg = read(file);
      const before = elementNames(env.parse(svg));
      expect(before[0], file).toBe('svg');
      expect(elementNames(env.parse(sanitizeSvg(svg, env))), file).toEqual(before);
    }
  });

  it('is deterministic and the files on disk are what the scripts draw', () => {
    for (const { file, build } of ITEMS) {
      const a = build();
      expect(a, file).toBe(build());
      expect(a, file).toMatch(/^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg"/);
      expect(geometry(a), file).toBe(geometry(read(file)));
      expect(fills(a), file).toEqual(fills(read(file)));
    }
  });

  it('keeps the build scripts free of forbidden words', () => {
    for (const name of ['tools.mjs', 'food.mjs']) {
      const src = readFileSync(new URL(`../../scripts/bw-stickers/${name}`, import.meta.url), 'utf8');
      expect(src, name).not.toMatch(FORBIDDEN);
    }
  });
});
