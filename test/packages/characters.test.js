import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { partBoxes, partRef, starterCharacters, EXPRESSIONS } from '../../src/packages/characters/parts.js';
import { validatePackIndex } from '../../src/assets/packIndex.js';
import { createComic, validateComic } from '../../src/format/comic.js';

const pack = JSON.parse(readFileSync(new URL('../../public/packs/blocky-basic/pack.json', import.meta.url), 'utf8'));

describe('blocky pack', () => {
  it('has a valid index and every file exists', () => {
    expect(validatePackIndex(pack)).toEqual({ ok: true, errors: [] });
    for (const item of pack.items) {
      const svg = readFileSync(new URL(`../../public/packs/blocky-basic/${item.file}`, import.meta.url), 'utf8');
      expect(svg.startsWith('<svg')).toBe(true);
      expect(svg).not.toMatch(/script|href|on[a-z]+=/i);
    }
  });

  it('has eyes and a mouth for every expression', () => {
    for (const e of EXPRESSIONS) {
      for (const slot of ['eyes', 'mouth']) {
        expect(pack.items.some((i) => i.slot === slot && i.tags.includes(e))).toBe(true);
      }
    }
  });
});

describe('character parts', () => {
  it('stacks head, body and legs inside the box', () => {
    const b = partBoxes(300, 600);
    expect(b.head.y).toBe(0);
    expect(b.body.y).toBeCloseTo(b.head.h);
    expect(b.legs.y + b.legs.h).toBeCloseTo(600);
    for (const box of Object.values(b)) {
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.w).toBeLessThanOrEqual(300.0001);
    }
  });

  it('picks expression art, then the character part, then the default', () => {
    const [jj] = starterCharacters();
    expect(partRef(pack, jj, 'mouth', 'sad')).toBe('blocky-basic/mouth-sad');
    expect(partRef(pack, jj, 'body', 'sad')).toBe('blocky-basic/body-hoodie');
    expect(partRef(pack, { ...jj, parts: {} }, 'legs', 'happy')).toBe('blocky-basic/legs-pants');
  });

  it('starter characters are valid and use real pack items', () => {
    const comic = createComic();
    comic.characters = starterCharacters();
    expect(validateComic(comic).ok).toBe(true);
    const ids = new Set(pack.items.map((i) => `blocky-basic/${i.id}`));
    for (const c of comic.characters) for (const ref of Object.values(c.parts)) expect(ids.has(ref)).toBe(true);
  });
});
