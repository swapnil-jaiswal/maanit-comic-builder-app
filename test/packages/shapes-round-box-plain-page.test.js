/**
 * A plain page converts exactly as main did (review fix 5).
 *
 * The review found the new "floor the shorter side" rule reaching an ordinary
 * full-comic Change and moving thin objects: a 1000 x 1.16 drawing came back
 * 948.3 x 1.1 where main gave 1000 x 1.2. roundBox now keeps main's rule unless
 * a box has to stay inside a cell, so this file proves the whole pipeline, not
 * just the one function: a template page holding the review's thin boxes is
 * converted and every box it comes out with is compared against the size main
 * gives.
 *
 * The sizes are PINNED literals, not recomputed. This file used to carry a copy
 * of main's roundBox and mock it into the pipeline, then compare the two plans;
 * a copy of the rule is a second implementation that can drift with the real
 * one (and did: the comment on the copy still promised "rounding can only make
 * the box smaller"). The numbers below are main's own output for these boxes,
 * written down once: a change that moves a plain page now fails here as a
 * number, which is what a child would see.
 */
import { describe, expect, it } from 'vitest';
import { createComic, createObject, createPage } from '../../src/format/comic.js';
import { PAGE_SIZES } from '../../src/format/shapes.js';
import { panelsForLayout, reservesStoryText } from '../../src/packages/panels/layouts.js';
import { planConversion } from '../../src/packages/shapes/convert.js';

/**
 * The boxes main's rule gives these objects on the Tall page of `plainComic`.
 *
 * The page is Square becoming Tall, which scales a plain object by 0.993, so
 * the review's 1000 x 1.16 comes through the whole pipeline as 993.2 x 1.2 --
 * main's size for it. The cell rule made it 948.3 x 1.1, which is what this
 * test exists to catch.
 */
const MAIN_SIZES = Object.freeze([
  // The review's six thin boxes (w x h as the child drew them) and main's size
  // for each on the Tall page. A change that moves one now fails as a number,
  // which is what a child would see.
  { id: 'd0', from: [1000, 1.16], to: [993.2, 1.2] },
  { id: 'd1', from: [200, 1.05], to: [198.6, 1] },
  { id: 'd2', from: [1000, 0.54], to: [993.2, 0.5] },
  { id: 'd3', from: [0.54, 1000], to: [0.5, 925.9] },
  { id: 'd4', from: [1000, 1.5], to: [993.2, 1.5] },
  { id: 'd5', from: [3, 1000], to: [3, 993.2] },
]);

/** Where those boxes land, in page units: they keep their place on the page. */
const MAIN_PLACE = Object.freeze({ x: 302.2, y: 258.7 });

/** The frame of a plain page's one panel on the Tall page, main's too. */
const MAIN_PANEL = Object.freeze({ x: 40, y: 40, w: 1160, h: 1224 });

/**
 * A plain page: the panels of its own layout, so the Change takes the template
 * path and not the hand-arranged one that re-flows panels into cells.
 * @returns {object}
 */
function plainComic() {
  const comic = createComic('Thin', 'square');
  const page = createPage('story', '1');
  // No title bar: convert.js reads page.titleBar, and a panel set made with one
  // would no longer match the page's own layout and would be re-flowed.
  const template = panelsForLayout('1', PAGE_SIZES.square, {
    titleBar: false, storyText: reservesStoryText('1'),
  });
  page.panels = template.map((frame, i) => ({ id: `t${i}`, ...frame }));
  page.objects = MAIN_SIZES.map(({ id, from: [w, h] }) => createObject('drawing', {
    id, panelId: 't0', x: 300, y: 60, w, h,
  }));
  comic.pages = [page];
  return comic;
}

describe('a plain page converts exactly as main did', () => {
  it('keeps the plan of a template page holding thin objects', () => {
    const plan = planConversion(plainComic(), 'tall');
    // A sanity check on the fixture: the thin objects really are in the plan.
    expect(plan.pages[0].objects.map((o) => o.id)).toEqual(MAIN_SIZES.map((o) => o.id));
    for (const { id, to: [w, h] } of MAIN_SIZES) {
      const patch = plan.pages[0].objects.find((o) => o.id === id).patch;
      expect(patch, `${id} is main's box`).toEqual({ ...MAIN_PLACE, w, h });
    }
    expect(plan.pages[0].panels[0]).toEqual({ id: 't0', ...MAIN_PANEL });
  });
});
