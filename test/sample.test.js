import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { sampleComic } from '../src/sample/sample.js';
import { validateComic } from '../src/format/comic.js';
import { BLOCKWORLD_PACK, BLOCKWORLD_STYLE } from '../src/packages/characters/blockworld.js';

/** The pack index, as the app loads it from public/. */
const packOf = (id) => JSON.parse(readFileSync(new URL(`../public/packs/${id}/pack.json`, import.meta.url), 'utf8'));

describe('sample comic', () => {
  it('is a valid 3-page comic with a cover, story and recap', () => {
    const c = sampleComic();
    expect(validateComic(c)).toEqual({ ok: true, errors: [] });
    expect(c.pages.map((p) => p.kind)).toEqual(['cover', 'story', 'recap']);
  });
  it('keeps every object inside the page', () => {
    const c = sampleComic();
    for (const p of c.pages) for (const o of p.objects) {
      expect(o.x).toBeGreaterThanOrEqual(0);
      expect(o.y).toBeGreaterThanOrEqual(0);
      expect(o.x + o.w).toBeLessThanOrEqual(c.page.width);
      expect(o.y + o.h).toBeLessThanOrEqual(c.page.height);
    }
  });
  it('draws its two friends in the block-world style, from the block-world pack', () => {
    const c = sampleComic();
    expect(c.characters.map((x) => x.name)).toEqual(['JJ', 'Mikey']);
    const pack = packOf(BLOCKWORLD_PACK);
    for (const character of c.characters) {
      expect(character.style).toBe(BLOCKWORLD_STYLE);
      for (const [slot, ref] of Object.entries(character.parts)) {
        expect(ref.startsWith(`${BLOCKWORLD_PACK}/`)).toBe(true);
        // Every part is a part of this pack, in the slot it is worn in.
        const id = ref.split('/')[1];
        expect(pack.items.some((i) => i.id === id && i.kind === 'part' && i.slot === slot)).toBe(true);
      }
    }
    // Still the same two friends: JJ in blue, Mikey in green.
    expect(c.characters[0].colors.shirt).toBe('#2f6fdf');
    expect(c.characters[1].colors.shirt).toBe('#43a047');
  });
  it('places only stickers that ship in their pack', () => {
    const c = sampleComic();
    const stickers = c.pages.flatMap((p) => p.objects.filter((o) => o.type === 'sticker'));
    expect(stickers.length).toBeGreaterThan(0);
    for (const sticker of stickers) {
      const [packId, itemId] = sticker.assetRef.split('/');
      expect(packOf(packId).items.some((i) => i.id === itemId && i.kind === 'sticker')).toBe(true);
    }
  });
});
