/**
 * Change shape F1: hand-arranged panels are re-flowed into a grid that suits
 * the new shape (hermes/convert/PLAN.md, decisions D1 and D2).
 *
 * reflow.js is pure: readingOrder, chooseGrid and reflowPanels. convert.js
 * uses reflowPanels for a page whose saved panels are not a template; a
 * template page and a page with implicit frames behave exactly as before.
 */
import { describe, it, expect } from 'vitest';
import { createComic, createObject, createPage, validateComic } from '../../src/format/comic.js';
import { PAGE_SIZES, SHAPES } from '../../src/format/shapes.js';
import { contentArea, metricsFor, panelsForLayout, reservesStoryText } from '../../src/packages/panels/layouts.js';
import { roundBox } from '../../src/packages/shapes/bounds.js';
import { planConversion } from '../../src/packages/shapes/convert.js';
import { chooseGrid, readingOrder, reflowPanels } from '../../src/packages/shapes/reflow.js';

const EPS = 0.2;

/** @returns {{ x: number, y: number, w: number, h: number }} the content area of a shape */
function area(shape, { titleBar = false, storyText = true } = {}) {
  return contentArea(PAGE_SIZES[shape], { titleBar, storyText });
}

function gutter(shape) {
  return metricsFor(PAGE_SIZES[shape]).gutter;
}

/** A one-page comic of `shape` whose page has these saved panels and objects. */
function comicWith(shape, panels, objects = [], layout = '1') {
  const comic = createComic('Reflow', shape);
  const page = createPage('story', layout);
  page.panels = panels;
  page.objects = objects;
  comic.pages = [page];
  return comic;
}

/** Apply a plan to a clone, the way changeShapeCommand does. */
function applyPlan(comic, plan) {
  const out = JSON.parse(JSON.stringify(comic));
  out.page = { ...plan.pageSize };
  for (const pagePlan of plan.pages) {
    const page = out.pages.find((p) => p.id === pagePlan.pageId);
    page.layout = pagePlan.layout;
    page.panels = JSON.parse(JSON.stringify(pagePlan.panels));
    for (const { id, patch } of pagePlan.objects) {
      Object.assign(page.objects.find((o) => o.id === id), JSON.parse(JSON.stringify(patch)));
    }
  }
  return out;
}

function inside(frame, box) {
  expect(frame.x).toBeGreaterThanOrEqual(box.x - EPS);
  expect(frame.y).toBeGreaterThanOrEqual(box.y - EPS);
  expect(frame.x + frame.w).toBeLessThanOrEqual(box.x + box.w + EPS);
  expect(frame.y + frame.h).toBeLessThanOrEqual(box.y + box.h + EPS);
}

function overlaps(a, b) {
  return a.x < b.x + b.w - EPS && b.x < a.x + a.w - EPS && a.y < b.y + b.h - EPS && b.y < a.y + a.h - EPS;
}

/** n stacked full-width panels on a Tall page, top to bottom. */
function stackedTall(n) {
  const a = area('tall');
  const g = gutter('tall');
  const h = (a.h - g * (n - 1)) / n - 20; // a little short, so it is NOT the template
  return Array.from({ length: n }, (_, i) => ({ id: `p${i + 1}`, x: a.x, y: a.y + i * (h + g), w: a.w, h }));
}

describe('readingOrder', () => {
  it('reads row by row: tops first, then left to right inside a row', () => {
    const panels = [
      { id: 'c', x: 600, y: 600, w: 400, h: 300 },
      { id: 'a', x: 40, y: 40, w: 400, h: 300 },
      { id: 'd', x: 40, y: 600, w: 400, h: 300 },
      { id: 'b', x: 600, y: 50, w: 400, h: 300 }, // 10 lower than a: still the same row
    ];
    expect(readingOrder(panels)).toEqual([1, 3, 2, 0]);
  });

  it('reads a tall right-hand panel that starts level with the first one second', () => {
    const panels = [
      { id: 'p_a', x: 100, y: 200, w: 600, h: 300 },
      { id: 'p_b', x: 100, y: 600, w: 600, h: 800 },
      { id: 'p_c', x: 800, y: 200, w: 300, h: 1200 },
    ];
    expect(readingOrder(panels)).toEqual([0, 2, 1]);
  });

  it('keeps a plain stack in order', () => {
    expect(readingOrder(stackedTall(4))).toEqual([0, 1, 2, 3]);
  });

  it('reads two panels level with each other left to right, even when the right one starts higher', () => {
    // A child drags the right panel up ten units: still one row, still read L then R.
    const panels = [
      { x: 0, y: 200, w: 400, h: 300 },
      { x: 500, y: 190, w: 400, h: 300 },
    ];
    expect(readingOrder(panels)).toEqual([0, 1]);
  });

  it('reads a hand-made 2x2 left to right when the bottom-right panel sits 6 units higher', () => {
    const panels = [
      { x: 0, y: 0, w: 400, h: 300 },
      { x: 500, y: 0, w: 400, h: 300 },
      { x: 0, y: 400, w: 400, h: 300 },
      { x: 500, y: 394, w: 400, h: 300 },
    ];
    expect(readingOrder(panels)).toEqual([0, 1, 2, 3]);
  });

  it('does not let a thin leftover panel shrink the tolerance of a normal row', () => {
    // The strip at the bottom is 40 high. Its height must not decide that a
    // 30-unit gap in the row above is a new row, or the row is read top-first
    // instead of left-first.
    const panels = [
      { x: 0, y: 30, w: 400, h: 300 },
      { x: 500, y: 0, w: 400, h: 300 },
      { x: 0, y: 900, w: 60, h: 40 },
    ];
    expect(readingOrder(panels)).toEqual([0, 1, 2]);
  });
});

describe('chooseGrid', () => {
  it('picks the grid whose cells look like the page, by count', () => {
    expect(chooseGrid(1, area('tall'), gutter('tall'))).toEqual({ cols: 1, rows: 1 });
    expect(chooseGrid(4, area('wide'), gutter('wide'))).toEqual({ cols: 2, rows: 2 });
    expect(chooseGrid(3, area('tall'), gutter('tall'))).toEqual({ cols: 2, rows: 2 });
    expect(chooseGrid(2, area('tall'), gutter('tall'))).toEqual({ cols: 1, rows: 2 });
    expect(chooseGrid(2, area('wide'), gutter('wide'))).toEqual({ cols: 2, rows: 1 });
    expect(chooseGrid(7, area('tall'), gutter('tall'))).toEqual({ cols: 3, rows: 3 });
    expect(chooseGrid(12, area('wide'), gutter('wide'))).toEqual({ cols: 4, rows: 3 });
  });

  it('always has room for every panel and no empty row', () => {
    for (const shape of SHAPES) {
      for (let n = 1; n <= 12; n++) {
        const { cols, rows } = chooseGrid(n, area(shape), gutter(shape));
        expect(cols * rows).toBeGreaterThanOrEqual(n);
        expect(cols * (rows - 1)).toBeLessThan(n);
      }
    }
  });
});

describe('reflowPanels', () => {
  it('keeps ids in the order it was given and fills the area with a grid, for 1..12 panels', () => {
    for (const shape of SHAPES) {
      for (const titleBar of [false, true]) {
        const box = area(shape, { titleBar });
        const g = gutter(shape);
        for (let n = 1; n <= 12; n++) {
          const input = Array.from({ length: n }, (_, i) => ({ id: `q${i}`, x: 10 * i, y: 50 * i, w: 40, h: 30 }));
          const out = reflowPanels(input, box, g);
          expect(out.map((f) => f.id)).toEqual(input.map((p) => p.id));
          for (const frame of out) {
            inside(frame, box);
            expect(frame.w).toBeGreaterThanOrEqual(0.1);
            expect(frame.h).toBeGreaterThanOrEqual(0.1);
            expect(frame).toEqual({ id: frame.id, ...roundBox(frame) });
          }
          for (let i = 0; i < n; i++) {
            for (let j = i + 1; j < n; j++) {
              expect(overlaps(out[i], out[j]), `${shape} n=${n}: ${i} and ${j} overlap`).toBe(false);
              const sameRow = Math.abs(out[i].y - out[j].y) < EPS;
              if (sameRow) {
                const [left, right] = out[i].x < out[j].x ? [out[i], out[j]] : [out[j], out[i]];
                expect(right.x - (left.x + left.w)).toBeGreaterThanOrEqual(g - EPS);
              }
            }
          }
        }
      }
    }
  });

  it('gives one panel the whole area', () => {
    const box = area('square');
    const [frame] = reflowPanels([{ id: 'solo', x: 300, y: 300, w: 200, h: 100 }], box, gutter('square'));
    expect(frame).toEqual({ id: 'solo', ...roundBox(box) });
  });

  it('gives a panel without a string id the id null', () => {
    const [frame] = reflowPanels([{ x: 0, y: 0, w: 10, h: 10 }], area('tall'), gutter('tall'));
    expect(frame.id).toBeNull();
  });

  it('lets a shorter last row share the full width', () => {
    const box = area('tall');
    const out = reflowPanels(stackedTall(3), box, gutter('tall'));
    // 2 + 1: the third panel (third in reading order) is the whole width.
    expect(out[0].y).toBeCloseTo(out[1].y, 1);
    expect(out[2].y).toBeGreaterThan(out[0].y + out[0].h);
    expect(out[2].w).toBeCloseTo(box.w, 0);
  });

  it('makes panels of very different sizes equal cells in a full row', () => {
    const panels = [
      { id: 'big', x: 40, y: 40, w: 1100, h: 900 },
      { id: 'tiny', x: 40, y: 960, w: 100, h: 60 },
      { id: 'mid', x: 200, y: 960, w: 500, h: 250 },
      { id: 'thin', x: 800, y: 960, w: 40, h: 250 },
    ];
    const out = reflowPanels(panels, area('wide'), gutter('wide'));
    expect(out[0].w).toBeCloseTo(out[1].w, 0);
    expect(out[2].w).toBeCloseTo(out[3].w, 0);
    expect(out[0].h).toBeCloseTo(out[2].h, 0);
  });
});

describe('planConversion with hand-arranged panels', () => {
  it('turns 4 stacked Tall panels into 2x2 on Wide, in reading order, keeping ids', () => {
    const comic = comicWith('tall', stackedTall(4));
    const plan = planConversion(comic, 'wide');
    const [p1, p2, p3, p4] = plan.pages[0].panels;
    expect(plan.pages[0].panels.map((p) => p.id)).toEqual(['p1', 'p2', 'p3', 'p4']);
    expect(plan.pages[0].layout).toBe('1');
    expect(p1.y).toBeCloseTo(p2.y, 1);
    expect(p3.y).toBeCloseTo(p4.y, 1);
    expect(p3.y).toBeGreaterThan(p1.y + p1.h);
    expect(p1.x).toBeCloseTo(p3.x, 1);
    expect(p2.x).toBeCloseTo(p4.x, 1);
    expect(p2.x).toBeGreaterThan(p1.x + p1.w);
    for (const frame of plan.pages[0].panels) inside(frame, area('wide'));
  });

  it('turns 3 side-by-side Wide panels into a grid on Tall, not one squeezed row', () => {
    const a = area('wide');
    const g = gutter('wide');
    const w = (a.w - 2 * g) / 3 - 30;
    const panels = [0, 1, 2].map((i) => ({ id: `p${i + 1}`, x: a.x + i * (w + g), y: a.y, w, h: a.h - 40 }));
    const plan = planConversion(comicWith('wide', panels), 'tall');
    const [p1, p2, p3] = plan.pages[0].panels;
    expect(new Set(plan.pages[0].panels.map((p) => p.y)).size).toBeGreaterThan(1);
    expect(p1.y).toBeCloseTo(p2.y, 1);
    expect(p2.x).toBeGreaterThan(p1.x);
    expect(p3.y).toBeGreaterThan(p1.y + p1.h);
    for (const frame of plan.pages[0].panels) inside(frame, area('tall'));
  });

  it('moves each object with its panel and scales it, font included, by the same factor', () => {
    const panels = stackedTall(4);
    const old = panels[3];
    const caption = createObject('caption', {
      x: old.x + 100, y: old.y + 20, w: 300, h: 120, panelId: 'p4', text: 'Hi', fontSize: 40,
    });
    // No panelId: belongs to p2 because it sits inside it (frameOf).
    const loose = createObject('caption', { x: panels[1].x + 50, y: panels[1].y + 30, w: 200, h: 100, text: 'Yo' });
    loose.panelId = null;
    const comic = comicWith('tall', panels, [caption, loose]);
    const plan = planConversion(comic, 'wide');
    const frames = plan.pages[0].panels;
    const p4 = frames[3];
    const patch = plan.pages[0].objects.find((o) => o.id === caption.id).patch;
    // A re-flowed panel scales its objects by the area ratio of the panel into
    // the cell, cut down only until the object's turned box fits (fit.js) —
    // not by the letterbox min(cell w / panel w, cell h / panel h) any more.
    const s = Math.min(
      Math.sqrt((p4.w * p4.h) / (old.w * old.h)),
      p4.w / 300,
      p4.h / 120,
    );
    expect(s).toBeGreaterThan(Math.min(p4.w / old.w, p4.h / old.h));
    expect(patch.w).toBeCloseTo(300 * s, 0);
    expect(patch.h).toBeCloseTo(120 * s, 0);
    expect(patch.fontSize).toBeCloseTo(Math.max(8, 40 * s), 0);
    const cx = patch.x + patch.w / 2;
    const cy = patch.y + patch.h / 2;
    expect(cx).toBeGreaterThanOrEqual(p4.x);
    expect(cx).toBeLessThanOrEqual(p4.x + p4.w);
    expect(cy).toBeGreaterThanOrEqual(p4.y);
    expect(cy).toBeLessThanOrEqual(p4.y + p4.h);
    const loosePatch = plan.pages[0].objects.find((o) => o.id === loose.id).patch;
    const p2 = frames[1];
    expect(loosePatch.x + loosePatch.w / 2).toBeGreaterThanOrEqual(p2.x);
    expect(loosePatch.x + loosePatch.w / 2).toBeLessThanOrEqual(p2.x + p2.w);
    expect(validateComic(applyPlan(comic, plan)).errors).toEqual([]);
  });

  it('keeps a turned object turned and on its panel', () => {
    const panels = stackedTall(2);
    const turned = createObject('caption', {
      x: panels[0].x + 300, y: panels[0].y + 40, w: 200, h: 80, rotation: 30, panelId: 'p1', text: 'Whee',
    });
    const comic = comicWith('tall', panels, [turned]);
    const plan = planConversion(comic, 'wide');
    const patch = plan.pages[0].objects.find((o) => o.id === turned.id).patch;
    expect(patch).not.toHaveProperty('rotation');
    const converted = applyPlan(comic, plan);
    expect(converted.pages[0].objects[0].rotation).toBe(30);
    expect(validateComic(converted).errors).toEqual([]);
  });

  it('leaves a template page exactly as before', () => {
    const template = panelsForLayout('4', PAGE_SIZES.tall, { storyText: reservesStoryText('4') })
      .map((r, i) => ({ id: `t${i}`, ...r }));
    const plan = planConversion(comicWith('tall', template, [], '4'), 'wide');
    const expected = panelsForLayout('4', PAGE_SIZES.wide, { storyText: reservesStoryText('4') })
      .map((r, i) => ({ id: `t${i}`, ...roundBox(r) }));
    expect(plan.pages[0].panels).toEqual(expected);
  });

  it('keeps implicit frames implicit', () => {
    const plan = planConversion(comicWith('tall', [], [], '3'), 'wide');
    expect(plan.pages[0].panels).toEqual([]);
  });

  it('works in every direction and leaves a valid comic', () => {
    for (const from of SHAPES) {
      for (const to of SHAPES) {
        if (from === to) continue;
        const a = area(from);
        const panels = Array.from({ length: 5 }, (_, i) => ({
          id: `r${i}`, x: a.x + (i % 2) * 300, y: a.y + Math.floor(i / 2) * 150, w: 250, h: 120,
        }));
        const objects = panels.map((p) => createObject('caption', {
          x: p.x + 10, y: p.y + 10, w: 100, h: 50, panelId: p.id, text: 'x', fontSize: 30,
        }));
        const comic = comicWith(from, panels, objects);
        const plan = planConversion(comic, to);
        expect(plan.pages[0].panels.map((p) => p.id)).toEqual(panels.map((p) => p.id));
        for (const frame of plan.pages[0].panels) inside(frame, area(to));
        expect(validateComic(applyPlan(comic, plan)).errors).toEqual([]);
      }
    }
  });

  it('keeps the story-text reserve free on a page that has one, and uses it on a splash page', () => {
    const storyTop = contentArea(PAGE_SIZES.wide, { storyText: true });
    const plan = planConversion(comicWith('tall', stackedTall(3)), 'wide');
    for (const frame of plan.pages[0].panels) {
      expect(frame.y + frame.h).toBeLessThanOrEqual(storyTop.y + storyTop.h + EPS);
    }
    const splash = planConversion(comicWith('tall', stackedTall(3), [], 'splash'), 'wide');
    const full = contentArea(PAGE_SIZES.wide, { storyText: false });
    const bottom = Math.max(...splash.pages[0].panels.map((f) => f.y + f.h));
    expect(bottom).toBeCloseTo(full.y + full.h, 0);
  });
});
