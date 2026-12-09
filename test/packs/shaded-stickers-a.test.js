import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import { sanitizeSvg } from '../../src/assets/sanitizeSvg.js';
import { RECOLOUR_KEY, recolour } from '../../src/assets/packs.js';
import { validatePackIndex } from '../../src/assets/packIndex.js';

const dir = new URL('../../public/packs/shaded-stickers/', import.meta.url);
const readPack = () => JSON.parse(readFileSync(new URL('pack.json', dir), 'utf8'));
const read = (file) => readFileSync(new URL(file, dir), 'utf8');

const { window } = new JSDOM('');
const env = {
  parse: (text) => new window.DOMParser().parseFromString(text, 'image/svg+xml'),
  serialize: (node) => new window.XMLSerializer().serializeToString(node),
};
const elementNames = (doc) => [...doc.getElementsByTagName('*')].map((el) => el.localName.toLowerCase());
/** The six tabs of the whole 3D pack, in order: 8 of each group. */
const TABS = { animals: 8, food: 8, vehicles: 8, space: 8, nature: 8, effects: 8 };

/**
 * The stickers this half drew. The pack became one index, and the second half's
 * art names its highlight "-glow" rather than "-gloss", so the drawing checks
 * below (and test/packs/shaded-stickers-b.test.js's own) stay on their own half.
 */
const SECOND_HALF = new Set(['space', 'nature', 'effects']);
const firstHalf = () => readPack().items.filter((item) => !SECOND_HALF.has(item.tags[1]));

describe('3D sticker pack', () => {
  it('is a pack index the format accepts, with nothing forgiven', () => {
    const pack = readPack();
    expect(pack.formatVersion).toBe(1);
    expect(pack.id).toBe('shaded-stickers');
    expect(pack.name).toBe('3D stickers');
    expect(pack.style).toBe('shaded');
    expect(pack.licence.id).toBe('CC0-1.0');
    expect(pack.licence.url).toBe('https://creativecommons.org/publicdomain/zero/1.0/');

    // 'shaded' is in PACK_STYLES (src/assets/packIndex.js), so the pack must
    // pass every rule with nothing tolerated.
    const { errors, ok } = validatePackIndex(pack);
    expect(errors).toEqual([]);
    expect(ok).toBe(true);

    expect(pack.items).toHaveLength(48);
    expect(new Set(pack.items.map((i) => i.id)).size).toBe(48);
  });

  it('lists exactly the SVG files in its folder, 160 x 160 and recolourable', () => {
    const pack = readPack();
    const onDisk = readdirSync(dir).filter((f) => f.endsWith('.svg')).sort();
    expect(onDisk).toEqual(pack.items.map((i) => i.file).sort());

    for (const item of pack.items) {
      expect(item.kind, item.id).toBe('sticker');
      expect(item.file, item.id).toBe(`${item.id}.svg`);
      expect(existsSync(new URL(item.file, dir)), item.id).toBe(true);
      expect(item.width, item.id).toBe(160);
      expect(item.height, item.id).toBe(160);
      expect(item.recolourable, item.id).toBe(true);
    }
  });

  it('groups the stickers 8 each of animals, food, vehicles, space, nature, effects', () => {
    const counts = {};
    for (const item of readPack().items) {
      expect(item.tags[0], item.id).toBe('shaded');
      counts[item.tags[1]] = (counts[item.tags[1]] || 0) + 1;
    }
    expect(counts).toEqual(TABS);
  });

  it('gives every sticker a plain label a child can read', () => {
    for (const item of readPack().items) {
      expect(typeof item.label, item.id).toBe('string');
      expect(item.label, item.id).toMatch(/^[A-Z][a-z]*(-?[a-z]+)*( [A-Za-z]+)*$/);
      expect(item.label.length, item.id).toBeLessThanOrEqual(18);
    }
  });

  it('draws every sticker small, square and free of links or scripts', () => {
    for (const item of readPack().items) {
      const svg = read(item.file);
      expect(Buffer.byteLength(svg, 'utf8'), item.id).toBeLessThan(4 * 1024);
      expect(svg, item.id).toMatch(/^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg"/);
      expect(svg, item.id).toContain('viewBox="0 0 160 160"');
      expect(svg, item.id).toContain('width="160" height="160"');
      expect(svg.toLowerCase(), item.id).not.toMatch(/script|href|on[a-z]+="|@import/);
    }
  });

  /** The opacities of one sticker's own shading shapes, by colour. */
  const opacitiesOf = (svg, colour) =>
    [...svg.matchAll(new RegExp(`(?:fill|stroke)="${colour}" (?:fill|stroke)-opacity="(0?\\.[0-9]+)"`, 'g'))]
      .map((m) => Number(m[1]));

  it('paints the main body in the recolour key and shades it with its own flat shapes', () => {
    for (const item of firstHalf()) {
      const svg = read(item.file);
      expect(svg, item.id).toContain(RECOLOUR_KEY);

      // The flat recipe: one dark shape for the bottom right, one light shape
      // for the top left, laid over the body in plain fills, not gradients.
      const dark = opacitiesOf(svg, '#000000');
      const light = opacitiesOf(svg, '#ffffff');
      expect(dark.length, `${item.id}: dark shape`).toBeGreaterThan(0);
      expect(light.length, `${item.id}: light shape`).toBeGreaterThan(0);
      for (const o of dark) {
        expect(o, item.id).toBeGreaterThanOrEqual(0.15);
        expect(o, item.id).toBeLessThanOrEqual(0.28);
      }
      for (const o of light) {
        expect(o, item.id).toBeGreaterThanOrEqual(0.25);
        expect(o, item.id).toBeLessThanOrEqual(0.5);
      }
      expect(svg, item.id).toContain('stroke="#2b2b2b"');
      expect(svg, item.id).not.toContain('url(#');
    }
  });

  it('survives sanitizeSvg with its whole drawing intact', () => {
    for (const item of firstHalf()) {
      const svg = read(item.file);
      const before = elementNames(env.parse(svg));
      expect(before[0], item.id).toBe('svg');
      const clean = sanitizeSvg(svg, env);
      // Every element the file drew is still there, in order, and none was
      // renamed: the flat art needs no <defs> to survive.
      expect(elementNames(env.parse(clean)), item.id).toEqual(before);
      expect(clean, item.id).not.toContain('url(#');
      expect(clean, item.id).toContain(RECOLOUR_KEY);
      // The shading shapes came through with their opacities.
      expect(opacitiesOf(clean, '#000000').length, `${item.id}: dark shape`).toBeGreaterThan(0);
      expect(opacitiesOf(clean, '#ffffff').length, `${item.id}: light shape`).toBeGreaterThan(0);
    }
  });

  it('recolours the body and keeps the shading', () => {
    for (const item of firstHalf()) {
      const svg = sanitizeSvg(read(item.file), env);
      const kept = elementNames(env.parse(svg));
      const tinted = recolour(svg, '#3aa0ff');

      expect(tinted, item.id).toContain('#3aa0ff');
      expect(tinted.toLowerCase(), item.id).not.toContain(RECOLOUR_KEY.toLowerCase());
      // Same drawing, same shading: only the key colour changed.
      expect(elementNames(env.parse(tinted)), item.id).toEqual(kept);
      expect(opacitiesOf(tinted, '#000000'), item.id).toEqual(opacitiesOf(svg, '#000000'));
      expect(opacitiesOf(tinted, '#ffffff'), item.id).toEqual(opacitiesOf(svg, '#ffffff'));
      expect(tinted, item.id).toContain('stroke="#2b2b2b"');

      // No colour changes when no tint is chosen.
      expect(recolour(svg, null), item.id).toBe(svg);
    }
  });

  it('shades with flat plain shapes, not gradients (flat-a)', () => {
    for (const item of readPack().items) {
      const svg = read(item.file);

      // Nothing left that needs a <defs>: no gradient, no clip, no mask, no
      // filter, no blend mode.
      for (const token of ['Gradient', 'url(#', 'clipPath', 'mask', 'filter', 'mix-blend', '<defs']) {
        expect(svg, `${item.id}: ${token}`).not.toContain(token);
      }
      expect(svg, item.id).not.toContain('<stop');

      // The shading is a few plain shapes: one dark for the bottom right, one
      // light for the top left, both kept inside the sticker's own body.
      const opacities = (colour) =>
        [...svg.matchAll(new RegExp(`(?:fill|stroke)="${colour}" (?:fill|stroke)-opacity="(0?\\.[0-9]+)"`, 'g'))]
          .map((m) => Number(m[1]));
      const dark = opacities('#000000');
      const light = opacities('#ffffff');
      expect(dark.length, `${item.id}: dark shape`).toBeGreaterThan(0);
      expect(light.length, `${item.id}: light shape`).toBeGreaterThan(0);
      for (const o of dark) {
        expect(o, item.id).toBeGreaterThanOrEqual(0.15);
        expect(o, item.id).toBeLessThanOrEqual(0.28);
      }
      for (const o of light) {
        expect(o, item.id).toBeGreaterThanOrEqual(0.25);
        expect(o, item.id).toBeLessThanOrEqual(0.5);
      }
    }
  });

  it('still recolours the flat-shaded body (flat-a)', () => {
    for (const item of readPack().items) {
      const svg = read(item.file);
      expect(svg, item.id).toContain(RECOLOUR_KEY);
      const tinted = recolour(svg, '#3aa0ff');
      expect(tinted, item.id).toContain('#3aa0ff');
      expect(tinted.toLowerCase(), item.id).not.toContain(RECOLOUR_KEY.toLowerCase());
      // Only the key colour moves: same elements, same shading.
      expect(elementNames(env.parse(tinted)), item.id).toEqual(elementNames(env.parse(svg)));
    }
  });
});
