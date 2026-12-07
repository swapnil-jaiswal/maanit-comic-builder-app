/**
 * Review fixes for the modern pack (PR 13):
 * 1. choosing the same style is a no-op, and every style keeps its own draft
 * 2. a style change across the modern boundary keeps the feet on the floor
 * 3. colours fall back per key, and the colour keys are swapped in one pass
 * 4. the layer cache is bounded and a move does not change the signature
 */
import { describe, it, expect, vi } from 'vitest';
import {
  MODERN_PACK, MAIN_KEY, SKIN_KEY, MODERN_DEFAULT_COLOURS,
  blankModern, modernColours, modernLayers, modernSignature, recolourModern, isEmptyLayer,
} from '../../src/packages/characters/modern.js';
import { chooseStyle, withStyle, resizedAcrossStyles, crossesModern } from '../../src/packages/characters/parts.js';
import { makeLayerCache, LAYER_CACHE_LIMIT } from '../../src/packages/characters/layerCache.js';
import { PLACE_W, PLACE_H } from '../../src/packages/mychars/poses.js';

const pack = {
  id: MODERN_PACK,
  items: [
    ...['hair-back', 'body', 'bottoms', 'shoes', 'shirt', 'ears', 'head', 'eyes', 'eyebrows', 'nose', 'mouth', 'hair-front', 'glasses']
      .map((slot) => ({ id: `${slot}-only`, kind: 'part', slot, file: `${slot}.svg`, width: 300, height: 900, tags: ['default'], recolourable: false })),
    { id: 'glasses-round', kind: 'part', slot: 'glasses', file: 'glasses-round.svg', width: 300, height: 900, tags: [], recolourable: false },
  ],
};

describe('1. the style switch keeps what was chosen in each style', () => {
  it('choosing the selected style is a no-op (same parts and colours)', () => {
    const draft = blankModern('char_a');
    draft.parts['hair-front'] = `${MODERN_PACK}/hair-front-braids`;
    draft.colors.skin = MODERN_DEFAULT_COLOURS.skin;
    const before = JSON.parse(JSON.stringify(draft));
    const result = chooseStyle({}, draft, 'modern');
    expect(result.draft).toBe(draft);
    expect(result.memory).toEqual({});
    expect(result.draft).toEqual(before);
  });

  it('modern -> blocky -> modern restores every modern choice, and blocky comes back', () => {
    let draft = blankModern('char_a');
    draft.parts['hair-front'] = `${MODERN_PACK}/hair-front-braids`;
    draft.parts['hair-back'] = `${MODERN_PACK}/hair-back-braids`;
    draft.colors.hair = '#e9c46a';
    const modernDraft = JSON.parse(JSON.stringify(draft));

    let memory = {};
    let step = chooseStyle(memory, draft, 'blocky');
    memory = step.memory;
    draft = step.draft;
    expect(draft.style).toBe('blocky');
    draft.parts.head = 'blocky-basic/head-hair';
    const blockyDraft = JSON.parse(JSON.stringify(draft));

    step = chooseStyle(memory, draft, 'modern');
    memory = step.memory;
    draft = step.draft;
    expect(draft.style).toBe('modern');
    expect(draft.parts).toEqual(modernDraft.parts);
    expect(draft.colors.hair).toBe('#e9c46a');

    step = chooseStyle(memory, draft, 'blocky');
    draft = step.draft;
    expect(draft.parts).toEqual(blockyDraft.parts);
  });

  it('a style never visited before is reached with withStyle', () => {
    const draft = blankModern('char_a');
    const { draft: cartoon } = chooseStyle({}, draft, 'cartoon');
    expect(cartoon).toEqual(withStyle(draft, 'cartoon'));
    expect(cartoon.style).toBe('cartoon');
  });
});

describe('2. a style change across the modern boundary keeps the bottom centre', () => {
  it('modern 250 x 750 becomes a blocky 300 x 600 with the feet in place', () => {
    const object = { w: 250, h: 750, x: 100, y: 100 };
    const patch = resizedAcrossStyles(object, 'modern', 'blocky');
    expect(patch.w).toBe(PLACE_W);
    expect(patch.h).toBe(PLACE_H);
    // Bottom centre (x + w / 2, y + h) is the same before and after.
    expect(patch.x + patch.w / 2).toBe(object.x + object.w / 2);
    expect(patch.y + patch.h).toBe(object.y + object.h);
  });

  it('a resized kid keeps its share of the box', () => {
    const object = { w: 500, h: 1500, x: 20, y: 40 }; // twice MODERN_PLACE
    const patch = resizedAcrossStyles(object, 'modern', 'blocky');
    expect(patch).toEqual({ w: 600, h: 1200, x: -30, y: 340 });
  });

  it('blocky -> modern uses MODERN_PLACE, and blocky <-> cartoon needs no resize', () => {
    const object = { w: PLACE_W, h: PLACE_H, x: 0, y: 0 };
    // A kid at the top of the page grows upwards past it, so y stops at 0.
    expect(resizedAcrossStyles(object, 'blocky', 'modern')).toEqual({ w: 250, h: 750, x: 25, y: 0 });
    expect(crossesModern('blocky', 'cartoon')).toBe(false);
    expect(resizedAcrossStyles(object, 'blocky', 'cartoon')).toBeNull();
  });
});

describe('3. colours fall back per key and the keys are swapped once', () => {
  it('a character saved with no colours draws with none of the keys left', () => {
    const svg = `<svg><path fill="${MAIN_KEY}"/><path fill="${SKIN_KEY}"/></svg>`;
    const colours = modernColours({});
    const layers = modernLayers(pack, { parts: {}, colors: {} }, 'happy');
    for (const layer of layers) {
      // Slots with no colour of their own (eyes, nose, mouth) draw no key.
      if (layer.colour) expect(recolourModern(svg, layer.colour, colours.skin)).not.toMatch(/#ff00ff|#00ffff/i);
    }
    expect(recolourModern(svg, colours.shirt, colours.skin)).not.toMatch(/#ff00ff|#00ffff/i);
  });

  it('a top colour equal to #00ffff is not replaced a second time', () => {
    const svg = `<svg><path fill="${MAIN_KEY}"/></svg>`;
    expect(recolourModern(svg, '#00ffff', '#ffe0c4')).toBe('<svg><path fill="#00ffff"/></svg>');
  });

  it('a skin colour equal to #ff00ff is not replaced a second time', () => {
    const svg = `<svg><path fill="${SKIN_KEY}"/></svg>`;
    expect(recolourModern(svg, '#123456', '#ff00ff')).toBe('<svg><path fill="#ff00ff"/></svg>');
  });

  it('both keys are replaced in one case-insensitive pass', () => {
    const svg = `<svg><path fill="#FF00FF"/><path fill="${SKIN_KEY}"/></svg>`;
    expect(recolourModern(svg, '#2bb3a3', '#efc7a0')).toBe('<svg><path fill="#2bb3a3"/><path fill="#efc7a0"/></svg>');
  });

  it('modernColours fills every key, and a saved colour wins', () => {
    expect(modernColours({})).toEqual(MODERN_DEFAULT_COLOURS);
    expect(modernColours({ colors: { shirt: '#123456' } })).toEqual({ ...MODERN_DEFAULT_COLOURS, shirt: '#123456' });
    const layers = modernLayers(pack, { parts: {}, colors: {} }, 'happy');
    expect(layers.every((l) => !/#ff00ff|#00ffff/i.test(String(l.colour || '')))).toBe(true);
    expect(layers.every((l) => l.colour === null || l.colour !== MAIN_KEY)).toBe(true);
  });

  it('a character with no parts and no colours still draws 13 coloured layers', () => {
    const layers = modernLayers(pack, { parts: {}, colors: undefined }, 'happy');
    expect(layers).toHaveLength(13);
    expect(layers.find((l) => l.slot === 'shirt').colour).toBe(MODERN_DEFAULT_COLOURS.shirt);
    expect(layers.find((l) => l.slot === 'head').colour).toBe(MODERN_DEFAULT_COLOURS.skin);
    expect(layers.find((l) => l.slot === 'nose').colour).toBeNull();
  });
});

describe('4. the layer cache is bounded and the signature ignores a move', () => {
  it('keeps at most the limit, oldest first', async () => {
    const cache = makeLayerCache(LAYER_CACHE_LIMIT);
    const build = vi.fn(async (key) => ({ key }));
    for (let i = 0; i < LAYER_CACHE_LIMIT + 5; i++) await cache.get(`k${i}`, () => build(`k${i}`));
    expect(cache.size).toBe(LAYER_CACHE_LIMIT);
    expect(build).toHaveBeenCalledTimes(LAYER_CACHE_LIMIT + 5);
    // The first five are gone, the last one is still there.
    await cache.get('k0', () => build('k0'));
    expect(build).toHaveBeenCalledTimes(LAYER_CACHE_LIMIT + 6);
    await cache.get(`k${LAYER_CACHE_LIMIT + 4}`, () => build('again'));
    expect(build).toHaveBeenCalledTimes(LAYER_CACHE_LIMIT + 6);
  });

  it('a smaller cache is honoured, and a null result is remembered', async () => {
    const cache = makeLayerCache(2);
    const build = vi.fn(async () => null);
    await cache.get('a', build);
    await cache.get('b', build);
    await cache.get('c', build);
    expect(cache.size).toBe(2);
    await cache.get('c', build);
    expect(build).toHaveBeenCalledTimes(3);
  });

  it('drops one entry on request, so a changed look is drawn again', async () => {
    const cache = makeLayerCache(5);
    const build = vi.fn(async () => 'art');
    await cache.get('char_a|old', build);
    await cache.get('char_b|look', build);
    expect(cache.keys()).toEqual(['char_a|old', 'char_b|look']);
    expect(cache.remove('char_a|old')).toBe(true);
    expect(cache.remove('char_a|missing')).toBe(false);
    expect(cache.keys()).toEqual(['char_b|look']);
    // The dropped key is built again; the other one is still a hit.
    await cache.get('char_a|old', build);
    expect(build).toHaveBeenCalledTimes(3);
    await cache.get('char_b|look', build);
    expect(build).toHaveBeenCalledTimes(3);
  });

  it('the signature covers the expression, the parts and the colours, not the box', () => {
    const character = blankModern('char_a');
    const base = modernSignature(character, 'happy');
    expect(base).toBe(modernSignature(JSON.parse(JSON.stringify(character)), 'happy'));
    expect(modernSignature(character, 'sad')).not.toBe(base);
    const parts = { ...character.parts, glasses: `${MODERN_PACK}/glasses-round` };
    expect(modernSignature({ ...character, parts }, 'happy')).not.toBe(base);
    expect(modernSignature({ ...character, colors: { ...character.colors, shirt: '#123456' } }, 'happy')).not.toBe(base);
    // Missing colours draw as the defaults, so they share the default signature.
    expect(modernSignature({ ...character, colors: {} }, 'happy')).toBe(modernSignature(
      { ...character, colors: MODERN_DEFAULT_COLOURS }, 'happy',
    ));
  });

  it('an empty layer is recognised and never fetched', () => {
    expect(isEmptyLayer('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 300 900"></svg>')).toBe(true);
    expect(isEmptyLayer('<svg><g></g></svg>')).toBe(true);
    expect(isEmptyLayer('<svg><path d="M0 0"/></svg>')).toBe(false);
    expect(isEmptyLayer('<svg><rect width="4" height="4"/></svg>')).toBe(false);
  });
});
