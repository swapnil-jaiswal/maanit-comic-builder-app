// @vitest-environment jsdom
/**
 * Every new character stands inside the panel it lands in, whatever its style
 * (review fix 9). Before this, standInPanel answered only for block-world
 * figures, so a blocky or modern kid hung in the middle of the page and its
 * legs crossed the panel's bottom border (the phone reader showed the cut).
 *
 * The size comes from one scale per comic, worked out from a blocky kid's
 * height (300 x 600) and the panel, never from each figure's own size, so the
 * characters keep their relative sizes: a dragon stays bigger than a kid. The
 * block-world box keeps exactly the page-scaled size it has always had.
 */
import { describe, it, expect } from 'vitest';
import { Editor } from '../../src/core/editor.js';
import { createComic } from '../../src/format/comic.js';
import { PAGE_SIZES } from '../../src/format/shapes.js';
import { effectivePanels } from '../../src/packages/panels/effective.js';
import { addCharacterToPage } from '../../src/packages/characters/index.js';
import {
  starterCharacters, blankCharacter, figureScale, figureFloorGap, placedSize, PANEL_FIT_H,
} from '../../src/packages/characters/parts.js';
import {
  blockworldPresets, BLOCKWORLD_PLACE, BLOCKWORLD_INK_HEIGHT,
} from '../../src/packages/characters/blockworld.js';
import { MODERN_STYLE, MODERN_INK_HEIGHT, MODERN_FRAME } from '../../src/packages/characters/modern.js';
import { pictureCharacter } from '../../src/packages/mychars/poses.js';

const TALL = PAGE_SIZES.tall;

/** A comic of one shape, with one character added through the library path. */
function addOne(shape, character, { layout = '4', assets = {} } = {}) {
  const comic = createComic('Test', shape);
  const editor = new Editor({ comic });
  comic.pages[0].layout = layout;
  Object.assign(comic.assets, assets);
  addCharacterToPage(editor, character);
  const page = comic.pages[0];
  return { comic, page, object: page.objects[0], frames: effectivePanels(comic, page) };
}

/** A picture character whose single pose is 300 x 600 (a tall picture). */
function pictureHero() {
  return pictureCharacter({ id: 'char_pic_hero', name: 'Pic', hash: 'hash-1' });
}

/** The visible ink height of an object of a style, in page units. */
function figureHeight(object, style) {
  if (style === 'blockworld') return (BLOCKWORLD_INK_HEIGHT / MODERN_FRAME.h) * object.h;
  if (style === MODERN_STYLE) return (MODERN_INK_HEIGHT / 900) * object.h;
  if (style === 'picture') return object.h;
  return object.h * 0.98; // a blocky kid's legs stop 2 % above its box floor
}

const STYLES = [
  ['blocky', () => starterCharacters()[0]],
  ['cartoon', () => blankCharacter('char_cartoon', 'cartoon')],
  [MODERN_STYLE, () => blankCharacter('char_modern', MODERN_STYLE)],
  ['picture', pictureHero],
  ['blockworld', () => blockworldPresets()[0]],
];

describe('a new character of every style stands in its panel', () => {
  for (const shape of ['tall', 'wide', 'square']) {
    for (const [style, make] of STYLES) {
      it(`${style} on the ${shape} page: feet on a panel floor, inside the panel`, () => {
        const size = PAGE_SIZES[shape];
        const { object, frames } = addOne(shape, make(), { assets: { 'hash-1': { width: 300, height: 600 } } });
        const floor = object.y + object.h * (1 - figureFloorGap(style));
        const panel = frames.find((f) => Math.abs(f.y + f.h - floor) <= 1);
        expect(panel, `feet at ${floor.toFixed(1)}, panel floors ${frames.map((f) => f.y + f.h).join(', ')}`)
          .toBeTruthy();
        expect(object.x).toBeGreaterThanOrEqual(panel.x - 1);
        expect(object.x + object.w).toBeLessThanOrEqual(panel.x + panel.w + 1);
        expect(object.y).toBeGreaterThanOrEqual(0);
        expect(object.y + object.h).toBeLessThanOrEqual(size.height);
        if (style !== 'blockworld') {
          // The cap: the drawn figure fits the panel it stands in. A modern
          // kid's art frame is 1 : 3 with room above its head, so its box may
          // reach past the panel while its ink stays inside it.
          expect(figureHeight(object, style)).toBeLessThanOrEqual(panel.h + 1);
          expect(object.w).toBeLessThanOrEqual(panel.w + 1);
          if (style !== MODERN_STYLE) expect(object.h).toBeLessThanOrEqual(panel.h + 1);
        }
      });
    }
  }

  it('leaves a placed character exactly where it was when another is added', () => {
    const comic = createComic('Test', 'tall');
    const editor = new Editor({ comic });
    comic.pages[0].layout = '4';
    addCharacterToPage(editor, starterCharacters()[0]);
    const before = { ...comic.pages[0].objects[0] };
    addCharacterToPage(editor, starterCharacters()[1]);
    expect(comic.pages[0].objects).toHaveLength(2);
    expect({ ...comic.pages[0].objects[0] }).toEqual(before);
  });
});

describe('one scale per comic, from a kid character\'s height', () => {
  it('is the blocky kid\'s 300 x 600 box against the panel', () => {
    // One big panel: the whole figure fits, so nothing shrinks.
    expect(figureScale({ x: 40, y: 40, w: 1160, h: 1224 })).toBe(1);
    // A 2 x 2 panel on a Tall page: the height is the limit.
    const short = { x: 40, y: 424, w: 565, h: 597 };
    expect(figureScale(short)).toBeCloseTo((597 * PANEL_FIT_H) / 600, 6);
    // No panel: nothing to fit into, so the placed sizes stay as they are.
    expect(figureScale(null)).toBe(1);
  });

  it('gives every style the same number, so the blocky kid and the modern kid stay in size', () => {
    const comic = createComic('Test', 'tall');
    const editor = new Editor({ comic });
    comic.pages[0].layout = '4';
    addCharacterToPage(editor, starterCharacters()[0]);
    addCharacterToPage(editor, blankCharacter('char_modern', MODERN_STYLE));
    const [blocky, modern] = comic.pages[0].objects;
    const scale = figureScale(effectivePanels(comic, comic.pages[0])[3]);
    expect(blocky.w).toBe(Math.round(placedSize('blocky').w * scale));
    expect(modern.w).toBe(Math.round(placedSize(MODERN_STYLE).w * scale));
    // The drawn kids stay the same size next to each other (within 2 %).
    const ratio = figureHeight(modern, MODERN_STYLE) / figureHeight(blocky, 'blocky');
    expect(ratio).toBeGreaterThan(0.98);
    expect(ratio).toBeLessThan(1.02);
  });

  it('keeps a dragon bigger than a kid, because the scale is not its own', () => {
    const comic = createComic('Test', 'tall');
    const editor = new Editor({ comic });
    comic.pages[0].layout = '4';
    addCharacterToPage(editor, starterCharacters()[0]);
    const dragon = blockworldPresets().find((c) => c.id === 'char_bw_prismback');
    addCharacterToPage(editor, dragon);
    const [kid, beast] = comic.pages[0].objects;
    // The kid takes the panel cap; the block-world box keeps its page-scaled
    // size, so the dragon stands taller than the kid in a short panel too.
    expect(beast.h).toBe(BLOCKWORLD_PLACE.h);
    expect(figureHeight(beast, 'blockworld')).toBeGreaterThan(figureHeight(kid, 'blocky'));
  });

  it('leaves the block-world box exactly at its page-scaled size, even in a short panel', () => {
    for (const shape of ['tall', 'wide', 'square']) {
      const { object } = addOne(shape, blockworldPresets()[0]);
      expect(object.h).toBe(Math.round((BLOCKWORLD_PLACE.h * PAGE_SIZES[shape].height) / TALL.height));
      expect(object.w).toBe(Math.round((BLOCKWORLD_PLACE.w * PAGE_SIZES[shape].height) / TALL.height));
    }
  });
});
