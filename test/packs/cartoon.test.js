import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import { validatePackIndex } from '../../src/assets/packIndex.js';
import { sanitizeSvg } from '../../src/assets/sanitizeSvg.js';

const dir = new URL('../../public/packs/cartoon-basic/', import.meta.url);
const blockyDir = new URL('../../public/packs/blocky-basic/', import.meta.url);
const read = (folder, file) => readFileSync(new URL(file, folder), 'utf8');
const pack = JSON.parse(read(dir, 'pack.json'));
const blocky = JSON.parse(read(blockyDir, 'pack.json'));

// sanitizeSvg takes a parser and serialiser, so the real browser code can be
// exercised in the node test environment.
const { window } = new JSDOM('');
const env = {
  parse: (text) => new window.DOMParser().parseFromString(text, 'image/svg+xml'),
  serialize: (node) => new window.XMLSerializer().serializeToString(node),
};

/** Element names in document order, to prove sanitising removed nothing. */
const elementNames = (doc) => [...doc.getElementsByTagName('*')].map((el) => el.localName.toLowerCase());

/** Parts as [id, slot, tags, recolourable], so a pack can be compared regardless of order. */
const partShape = (p) =>
  p.items
    .filter((item) => item.kind === 'part')
    .map((item) => [item.id, item.slot, JSON.stringify(item.tags), item.recolourable === true])
    .sort();

describe('cartoon pack', () => {
  it('has a valid index', () => {
    expect(validatePackIndex(pack)).toEqual({ ok: true, errors: [] });
  });

  it('has every file, each a small SVG that sanitising does not change', () => {
    for (const item of pack.items) {
      const svg = read(dir, item.file);
      expect(Buffer.byteLength(svg, 'utf8'), `${item.file} size`).toBeLessThan(4 * 1024);
      expect(svg).toMatch(/^<svg [^>]*xmlns="http:\/\/www\.w3\.org\/2000\/svg"/);
      expect(svg).toContain('viewBox="0 0 100 100"');
      const before = elementNames(env.parse(svg));
      expect(before[0]).toBe('svg');
      expect(elementNames(env.parse(sanitizeSvg(svg, env)))).toEqual(before);
    }
  });

  it('uses the same part ids, slots and tags as blocky-basic', () => {
    expect(partShape(pack)).toEqual(partShape(blocky));
  });

  it('has six cartoon stickers', () => {
    const ids = pack.items.filter((i) => i.kind === 'sticker').map((i) => i.id);
    expect(ids).toEqual(['balloon', 'cat', 'dog', 'rocket', 'sun', 'cupcake']);
    expect(pack.items.filter((i) => i.kind === 'sticker' && i.recolourable).map((i) => i.id)).toEqual([
      'balloon',
    ]);
  });

  it('marks the recolour key only on recolourable art', () => {
    for (const item of pack.items) {
      const svg = read(dir, item.file);
      if (item.recolourable) expect(svg.toLowerCase(), item.file).toContain('#ff00ff');
      else expect(svg.toLowerCase(), item.file).not.toContain('#ff00ff');
    }
  });

  it('leaves acc-none empty', () => {
    expect(elementNames(env.parse(read(dir, 'acc-none.svg')))).toEqual(['svg']);
  });
});
