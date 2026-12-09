import { describe, it, expect } from 'vitest';
import { readFileSync, existsSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import { sanitizeSvg } from '../../src/assets/sanitizeSvg.js';
import { RECOLOUR_KEY, recolour } from '../../src/assets/packs.js';

const dir = new URL('../../public/packs/shaded-stickers/', import.meta.url);
const readItem = (file) => readFileSync(new URL(file, dir), 'utf8');
// The pack used to be two halves (items-b.json held this one). It is one
// index now, so the second half's items are read out of it by their group.
const ALL_ITEMS = JSON.parse(readFileSync(new URL('pack.json', dir), 'utf8')).items;
const SECOND_HALF = new Set(['space', 'nature', 'effects']);
const items = ALL_ITEMS.filter((item) => SECOND_HALF.has(item.tags[1]));

const { window } = new JSDOM('');
const env = {
  parse: (text) => new window.DOMParser().parseFromString(text, 'image/svg+xml'),
  serialize: (node) => new window.XMLSerializer().serializeToString(node),
};

const MAX_BYTES = 4 * 1024;
const GROUPS = { space: 8, nature: 8, effects: 8 };

const parseClean = (svg) => env.parse(sanitizeSvg(svg, env));

describe('shaded 3D stickers, pack b', () => {
  it('lists 24 stickers: 8 space, 8 nature, 8 effects, all recolourable', () => {
    expect(items).toHaveLength(24);
    const ids = items.map((item) => item.id);
    expect(new Set(ids).size).toBe(24);

    const counts = {};
    for (const item of items) {
      expect(item.kind, item.id).toBe('sticker');
      expect(item.width, item.id).toBe(160);
      expect(item.height, item.id).toBe(160);
      expect(item.recolourable, item.id).toBe(true);
      expect(item.tags[0], item.id).toBe('shaded');
      expect(item.tags[1], item.id).toMatch(/^(space|nature|effects)$/);
      expect(item.file, item.id).toBe(`${item.id}.svg`);
      expect(item.id, item.id).toMatch(/^(space|nature|fx)-[a-z0-9-]+$/);
      expect(typeof item.label, item.id).toBe('string');
      expect(item.label.length, item.id).toBeGreaterThan(0);
      counts[item.tags[1]] = (counts[item.tags[1]] || 0) + 1;
    }
    expect(counts).toEqual(GROUPS);
  });

  it('has every file on disk, under 4 KB, on a square 160 box', () => {
    for (const item of items) {
      expect(existsSync(new URL(item.file, dir)), item.id).toBe(true);
      const svg = readItem(item.file);
      expect(Buffer.byteLength(svg, 'utf8'), item.id).toBeLessThan(MAX_BYTES);
      expect(svg, item.id).toContain('viewBox="0 0 160 160"');
      expect(svg, item.id).toMatch(/^<svg [^>]*xmlns="http:\/\/www\.w3\.org\/2000\/svg"/);
    }
  });

  it('parses and survives sanitising with nothing stripped', () => {
    for (const item of items) {
      const svg = readItem(item.file);
      const before = env.parse(svg);
      expect(before.getElementsByTagName('parsererror').length, item.id).toBe(0);
      expect(before.documentElement.localName, item.id).toBe('svg');

      const names = (doc) => [...doc.getElementsByTagName('*')].map((el) => el.localName.toLowerCase());
      const attrs = (doc) => [...doc.getElementsByTagName('*')].map((el) => el.attributes.length);
      const clean = parseClean(svg);
      expect(names(clean), item.id).toEqual(names(before));
      expect(attrs(clean), item.id).toEqual(attrs(before));
    }
  });

  it('draws the main body in the recolour key with prefixed, unique gradient ids', () => {
    const seen = new Set();
    for (const item of items) {
      const svg = readItem(item.file);
      expect(svg, item.id).toContain(RECOLOUR_KEY);

      const doc = parseClean(svg);
      const gradients = [...doc.getElementsByTagName('*')].filter((el) => /gradient$/.test(el.localName.toLowerCase()));
      expect(gradients.length, item.id).toBeGreaterThanOrEqual(2);
      for (const g of gradients) {
        const id = g.getAttribute('id');
        expect(id, item.id).toMatch(new RegExp(`^${item.id}-`));
        expect(seen.has(id), `${item.id}: duplicate gradient id ${id}`).toBe(false);
        seen.add(id);
      }
    }
  });

  it('has no letters, no shadows or filters, and no outside links', () => {
    for (const item of items) {
      const svg = readItem(item.file);
      expect(svg, item.id).not.toMatch(/<text|<tspan|<filter|<image|<script/i);
      expect(svg, item.id).not.toMatch(/href=|drop-shadow|feDropShadow/i);
    }
  });

  it('recolour swaps the main colour and leaves the shading alone', () => {
    for (const item of items) {
      const svg = readItem(item.file);
      const tinted = recolour(svg, '#123456');
      expect(tinted, item.id).not.toBe(svg);
      expect(tinted.toLowerCase(), item.id).not.toContain(RECOLOUR_KEY);
      expect(tinted, item.id).toContain('#123456');

      const before = parseClean(svg);
      const after = parseClean(tinted);
      const shading = (doc) => [...doc.getElementsByTagName('*')]
        .filter((el) => /url\(#.*-(shade|glow)\)/.test(el.getAttribute('fill') || '')
          || /url\(#.*-(shade|glow)\)/.test(el.getAttribute('stroke') || ''));
      const stops = (doc) => [...doc.getElementsByTagName('stop')]
        .map((el) => `${el.getAttribute('stop-color')}/${el.getAttribute('stop-opacity')}`);
      expect(shading(after).length, item.id).toBe(shading(before).length);
      expect(shading(after).length, item.id).toBeGreaterThan(0);
      expect(stops(after), item.id).toEqual(stops(before));

      // With no colour the art keeps its own key colour.
      expect(recolour(svg, null), item.id).toBe(svg);
    }
  });
});
