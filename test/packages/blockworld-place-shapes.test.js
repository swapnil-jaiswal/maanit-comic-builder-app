// @vitest-environment jsdom
/**
 * One block-world character added to a Tall, a Wide and a Square page, through
 * the path the library's button really takes (addCharacterToPage, then
 * placeOnPage): the figure stands in a panel — inside that panel across, its
 * feet on the panel's floor — instead of floating around the middle of the
 * page, where on a Wide page the feet land anywhere and a bottom-row figure
 * hangs across the panel's bottom border.
 *
 * The figure keeps the same share of the page height as on Tall, and a blocky
 * kid changed to block-world on a Wide page is resized for that page rather
 * than for the Tall page the block-world box was first measured against (which
 * made a kid at y = 100 end at y = -278, above the top of the page).
 *
 * These tests pin the functions the app actually calls: the review found the
 * older version of this file tested placeCharacterOnPage's x/y, which the add
 * path throws away.
 */
import { describe, it, expect, vi } from 'vitest';
import { Editor } from '../../src/core/editor.js';
import { createComic } from '../../src/format/comic.js';
import { PAGE_SIZES } from '../../src/format/shapes.js';
import { effectivePanels } from '../../src/packages/panels/effective.js';
import {
  blockworldPresets, BLOCKWORLD_PLACE, BLOCKWORLD_STYLE,
} from '../../src/packages/characters/blockworld.js';
import { starterCharacters, resizedAcrossStyles } from '../../src/packages/characters/parts.js';
import { addCharacterToPage, changeCharacter } from '../../src/packages/characters/index.js';

// The builder is a DOM dialog; the style change under test is what the builder
// returns, so the dialog is replaced by the character it would have returned.
const builderAnswer = vi.hoisted(() => ({ character: null }));
vi.mock('../../src/packages/characters/builder.js', () => ({
  openBuilder: async () => builderAnswer.character,
  characterArtUrl: async () => null,
  forgetCharacterArt: () => {},
}));

const TALL = PAGE_SIZES.tall;
/** How far above its box's floor a block-world figure's feet stand (blockworld.js). */
const FLOOR_GAP = 0.02;
const FRAME_H = 900;
const INK_HEIGHT = 542;

/** The page units between the top of the figure's box and its feet. */
const feetOf = (object) => object.y + object.h * (1 - FLOOR_GAP);

/** The figure's ink, in page units: 542 of the frame's 900 rows. */
const figureHeight = (object) => (INK_HEIGHT / FRAME_H) * object.h;

/** The comic's page, its frames and the first object the add path put on it. */
function addOne(shape, layout = '1') {
  const comic = createComic('Test', shape);
  const editor = new Editor({ comic });
  comic.pages[0].layout = layout;
  const character = blockworldPresets()[0];
  addCharacterToPage(editor, character);
  const page = comic.pages[0];
  return { comic, editor, page, character, object: page.objects[0], frames: effectivePanels(comic, page) };
}

describe('a block-world character added through the library', () => {
  for (const shape of ['tall', 'wide', 'square']) {
    const size = PAGE_SIZES[shape];

    it(`stands with its feet on a panel's floor on the ${shape} page`, () => {
      const { object, frames, page } = addOne(shape);
      const feet = feetOf(object);
      // A panel whose floor is where the feet are …
      const panel = frames.find((f) => Math.abs(f.y + f.h - feet) <= 1);
      expect(panel, `feet at ${feet.toFixed(1)}, panel floors at ${frames.map((f) => f.y + f.h).join(', ')}`)
        .toBeTruthy();
      // … and the figure is inside that panel across, not across the page.
      expect(object.x).toBeGreaterThanOrEqual(panel.x - 1);
      expect(object.x + object.w).toBeLessThanOrEqual(panel.x + panel.w + 1);
      expect(object.y).toBeGreaterThanOrEqual(0);
      expect(feet).toBeLessThanOrEqual(size.height + 1);
      expect(page.objects).toHaveLength(1);
    });

    it(`is the same size relative to the page height as on Tall, on the ${shape} page`, () => {
      const { object } = addOne(shape);
      expect(object.h).toBe(Math.round((BLOCKWORLD_PLACE.h * size.height) / TALL.height));
      const tallShare = (INK_HEIGHT / FRAME_H) * BLOCKWORLD_PLACE.h / TALL.height;
      expect(figureHeight(object) / size.height).toBeCloseTo(tallShare, 3);
    });

    it(`stands on the floor of a bottom-row panel on the ${shape} page`, () => {
      // Layout "4" is two rows of two: the figure used to be centred on the
      // page, which hangs it across the bottom row's border.
      const { object, frames } = addOne(shape, '4');
      expect(frames.length).toBe(4);
      const feet = feetOf(object);
      const panel = frames.find((f) => Math.abs(f.y + f.h - feet) <= 1);
      expect(panel, `feet at ${feet.toFixed(1)}, panel floors at ${frames.map((f) => f.y + f.h).join(', ')}`)
        .toBeTruthy();
      expect(object.x).toBeGreaterThanOrEqual(panel.x - 1);
      expect(object.x + object.w).toBeLessThanOrEqual(panel.x + panel.w + 1);
    });
  }

  it('stays inside the page on every shape', () => {
    for (const shape of ['tall', 'wide', 'square']) {
      const { object } = addOne(shape);
      const size = PAGE_SIZES[shape];
      expect(object.x).toBeGreaterThanOrEqual(0);
      expect(object.x + object.w).toBeLessThanOrEqual(size.width);
      expect(object.y).toBeGreaterThanOrEqual(0);
      expect(object.y + object.h).toBeLessThanOrEqual(size.height);
    }
  });
});

describe('a blocky kid changed to block-world on a Wide page', () => {
  const WIDE = PAGE_SIZES.wide;

  /** Add the blocky starter "JJ" to a page of this shape, then change its style. */
  async function changeToBlockworld(shape, atY = null) {
    const comic = createComic('Test', shape);
    const editor = new Editor({ comic });
    addCharacterToPage(editor, starterCharacters()[0]);
    // A kid standing somewhere else on the page (a move, in the model).
    if (atY !== null) comic.pages[0].objects[0].y = atY;
    const before = { ...comic.pages[0].objects[0] };
    builderAnswer.character = { ...comic.characters[0], style: BLOCKWORLD_STYLE };
    await changeCharacter(editor, comic.characters[0].id);
    return { comic, before, after: comic.pages[0].objects[0] };
  }

  it('is resized for the Wide page, not for the Tall page', async () => {
    const { after, before } = await changeToBlockworld('wide');
    const scaled = {
      w: Math.round((BLOCKWORLD_PLACE.w * WIDE.height) / TALL.height),
      h: Math.round((BLOCKWORLD_PLACE.h * WIDE.height) / TALL.height),
    };
    expect(after.w).toBe(scaled.w);
    expect(after.h).toBe(scaled.h);
    // The feet stay where they were: the bottom of the box does not move.
    expect(after.y + after.h).toBe(before.y + before.h);
    expect(after.y).toBeGreaterThanOrEqual(0);
  });

  it('never leaves the page at the top on a Tall page', async () => {
    // On Tall the block-world box is the full 978 high, so a kid high on the
    // page would end above it (100 + 600 - 978 = -278 without the clamp).
    const { after } = await changeToBlockworld('tall', 100);
    expect(after.y).toBe(0);
  });

  it('keeps the feet in place when there is room for the taller box', () => {
    const object = { x: 100, y: 1000, w: 300, h: 600 };
    const patch = resizedAcrossStyles(object, 'blocky', BLOCKWORLD_STYLE, TALL);
    expect(patch).toEqual({
      w: BLOCKWORLD_PLACE.w,
      h: BLOCKWORLD_PLACE.h,
      x: Math.round(100 + (300 - BLOCKWORLD_PLACE.w) / 2),
      y: 1000 + 600 - BLOCKWORLD_PLACE.h,
    });
  });
});
