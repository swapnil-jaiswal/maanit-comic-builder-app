import { describe, it, expect } from 'vitest';
import { readFileSync, existsSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import { sanitizeSvg } from '../../src/assets/sanitizeSvg.js';

const dir = new URL('../../public/packs/modern-basic/', import.meta.url);
const read = (file) => readFileSync(new URL(file, dir), 'utf8');
const { window } = new JSDOM('');
const env = {
  parse: (text) => new window.DOMParser().parseFromString(text, 'image/svg+xml'),
  serialize: (node) => new window.XMLSerializer().serializeToString(node),
};
const elementNames = (doc) => [...doc.getElementsByTagName('*')].map((el) => el.localName.toLowerCase());

const BASES = ['eyes-round', 'eyes-almond', 'eyebrows-soft', 'mouth-thin', 'mouth-full'];
const EXPRESSIONS = ['sad', 'angry', 'surprised'];
const VARIANT_IDS = BASES.flatMap((b) => EXPRESSIONS.map((e) => `${b}-${e}`));
const SAMPLE_SKINS = ['#f7dac6', '#efc7a0', '#dba77c', '#c08558', '#9b623c', '#66402a'];
const SAMPLE_HAIR = ['#c2502a', '#211c1f', '#e9c46a', '#7b4a28', '#3f2a1d'];

/** Every number in the path data and shape attributes, as [x, y] pairs where possible. */
function coords(svg) {
  const nums = [];
  for (const m of svg.matchAll(/\b(?:cx|x|x1|x2)="(-?[\d.]+)"/g)) nums.push(['x', Number(m[1])]);
  for (const m of svg.matchAll(/\b(?:cy|y|y1|y2)="(-?[\d.]+)"/g)) nums.push(['y', Number(m[1])]);
  for (const m of svg.matchAll(/\sd="([^"]+)"/g)) {
    const values = (m[1].match(/-?[\d.]+/g) || []).map(Number);
    values.forEach((v, i) => nums.push([i % 2 ? 'y' : 'x', v]));
  }
  return nums;
}

describe('modern face expressions', () => {
  it('has a file for every expression of every face base', () => {
    for (const id of VARIANT_IDS) expect(existsSync(new URL(`${id}.svg`, dir)), id).toBe(true);
  });

  it('each is a small 300 x 900 SVG that sanitising does not change', () => {
    for (const id of VARIANT_IDS) {
      const svg = read(`${id}.svg`);
      expect(Buffer.byteLength(svg, 'utf8'), id).toBeLessThan(6 * 1024);
      expect(svg, id).toMatch(/^<svg [^>]*xmlns="http:\/\/www\.w3\.org\/2000\/svg"/);
      expect(svg, id).toContain('viewBox="0 0 300 900"');
      expect(svg, id).not.toMatch(/script|href|on[a-z]+=|transform=/i);
      const before = elementNames(env.parse(svg));
      expect(before[0]).toBe('svg');
      expect(before.length, `${id} draws something`).toBeGreaterThan(1);
      expect(elementNames(env.parse(sanitizeSvg(svg, env))), id).toEqual(before);
    }
  });

  it('stays on the face: every point inside the head area of the 300 x 900 frame', () => {
    for (const id of VARIANT_IDS) {
      for (const [axis, v] of coords(read(`${id}.svg`))) {
        if (axis === 'x') expect(v, `${id} x`).toBeGreaterThanOrEqual(70);
        if (axis === 'x') expect(v, `${id} x`).toBeLessThanOrEqual(230);
        if (axis === 'y') expect(v, `${id} y`).toBeGreaterThanOrEqual(200);
        if (axis === 'y') expect(v, `${id} y`).toBeLessThanOrEqual(345);
      }
    }
  });

  it('uses the colour keys, not the sample kids\' colours', () => {
    for (const id of VARIANT_IDS) {
      const svg = read(`${id}.svg`).toLowerCase();
      for (const c of [...SAMPLE_SKINS, ...SAMPLE_HAIR]) expect(svg, `${id} has ${c}`).not.toContain(c);
      if (id.startsWith('eyebrows-')) expect(svg, `${id} needs the hair key`).toContain('#ff00ff');
      else expect(svg, `${id} must not use #ff00ff`).not.toContain('#ff00ff');
    }
  });

  it('each expression differs from the other expressions of the same base', () => {
    for (const base of BASES) {
      const texts = EXPRESSIONS.map((e) => read(`${base}-${e}.svg`));
      expect(new Set(texts).size, base).toBe(3);
    }
  });
});
