/**
 * A plain page converts exactly as main did (review fix 5).
 *
 * The review found the new "floor the shorter side" rule reaching an ordinary
 * full-comic Change and moving thin objects: a 1000 x 1.16 drawing came back
 * 948.3 x 1.1 where main gave 1000 x 1.2. roundBox now keeps main's rule unless
 * a box has to stay inside a cell, so this file proves the whole pipeline, not
 * just the one function: the same page is converted twice, once with main's
 * roundBox swapped back in and once with the real one, and the two plans must
 * agree.
 *
 * No module from src/packages/shapes is imported at the top of this file: a
 * static import would put the real module in the registry before vi.doMock can
 * replace it, and the comparison would be the code against itself.
 */
import { describe, expect, it, vi } from 'vitest';
import { createComic, createObject, createPage } from '../../src/format/comic.js';
import { PAGE_SIZES } from '../../src/format/shapes.js';
import { panelsForLayout, reservesStoryText } from '../../src/packages/panels/layouts.js';

/**
 * main's roundBox, copied from origin/main (src/packages/shapes/bounds.js):
 * one decimal, never below 0.1, and a rounding that would distort the shape by
 * more than 1% takes the height from the rounded width.
 * @param {{ x?: number, y?: number, w: number, h: number }} box
 * @returns {{ x: number, y: number, w: number, h: number }}
 */
function mainRoundBox(box) {
  const MIN = 0.1;
  const round1 = (v) => Math.round(v * 10) / 10;
  const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);
  const x = round1(num(box.x));
  const y = round1(num(box.y));
  const w = Math.max(MIN, round1(num(box.w)));
  let h = Math.max(MIN, round1(num(box.h)));
  const rawW = Math.abs(num(box.w));
  const rawH = Math.abs(num(box.h));
  if (rawW > 0 && rawH > 0 && h > 0) {
    const before = rawW / rawH;
    if (Math.abs(w / h / before - 1) > 0.01) {
      h = round1((w * rawH) / rawW);
      if (!(h >= MIN)) h = MIN;
    }
  }
  return { x, y, w, h };
}

/**
 * A plain page: the panels of its own layout, so the Change takes the template
 * path and not the hand-arranged one that re-flows panels into cells.
 *
 * A Square page becoming Tall, where the change barely scales the page (x0.993
 * on a plain object), so the review's numbers come through the whole pipeline:
 * the 1000 x 1.16 drawing is rounded at 993.2 x 1.15, which main made
 * 993.2 x 1.2 and the cell rule made 948.3 x 1.1.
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
  const sizes = [[1000, 1.16], [200, 1.05], [1000, 0.54], [0.54, 1000], [1000, 1.5], [3, 1000]];
  page.objects = sizes.map(([w, h], i) => createObject('drawing', {
    id: `d${i}`, panelId: 't0', x: 300, y: 60, w, h,
  }));
  comic.pages = [page];
  return comic;
}

/**
 * The plan of `plainComic` converted to Tall, as the code on disk makes it.
 * @returns {Promise<object>}
 */
async function planAsNow() {
  vi.resetModules();
  const { planConversion } = await import('../../src/packages/shapes/convert.js');
  return planConversion(plainComic(), 'tall');
}

/**
 * The same plan with main's roundBox swapped back in for the real one. The mock
 * is registered last, on purpose: a mock registered earlier would still be in
 * place for the run above, and the comparison would be the code against itself.
 * @returns {Promise<object>}
 */
async function planWithMainRounding() {
  vi.resetModules();
  vi.doMock('../../src/packages/shapes/bounds.js', async (importOriginal) => ({
    ...(await importOriginal()), roundBox: mainRoundBox,
  }));
  const { planConversion } = await import('../../src/packages/shapes/convert.js');
  return planConversion(plainComic(), 'tall');
}

describe('a plain page converts exactly as main did', () => {
  it('keeps the plan of a template page holding thin objects', async () => {
    const withNow = await planAsNow();
    // A sanity check on the fixture: the thin objects really are in the plan.
    expect(withNow.pages[0].objects.map((o) => o.id))
      .toEqual(['d0', 'd1', 'd2', 'd3', 'd4', 'd5']);
    const withMain = await planWithMainRounding();
    // A page id is made fresh for every comic, so only what the Change decides
    // is compared: the frames and the object patches.
    const decided = (plan) => ({ panels: plan.pages[0].panels, objects: plan.pages[0].objects });
    expect(decided(withNow), 'the ordinary Change moved').toEqual(decided(withMain));
  });
});
