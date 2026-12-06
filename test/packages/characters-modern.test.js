import { describe, it, expect } from 'vitest';
import {
  MODERN_SLOTS, MODERN_PACK, MODERN_SLOT_COLOURS, MODERN_SWATCHES, MODERN_PLACE, MODERN_INK_HEIGHT, MODERN_FRAME,
  MAIN_KEY, SKIN_KEY,
  modernBox, modernPartRef, modernLayers, recolourModern, blankModern, modernDefaultParts, modernColours,
} from '../../src/packages/characters/modern.js';
import { packFor, withStyle, STYLE_PACKS, starterCharacters } from '../../src/packages/characters/parts.js';
import { PLACE_H } from '../../src/packages/mychars/poses.js';

const HAIR = ['straight', 'wavy', 'curly', 'coily', 'braids', 'crop'];
const BASE_IDS = [
  ...HAIR.map((h) => `hair-back-${h}`), ...HAIR.map((h) => `hair-front-${h}`),
  'body-kid', 'bottoms-trousers', 'bottoms-skirt', 'shoes-trainers', 'shirt-tee', 'shirt-stripe', 'ears-kid',
  'head-round', 'head-oval', 'eyes-round', 'eyes-almond', 'eyebrows-soft', 'nose-button', 'nose-wider',
  'mouth-thin', 'mouth-full', 'glasses-none', 'glasses-round',
];
const slotOf = (id) => MODERN_SLOTS.filter((s) => id === s || id.startsWith(`${s}-`)).sort((a, b) => b.length - a.length)[0];
const DEFAULTS = new Set(Object.values(modernDefaultParts()).map((r) => r.split('/')[1]));
const VARIANTS = ['eyes-round', 'eyes-almond', 'eyebrows-soft', 'mouth-thin', 'mouth-full']
  .flatMap((b) => ['sad', 'angry', 'surprised'].map((e) => `${b}-${e}`))
  .filter((id) => id !== 'eyes-almond-angry'); // one missing on purpose: falls back to the base
const item = (id, tags) => ({ id, kind: 'part', slot: slotOf(id), file: `${id}.svg`, width: 300, height: 900, tags, recolourable: false });
const pack = {
  id: MODERN_PACK,
  items: [
    ...BASE_IDS.map((id) => item(id, DEFAULTS.has(id) ? ['default'] : [])),
    ...VARIANTS.map((id) => item(id, [id.split('-').pop()])),
  ],
};

describe('modern layout', () => {
  it('paints 13 layers in the agreed order', () => {
    expect([...MODERN_SLOTS]).toEqual(['hair-back', 'body', 'bottoms', 'shoes', 'shirt', 'ears', 'head',
      'eyes', 'eyebrows', 'nose', 'mouth', 'hair-front', 'glasses']);
    expect(Object.isFrozen(MODERN_SLOTS)).toBe(true);
  });

  it('fits the 300 x 900 frame in the box, centred, feet on the floor', () => {
    expect(modernBox(300, 900)).toEqual({ x: 0, y: 0, w: 300, h: 900 });
    expect(modernBox(200, 600)).toEqual({ x: 0, y: 0, w: 200, h: 600 });
    expect(modernBox(300, 600)).toEqual({ x: 50, y: 0, w: 200, h: 600 });
    expect(modernBox(300, 1200)).toEqual({ x: 0, y: 300, w: 300, h: 900 });
    expect(MODERN_PLACE.h / MODERN_PLACE.w).toBe(3);
  });

  it('places a new modern kid as tall as a blocky kid', () => {
    // The art leaves room above and below the figure inside its 900-tall
    // frame, so the box is bigger than a blocky kid's (PLACE_W x PLACE_H) and
    // the figure still ends up the same height on the page.
    const figure = (MODERN_INK_HEIGHT / MODERN_FRAME.h) * MODERN_PLACE.h;
    expect(figure / PLACE_H).toBeGreaterThan(0.9);
    expect(figure / PLACE_H).toBeLessThan(1.1);
    expect(Number.isInteger(MODERN_PLACE.w)).toBe(true);
    expect(Number.isInteger(MODERN_PLACE.h)).toBe(true);
    // The whole frame fits the box exactly, so every layer lines up.
    expect(modernBox(MODERN_PLACE.w, MODERN_PLACE.h)).toEqual({ x: 0, y: 0, w: MODERN_PLACE.w, h: MODERN_PLACE.h });
  });
});

describe('modern part refs', () => {
  const kid = { ...blankModern('char_a'), parts: { ...modernDefaultParts(), eyes: 'modern-basic/eyes-almond', 'hair-front': 'modern-basic/hair-front-coily' } };

  it('uses the choice, then the default', () => {
    expect(modernPartRef(pack, kid, 'hair-front', null)).toBe('modern-basic/hair-front-coily');
    expect(modernPartRef(pack, { ...kid, parts: {} }, 'nose', null)).toBe('modern-basic/nose-button');
    expect(modernPartRef(pack, { ...kid, parts: { nose: 'modern-basic/nose-missing' } }, 'nose', null)).toBe('modern-basic/nose-button');
  });

  it('switches eyes, eyebrows and mouth to the expression variant', () => {
    expect(modernPartRef(pack, kid, 'eyes', 'sad')).toBe('modern-basic/eyes-almond-sad');
    expect(modernPartRef(pack, kid, 'eyebrows', 'angry')).toBe('modern-basic/eyebrows-soft-angry');
    expect(modernPartRef(pack, kid, 'mouth', 'surprised')).toBe('modern-basic/mouth-thin-surprised');
    expect(modernPartRef(pack, kid, 'mouth', 'happy')).toBe('modern-basic/mouth-thin');
  });

  it('falls back to the base art when a variant is missing, and ignores expressions elsewhere', () => {
    expect(modernPartRef(pack, kid, 'eyes', 'angry')).toBe('modern-basic/eyes-almond');
    expect(modernPartRef(pack, kid, 'nose', 'sad')).toBe('modern-basic/nose-button');
  });

  it('lists 13 layers back to front with their colours', () => {
    const layers = modernLayers(pack, kid, 'sad');
    expect(layers.map((l) => l.slot)).toEqual([...MODERN_SLOTS]);
    const bySlot = Object.fromEntries(layers.map((l) => [l.slot, l]));
    expect(bySlot.head.colour).toBe(kid.colors.skin);
    expect(bySlot['hair-front'].colour).toBe(kid.colors.hair);
    expect(bySlot.eyebrows.colour).toBe(kid.colors.hair);
    expect(bySlot.bottoms.colour).toBe(kid.colors.pants);
    expect(bySlot.shoes.colour).toBe(kid.colors.shoes);
    expect(bySlot.eyes.colour).toBe(null);
    expect(bySlot.eyes.ref).toBe('modern-basic/eyes-almond-sad');
  });
});

describe('modern colours', () => {
  it('swaps both keys in either case; null keeps a key', () => {
    const svg = `<svg><path fill="${MAIN_KEY}"/><path fill="${MAIN_KEY.toUpperCase()}"/><path fill="${SKIN_KEY}"/></svg>`;
    expect(recolourModern(svg, '#123456', '#abcdef')).toBe('<svg><path fill="#123456"/><path fill="#123456"/><path fill="#abcdef"/></svg>');
    expect(recolourModern(svg, null, '#abcdef')).toContain(MAIN_KEY);
  });

  it('offers at least 6 natural skin tones and 5 hair colours, all distinct', () => {
    expect(MODERN_SWATCHES.skin.length).toBeGreaterThanOrEqual(6);
    expect(MODERN_SWATCHES.hair.length).toBeGreaterThanOrEqual(5);
    for (const list of Object.values(MODERN_SWATCHES)) {
      expect(new Set(list).size).toBe(list.length);
      for (const c of list) expect(c).toMatch(/^#[0-9a-f]{6}$/);
    }
    expect(Object.values(MODERN_SLOT_COLOURS).every((k) => k in MODERN_SWATCHES)).toBe(true);
  });

  it('draws a character saved without colours', () => {
    // Old or hand-edited saves can have no colours at all. (Review fix 3
    // changed this: every key used to stay at the art's loud colour keys;
    // now each missing key takes the modern default colour instead.)
    const defaults = modernColours({});
    for (const colors of [undefined, null, {}]) {
      const bare = { ...blankModern('char_bare'), colors };
      const layers = modernLayers(pack, bare, 'happy');
      expect(layers.map((l) => l.slot)).toEqual([...MODERN_SLOTS]);
      for (const layer of layers) {
        const key = MODERN_SLOT_COLOURS[layer.slot];
        expect(layer.colour).toBe(key ? defaults[key] : null);
      }
    }
  });

  it('a blank modern character uses default parts and swatch colours', () => {
    const c = blankModern('char_m');
    expect(c.style).toBe('modern');
    expect(Object.keys(c.parts)).toEqual([...MODERN_SLOTS]);
    for (const ref of Object.values(c.parts)) expect(BASE_IDS).toContain(ref.replace('modern-basic/', ''));
    for (const [k, v] of Object.entries(c.colors)) expect(MODERN_SWATCHES[k]).toContain(v);
  });
});

describe('style switching', () => {
  it('maps modern to its own pack and leaves the old styles alone', () => {
    expect(packFor('modern')).toBe('modern-basic');
    expect(STYLE_PACKS.blocky).toBe('blocky-basic');
    expect(STYLE_PACKS.cartoon).toBe('cartoon-basic');
  });

  it('switches to modern and back, keeping skin and clothes colours', () => {
    const [jj] = starterCharacters();
    const modern = withStyle(jj, 'modern');
    expect(modern.style).toBe('modern');
    expect(modern.parts).toEqual(modernDefaultParts());
    expect(modern.colors.skin).toBe(jj.colors.skin);
    expect(modern.colors.shirt).toBe(jj.colors.shirt);
    expect(modern.colors.hair).toMatch(/^#[0-9a-f]{6}$/);
    expect(modern.colors.shoes).toMatch(/^#[0-9a-f]{6}$/);
    const cartoon = withStyle(modern, 'cartoon');
    expect(cartoon.style).toBe('cartoon');
    expect(Object.keys(cartoon.parts).sort()).toEqual(['accessory', 'body', 'eyes', 'head', 'legs', 'mouth']);
    for (const ref of Object.values(cartoon.parts)) expect(ref.startsWith('cartoon-basic/')).toBe(true);
    expect(cartoon.colors.skin).toBe(jj.colors.skin);
    expect(cartoon.colors.hat).toMatch(/^#[0-9a-f]{6}$/);
    expect(withStyle(jj, 'cartoon').parts.body).toBe('cartoon-basic/body-hoodie'); // old behaviour kept
  });
});
