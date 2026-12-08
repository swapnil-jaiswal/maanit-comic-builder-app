/**
 * Change shape follow-up: "balanced and readable" objects on a re-flowed page
 * (hermes/convert/piece-fit.txt, design background hermes/convert/PLAN.md).
 *
 * Patch 1 of the change-shape work re-flows a hand-arranged page into a grid of
 * equal cells but still contain-fits every object from its old panel into its
 * new cell, i.e. scales it by min(cellW / panelW, cellH / panelH). A tall
 * narrow panel that becomes a short wide cell shrinks its contents by the
 * short side alone; a starburst's words became unreadable in
 * hermes/convert/shot-reflow.png.
 *
 * fit.js replaces that for objects of a re-flowed panel only:
 *  - scale by the area ratio sqrt((cellW * cellH) / (panelW * panelH)),
 *    reduced only when the object's turned box (tail included) would not fit
 *    inside the cell; uniform, never stretched;
 *  - the box centre keeps its fractional place inside the panel;
 *  - a font that was 18 or more before is never left below 18; a font that was
 *    smaller keeps the old rule; null (shrink to fit) stays null.
 *
 * Template conversions and page-wide objects are untouched: the last describe
 * holds the plans of two template comics, captured before the change.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  createComic, createObject, createPage, migrateComic, validateComic,
} from '../../src/format/comic.js';
import { PAGE_SIZES, SHAPES, shapeOf } from '../../src/format/shapes.js';
import { blockworldPresets } from '../../src/packages/characters/blockworld.js';
import { contentArea } from '../../src/packages/panels/layouts.js';
import { rotatedBounds } from '../../src/packages/shapes/bounds.js';
import { planConversion } from '../../src/packages/shapes/convert.js';
import { READABLE_FONT_SIZE, reflowFit } from '../../src/packages/shapes/fit.js';
import before from './shapes-plan-before.json';

const here = dirname(fileURLToPath(import.meta.url));
const fixtures = join(here, '..', 'fixtures');
const EPS = 0.25;

/** @returns {{ x: number, y: number, w: number, h: number }} the content area of a shape */
function area(shape) {
  return contentArea(PAGE_SIZES[shape], { storyText: true });
}

/**
 * The shot's page: four panels a child arranged by hand, as fractions of the
 * content area — one wide top-left, one tall narrow top-right, one tall narrow
 * bottom-left and one big bottom-right. The same fractions work on every
 * shape, so each direction can be tested from its own page.
 * @param {'tall'|'wide'|'square'} shape
 */
function handPanels(shape) {
  const a = area(shape);
  const at = (fx, fy, fw, fh, id) => ({
    id, x: a.x + fx * a.w, y: a.y + fy * a.h, w: fw * a.w, h: fh * a.h,
  });
  return [
    at(0, 0, 0.64, 0.40, 'p_a'),
    at(0.66, 0, 0.34, 0.40, 'p_b'),
    at(0, 0.44, 0.34, 0.56, 'p_c'),
    at(0.36, 0.44, 0.64, 0.56, 'p_d'),
  ];
}

/** A copy of a plan applied to a clone, the way changeShapeCommand does. */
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

/** @returns the plan's patch (x, y, w, h, ...) for one object */
function patchOf(plan, objectId) {
  const entry = plan.pages[0].objects.find((o) => o.id === objectId);
  expect(entry, `no patch for ${objectId}`).toBeTruthy();
  return entry.patch;
}

/** @returns the new cell the plan gave the panel with this id */
function cellOf(plan, panelId) {
  return plan.pages[0].panels.find((frame) => frame.id === panelId);
}

/**
 * The panel an object belongs to: its own panelId, or else the cell its centre
 * sits in (the same rule convert.js uses through frameOf).
 * @param {object} page
 * @param {object} object
 */
function panelOf(page, object) {
  const own = page.panels.find((p) => p.id === object.panelId);
  if (own) return own;
  const cx = object.x + object.w / 2;
  const cy = object.y + object.h / 2;
  return page.panels.find((p) => cx >= p.x && cx <= p.x + p.w && cy >= p.y && cy <= p.y + p.h);
}

/**
 * The scale this piece promises for an object of a re-flowed panel: the area
 * ratio, reduced only until its turned box fits inside the cell.
 * @param {object} object  the object as it was before the change
 * @param {{ x: number, y: number, w: number, h: number }} panel  its old panel
 * @param {{ x: number, y: number, w: number, h: number }} cell  its new cell
 */
function expectedScale(object, panel, cell) {
  const bounds = rotatedBounds(object);
  return Math.min(
    Math.sqrt((cell.w * cell.h) / (panel.w * panel.h)),
    cell.w / bounds.w,
    cell.h / bounds.h,
  );
}

/** The scale the old rule used: the letterbox of the panel into the cell. */
function oldScale(panel, cell) {
  return Math.min(cell.w / panel.w, cell.h / panel.h);
}

function expectInsideCell(object, cell) {
  const bounds = rotatedBounds(object);
  expect(bounds.x, `${object.id} left of its cell`).toBeGreaterThanOrEqual(cell.x - EPS);
  expect(bounds.y, `${object.id} above its cell`).toBeGreaterThanOrEqual(cell.y - EPS);
  expect(bounds.x + bounds.w, `${object.id} right of its cell`)
    .toBeLessThanOrEqual(cell.x + cell.w + EPS);
  expect(bounds.y + bounds.h, `${object.id} below its cell`)
    .toBeLessThanOrEqual(cell.y + cell.h + EPS);
}

/**
 * The Tall page of the shot: a "Let's go!" bubble and a child's character in
 * the big top-left panel, a starburst (fontSize 40) and a character in the tall
 * narrow top-right panel, a loose caption and a "WOW" starburst in the big
 * bottom-right one, and a tall sticker in the narrow bottom-left one.
 * @param {'tall'|'wide'|'square'} [shape]
 */
function shotComic(shape = 'tall') {
  const comic = createComic('Treasure', shape);
  const tavi = blockworldPresets()[0];
  comic.characters.push(tavi);
  const [a, b, c, d] = handPanels(shape);
  const page = createPage('story', '1');
  page.panels = handPanels(shape);
  page.objects = [
    createObject('bubble', {
      id: 'obj_lets_go', x: a.x + 40, y: a.y + 30, w: 380, h: 130, fontSize: 34, text: "Let's go!",
      tail: { x: 40, y: 90 }, panelId: 'p_a',
    }),
    createObject('character', {
      id: 'obj_jj', characterId: tavi.id, x: a.x + 60, y: a.y + 200, w: 150, h: 450, panelId: 'p_a',
    }),
    // The words of the shot: fontSize 40 in a panel that is about 400 x 500 on
    // Tall and becomes a cell about twice as wide as it is tall on Wide.
    createObject('sfx', {
      id: 'obj_burst', x: b.x + 20, y: b.y + 60, w: 340, h: 260, fontSize: 40, text: 'A MAP!', panelId: 'p_b',
    }),
    createObject('character', {
      id: 'obj_mikey', characterId: tavi.id, x: b.x + 100, y: b.y + 20, w: 150, h: 450, panelId: 'p_b',
    }),
    createObject('sticker', {
      id: 'obj_tall_sticker', assetRef: 'blocky-basic/star', x: c.x + 20, y: c.y + 60, w: 90, h: 300,
      panelId: 'p_c',
    }),
    // No panelId: it belongs to the frame that holds it (frameOf), the big one.
    createObject('character', {
      id: 'obj_wow_reader', characterId: tavi.id, x: d.x + 40, y: d.y + 40, w: 190, h: 380,
    }),
    createObject('sfx', {
      id: 'obj_wow', x: d.x + 380, y: d.y + 60, w: 300, h: 180, fontSize: 60, text: 'WOW!', panelId: 'p_d',
    }),
  ];
  comic.pages = [page];
  return comic;
}

describe('reflowFit', () => {
  it('scales by the area ratio when the object has room in the cell', () => {
    const panel = { x: 0, y: 0, w: 300, h: 700 };
    const cell = { x: 100, y: 50, w: 830, h: 330 };
    const object = { x: 40, y: 100, w: 200, h: 120 };
    const fit = reflowFit(object, panel, cell);
    expect(fit.s).toBeCloseTo(Math.sqrt((830 * 330) / (300 * 700)), 6);
    // The old letterbox would have shrunk this object to 330 / 700 of its size.
    expect(fit.s).toBeGreaterThan(2 * Math.min(830 / 300, 330 / 700));
  });

  it('reduces the scale only until the turned box fits the cell', () => {
    const panel = { x: 0, y: 0, w: 300, h: 700 };
    const cell = { x: 0, y: 0, w: 830, h: 330 };
    const tall = { x: 100, y: 100, w: 100, h: 600 };
    // The cap keeps a small margin spare, so rounding the box to one decimal
    // cannot push it out of the cell: the scale is the fit, within a hair.
    expect(reflowFit(tall, panel, cell).s).toBeCloseTo(330 / 600, 3);
    const turned = { x: 100, y: 100, w: 200, h: 200, rotation: 30, tail: { x: 0, y: 260 } };
    const bounds = rotatedBounds(turned);
    expect(reflowFit(turned, panel, cell).s).toBeCloseTo(Math.min(
      Math.sqrt((830 * 330) / (300 * 700)), 830 / bounds.w, 330 / bounds.h,
    ), 3);
  });

  it('keeps the box centre at the same fraction of the panel', () => {
    const panel = { x: 100, y: 200, w: 400, h: 800 };
    const cell = { x: 40, y: 40, w: 600, h: 300 };
    const object = { x: 350, y: 900, w: 100, h: 100 }; // centre at (0.75, 0.9375)
    const fit = reflowFit(object, panel, cell);
    const cx = fit.ox + (object.x + 50) * fit.s;
    const cy = fit.oy + (object.y + 50) * fit.s;
    expect(cx).toBeCloseTo(40 + 0.75 * 600, 6);
    expect(cy).toBeCloseTo(40 + 0.9375 * 300, 6);
  });
});

describe('a hand-arranged page that re-flows', () => {
  it('keeps the shot readable: the starburst font stays big and its scale is the area ratio', () => {
    const comic = shotComic('tall');
    const page = comic.pages[0];
    const plan = planConversion(comic, 'wide');
    const patch = patchOf(plan, 'obj_burst');
    const cell = cellOf(plan, 'p_b');
    const panel = page.panels.find((p) => p.id === 'p_b');
    const s = expectedScale(page.objects.find((o) => o.id === 'obj_burst'), panel, cell);
    expect(patch.w).toBeCloseTo(340 * s, 0);
    expect(patch.h).toBeCloseTo(260 * s, 0);
    expect(patch.fontSize).toBeGreaterThanOrEqual(READABLE_FONT_SIZE);
    expect(patch.fontSize).toBeCloseTo(40 * s, 0);
    // Bigger than the old rule would have made it, in both box and words.
    expect(patch.w / (340 * oldScale(panel, cell))).toBeGreaterThan(1.5);
  });

  it('never leaves a box outside its cell: the shot, every direction', () => {
    for (const from of SHAPES) {
      for (const to of SHAPES) {
        if (from === to) continue;
        const comic = shotComic(from);
        const page = comic.pages[0];
        const plan = planConversion(comic, to);
        for (const object of page.objects) {
          const patch = patchOf(plan, object.id);
          const moved = { ...object, ...patch };
          const panel = panelOf(page, object);
          expect(panel, `${from}->${to}: ${object.id} belongs to no panel`).toBeTruthy();
          expectInsideCell(moved, cellOf(plan, panel.id));
        }
        // Nothing is lost: every box keeps a positive size and its own aspect.
        for (const object of page.objects) {
          const patch = patchOf(plan, object.id);
          expect(patch.w, `${from}->${to}: ${object.id}`).toBeGreaterThan(0);
          expect(patch.h).toBeGreaterThan(0);
        }
      }
    }
  });

  it('keeps more than half a big panel character where the old rule kept less, and fits the narrow one', () => {
    const comic = shotComic('tall');
    const page = comic.pages[0];
    const plan = planConversion(comic, 'wide');

    // The character alone in the narrow panel is taller than the new cell:
    // the fit cap, not the area ratio, decides its size, so it fits exactly.
    const narrowPanel = page.panels.find((p) => p.id === 'p_b');
    const narrowCell = cellOf(plan, 'p_b');
    const mikey = page.objects.find((o) => o.id === 'obj_mikey');
    const mikeyPatch = patchOf(plan, 'obj_mikey');
    expect(mikeyPatch.h).toBeCloseTo(mikey.h * Math.min(
      Math.sqrt((narrowCell.w * narrowCell.h) / (narrowPanel.w * narrowPanel.h)),
      narrowCell.w / mikey.w,
      narrowCell.h / mikey.h,
    ), 0);

    // The big panel: the child's character keeps 75% of its height where the
    // contain-fit of the panel into the cell kept 49%.
    const bigPanel = page.panels.find((p) => p.id === 'p_d');
    const bigCell = cellOf(plan, 'p_d');
    const reader = page.objects.find((o) => o.id === 'obj_wow_reader');
    const readerPatch = patchOf(plan, 'obj_wow_reader');
    expect(oldScale(bigPanel, bigCell)).toBeLessThan(0.5);
    expect(readerPatch.h / reader.h).toBeGreaterThan(0.5);
    expect(readerPatch.h / reader.h).toBeGreaterThan(oldScale(bigPanel, bigCell) * 1.3);
  });

  it('covers Wide to Tall and to Square too', () => {
    for (const [from, to] of [['wide', 'tall'], ['wide', 'square'], ['square', 'wide']]) {
      const comic = shotComic(from);
      const page = comic.pages[0];
      const plan = planConversion(comic, to);
      expect(plan.pageSize).toEqual(PAGE_SIZES[to]);
      for (const object of page.objects) {
        const patch = patchOf(plan, object.id);
        const panel = panelOf(page, object);
        const cell = cellOf(plan, panel.id);
        const s = expectedScale(object, panel, cell);
        expect(patch.w, `${from}->${to}: ${object.id}`).toBeCloseTo(object.w * s, 0);
        if (typeof object.fontSize === 'number') {
          expect(patch.fontSize, `${from}->${to}: ${object.id}`)
            .toBeGreaterThanOrEqual(Math.min(object.fontSize, READABLE_FONT_SIZE));
        }
        expectInsideCell({ ...object, ...patch }, cell);
      }
      expect(validateComic(applyPlan(comic, plan)).errors).toEqual([]);
    }
  });

  it('never stretches an object', () => {
    for (const to of ['wide', 'square']) {
      const comic = shotComic('tall');
      const page = comic.pages[0];
      const plan = planConversion(comic, to);
      for (const object of page.objects) {
        const patch = patchOf(plan, object.id);
        expect(Math.abs((patch.w / patch.h) / (object.w / object.h) - 1)).toBeLessThanOrEqual(0.02);
      }
    }
  });

  it('keeps a turned object and its tail inside the cell', () => {
    for (const to of ['wide', 'square']) {
      const comic = shotComic('tall');
      const page = comic.pages[0];
      const turned = createObject('bubble', {
        id: 'obj_turned', x: page.panels[1].x + 40, y: page.panels[1].y + 200, w: 160, h: 90,
        rotation: 30, fontSize: 22, tail: { x: 120, y: 160 }, text: 'Turn!', panelId: 'p_b',
      });
      page.objects.push(turned);
      const plan = planConversion(comic, to);
      const patch = patchOf(plan, 'obj_turned');
      expect(patch).not.toHaveProperty('rotation');
      expectInsideCell({ ...turned, ...patch }, cellOf(plan, 'p_b'));
    }
  });
});

describe('the words of a re-flowed page', () => {
  /** One hand-arranged panel `w x h` on a Tall page, with one caption in it. */
  function captionComic(w, h, fontSize) {
    const comic = createComic('Words', 'tall');
    const page = createPage('story', '1');
    page.panels = [{ id: 'p_one', x: 40, y: 40, w, h }];
    page.objects = [
      createObject('caption', {
        id: 'obj_caption', x: 40 + w / 2 - 100, y: 60, w: 200, h: 80, fontSize, text: 'Hi',
        panelId: 'p_one',
      }),
    ];
    comic.pages = [page];
    return comic;
  }

  it('clamps a font that was 18 or more to at least 18, leaving the box as computed', () => {
    // A panel a child dragged to three times the page: the area ratio shrinks
    // the words to about 12, which the floor brings back to 18.
    const comic = captionComic(3480, 3672, 40);
    const page = comic.pages[0];
    const plan = planConversion(comic, 'wide');
    const cell = cellOf(plan, 'p_one');
    const s = Math.sqrt((cell.w * cell.h) / (page.panels[0].w * page.panels[0].h));
    expect(s).toBeLessThan(0.45);
    const patch = patchOf(plan, 'obj_caption');
    expect(patch.fontSize).toBe(READABLE_FONT_SIZE);
    expect(patch.w).toBeCloseTo(200 * s, 0);
  });

  it('leaves a font that was already below 18 scaling as before', () => {
    const comic = captionComic(300, 300, 12);
    const plan = planConversion(comic, 'wide');
    const cell = cellOf(plan, 'p_one');
    const s = Math.sqrt((cell.w * cell.h) / (300 * 300));
    const patch = patchOf(plan, 'obj_caption');
    expect(patch.fontSize).toBeCloseTo(12 * s, 1);
  });

  it('keeps a null font null and scales the bubble tail by the same factor', () => {
    const comic = createComic('Tail', 'tall');
    const page = createPage('story', '1');
    page.panels = [{ id: 'p_one', x: 40, y: 40, w: 300, h: 700 }];
    page.objects = [
      createObject('bubble', {
        id: 'obj_bubble', x: 60, y: 400, w: 200, h: 120, fontSize: null, tail: { x: 30, y: 60 },
        panelId: 'p_one',
      }),
    ];
    comic.pages = [page];
    const plan = planConversion(comic, 'wide');
    const cell = cellOf(plan, 'p_one');
    const s = Math.sqrt((cell.w * cell.h) / (300 * 700));
    const patch = patchOf(plan, 'obj_bubble');
    // Nothing to change: the patch only names fields that really change, so a
    // null (shrink to fit) font stays null by being left out.
    expect(patch.fontSize).toBeUndefined();
    expect(applyPlan(comic, plan).pages[0].objects[0].fontSize).toBeNull();
    expect(patch.tail.x).toBeCloseTo(30 * s, 0);
    expect(patch.tail.y).toBeCloseTo(60 * s, 0);
  });
});

/**
 * n hand-arranged panels on `shape` (jagged, so never the template) with one
 * turned bubble in each: a tail that hangs well below the bubble, as a child
 * drags it. Every object names its own panel, so the cell it must stay inside
 * is known even when boxes overlap.
 * @param {'tall'|'wide'|'square'} shape
 * @param {number} n
 * @param {{ titleBar?: boolean, rotation?: number }} [options]
 */
function turnedComic(shape, n, { titleBar = false, rotation = 0 } = {}) {
  const a = contentArea(PAGE_SIZES[shape], { titleBar, storyText: true });
  const cols = Math.min(n, 3);
  const rows = Math.ceil(n / cols);
  const cellW = a.w / cols;
  const cellH = a.h / rows;
  const panels = [];
  const objects = [];
  for (let i = 0; i < n; i++) {
    const x = a.x + (i % cols) * cellW + 6;
    const y = a.y + Math.floor(i / cols) * cellH + 6;
    const w = cellW - 12 - (i % 2) * 20;
    const h = cellH - 12 - (i % 3) * 15;
    const id = `p${i}`;
    panels.push({ id, x, y, w, h });
    objects.push(createObject('bubble', {
      id: `obj${i}`, panelId: id, text: 'Hi', fontSize: 20,
      x: x + w * 0.1, y: y + h * 0.55, w: Math.max(60, w * 0.8), h: Math.max(40, h * 0.35),
      rotation, tail: { x: 40, y: 400 },
    }));
  }
  const comic = createComic('Cells', shape);
  const page = createPage('story', '1');
  page.titleBar = titleBar ? { text: 'Cells', color: '#000000' } : null;
  page.panels = panels;
  page.objects = objects;
  comic.pages = [page];
  return comic;
}

/**
 * Every turned outline of a re-flowed page is inside its own new cell.
 *
 * `nudgeInside` (convert.js) used to place an object that is bigger than its
 * cell as `limit + (room - span) / 2`, which is where the outline's START must
 * go, as if the start equalled the box origin. A turned object (or a bubble
 * with a tail) has an outline that starts above/left of its box, so the object
 * was thrown out of its cell: a Tall panel (40, 40, 600, 1100) with a bubble
 * (139, 1029.6, 900, 200), rotation 275 and tail (40, 400), turned to Wide,
 * put the outline's top at -662.6 instead of inside the cell.
 */
const CELL_EPS = 0.05;

function expectTurnedInside(moved, cell, label) {
  const bounds = rotatedBounds(moved);
  expect(bounds.x, `${label} left of its cell`).toBeGreaterThanOrEqual(cell.x - CELL_EPS);
  expect(bounds.y, `${label} above its cell`).toBeGreaterThanOrEqual(cell.y - CELL_EPS);
  expect(bounds.x + bounds.w, `${label} right of its cell`)
    .toBeLessThanOrEqual(cell.x + cell.w + CELL_EPS);
  expect(bounds.y + bounds.h, `${label} below its cell`)
    .toBeLessThanOrEqual(cell.y + cell.h + CELL_EPS);
}

/**
 * How far a box's width over height moved, as a fraction: 0 keeps the shape.
 * @param {{ w: number, h: number }} before
 * @param {{ w: number, h: number }} after
 * @returns {number}
 */
function aspectError(before, after) {
  return Math.abs((after.w / after.h) / (before.w / before.h) - 1);
}

describe('an object too big for its cell', () => {
  it('keeps the turned bubble of a hand-arranged page inside its cell (the review repro)', () => {
    const comic = createComic('Repro', 'tall');
    const page = createPage('story', '1');
    page.panels = [{ id: 'p_one', x: 40, y: 40, w: 600, h: 1100 }];
    const bubble = createObject('bubble', {
      id: 'obj_bubble', panelId: 'p_one', text: 'Hi', fontSize: 20,
      x: 139, y: 1029.6, w: 900, h: 200, rotation: 275, tail: { x: 40, y: 400 },
    });
    page.objects = [bubble];
    comic.pages = [page];
    const plan = planConversion(comic, 'wide');
    const patch = patchOf(plan, 'obj_bubble');
    const cell = cellOf(plan, 'p_one');
    expectTurnedInside({ ...bubble, ...patch }, cell, 'the turned bubble');
  });

  it('keeps a very thin object inside its cell (rounding cannot regrow it)', () => {
    // Two repros from the review. roundBox re-derives a very thin box's height
    // from its rounded width (it keeps the proportions), so a 3 x 1000 drawing
    // came back 0.1 wide and thousands tall, spilling out of its cell.
    const repros = [
      { type: 'drawing', panel: { w: 1100, h: 1200 }, object: { w: 3, h: 1000, rotation: -40 } },
      { type: 'sticker', panel: { w: 600, h: 837 }, object: { w: 1, h: 817, rotation: 0 } },
    ];
    for (const repro of repros) {
      const comic = createComic('Thin', 'tall');
      const page = createPage('story', '1');
      page.panels = [{ id: 'p_one', x: 40, y: 40, ...repro.panel }];
      const object = createObject(repro.type, {
        id: 'obj_thin', panelId: 'p_one', x: 300, y: 60, ...repro.object,
      });
      page.objects = [object];
      comic.pages = [page];
      const plan = planConversion(comic, 'wide');
      const patch = patchOf(plan, 'obj_thin');
      expectTurnedInside({ ...object, ...patch }, cellOf(plan, 'p_one'),
        `the ${repro.type} ${repro.object.w} x ${repro.object.h} at ${repro.object.rotation} deg`);
    }
  });

  it('keeps a sweep of thin boxes inside the cell at every rotation', () => {
    // Widths below one page unit are where one decimal of rounding is the
    // whole box: 0.5 rounds to 0.5, but 0.04 rounds to 0.1 and doubles. Both
    // families are swept, `w x 1000` (a thin tower) and `1000 x h` (a flat
    // strip): the flat one used to be rounded by taking its factor from the
    // long side, which made 1000 x 1.5 come back 2.7% off its shape.
    for (const rotation of [-40, 5, 25, 45, 275]) {
      for (let size = 0.5; size <= 5.0001; size += 0.5) {
        for (const flat of [false, true]) {
          const [width, height] = flat ? [1000, size] : [size, 1000];
          const label = `${width} x ${height} at ${rotation} deg`;
          const comic = createComic('Sweep', 'tall');
          const page = createPage('story', '1');
          page.panels = [{ id: 'p_one', x: 40, y: 40, w: 600, h: 1100 }];
          const object = createObject('drawing', {
            id: 'obj_w', panelId: 'p_one', x: 200, y: 40, w: width, h: height, rotation,
          });
          page.objects = [object];
          comic.pages = [page];
          const plan = planConversion(comic, 'wide');
          const patch = patchOf(plan, 'obj_w');
          expectTurnedInside({ ...object, ...patch }, cellOf(plan, 'p_one'), label);
          // The last-resort shrink must not stretch the box: once the shorter
          // side is well past one page unit the one-decimal grid can hold the
          // shape to within 2%, whichever side of the box that shorter side is
          // (review fix 3 for the towers, fix 4 for the flat strips). The
          // guard is 1.5 and not 1: flooring a short side of 1.0 to its tenth
          // is a tenth of the whole side, i.e. up to 10% of the shape, which
          // the grid cannot do better on (review fix 5).
          if (Math.min(patch.w, patch.h) >= 1.5) {
            expect(aspectError(object, patch), `${label} is not stretched`)
              .toBeLessThanOrEqual(0.02);
          }
        }
      }
    }
  });

  it('keeps two flat boxes of the review on the grid without stretching them', () => {
    // Tall panel 40,40,600,1100 -> Wide: a 1000 x 1.5 drawing turned 65 came
    // back 778.1 x 1.2 (2.74% off its shape) and a 1000 x 2 came back
    // 777.9 x 1.6 (2.76%), because the rounding took its factor from the long
    // side and floored the short one on its own (review fix 4).
    for (const height of [1.5, 2]) {
      const comic = createComic('Repro', 'tall');
      const page = createPage('story', '1');
      page.panels = [{ id: 'p_one', x: 40, y: 40, w: 600, h: 1100 }];
      const object = createObject('drawing', {
        id: 'obj_w', panelId: 'p_one', x: 200, y: 40, w: 1000, h: height, rotation: 65,
      });
      page.objects = [object];
      comic.pages = [page];
      const plan = planConversion(comic, 'wide');
      const patch = patchOf(plan, 'obj_w');
      expectTurnedInside({ ...object, ...patch }, cellOf(plan, 'p_one'),
        `the 1000 x ${height} drawing at 65 deg`);
      expect(aspectError(object, patch), `the 1000 x ${height} drawing keeps its shape`)
        .toBeLessThanOrEqual(0.02);
      // Its shorter side is a whole page unit or more, so the grid really can
      // hold the shape: it must not be left on the sub-unit rounding of a
      // shorter box.
      expect(Math.min(patch.w, patch.h)).toBeGreaterThanOrEqual(1);
    }
  });

  it('shrinks a turned box too big for its cell without stretching it (the review repro)', () => {
    // A Tall panel 40,40,600,1100 holding a 0.5 x 1000 drawing turned 25
    // degrees. The last-resort shrink floored the width and the height on
    // their own, so the drawing came back 0.3 x 778.6: 23% off its shape.
    const comic = createComic('Repro', 'tall');
    const page = createPage('story', '1');
    page.panels = [{ id: 'p_one', x: 40, y: 40, w: 600, h: 1100 }];
    const object = createObject('drawing', {
      id: 'obj_w', panelId: 'p_one', x: 200, y: 40, w: 0.5, h: 1000, rotation: 25,
    });
    page.objects = [object];
    comic.pages = [page];
    const plan = planConversion(comic, 'wide');
    const patch = patchOf(plan, 'obj_w');
    const cell = cellOf(plan, 'p_one');
    expectTurnedInside({ ...object, ...patch }, cell, 'the 0.5 x 1000 drawing at 25 deg');
    // Both sides are stored to one decimal, so the shape can only be kept as
    // closely as that grid allows; one factor for both is what keeps it there.
    expect(aspectError(object, patch), 'the drawing keeps its shape').toBeLessThanOrEqual(0.02);
  });

  it('holds for every rotation, panel count, shape pair and title bar', () => {
    for (const from of SHAPES) {
      for (const to of SHAPES) {
        if (from === to) continue;
        for (const titleBar of [false, true]) {
          for (const rotation of [-40, 5, 25, 275]) {
            for (let n = 1; n <= 12; n++) {
              const comic = turnedComic(from, n, { titleBar, rotation });
              const page = comic.pages[0];
              const plan = planConversion(comic, to);
              for (const object of page.objects) {
                const patch = patchOf(plan, object.id);
                expectTurnedInside(
                  { ...object, ...patch },
                  cellOf(plan, object.panelId),
                  `${from}->${to} ${n} panels, ${rotation}deg, titleBar ${titleBar}: ${object.id}`,
                );
              }
            }
          }
        }
      }
    }
  });
});

describe('pages the change must not touch', () => {
  it('gives a template comic exactly the plan it gave before', () => {
    for (const { name, plan } of before) {
      const [from, to] = name.split('->');
      const comic = migrateComic(JSON.parse(readFileSync(
        join(fixtures, from === 'tall' ? 'tall-legacy-v2.json' : 'wide-3page.json'), 'utf8',
      )));
      expect(shapeOf(comic.page)).toBe(from);
      expect(JSON.stringify(planConversion(comic, to)), name).toBe(JSON.stringify(plan));
    }
  });
});
