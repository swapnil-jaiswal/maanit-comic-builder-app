/**
 * One block-world character added to a Wide page and to a Square page: it sits
 * inside the page with its feet on the floor of the box the page gives it, at
 * the same size relative to the page height as on Tall.
 *
 * This is the one combined behaviour the page-shapes rebase has to keep: the
 * block-world placed size (BLOCKWORLD_PLACE, feet on that box's floor) is now
 * measured against the comic's live page size, not the Tall page it was first
 * written against. Adding the same figure to a 1760 x 990 page must not make it
 * 978 of the 990 rows tall, and adding it to a 1240 x 1240 page must not make
 * it taller than the page.
 */
import { describe, it, expect } from 'vitest';
import { PAGE_SIZES } from '../../src/format/shapes.js';
import {
  blockworldBox, BLOCKWORLD_INK_HEIGHT, BLOCKWORLD_INK_BOTTOM, BLOCKWORLD_STYLE,
} from '../../src/packages/characters/blockworld.js';
import { placeCharacterOnPage } from '../../src/packages/characters/parts.js';

/** The pack's shared frame, in its own SVG units. */
const FRAME_H = 900;
/** How far above the box's floor a figure's feet stand (blockworld.js). */
const FLOOR_GAP = 0.02;
const TALL = PAGE_SIZES.tall;

/** Is the box wholly on the page? */
const inside = (box, size) => box.x >= 0 && box.y >= 0
  && box.x + box.w <= size.width && box.y + box.h <= size.height;

/** The figure's ink height in page units: 542 of the frame's 900 rows. */
const figureHeight = (box) => (BLOCKWORLD_INK_HEIGHT / FRAME_H) * box.h;

describe('a block-world character added to a Wide or Square page', () => {
  const tall = placeCharacterOnPage(BLOCKWORLD_STYLE, TALL);

  for (const shape of ['wide', 'square']) {
    const page = PAGE_SIZES[shape];
    const box = placeCharacterOnPage(BLOCKWORLD_STYLE, page);

    it(`is placed wholly inside the ${shape} page`, () => {
      expect(inside(box, page)).toBe(true);
      expect(box.h).toBeLessThan(page.height);
      expect(box.w).toBeLessThan(page.width);
    });

    it(`keeps the block-world 1 : 3 box on the ${shape} page`, () => {
      expect(box.h / box.w).toBeCloseTo(3, 1);
    });

    it(`stands with its feet on the floor of its box on the ${shape} page`, () => {
      const frame = blockworldBox(box.w, box.h);
      const s = frame.h / FRAME_H;
      // The feet are the frame's ink bottom, FLOOR_GAP above the box's floor
      // (the frame's own empty rows below the feet are clipped at that floor).
      const feet = box.y + frame.y + BLOCKWORLD_INK_BOTTOM * s;
      expect(feet).toBeCloseTo(box.y + box.h * (1 - FLOOR_GAP), 0);
      // And the whole figure — head to feet — is inside the box.
      expect(frame.y).toBeGreaterThanOrEqual(-0.001);
      expect(feet).toBeLessThanOrEqual(box.y + box.h + 0.001);
    });

    it(`is the same size relative to the page height as on Tall, on the ${shape} page`, () => {
      const share = figureHeight(box) / page.height;
      const tallShare = figureHeight(tall) / TALL.height;
      expect(share).toBeCloseTo(tallShare, 3);
    });
  }

  it('leaves the Tall page exactly as the block-world pack placed it', () => {
    expect(tall.w).toBe(326);
    expect(tall.h).toBe(978);
  });
});
