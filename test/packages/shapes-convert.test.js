/**
 * Page shapes piece 4: the geometry of a conversion (plan v2 section 4,
 * rules 1 to 5).
 *
 * planConversion(comic, toShape) is pure: it returns the new page size, the new
 * layout and panels of every page, and one patch per object, but changes
 * nothing. These tests apply that plan to a clone and check the promises the
 * plan makes: nothing lost, nothing distorted, nothing off the page and every
 * result still a valid comic.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createComic, createObject, createPage, migrateComic, validateComic } from '../../src/format/comic.js';
import { PAGE_SIZES, SHAPES, shapeOf } from '../../src/format/shapes.js';
import { effectivePanels, frameOf } from '../../src/packages/panels/effective.js';
import { isPanelColour, panelBox, panelColourStrokes } from '../../src/packages/panels/colour.js';
import {
  contentArea, layoutFor, panelsForLayout, reservesStoryText,
} from '../../src/packages/panels/layouts.js';
import { rotatedBounds, roundBox, visibleShift } from '../../src/packages/shapes/bounds.js';
import { planConversion } from '../../src/packages/shapes/convert.js';

const here = dirname(fileURLToPath(import.meta.url));
const fixtures = join(here, '..', 'fixtures');

/** The awkward format v2 Tall comic, upgraded the way the app upgrades it. */
function tallComic() {
  return migrateComic(JSON.parse(readFileSync(join(fixtures, 'tall-legacy-v2.json'), 'utf8')));
}

/** The checked-in Wide comic (three pages: cover, saved panels, layout-only). */
function wideComic() {
  return migrateComic(JSON.parse(readFileSync(join(fixtures, 'wide-3page.json'), 'utf8')));
}

/**
 * Apply a plan to a clone of the comic, the way the command of piece 6 will.
 * @param {object} comic
 * @param {object} plan
 * @returns {object} a new comic
 */
function applyPlan(comic, plan) {
  const out = JSON.parse(JSON.stringify(comic));
  out.page = { ...plan.pageSize };
  for (const pagePlan of plan.pages) {
    const page = out.pages.find((p) => p.id === pagePlan.pageId);
    expect(page, `page ${pagePlan.pageId} is missing from the comic`).toBeTruthy();
    page.layout = pagePlan.layout;
    page.panels = JSON.parse(JSON.stringify(pagePlan.panels));
    for (const { id, patch } of pagePlan.objects) {
      const object = page.objects.find((o) => o.id === id);
      expect(object, `object ${id} is missing from the page`).toBeTruthy();
      Object.assign(object, JSON.parse(JSON.stringify(patch)));
    }
  }
  return out;
}

/** @returns {{ x: number, y: number, w: number, h: number }} the plan's box for one object */
function boxOf(plan, pageId, objectId) {
  const page = plan.pages.find((p) => p.pageId === pageId);
  const entry = page.objects.find((o) => o.id === objectId);
  expect(entry, `no patch for ${objectId}`).toBeTruthy();
  return entry.patch;
}

/** The uniform centred contain-fit of one rectangle into another. */
function containFit(src, dst) {
  const s = Math.min(dst.w / src.w, dst.h / src.h);
  return {
    s,
    ox: dst.x + (dst.w - src.w * s) / 2 - src.x * s,
    oy: dst.y + (dst.h - src.h * s) / 2 - src.y * s,
  };
}

/** How many page units of a box are on the page on one axis. */
function visibleOn(box, pageSize) {
  return {
    x: Math.min(box.x + box.w, pageSize.width) - Math.max(box.x, 0),
    y: Math.min(box.y + box.h, pageSize.height) - Math.max(box.y, 0),
  };
}

/** A copy of a comic page whose saved panels are clearly not a template. */
function customPanelComic() {
  const comic = tallComic();
  const page = comic.pages[1];
  page.layout = '2';
  page.panels = [{ id: 'panel_custom', x: 200, y: 300, w: 100, h: 100 }];
  page.objects = [
    createObject('caption', { id: 'obj_font_400', x: 220, y: 300, w: 50, h: 50, fontSize: 400, panelId: 'panel_custom' }),
    createObject('caption', { id: 'obj_font_8', x: 220, y: 380, w: 20, h: 20, fontSize: 8, panelId: 'panel_custom' }),
    createObject('caption', { id: 'obj_font_null', x: 220, y: 400, w: 20, h: 20, fontSize: null, panelId: 'panel_custom' }),
    createObject('bubble', {
      id: 'obj_tail', x: 220, y: 300, w: 20, h: 20, fontSize: 12, tail: { x: 30, y: 40 }, panelId: 'panel_custom',
    }),
  ];
  return comic;
}

describe('planConversion', () => {
  it('is a no-op (null) when the comic already has that shape', () => {
    expect(planConversion(tallComic(), 'tall')).toBeNull();
    expect(planConversion(wideComic(), 'wide')).toBeNull();
    const square = tallComic();
    square.page = { ...PAGE_SIZES.square };
    expect(shapeOf(square.page)).toBe('square');
    expect(planConversion(square, 'square')).toBeNull();
  });

  it('keeps every page, panel id, object id, order and panelId', () => {
    const comic = wideComic();
    for (const toShape of ['tall', 'square']) {
      const plan = planConversion(comic, toShape);
      expect(plan.pageSize).toEqual(PAGE_SIZES[toShape]);
      expect(plan.pages.map((p) => p.pageId)).toEqual(comic.pages.map((p) => p.id));
      expect(plan.warnings).toEqual([]);
      const after = applyPlan(comic, plan);
      const savedPanels = comic.pages[1].panels;
      expect(after.pages[1].panels.map((p) => p.id)).toEqual(savedPanels.map((p) => p.id));
      comic.pages.forEach((page, i) => {
        expect(after.pages[i].objects.map((o) => o.id)).toEqual(page.objects.map((o) => o.id));
        expect(after.pages[i].objects.map((o) => o.panelId)).toEqual(page.objects.map((o) => o.panelId));
        expect(after.pages[i].objects).toHaveLength(page.objects.length);
      });
    }
  });

  it('maps saved panels by count to the new template and keeps their objects inside', () => {
    const comic = wideComic();
    const template = (toShape) => panelsForLayout(layoutFor('w3', toShape), PAGE_SIZES[toShape], {
      titleBar: false, storyText: true,
    });
    for (const toShape of ['tall', 'square']) {
      const plan = planConversion(comic, toShape);
      const pagePlan = plan.pages[1];
      expect(pagePlan.layout).toBe(layoutFor('w3', toShape));
      template(toShape).forEach((frame, i) => {
        expect(pagePlan.panels[i].x).toBeCloseTo(frame.x, 0);
        expect(pagePlan.panels[i].w).toBeCloseTo(frame.w, 0);
      });
      for (const object of comic.pages[1].objects) {
        const box = boxOf(plan, comic.pages[1].id, object.id);
        const panel = pagePlan.panels.find((p) => p.id === object.panelId);
        expect(box.x).toBeGreaterThanOrEqual(panel.x - 0.2);
        expect(box.y).toBeGreaterThanOrEqual(panel.y - 0.2);
        expect(box.x + box.w).toBeLessThanOrEqual(panel.x + panel.w + 0.2);
        expect(box.y + box.h).toBeLessThanOrEqual(panel.y + panel.h + 0.2);
      }
    }
  });

  it('makes an unpinned bubble in implicit frame 2 follow frame 2 and keeps panelId null', () => {
    const comic = tallComic();
    const page = comic.pages[0];
    expect(page.panels).toEqual([]);
    const plan = planConversion(comic, 'wide');
    const frames = panelsForLayout(layoutFor(page.layout, 'wide'), PAGE_SIZES.wide, {
      titleBar: true, storyText: true,
    });
    const box = boxOf(plan, page.id, 'obj_legacy_bubble');
    const centre = { x: box.x + box.w / 2, y: box.y + box.h / 2 };
    const holding = frames
      .map((frame, i) => (centre.x >= frame.x && centre.x <= frame.x + frame.w &&
        centre.y >= frame.y && centre.y <= frame.y + frame.h ? i : -1))
      .filter((i) => i >= 0);
    expect(holding).toEqual([1]);
    expect(plan.pages[0].panels).toEqual([]);
    const after = applyPlan(comic, plan);
    expect(after.pages[0].objects.find((o) => o.id === 'obj_legacy_bubble').panelId).toBeNull();
  });

  it('keeps every object inside the frame it came from', () => {
    for (const make of [tallComic, wideComic]) {
      const comic = make();
      for (const toShape of SHAPES) {
        const plan = planConversion(comic, toShape);
        if (!plan) continue;
        comic.pages.forEach((page, i) => {
          const pagePlan = plan.pages[i];
          const frames = pagePlan.panels.length
            ? pagePlan.panels
            : panelsForLayout(pagePlan.layout, PAGE_SIZES[toShape], {
              titleBar: Boolean(page.titleBar), storyText: reservesStoryText(pagePlan.layout),
            });
          const sourceFrames = effectivePanels(comic, page);
          for (const object of page.objects) {
            const index = object.panelId
              ? sourceFrames.findIndex((f) => f.id === object.panelId)
              : frameOf(object, sourceFrames);
            if (index < 0) continue;
            const box = boxOf(plan, pagePlan.pageId, object.id);
            const frame = frames[index];
            const cx = box.x + box.w / 2;
            const cy = box.y + box.h / 2;
            expect(cx, `${object.id} left frame ${index}`).toBeGreaterThanOrEqual(frame.x - 0.3);
            expect(cx).toBeLessThanOrEqual(frame.x + frame.w + 0.3);
            expect(cy).toBeGreaterThanOrEqual(frame.y - 0.3);
            expect(cy).toBeLessThanOrEqual(frame.y + frame.h + 0.3);
            if (!object.rotation) {
              expect(box.x).toBeGreaterThanOrEqual(frame.x - 0.3);
              expect(box.x + box.w).toBeLessThanOrEqual(frame.x + frame.w + 0.3);
              expect(box.y).toBeGreaterThanOrEqual(frame.y - 0.3);
              expect(box.y + box.h).toBeLessThanOrEqual(frame.y + frame.h + 0.3);
            }
          }
        });
      }
    }
  });

  it('moves a background that spans the page with the page content transform', () => {
    const comic = tallComic();
    const page = comic.pages[0];
    const src = contentArea(comic.page, { titleBar: Boolean(page.titleBar), storyText: true });
    page.objects.push(createObject('image', {
      id: 'obj_background',
      assetHash: Object.keys(comic.assets)[0],
      x: src.x, y: src.y, w: src.w, h: src.h,
    }));
    const plan = planConversion(comic, 'square');
    const dst = contentArea(PAGE_SIZES.square, { titleBar: true, storyText: true });
    const t = containFit(src, dst);
    const box = boxOf(plan, page.id, 'obj_background');
    expect(box.x).toBeCloseTo(t.ox + src.x * t.s, 0);
    expect(box.y).toBeCloseTo(t.oy + src.y * t.s, 0);
    expect(box.w).toBeCloseTo(src.w * t.s, 0);
    expect(box.h).toBeCloseTo(src.h * t.s, 0);
  });

  it('keeps every object aspect within 1%, positive sizes, and min(40, size) on the page', () => {
    for (const make of [tallComic, wideComic]) {
      for (const toShape of SHAPES) {
        const comic = make();
        const plan = planConversion(comic, toShape);
        if (!plan) continue;
        const pageSize = PAGE_SIZES[toShape];
        const after = applyPlan(comic, plan);
        for (const page of after.pages) {
          for (const object of page.objects) {
            expect(Number.isFinite(object.x) && Number.isFinite(object.y)).toBe(true);
            expect(Number.isFinite(object.w) && Number.isFinite(object.h)).toBe(true);
            expect(object.w).toBeGreaterThanOrEqual(0.1);
            expect(object.h).toBeGreaterThanOrEqual(0.1);
            const before = make().pages.find((p) => p.id === page.id).objects.find((o) => o.id === object.id);
            expect(Math.abs((object.w / object.h) / (before.w / before.h) - 1)).toBeLessThanOrEqual(0.011);
            const bounds = rotatedBounds(object);
            const visible = visibleOn(bounds, pageSize);
            const required = Math.min(40, object.w, object.h);
            expect(visible.x).toBeGreaterThanOrEqual(required - 1e-6);
            expect(visible.y).toBeGreaterThanOrEqual(required - 1e-6);
          }
        }
      }
    }
  });

  it('scales fontSize, clamps it to 8..400 and keeps null as null', () => {
    const comic = customPanelComic();
    const plan = planConversion(comic, 'wide');
    const after = applyPlan(comic, plan);
    const caption = (id) => after.pages[1].objects.find((o) => o.id === id);
    const scale = caption('obj_font_8').w / 20;
    expect(scale).toBeGreaterThan(1);
    expect(caption('obj_font_400').w / 50).toBeCloseTo(scale, 2);
    expect(caption('obj_font_400').fontSize).toBe(400);
    expect(caption('obj_font_8').fontSize).toBeCloseTo(8 * scale, 1);
    expect(caption('obj_font_null').fontSize).toBeNull();
  });

  it('scales the bubble tail by the same factor as the bubble', () => {
    const comic = customPanelComic();
    const plan = planConversion(comic, 'wide');
    const after = applyPlan(comic, plan);
    const bubble = after.pages[1].objects.find((o) => o.id === 'obj_tail');
    const factor = bubble.w / 20;
    expect(factor).toBeGreaterThan(1);
    expect(bubble.tail.x).toBeCloseTo(30 * factor, 1);
    expect(bubble.tail.y).toBeCloseTo(40 * factor, 1);
  });

  it('leaves flipbook frames byte-identical', () => {
    const comic = tallComic();
    const flipbook = comic.pages[1].objects.find((o) => o.type === 'flipbook');
    expect(Array.isArray(flipbook.frames)).toBe(true);
    for (const toShape of ['wide', 'square']) {
      const after = applyPlan(comic, planConversion(comic, toShape));
      const moved = after.pages[1].objects.find((o) => o.id === flipbook.id);
      expect(JSON.stringify(moved.frames)).toBe(JSON.stringify(flipbook.frames));
    }
  });

  it('scales an oversize object into the page, font and tail by the same factor', () => {
    const comic = tallComic();
    const page = comic.pages[1];
    page.layout = '2';
    page.objects = [
      createObject('bubble', {
        id: 'obj_oversize', x: 0, y: 0, w: 5000, h: 3000, fontSize: 40, tail: { x: 100, y: 100 },
      }),
    ];
    const plan = planConversion(comic, 'wide');
    const after = applyPlan(comic, plan);
    const object = after.pages[1].objects[0];
    const pageSize = PAGE_SIZES.wide;
    expect(object.w).toBeLessThanOrEqual(pageSize.width + 0.05);
    expect(object.h).toBeLessThanOrEqual(pageSize.height + 0.05);
    const factor = object.w / 5000;
    expect(Math.abs(object.h / (3000 * factor) - 1)).toBeLessThanOrEqual(0.011);
    expect(Math.abs(object.fontSize / (40 * factor) - 1)).toBeLessThanOrEqual(0.011);
    expect(Math.abs(object.tail.y / (100 * factor) - 1)).toBeLessThanOrEqual(0.011);
    const visible = visibleOn(rotatedBounds(object), pageSize);
    expect(visible.x).toBeCloseTo(object.w, 0);
    expect(visible.y).toBeCloseTo(object.h, 0);
  });

  it('keeps the relative positions and order of custom panels', () => {
    const comic = tallComic();
    const page = comic.pages[1];
    page.layout = '1';
    page.objects = [];
    page.panels = [
      { id: 'p_a', x: 100, y: 200, w: 600, h: 300 },
      { id: 'p_b', x: 100, y: 600, w: 600, h: 800 },
      { id: 'p_c', x: 800, y: 200, w: 300, h: 1200 },
    ];
    const plan = planConversion(comic, 'square');
    const panels = plan.pages[1].panels;
    expect(panels.map((p) => p.id)).toEqual(['p_a', 'p_b', 'p_c']);
    const bbox = { x: 100, y: 200, w: 1000, h: 1200 };
    const dst = contentArea(PAGE_SIZES.square, { titleBar: false, storyText: reservesStoryText('1') });
    const t = containFit(bbox, dst);
    page.panels.forEach((panel, i) => {
      expect(panels[i].x).toBeCloseTo(t.ox + panel.x * t.s, 0);
      expect(panels[i].y).toBeCloseTo(t.oy + panel.y * t.s, 0);
      expect(panels[i].w).toBeCloseTo(panel.w * t.s, 0);
      expect(panels[i].h).toBeCloseTo(panel.h * t.s, 0);
    });
    // Still one column left and one tall panel right, in the same order.
    expect(panels[1].y).toBeGreaterThan(panels[0].y + panels[0].h);
    expect(panels[2].x).toBeGreaterThan(panels[0].x + panels[0].w);
    for (const panel of panels) {
      expect(panel.x).toBeGreaterThanOrEqual(dst.x - 0.2);
      expect(panel.y).toBeGreaterThanOrEqual(dst.y - 0.2);
      expect(panel.x + panel.w).toBeLessThanOrEqual(dst.x + dst.w + 0.2);
      expect(panel.y + panel.h).toBeLessThanOrEqual(dst.y + dst.h + 0.2);
    }
  });

  it('leaves every result a valid comic', () => {
    for (const make of [tallComic, wideComic]) {
      for (const toShape of SHAPES) {
        const comic = make();
        const plan = planConversion(comic, toShape);
        if (!plan) continue;
        const after = applyPlan(comic, plan);
        const checked = validateComic(after);
        expect(checked.errors, `${toShape} from ${shapeOf(comic.page)}`).toEqual([]);
        expect(checked.ok).toBe(true);
      }
    }
  });

  it('leaves the warnings to the injected checker', () => {
    const comic = tallComic();
    const seen = [];
    const warning = { pageId: comic.pages[0].id, pageNumber: 1, kind: 'title' };
    const plan = planConversion(comic, 'wide', (context) => {
      seen.push(context);
      expect(context.toShape).toBe('wide');
      expect(context.fromShape).toBe('tall');
      expect(context.pageSize).toEqual(PAGE_SIZES.wide);
      expect(context.pages).toHaveLength(comic.pages.length);
      return [warning];
    });
    expect(seen).toHaveLength(1);
    expect(plan.warnings).toEqual([warning]);
    expect(planConversion(comic, 'wide').warnings).toEqual([]);
  });
});

describe('a panel colour is a fill of its panel, not artwork', () => {
  /**
   * A Tall comic with two saved panels and a colour on the lower one.
   * @returns {{ comic: object, page: object, colour: object }}
   */
  function comicWithColour() {
    const comic = createComic('Colour');
    const page = createPage('story', '2');
    page.panels = [
      { id: 'pnl_top', x: 40, y: 40, w: 1160, h: 590 },
      { id: 'pnl_bottom', x: 40, y: 660, w: 1160, h: 590 },
    ];
    const panel = page.panels[1];
    const colour = createObject('drawing', {
      ...panelBox(panel),
      locked: true,
      panelId: panel.id,
      strokes: panelColourStrokes('sky-ground'),
    });
    page.objects.push(colour);
    comic.pages.push(page);
    return { comic, page, colour };
  }

  it('refits it to the destination panel instead of contain-fitting it', () => {
    const { comic, page, colour } = comicWithColour();
    const plan = planConversion(comic, 'wide');
    const entry = plan.pages.find((p) => p.pageId === page.id);
    const patch = entry.objects.find((o) => o.id === colour.id).patch;
    const frame = entry.panels.find((p) => p.id === colour.panelId);
    expect(frame, 'the colour keeps a panel to belong to').toBeTruthy();
    // The box is the new panel's box pulled in by the same inset: no band of
    // white where a scaled inset fell short, and nothing spilling past the
    // frame line on the shorter page.
    expect(patch).toEqual(roundBox(panelBox(frame)));
    // The strokes keep their own 0..1000 box, so the sky and ground still meet.
    expect(patch.strokes).toBeUndefined();

    const converted = applyPlan(comic, plan);
    const after = converted.pages.find((p) => p.id === page.id);
    const kept = after.objects.find((o) => o.id === colour.id);
    expect(isPanelColour(kept)).toBe(true);
    expect(kept.w).toBe(after.panels.find((p) => p.id === kept.panelId).w - 12);
    expect(kept.h).toBe(after.panels.find((p) => p.id === kept.panelId).h - 12);
    expect(validateComic(converted).errors).toEqual([]);
  });

  it('keeps a colour fitted on a page whose panels are not a template', () => {
    const { comic, page, colour } = comicWithColour();
    // A hand-arranged pair: no template, so the panel set itself is refitted.
    page.panels = [
      { id: 'custom_a', x: 60, y: 60, w: 500, h: 400 },
      { id: 'custom_b', x: 600, y: 500, w: 300, h: 300 },
    ];
    colour.panelId = 'custom_b';
    Object.assign(colour, panelBox(page.panels[1]));
    const plan = planConversion(comic, 'wide');
    const entry = plan.pages.find((p) => p.pageId === page.id);
    const patch = entry.objects.find((o) => o.id === colour.id).patch;
    const frame = entry.panels.find((p) => p.id === colour.panelId);
    expect(frame).toBeTruthy();
    expect(patch).toEqual(roundBox(panelBox(frame)));
  });
});

describe('bounds helpers', () => {
  it('measures a turned box about the top-left corner', () => {
    const bounds = rotatedBounds({ x: 100, y: 100, w: 30, h: 30, rotation: 30 });
    expect(bounds.w).toBeCloseTo(30 * (Math.cos(Math.PI / 6) + Math.sin(Math.PI / 6)), 6);
    expect(bounds.h).toBeCloseTo(bounds.w, 6);
    expect(bounds.x).toBeCloseTo(100 - 30 * Math.sin(Math.PI / 6), 6);
    expect(bounds.y).toBeCloseTo(100, 6);
    const flat = rotatedBounds({ x: 10, y: 20, w: 100, h: 50 });
    expect(flat).toEqual({ x: 10, y: 20, w: 100, h: 50 });
  });

  it('includes a bubble tail that sticks out of the bubble', () => {
    const bounds = rotatedBounds({ x: 0, y: 0, w: 100, h: 50, tail: { x: 20, y: 120 } });
    expect(bounds.h).toBeCloseTo(120, 6);
    expect(bounds.w).toBeCloseTo(100, 6);
  });

  it('keeps min(40, w, h) units of a rotated 30 x 30 sticker on the page', () => {
    const sticker = { x: 1230, y: 1720, w: 30, h: 30, rotation: 30 };
    const bounds = rotatedBounds(sticker);
    const before = visibleOn(bounds, PAGE_SIZES.tall);
    expect(before.x).toBeCloseTo(25, 6);
    expect(before.x).toBeLessThan(30);
    const shift = visibleShift(sticker, PAGE_SIZES.tall);
    expect(shift.dy).toBe(0);
    const shifted = { ...sticker, x: sticker.x + shift.dx, y: sticker.y + shift.dy };
    const after = visibleOn(rotatedBounds(shifted), PAGE_SIZES.tall);
    expect(after.x).toBeGreaterThanOrEqual(30 - 1e-6);
    expect(after.y).toBeGreaterThanOrEqual(30 - 1e-6);
    expect(visibleShift(shifted, PAGE_SIZES.tall)).toEqual({ dx: 0, dy: 0 });
  });

  it('moves nothing that is already on the page', () => {
    expect(visibleShift({ x: 600, y: 800, w: 200, h: 120 }, PAGE_SIZES.wide)).toEqual({ dx: 0, dy: 0 });
    expect(visibleShift({ x: 1737.2, y: 967.2, w: 22.8, h: 22.8 }, PAGE_SIZES.wide)).toEqual({ dx: 0, dy: 0 });
  });

  it('rounds to one decimal, keeps a positive size and the aspect', () => {
    expect(roundBox({ x: 1.24, y: -0.06, w: 100.04, h: 50.03 })).toEqual({ x: 1.2, y: -0.1, w: 100, h: 50 });
    expect(roundBox({ x: 0, y: 0, w: 0.04, h: 0.03 })).toEqual({ x: 0, y: 0, w: 0.1, h: 0.1 });
    // 0.94 / 0.46 would round to 0.9 / 0.5 (12% off), so h comes from rounded w.
    expect(roundBox({ x: 0, y: 0, w: 0.94, h: 0.46 })).toEqual({ x: 0, y: 0, w: 0.9, h: 0.4 });
  });
});

describe('the fixtures the conversion starts from', () => {
  it('are the two checked-in comics, one per shape', () => {
    expect(shapeOf(tallComic().page)).toBe('tall');
    expect(shapeOf(wideComic().page)).toBe('wide');
    expect(effectivePanels(wideComic(), wideComic().pages[1])).toHaveLength(3);
  });
});
