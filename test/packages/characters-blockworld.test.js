import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import {
  BLOCKWORLD_STYLE, BLOCKWORLD_PACK, BLOCKWORLD_SLOTS, BLOCKWORLD_EXPRESSIVE, BLOCKWORLD_SLOT_COLOURS,
  MAIN_KEYS, SKIN_KEYS, BLOCKWORLD_SWATCHES, CREATURES, BLOCKWORLD_DEFAULT_COLOURS, BLOCKWORLD_PLACE,
  BLOCKWORLD_INK_HEIGHT, BLOCKWORLD_INK_BOTTOM, blockworldColours, blockworldBox,
  lighten, darken, SHADE_LIGHTEN, SHADE_DARKEN, recolourBlock, blockworldPartRef, blockworldLayers, blockworldSignature,
  BLOCKWORLD_DEFAULT_PARTS, blockworldDefaultParts, blankBlockworld, isCreature, blockworldPresets,
} from '../../src/packages/characters/blockworld.js';
import { MODERN_PLACE, MODERN_STYLE, MODERN_INK_HEIGHT, MODERN_FRAME } from '../../src/packages/characters/modern.js';
import {
  packFor, withStyle, STYLE_PACKS, starterCharacters, placedSize, crossesFrames, crossesModern,
} from '../../src/packages/characters/parts.js';
import { CHARACTER_STYLES, createComic, validateComic } from '../../src/format/comic.js';

// The agreed pack, built in memory: 48 base parts, then the 15 expression
// variants less eyes-golem-angry (missing on purpose, so the fallback is real).
const AGREED = [
  'hair-back-none', 'hair-back-builder', 'back-none', 'back-explorer',
  ...['none', 'explorer', 'builder', 'trader'].flatMap((k) => [`legs-${k}`, `shoes-${k}`]),
  ...['explorer', 'builder', 'trader', 'fox', 'golem', 'dragon'].map((k) => `body-${k}`),
  ...['none', 'explorer', 'builder', 'trader'].map((k) => `arms-${k}`),
  ...['none', 'explorer'].map((k) => `neck-${k}`),
  ...['none', 'explorer', 'trader'].map((k) => `head-${k}`),
  ...['none', 'explorer', 'fox', 'golem', 'dragon'].map((k) => `eyes-${k}`),
  ...['none', 'explorer'].map((k) => `mouth-${k}`),
  ...['none', 'explorer', 'builder', 'trader'].map((k) => `hair-front-${k}`),
  ...['none', 'explorer', 'trader'].map((k) => `hat-${k}`),
  ...['none', 'builder', 'trader'].map((k) => `accessory-${k}`),
  ...['none', 'explorer', 'builder', 'trader'].map((k) => `held-${k}`),
];

const CREATURE_ITEMS = new Set([
  'body-fox', 'body-golem', 'body-dragon', 'eyes-fox', 'eyes-golem', 'eyes-dragon',
]);
const VARIANTS = ['eyes-explorer', 'mouth-explorer', 'eyes-fox', 'eyes-golem', 'eyes-dragon']
  .flatMap((b) => ['sad', 'angry', 'surprised'].map((e) => `${b}-${e}`))
  .filter((id) => id !== 'eyes-golem-angry'); // one missing on purpose: falls back to the base

const slotOf = (id) => BLOCKWORLD_SLOTS
  .filter((s) => id === s || id.startsWith(`${s}-`))
  .sort((a, b) => b.length - a.length)[0];
const DEFAULTS = new Set(Object.values(BLOCKWORLD_DEFAULT_PARTS));
const item = (id, tags) => ({
  id, kind: 'part', slot: slotOf(id), file: `${id}.svg`, width: 300, height: 900, tags,
  recolourable: !CREATURE_ITEMS.has(id),
});
const pack = {
  id: BLOCKWORLD_PACK,
  items: [
    ...AGREED.map((id) => item(id, DEFAULTS.has(id) ? ['default'] : [])),
    ...VARIANTS.map((id) => item(id, [id.split('-').pop()])),
  ],
};

describe('block-world layout', () => {
  it('paints 14 layers in the agreed order, frozen', () => {
    expect([...BLOCKWORLD_SLOTS]).toEqual([
      'hair-back', 'back', 'legs', 'shoes', 'body', 'arms', 'neck', 'head',
      'eyes', 'mouth', 'hair-front', 'hat', 'accessory', 'held',
    ]);
    expect(Object.isFrozen(BLOCKWORLD_SLOTS)).toBe(true);
    expect([...BLOCKWORLD_EXPRESSIVE]).toEqual(['eyes', 'mouth']);
  });

  it('reuses the modern box and the modern placement (1 : 3)', () => {
    expect(MODERN_PLACE.h / MODERN_PLACE.w).toBe(3);
    expect(BLOCKWORLD_STYLE).toBe('blockworld');
    expect(BLOCKWORLD_PACK).toBe('blockworld-basic');
  });

  it('finds a slot for every agreed id, longest slot name first', () => {
    for (const id of AGREED) expect(BLOCKWORLD_SLOTS).toContain(slotOf(id));
    expect(slotOf('hair-back-builder')).toBe('hair-back');
    expect(slotOf('hair-front-explorer')).toBe('hair-front');
    expect(slotOf('head-explorer')).toBe('head');
    expect(slotOf('hat-explorer')).toBe('hat');
    expect(slotOf('held-explorer')).toBe('held');
  });
});

describe('block-world part refs', () => {
  const tavi = blockworldPresets().find((c) => c.id === 'char_bw_tavi');

  it('uses the choice, then the default, and the default for an unknown id', () => {
    expect(blockworldPartRef(pack, { ...tavi, parts: { ...tavi.parts, hat: 'blockworld-basic/hat-trader' } }, 'hat', null))
      .toBe('blockworld-basic/hat-trader');
    expect(blockworldPartRef(pack, { ...tavi, parts: {} }, 'legs', null)).toBe('blockworld-basic/legs-explorer');
    expect(blockworldPartRef(pack, { ...tavi, parts: { legs: 'blockworld-basic/legs-nope' } }, 'legs', null))
      .toBe('blockworld-basic/legs-explorer');
  });

  it('switches eyes and mouth to the expression variant; happy is the base', () => {
    for (const e of ['sad', 'angry', 'surprised']) {
      expect(blockworldPartRef(pack, tavi, 'eyes', e)).toBe(`blockworld-basic/eyes-explorer-${e}`);
      expect(blockworldPartRef(pack, tavi, 'mouth', e)).toBe(`blockworld-basic/mouth-explorer-${e}`);
    }
    expect(blockworldPartRef(pack, tavi, 'eyes', 'happy')).toBe('blockworld-basic/eyes-explorer');
    expect(blockworldPartRef(pack, tavi, 'mouth', 'happy')).toBe('blockworld-basic/mouth-explorer');
  });

  it('falls back to the base when a variant is missing, and ignores expressions on other slots', () => {
    const creature = blockworldPresets().find((c) => c.id === 'char_bw_wickmoss');
    expect(blockworldPartRef(pack, creature, 'eyes', 'angry')).toBe('blockworld-basic/eyes-golem');
    expect(blockworldPartRef(pack, creature, 'eyes', 'sad')).toBe('blockworld-basic/eyes-golem-sad');
    // Slots without a face in them never change with the expression.
    for (const slot of ['hair-back', 'back', 'legs', 'head', 'hair-front', 'hat', 'held']) {
      expect(blockworldPartRef(pack, tavi, slot, 'sad')).toBe(blockworldPartRef(pack, tavi, slot, null));
    }
  });
});

describe('block-world layers', () => {
  const tavi = blockworldPresets().find((c) => c.id === 'char_bw_tavi');

  it('lists 14 layers back to front with the right colour key', () => {
    const layers = blockworldLayers(pack, tavi, 'happy');
    expect(layers.map((l) => l.slot)).toEqual([...BLOCKWORLD_SLOTS]);
    const bySlot = Object.fromEntries(layers.map((l) => [l.slot, l]));
    expect(bySlot.legs.colour).toBe(tavi.colors.pants);
    expect(bySlot.shoes.colour).toBe(tavi.colors.shoes);
    expect(bySlot.body.colour).toBe(tavi.colors.shirt);
    expect(bySlot.arms.colour).toBe(tavi.colors.shirt);
    expect(bySlot.neck.colour).toBe(tavi.colors.skin);
    expect(bySlot.head.colour).toBe(tavi.colors.skin);
    expect(bySlot['hair-back'].colour).toBe(tavi.colors.hair);
    expect(bySlot['hair-front'].colour).toBe(tavi.colors.hair);
    expect(bySlot.hat.colour).toBe(tavi.colors.hat);
    expect(bySlot.eyes.colour).toBe(null);
    expect(bySlot.mouth.colour).toBe(null);
    expect(bySlot.back.colour).toBe(null);
    expect(bySlot.accessory.colour).toBe(null);
    expect(bySlot.held.colour).toBe(null);
  });

  it('keeps their own colours on creatures (no recolour)', () => {
    const pip = blockworldPresets().find((c) => c.id === 'char_bw_pipglint');
    const layers = blockworldLayers(pack, pip, 'happy');
    expect(layers.map((l) => l.slot)).toEqual([...BLOCKWORLD_SLOTS]);
    const bySlot = Object.fromEntries(layers.map((l) => [l.slot, l]));
    expect(bySlot.body.ref).toBe('blockworld-basic/body-fox');
    expect(bySlot.body.colour).toBe(null);
    expect(bySlot.eyes.colour).toBe(null);
    expect(bySlot.eyes.ref).toBe('blockworld-basic/eyes-fox');
  });

  it('draws a character saved without colours in the default colours, never a key colour', () => {
    const bare = { ...tavi, colors: undefined };
    const layers = blockworldLayers(pack, bare, 'happy');
    expect(layers.map((l) => l.slot)).toEqual([...BLOCKWORLD_SLOTS]);
    // Every recolourable slot gets a real colour (the review fix: a missing
    // key falls back per key), so magenta and cyan never reach the page.
    const keyColours = [...Object.values(MAIN_KEYS), ...Object.values(SKIN_KEYS)];
    for (const layer of layers) {
      if (layer.colour === null) continue;
      expect(keyColours).not.toContain(layer.colour.toLowerCase());
    }
    const bySlot = Object.fromEntries(layers.map((l) => [l.slot, l]));
    expect(bySlot.head.colour).toBe(BLOCKWORLD_DEFAULT_COLOURS.skin);
    expect(bySlot.legs.colour).toBe(BLOCKWORLD_DEFAULT_COLOURS.pants);
    expect(bySlot['hair-front'].colour).toBe(BLOCKWORLD_DEFAULT_COLOURS.hair);
    expect(blockworldColours(bare)).toEqual({ ...BLOCKWORLD_DEFAULT_COLOURS });
  });

  it('keeps a colour a saved character does have, and defaults only the missing keys', () => {
    const partly = { ...tavi, colors: { shirt: '#123456' } };
    const colours = blockworldColours(partly);
    expect(colours.shirt).toBe('#123456');
    expect(colours.skin).toBe(BLOCKWORLD_DEFAULT_COLOURS.skin);
    const bySlot = Object.fromEntries(blockworldLayers(pack, partly, 'happy').map((l) => [l.slot, l]));
    expect(bySlot.body.colour).toBe('#123456');
    expect(bySlot.arms.colour).toBe('#123456');
  });
});

describe('block-world colour keys', () => {
  const svg = `<svg><rect fill="${MAIN_KEYS.front}"/><rect fill="${MAIN_KEYS.top}"/><rect fill="${MAIN_KEYS.side}"/>`
    + `<rect fill="${SKIN_KEYS.front}"/><rect fill="${SKIN_KEYS.top}"/><rect fill="${SKIN_KEYS.side}"/></svg>`;

  it('replaces all three shades of both keys, in either case', () => {
    const out = recolourBlock(svg.toUpperCase().replace('SVG', 'svg').replace('RECT', 'rect').replace('FILL', 'fill'), '#123456', '#abcdef');
    expect(out).not.toContain(MAIN_KEYS.front);
    expect(out).not.toContain(MAIN_KEYS.front.toUpperCase());
    expect(out).not.toContain(SKIN_KEYS.side);
    expect(out).toContain('#123456');
    expect(out).toContain(lighten('#123456', 0.22));
    expect(out).toContain(darken('#123456', 0.25));
    expect(out).toContain('#abcdef');
    expect(out).toContain(lighten('#abcdef', 0.22));
    expect(out).toContain(darken('#abcdef', 0.25));
    expect(recolourBlock(svg, '#123456', '#abcdef')).toContain('#123456');
  });

  it('a null colour leaves its keys alone', () => {
    expect(recolourBlock(svg, null, '#abcdef')).toContain(MAIN_KEYS.front);
    expect(recolourBlock(svg, null, '#abcdef')).not.toContain(SKIN_KEYS.front);
    expect(recolourBlock(svg, '#123456', null)).toContain(SKIN_KEYS.front);
    expect(recolourBlock(svg, null, null)).toBe(svg);
  });

  it('lightens and darkens every channel', () => {
    const lighter = lighten('#808080', 0.5);
    const darker = darken('#808080', 0.5);
    expect(lighter).toMatch(/^#[0-9a-f]{6}$/);
    expect(darker).toMatch(/^#[0-9a-f]{6}$/);
    const rgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
    rgb(lighter).forEach((v, i) => expect(v).toBeGreaterThan(rgb('#808080')[i]));
    rgb(darker).forEach((v, i) => expect(v).toBeLessThan(rgb('#808080')[i]));
    expect(lighten('#ffffff', 0.5)).toBe('#ffffff');
    expect(darken('#000000', 0.5)).toBe('#000000');
  });
});

describe('block-world swatches and blanks', () => {
  it('offers sample skin tones plus more, and at least 5 to 6 of each', () => {
    const need = { skin: 7, hair: 5, shirt: 6, pants: 6, shoes: 6, hat: 6 };
    for (const [key, least] of Object.entries(need)) expect(BLOCKWORLD_SWATCHES[key].length).toBeGreaterThanOrEqual(least);
    for (const key of ['skin', 'hair', 'shirt', 'pants', 'shoes', 'hat']) {
      const list = BLOCKWORLD_SWATCHES[key];
      expect(new Set(list).size).toBe(list.length);
      for (const c of list) expect(c).toMatch(/^#[0-9a-f]{6}$/);
    }
    // The three people's own skin colours are in the list, so their looks rebuild.
    for (const c of ['#edbd91', '#dfa378', '#946348']) expect(BLOCKWORLD_SWATCHES.skin).toContain(c);
  });

  it('has swatches for every slot colour key', () => {
    for (const key of Object.values(BLOCKWORLD_SLOT_COLOURS)) expect(BLOCKWORLD_SWATCHES[key]).toBeTruthy();
  });

  it('a blank block-world character uses the defaults and swatch colours', () => {
    const c = blankBlockworld('char_bw');
    expect(c.style).toBe(BLOCKWORLD_STYLE);
    expect(Object.keys(c.parts)).toEqual([...BLOCKWORLD_SLOTS]);
    expect(c.parts).toEqual(blockworldDefaultParts());
    for (const ref of Object.values(c.parts)) expect(AGREED).toContain(ref.replace(`${BLOCKWORLD_PACK}/`, ''));
    for (const [k, v] of Object.entries(c.colors)) expect(BLOCKWORLD_SWATCHES[k]).toContain(v);
    expect(Object.keys(c.colors).sort()).toEqual(['hair', 'hat', 'pants', 'shirt', 'shoes', 'skin']);
  });
});

describe('block-world presets', () => {
  const presets = blockworldPresets();

  it('is the six agreed characters', () => {
    expect(presets.map((c) => c.id)).toEqual([
      'char_bw_tavi', 'char_bw_nira', 'char_bw_bonto', 'char_bw_pipglint', 'char_bw_wickmoss', 'char_bw_prismback',
    ]);
    expect(presets.map((c) => c.name)).toEqual(['Tavi', 'Nira', 'Bonto', 'Pipglint', 'Wickmoss', 'Prismback']);
    expect(new Set(presets.map((c) => c.name)).size).toBe(6);
    for (const c of presets) expect(c.style).toBe(BLOCKWORLD_STYLE);
  });

  it('only uses agreed items of its own pack, one per slot', () => {
    for (const c of presets) {
      expect(Object.keys(c.parts).sort()).toEqual([...BLOCKWORLD_SLOTS].sort());
      for (const ref of Object.values(c.parts)) {
        expect(ref.startsWith(`${BLOCKWORLD_PACK}/`)).toBe(true);
        expect(AGREED).toContain(ref.split('/')[1]);
      }
    }
  });

  it('marks the three creatures and not the three people', () => {
    expect(presets.filter((c) => isCreature(c)).map((c) => c.id))
      .toEqual(['char_bw_pipglint', 'char_bw_wickmoss', 'char_bw_prismback']);
    expect(CREATURES).toEqual(['fox', 'golem', 'dragon']);
    for (const c of presets.filter((p) => isCreature(p))) {
      const kind = c.parts.body.split('/')[1].replace('body-', '');
      expect(CREATURES).toContain(kind);
      expect(c.parts.eyes).toBe(`${BLOCKWORLD_PACK}/eyes-${kind}`);
      expect(c.parts.mouth).toBe(`${BLOCKWORLD_PACK}/mouth-none`);
      for (const slot of BLOCKWORLD_SLOTS) {
        if (slot === 'body' || slot === 'eyes') continue;
        expect(c.parts[slot]).toBe(`${BLOCKWORLD_PACK}/${slot}-none`);
      }
    }
  });

  it('builds the three people from their own parts', () => {
    const by = Object.fromEntries(presets.map((c) => [c.id, c]));
    expect(by.char_bw_tavi.parts.hat).toBe(`${BLOCKWORLD_PACK}/hat-explorer`);
    expect(by.char_bw_tavi.parts.held).toBe(`${BLOCKWORLD_PACK}/held-explorer`);
    expect(by.char_bw_tavi.parts.back).toBe(`${BLOCKWORLD_PACK}/back-explorer`);
    expect(by.char_bw_nira.parts.body).toBe(`${BLOCKWORLD_PACK}/body-builder`);
    expect(by.char_bw_nira.parts['hair-back']).toBe(`${BLOCKWORLD_PACK}/hair-back-builder`);
    expect(by.char_bw_nira.parts.accessory).toBe(`${BLOCKWORLD_PACK}/accessory-builder`);
    expect(by.char_bw_nira.parts.held).toBe(`${BLOCKWORLD_PACK}/held-builder`);
    expect(by.char_bw_nira.parts.head).toBe(`${BLOCKWORLD_PACK}/head-explorer`);
    expect(by.char_bw_bonto.parts.body).toBe(`${BLOCKWORLD_PACK}/body-trader`);
    // The ordinary face, not the big-nosed one: a real neck, eyes and mouth.
    expect(by.char_bw_bonto.parts.head).toBe(`${BLOCKWORLD_PACK}/head-explorer`);
    expect(by.char_bw_bonto.parts.neck).toBe(`${BLOCKWORLD_PACK}/neck-explorer`);
    expect(by.char_bw_bonto.parts.eyes).toBe(`${BLOCKWORLD_PACK}/eyes-explorer`);
    expect(by.char_bw_bonto.parts.mouth).toBe(`${BLOCKWORLD_PACK}/mouth-explorer`);
    // His cream apron and badge.
    expect(by.char_bw_bonto.parts.accessory).toBe(`${BLOCKWORLD_PACK}/accessory-trader`);
    expect(by.char_bw_bonto.parts.hat).toBe(`${BLOCKWORLD_PACK}/hat-trader`);
    expect(by.char_bw_bonto.parts.held).toBe(`${BLOCKWORLD_PACK}/held-trader`);
  });

  it('a comic holding all six passes the format check', () => {
    const comic = createComic('Block world');
    comic.characters = blockworldPresets();
    const result = validateComic(comic);
    if (CHARACTER_STYLES.includes(BLOCKWORLD_STYLE)) {
      expect(result).toEqual({ ok: true, errors: [] });
    } else {
      // Until piece 1 lands the format lists, the format does not know this
      // style or its five new slots. This branch only ever runs pre-merge;
      // it proves the presets are structurally sound instead of hiding them.
      const other = result.errors.filter((e) => !/unknown style|unknown slot/.test(e));
      expect(other).toEqual([]);
      expect(result.errors.length).toBeGreaterThan(0);
    }
  });
});

describe('block-world style switch', () => {
  it('maps to its own pack and leaves the old styles alone', () => {
    expect(packFor(BLOCKWORLD_STYLE)).toBe(BLOCKWORLD_PACK);
    expect(STYLE_PACKS.blocky).toBe('blocky-basic');
    expect(STYLE_PACKS.cartoon).toBe('cartoon-basic');
    expect(STYLE_PACKS.modern).toBe('modern-basic');
  });

  it('keeps skin and shirt across blocky -> blockworld -> cartoon', () => {
    const [jj] = starterCharacters();
    const bw = withStyle(jj, BLOCKWORLD_STYLE);
    expect(bw.style).toBe(BLOCKWORLD_STYLE);
    expect(bw.parts).toEqual(blockworldDefaultParts());
    expect(bw.colors.skin).toBe(jj.colors.skin);
    expect(bw.colors.shirt).toBe(jj.colors.shirt);
    expect(bw.colors.pants).toBe(jj.colors.pants);
    for (const key of ['hair', 'shoes', 'hat']) expect(bw.colors[key]).toMatch(/^#[0-9a-f]{6}$/);
    const cartoon = withStyle(bw, 'cartoon');
    expect(cartoon.style).toBe('cartoon');
    expect(Object.keys(cartoon.parts).sort()).toEqual(['accessory', 'body', 'eyes', 'head', 'legs', 'mouth']);
    expect(cartoon.colors.skin).toBe(jj.colors.skin);
    expect(cartoon.colors.shirt).toBe(jj.colors.shirt);
    // The old blocky <-> cartoon mapping is untouched.
    expect(withStyle(jj, 'cartoon').parts.body).toBe('cartoon-basic/body-hoodie');
  });

  it('modern -> blockworld -> modern keeps skin and clothes colours', () => {
    const [jj] = starterCharacters();
    const modern = withStyle(jj, MODERN_STYLE);
    const bw = withStyle(modern, BLOCKWORLD_STYLE);
    expect(bw.style).toBe(BLOCKWORLD_STYLE);
    expect(bw.parts).toEqual(blockworldDefaultParts());
    expect(bw.colors.skin).toBe(modern.colors.skin);
    expect(bw.colors.shirt).toBe(modern.colors.shirt);
    const back = withStyle(bw, MODERN_STYLE);
    expect(back.style).toBe(MODERN_STYLE);
    expect(back.parts).toEqual(withStyle(jj, MODERN_STYLE).parts);
    expect(back.colors.skin).toBe(modern.colors.skin);
    expect(back.colors.pants).toBe(modern.colors.pants);
  });
});

describe('block-world placed size', () => {
  it('places a block-world figure as tall as a blocky kid, not as tall as its empty frame', () => {
    // A blocky kid's art covers about 588 of its 600-high box (the figure
    // modern.js matches); a block-world person covers BLOCKWORLD_INK_HEIGHT of
    // its 900 frame (measured from the pack's own SVGs), so its own placed box
    // has to be taller.
    expect(Object.isFrozen(BLOCKWORLD_PLACE)).toBe(true);
    expect(BLOCKWORLD_PLACE.h / BLOCKWORLD_PLACE.w).toBe(3);
    expect(Number.isInteger(BLOCKWORLD_PLACE.w)).toBe(true);
    expect(Number.isInteger(BLOCKWORLD_PLACE.h)).toBe(true);
    const figure = (BLOCKWORLD_INK_HEIGHT / MODERN_FRAME.h) * BLOCKWORLD_PLACE.h;
    expect(figure).toBeGreaterThan(588 * 0.9);
    expect(figure).toBeLessThan(588 * 1.1);
    // The pack's art has empty space below the feet.
    expect(BLOCKWORLD_INK_BOTTOM).toBeLessThan(MODERN_FRAME.h);
    expect(BLOCKWORLD_INK_HEIGHT + 211).toBeLessThanOrEqual(BLOCKWORLD_INK_BOTTOM + 1);
    // The ink per frame is smaller than the modern kids', so the box is bigger.
    expect(BLOCKWORLD_INK_HEIGHT).toBeLessThan(MODERN_INK_HEIGHT);
    expect(BLOCKWORLD_PLACE.h).toBeGreaterThan(MODERN_PLACE.h);
    expect(placedSize(BLOCKWORLD_STYLE)).toEqual({ w: 326, h: 978 });
    expect(placedSize(MODERN_STYLE)).toEqual(MODERN_PLACE);
    expect(placedSize('blocky')).toEqual({ w: 300, h: 600 });
  });

  it('anchors the box on the feet, so a figure stands on the floor of its box', () => {
    const w = BLOCKWORLD_PLACE.w;
    const h = BLOCKWORLD_PLACE.h;
    const box = blockworldBox(w, h);
    const s = box.h / MODERN_FRAME.h;
    // The frame fills the box across and down (the same 1 : 3 shape).
    expect(box.w).toBe(w);
    expect(box.h).toBe(h);
    expect(box.x).toBe(0);
    // The feet land 2 % of the box above its floor, like a blocky kid's.
    const feet = box.y + BLOCKWORLD_INK_BOTTOM * s;
    expect(feet).toBeCloseTo(h * 0.98, 5);
    // The figure is 542 / 900 of the box tall, near a blocky kid's 588.
    const figure = (BLOCKWORLD_INK_HEIGHT / MODERN_FRAME.h) * h;
    expect(figure).toBeGreaterThan(560);
    expect(figure).toBeLessThan(620);
    // A smaller box keeps the same anchor (the preview, a resized figure).
    const small = blockworldBox(150, 450);
    expect(small.h).toBe(450);
    expect(small.y + BLOCKWORLD_INK_BOTTOM * (small.h / MODERN_FRAME.h)).toBeCloseTo(450 * 0.98, 5);
  });

  it('resizes across the modern and block-world frames, keeping the bottom centre', async () => {
    // blocky and cartoon share one frame; modern and block-world each have theirs.
    expect(crossesFrames('blocky', 'cartoon')).toBe(false);
    expect(crossesFrames('blocky', MODERN_STYLE)).toBe(true);
    expect(crossesFrames('blocky', BLOCKWORLD_STYLE)).toBe(true);
    expect(crossesFrames(MODERN_STYLE, BLOCKWORLD_STYLE)).toBe(true);
    expect(crossesFrames(MODERN_STYLE, 'cartoon')).toBe(true);
    expect(crossesModern(MODERN_STYLE, MODERN_STYLE)).toBe(false);

    const { resizedAcrossStyles } = await import('../../src/packages/characters/parts.js');
    const object = { x: 100, y: 1000, w: 300, h: 600 };
    const blockyToBw = resizedAcrossStyles(object, 'blocky', BLOCKWORLD_STYLE);
    expect(blockyToBw.h).toBe(BLOCKWORLD_PLACE.h);
    expect(blockyToBw.w).toBe(BLOCKWORLD_PLACE.w);
    // bottom centre stays put: x centred, y moved up by the extra height.
    expect(blockyToBw.y).toBe(1000 + 600 - BLOCKWORLD_PLACE.h);
    expect(blockyToBw.x).toBe(Math.round(100 + (300 - BLOCKWORLD_PLACE.w) / 2));
    // and back again is the original box.
    const back = resizedAcrossStyles({ x: blockyToBw.x, y: blockyToBw.y, w: blockyToBw.w, h: blockyToBw.h }, BLOCKWORLD_STYLE, 'blocky');
    expect(back).toEqual({ x: 100, y: 1000, w: 300, h: 600 });
    // A kid high on the page would end above its top (100 + 600 - 978 = -278),
    // so the box stops at the top edge instead.
    expect(resizedAcrossStyles({ x: 100, y: 100, w: 300, h: 600 }, 'blocky', BLOCKWORLD_STYLE).y).toBe(0);
    // nothing changes between blocky and cartoon.
    expect(resizedAcrossStyles(object, 'blocky', 'cartoon')).toBe(null);
  });
});

const PACK_DIR = new URL('../../public/packs/blockworld-basic/', import.meta.url);
/** The pack art of one item, as the pack ships it. */
const packArt = (id) => readFileSync(new URL(`${id}.svg`, PACK_DIR), 'utf8');
/** The item id of a "<pack>/<item>" ref. */
const itemOf = (ref) => String(ref).split('/')[1];

/** The ink box of a small SVG: rects and the straight parts of paths. */
function inkBox(svg) {
  const box = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
  const see = (x, y) => {
    box.minX = Math.min(box.minX, x); box.maxX = Math.max(box.maxX, x);
    box.minY = Math.min(box.minY, y); box.maxY = Math.max(box.maxY, y);
  };
  for (const tag of svg.match(/<[^>]+>/g) || []) {
    const attr = (name) => {
      const m = new RegExp(`\\b${name}="([^"]*)"`).exec(tag);
      return m ? m[1] : null;
    };
    if (/^<rect\b/.test(tag)) {
      const x = Number(attr('x') || 0);
      const y = Number(attr('y') || 0);
      see(x, y);
      see(x + Number(attr('width') || 0), y + Number(attr('height') || 0));
    } else if (/^<path\b/.test(tag)) {
      const tokens = (attr('d') || '').match(/[MmLlHhVvZz]|-?\d+(?:\.\d+)?/g) || [];
      let x = 0;
      let y = 0;
      let cmd = 'M';
      for (let i = 0; i < tokens.length; i++) {
        const t = tokens[i];
        if (/^[MmLlHhVvZz]$/.test(t)) { cmd = t; continue; }
        const n = Number(t);
        if (cmd === 'M' || cmd === 'L') { x = n; y = Number(tokens[++i]); }
        else if (cmd === 'm' || cmd === 'l') { x += n; y += Number(tokens[++i]); }
        else if (cmd === 'H') x = n;
        else if (cmd === 'h') x += n;
        else if (cmd === 'V') y = n;
        else if (cmd === 'v') y += n;
        see(x, y);
      }
    }
  }
  return box;
}

const inside = (inner, outer) => inner.minX >= outer.minX && inner.maxX <= outer.maxX
  && inner.minY >= outer.minY && inner.maxY <= outer.maxY;

describe('every person has a face the expressions can change', () => {
  const presets = blockworldPresets();
  const people = presets.filter((c) => !isCreature(c));
  const EXPRESSIONS = ['sad', 'angry', 'surprised'];

  it('gives each person a real neck, eyes and mouth', () => {
    expect(people.map((c) => c.id)).toEqual(['char_bw_tavi', 'char_bw_nira', 'char_bw_bonto']);
    for (const c of people) {
      for (const slot of ['neck', 'eyes', 'mouth']) {
        expect(c.parts[slot], `${c.name} ${slot}`).not.toBe(`${BLOCKWORLD_PACK}/${slot}-none`);
        const svg = packArt(itemOf(c.parts[slot]));
        expect(inkBox(svg).maxX, `${c.name} ${slot} has ink`).toBeGreaterThan(-Infinity);
      }
    }
  });

  it('draws a different face for each expression, for every person', () => {
    for (const c of people) {
      const face = (expression) => ['eyes', 'mouth']
        .map((slot) => itemOf(blockworldPartRef(pack, c, slot, expression))).join('+');
      expect(face('happy')).toBe('eyes-explorer+mouth-explorer');
      for (const expression of EXPRESSIONS) {
        expect(face(expression), `${c.name} ${expression}`).toBe(`eyes-explorer-${expression}+mouth-explorer-${expression}`);
        for (const slot of ['eyes', 'mouth']) {
          const art = packArt(`${slot}-explorer-${expression}`);
          expect(art, `${slot}-explorer-${expression}`).not.toBe(packArt(`${slot}-explorer`));
          expect(inkBox(art).maxX, `${slot}-explorer-${expression} has ink`).toBeGreaterThan(-Infinity);
        }
      }
    }
  });

  it('draws nothing over the mouth that would hide it', () => {
    for (const c of people) {
      const mouth = inkBox(packArt(itemOf(c.parts.mouth)));
      for (const slot of ['hair-front', 'hat']) {
        const box = inkBox(packArt(itemOf(c.parts[slot])));
        expect(Number.isFinite(box.minX) && inside(mouth, box), `${c.name}: ${slot} covers the mouth`).toBe(false);
      }
    }
  });
});

describe('Bonto: a warm robe and his cream apron, not a copy of that villager', () => {
  const bonto = blockworldPresets().find((c) => c.id === 'char_bw_bonto');
  const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));

  it('keeps the ordinary head, not the big nose', () => {
    expect(bonto.parts.head).toBe(`${BLOCKWORLD_PACK}/head-explorer`);
    expect(itemOf(bonto.parts.head)).not.toBe('head-trader');
  });

  it('wears a warm top and bottoms, not purple', () => {
    for (const key of ['shirt', 'pants']) {
      const [r, , b] = rgb(bonto.colors[key]);
      // Warm: red above blue, so the robe never reads as the purple coat.
      expect(r, `${key} ${bonto.colors[key]} is warm`).toBeGreaterThan(b);
      expect(bonto.colors[key], `${key} is not a purple swatch`).not.toBe('#a495c5');
    }
  });

  it('keeps his cream apron and badge', () => {
    expect(bonto.parts.accessory).toBe(`${BLOCKWORLD_PACK}/accessory-trader`);
    const apron = packArt('accessory-trader').toLowerCase();
    expect(apron).toContain('#f4deb2');
    expect(apron).toContain('#dfb556');
    // Not recoloured: no key colour, so the cream is the sample's cream.
    expect(apron).not.toContain('#ff00ff');
  });
});

describe('isCreature', () => {
  it('does not throw on a body ref without a slash', () => {
    expect(() => isCreature({ parts: { body: 'body-fox' } })).not.toThrow();
    expect(isCreature({ parts: { body: 'body-fox' } })).toBe(false);
    expect(isCreature({ parts: { body: '' } })).toBe(false);
    expect(isCreature({ parts: {} })).toBe(false);
    expect(isCreature(null)).toBe(false);
    expect(isCreature({})).toBe(false);
  });
});

describe('recolourBlock', () => {
  const KEYS = [...Object.values(MAIN_KEYS), ...Object.values(SKIN_KEYS)];
  const SWATCHES = Object.values(BLOCKWORLD_SWATCHES).flat();
  /** One element per key, so the output shows exactly what each key became. */
  const art = `<svg>${KEYS.map((k) => `<rect fill="${k}"/>`).join('')}</svg>`;
  const expected = (main, skin) => `<svg>${[
    main, lighten(main, SHADE_LIGHTEN), darken(main, SHADE_DARKEN),
    skin, lighten(skin, SHADE_LIGHTEN), darken(skin, SHADE_DARKEN),
  ].map((c) => `<rect fill="${c}"/>`).join('')}</svg>`;

  it('replaces the six keys in one pass, whatever colour was picked', () => {
    // Every key as a picked colour, and every swatch: no choice may be
    // replaced by the next key (a #00ffff shirt stays the shirt).
    for (const main of [...KEYS, ...SWATCHES]) {
      for (const skin of [...KEYS, ...SWATCHES]) {
        expect(recolourBlock(art, main, skin), `${main} / ${skin}`).toBe(expected(main, skin));
      }
    }
  });

  it('replaces the keys in either case', () => {
    const upper = `<svg>${KEYS.map((k) => `<rect fill="${k.toUpperCase()}"/>`).join('')}</svg>`;
    expect(recolourBlock(upper, '#123456', '#abcdef')).toBe(expected('#123456', '#abcdef'));
  });

  it('leaves a key alone when it has no colour', () => {
    expect(recolourBlock(art, null, '#abcdef')).toBe(`<svg>${[
      ...KEYS.slice(0, 3),
      '#abcdef', lighten('#abcdef', SHADE_LIGHTEN), darken('#abcdef', SHADE_DARKEN),
    ].map((c) => `<rect fill="${c}"/>`).join('')}</svg>`);
    expect(recolourBlock(art, null, null)).toBe(art);
    expect(recolourBlock('', '#123456', '#abcdef')).toBe('');
    expect(recolourBlock(null, null, null)).toBe('');
  });
});

describe('blockworldSignature', () => {
  const [tavi] = blockworldPresets();
  const base = blockworldSignature(tavi, 'happy');

  it('is the same for the same figure', () => {
    expect(blockworldSignature(JSON.parse(JSON.stringify(tavi)), 'happy')).toBe(base);
    // A missing expression is happy, the way the pack draws it.
    expect(blockworldSignature(tavi, null)).toBe(base);
  });

  it('changes with the expression, a part or a colour', () => {
    expect(blockworldSignature(tavi, 'sad')).not.toBe(base);
    expect(blockworldSignature(tavi, 'surprised')).not.toBe(base);
    const parts = { ...tavi.parts, hat: `${BLOCKWORLD_PACK}/hat-none` };
    expect(blockworldSignature({ ...tavi, parts }, 'happy')).not.toBe(base);
    expect(blockworldSignature({ ...tavi, colors: { ...tavi.colors, shirt: '#123456' } }, 'happy')).not.toBe(base);
  });

  it('reads a character without colours like the defaults', () => {
    expect(blockworldSignature({ ...tavi, colors: {} }, 'happy'))
      .toBe(blockworldSignature({ ...tavi, colors: BLOCKWORLD_DEFAULT_COLOURS }, 'happy'));
  });
});
