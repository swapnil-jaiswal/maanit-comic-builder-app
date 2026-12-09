import { describe, it, expect } from 'vitest';
import {
  FORMAT_VERSION, PAGE_SIZE, PAGE_SIZES, SHAPES, LAYOUTS, CHARACTER_STYLES, PART_SLOTS,
  createComic, createPage, createObject, validateComic, migrateComic, shapeOf, isKnownPageSize,
} from '../src/format/comic.js';

const HASH = 'a'.repeat(64);

/** A deep copy of a document with `version` taken out, to compare the rest. */
function withoutVersion(doc) {
  const copy = JSON.parse(JSON.stringify(doc));
  delete copy.version;
  return copy;
}

describe('page shapes (format v3)', () => {
  it('names the three page sizes exactly', () => {
    expect(PAGE_SIZES).toEqual({
      tall: { width: 1240, height: 1754 },
      wide: { width: 1760, height: 990 },
      square: { width: 1240, height: 1240 },
    });
    expect(SHAPES).toEqual(['tall', 'wide', 'square']);
    // The old PAGE_SIZE name stays and still means Tall, so canvas code and
    // existing tests keep working.
    expect(PAGE_SIZE).toEqual({ width: 1240, height: 1754 });
  });

  it('names the shape of a page, and says tall when it does not know', () => {
    expect(shapeOf({ width: 1240, height: 1754 })).toBe('tall');
    expect(shapeOf({ width: 1760, height: 990 })).toBe('wide');
    expect(shapeOf({ width: 1240, height: 1240 })).toBe('square');
    expect(shapeOf({ width: 1000, height: 1000 })).toBe('tall');
    expect(shapeOf(undefined)).toBe('tall');
  });

  it('knows the three sizes and nothing else', () => {
    expect(isKnownPageSize({ width: 1240, height: 1754 })).toBe(true);
    expect(isKnownPageSize({ width: 1760, height: 990 })).toBe(true);
    expect(isKnownPageSize({ width: 1240, height: 1240 })).toBe(true);
    expect(isKnownPageSize({ width: 1000, height: 1000 })).toBe(false);
    expect(isKnownPageSize({ width: 1760, height: 1754 })).toBe(false);
    expect(isKnownPageSize(null)).toBe(false);
  });

  it('creates a comic in the shape it is asked for, at the newest version', () => {
    expect(createComic('x', 'wide').page).toEqual({ width: 1760, height: 990 });
    expect(createComic('x', 'square').page).toEqual({ width: 1240, height: 1240 });
    expect(createComic('x').page).toEqual({ width: 1240, height: 1754 });
    expect(createComic('x', 'wide').version).toBe(FORMAT_VERSION);
    expect(FORMAT_VERSION).toBe(6);
  });

  it('accepts all three sizes and names them when the size is wrong', () => {
    for (const shape of SHAPES) {
      expect(validateComic(createComic('x', shape))).toEqual({ ok: true, errors: [] });
    }
    const comic = createComic('x');
    comic.page = { width: 1000, height: 1000 };
    const result = validateComic(comic);
    expect(result.ok).toBe(false);
    expect(result.errors.join('\n')).toContain('page');
    expect(result.errors.join('\n')).toContain('1760 x 990');
  });

  it('has the new layouts and keeps the old ones', () => {
    for (const layout of ['splash', '1', '2', '3', '4', 'w2', 'w3', 'w3b', 's2']) {
      expect(LAYOUTS).toContain(layout);
    }
  });

  it('keeps the character styles and part slots of the base, plus block-world', () => {
    // Literal copies: v3 adds page shapes only, so the modern pack and the
    // block-world pack (its own style and its five extra slots) must both
    // survive it untouched.
    expect(CHARACTER_STYLES).toEqual(['blocky', 'cartoon', 'picture', 'modern', 'blockworld']);
    expect(PART_SLOTS).toEqual([
      'head', 'eyes', 'mouth', 'body', 'legs', 'accessory', 'hair-back', 'bottoms', 'shoes',
      'shirt', 'ears', 'eyebrows', 'nose', 'hair-front', 'glasses',
      'back', 'arms', 'neck', 'hat', 'held',
    ]);
  });
});

describe('migrateComic to version 3', () => {
  /** A v2 comic using everything the two packs and the shelf added. */
  function v2Comic() {
    const comic = createComic('Packed');
    comic.version = 2;
    comic.characters.push(
      { id: 'ch1', name: 'Zip', style: 'picture', parts: {}, colors: {}, poses: [{ name: 'happy', hash: HASH }] },
      { id: 'ch2', name: 'Ada', style: 'modern', parts: { head: 'modern-basic/head-round', eyes: 'modern-basic/eyes-round' }, colors: { skin: '#f5cfa0' } },
    );
    comic.assets[HASH] = {
      hash: HASH, mime: 'image/png', width: 800, height: 600,
      shelf: 'object', label: 'red car', shelvedAt: '2026-12-06T10:00:00.000Z',
    };
    const page = createPage('story', '2');
    page.objects.push(
      createObject('flipbook', { x: 100, y: 100, w: 400, h: 300 }),
      createObject('character', { x: 10, y: 20, w: 300, h: 600, characterId: 'ch2', expression: 'happy' }),
    );
    comic.pages.push(page);
    return comic;
  }

  it('upgrades a version 2 comic and changes nothing else', () => {
    const comic = v2Comic();
    const before = JSON.parse(JSON.stringify(comic));
    const out = migrateComic(comic);
    expect(out).toBe(comic);
    expect(comic.version).toBe(FORMAT_VERSION);
    expect(before.version).toBe(2);
    expect(withoutVersion(comic)).toEqual(withoutVersion(before));
    expect(validateComic(comic)).toEqual({ ok: true, errors: [] });
  });

  it('upgrades a version 1 comic straight to the newest version', () => {
    const comic = createComic('Old');
    comic.version = 1;
    const before = JSON.parse(JSON.stringify(comic));
    migrateComic(comic);
    expect(comic.version).toBe(FORMAT_VERSION);
    expect(before.version).toBe(1);
    expect(withoutVersion(comic)).toEqual(withoutVersion(before));
  });

  it('refuses a version 7 comic with the friendly message', () => {
    const comic = createComic('New');
    comic.version = 7;
    expect(() => migrateComic(comic)).toThrow(/newer version/);
    expect(comic.version).toBe(7);
  });
});