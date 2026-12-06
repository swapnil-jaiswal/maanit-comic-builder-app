import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import {
  partBoxes, partRef, starterCharacters, EXPRESSIONS, packFor, blankCharacter, withStyle, cleanName, SWATCHES, MAX_NAME,
} from '../../src/packages/characters/parts.js';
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

describe('character builder logic', () => {
  it('maps styles to packs, with blocky as the fallback', () => {
    expect(packFor('blocky')).toBe('blocky-basic');
    expect(packFor('cartoon')).toBe('cartoon-basic');
    expect(packFor('robot')).toBe('blocky-basic');
  });

  it('a blank character is valid and uses real pack items', () => {
    const comic = createComic();
    comic.characters = [blankCharacter('char_new')];
    comic.characters[0].name = 'Zed';
    expect(validateComic(comic).ok).toBe(true);
    const ids = new Set(pack.items.map((i) => `blocky-basic/${i.id}`));
    for (const ref of Object.values(comic.characters[0].parts)) expect(ids.has(ref)).toBe(true);
  });

  it('keeps every choice when the style changes', () => {
    const [jj] = starterCharacters();
    const cartoon = withStyle(jj, 'cartoon');
    expect(cartoon.style).toBe('cartoon');
    expect(cartoon.parts.body).toBe('cartoon-basic/body-hoodie');
    expect(jj.parts.body).toBe('blocky-basic/body-hoodie'); // not changed in place
    expect(withStyle(cartoon, 'blocky').parts).toEqual(jj.parts);
  });

  it('finds the same item in the style pack when parts name another pack', () => {
    const [jj] = starterCharacters();
    const cartoonish = withStyle(jj, 'cartoon');
    expect(partRef(pack, cartoonish, 'body', 'happy')).toBe('blocky-basic/body-hoodie');
  });

  it('tidies names', () => {
    expect(cleanName('  Super   Zed  ', 'X')).toBe('Super Zed');
    expect(cleanName('   ', 'Hero 3')).toBe('Hero 3');
    expect(cleanName('a'.repeat(40), 'X')).toHaveLength(MAX_NAME);
  });

  it('swatches are valid colours', () => {
    for (const list of Object.values(SWATCHES)) for (const c of list) expect(c).toMatch(/^#[0-9a-f]{6}$/);
  });
});
