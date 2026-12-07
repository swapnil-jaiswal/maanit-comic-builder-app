import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { sampleComic } from '../src/sample/sample.js';
import { validateComic } from '../src/format/comic.js';
import { BLOCKWORLD_PACK, BLOCKWORLD_STYLE } from '../src/packages/characters/blockworld.js';
import { planConversion } from '../src/packages/shapes/convert.js';
import { publicationStops } from '../src/packages/publish/publication.js';

/** The pack index, as the app loads it from public/. */
const packOf = (id) => JSON.parse(readFileSync(new URL(`../public/packs/${id}/pack.json`, import.meta.url), 'utf8'));

/** The panel a box is mostly drawn in (the one a child sees it standing in). */
function panelAround(page, object) {
  const overlap = (panel) => Math.max(0, Math.min(object.x + object.w, panel.x + panel.w) - Math.max(object.x, panel.x))
    * Math.max(0, Math.min(object.y + object.h, panel.y + panel.h) - Math.max(object.y, panel.y));
  return [...page.panels].sort((a, b) => overlap(b) - overlap(a))[0];
}

/** The characters of a comic, page by page, with the page they are on. */
const characterObjects = (comic) => comic.pages.flatMap((page) => page.objects
  .filter((o) => o.type === 'character')
  .map((o) => ({ page, object: o })));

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
  it('gives its own friends their own ids and no borrowed signature colours', () => {
    const c = sampleComic();
    // Two ids of their own, so the blocky starters keep their place in
    // Ready-made while the sample is open.
    expect(c.characters.map((x) => x.id)).toEqual(['char_bw_jj', 'char_bw_mikey']);
    // JJ's trousers are the grey the blocky starter wears; Mikey's are a
    // neutral slate, not the brown his blocky look has. Neither pair, with a
    // blue or green shirt above it, is the pair a famous block game is known
    // by, and the two are not that game's default pair.
    expect(c.characters[0].colors.pants).toBe('#37474f');
    expect(c.characters[1].colors.pants).toBe('#455a64');
    // Nobody wears a hat (the pack's bundled parts are hat-none), so no hat
    // colour is stored to look like one.
    for (const character of c.characters) expect(character.colors).not.toHaveProperty('hat');
  });
  it('binds every character to the panel it stands in', () => {
    const c = sampleComic();
    const characters = characterObjects(c);
    expect(characters).toHaveLength(6);
    for (const { page, object } of characters) {
      expect(typeof object.panelId, `${object.characterId} on page ${page.kind}`).toBe('string');
      expect(page.panels.some((p) => p.id === object.panelId)).toBe(true);
    }
  });
  it('keeps every character in its own panel when the page shape changes', () => {
    const c = sampleComic();
    for (const shape of ['wide', 'square']) {
      for (const { page, object } of characterObjects(c)) {
        // The panel the child sees the figure standing in. Saying so on a copy
        // of the comic must change nothing: a figure that belongs to its panel
        // is moved with the panel, while one that belongs to none follows the
        // whole page and slides away from its bubble.
        const pinned = JSON.parse(JSON.stringify(c));
        pinned.pages.find((p) => p.id === page.id).objects
          .find((o) => o.id === object.id).panelId = panelAround(page, object).id;
        const boxOf = (comic) => {
          const pagePlan = planConversion(comic, shape).pages.find((p) => p.pageId === page.id);
          return pagePlan.objects.find((o) => o.id === object.id).patch;
        };
        const figure = boxOf(c);
        const told = boxOf(pinned);
        for (const key of ['x', 'y', 'w', 'h']) {
          expect(figure[key], `${shape}: ${object.characterId} ${key}`).toBeCloseTo(told[key], 0);
        }
      }
    }
  });
  it('is read page 2 by its own two panels, with no extra whole-page stop', () => {
    const c = sampleComic();
    const { stops } = publicationStops(c);
    expect(stops).toHaveLength(3);
    // Page 2 has two panels, and both figures belong to them, so nothing on
    // the page falls outside the stops the reader shows.
    expect(stops[1].filter((stop) => stop.kind === 'panel')).toHaveLength(2);
    expect(stops[1].some((stop) => stop.kind === 'whole')).toBe(false);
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
