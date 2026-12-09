/**
 * The 3D pack as one pack (piece "glue").
 *
 * Two halves were drawn by two pieces: pack.json held 24 animals, foods and
 * vehicles, items-b.json the other 24 space, nature and effect stickers. They
 * are one index now, with six groups of eight and nothing tolerated by the
 * format, because 'shaded' is a style the index knows.
 */
import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { PACK_STYLES, validatePackIndex } from '../../src/assets/packIndex.js';

const dir = new URL('../../public/packs/shaded-stickers/', import.meta.url);
const pack = JSON.parse(readFileSync(new URL('pack.json', dir), 'utf8'));

/** The six groups a child sees on the 🧸 tab, eight stickers each. */
const GROUPS = { animals: 8, food: 8, vehicles: 8, space: 8, nature: 8, effects: 8 };

describe('the shaded 3D pack, joined', () => {
  it('is one index of 48 items, with no second half left beside it', () => {
    expect(existsSync(new URL('items-b.json', dir))).toBe(false);
    expect(pack.items).toHaveLength(48);
    expect(new Set(pack.items.map((item) => item.id)).size).toBe(48);
  });

  it('is a style the asset index knows, and passes every rule of the format', () => {
    expect(PACK_STYLES).toContain('shaded');
    expect(validatePackIndex(pack)).toEqual({ ok: true, errors: [] });
  });

  it('tags every sticker with exactly "shaded" and one of the six groups', () => {
    for (const item of pack.items) {
      expect(item.tags, item.id).toHaveLength(2);
      expect(item.tags[0], item.id).toBe('shaded');
      expect(Object.keys(GROUPS), item.id).toContain(item.tags[1]);
    }
  });

  it('holds 8 stickers in each of the six groups', () => {
    const counts = {};
    for (const item of pack.items) counts[item.tags[1]] = (counts[item.tags[1]] || 0) + 1;
    expect(counts).toEqual(GROUPS);
  });

  it('calls the effect group "effects", never "fx"', () => {
    const tags = new Set(pack.items.flatMap((item) => item.tags));
    expect(tags.has('fx')).toBe(false);
    expect(tags.has('effects')).toBe(true);
  });
});
