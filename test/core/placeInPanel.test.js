/**
 * Piece A0: the shared "place in panel" helper (speed plan, section 1).
 * Fails today: src/core/placeInPanel.js does not exist yet.
 */
import { describe, it, expect } from 'vitest';
import { createComic, createObject, createPage } from '../../src/format/comic.js';
import { effectivePanels } from '../../src/packages/panels/effective.js';
import { COLOUR_STROKE_WIDTH, panelBox } from '../../src/packages/panels/isColour.js';
import {
  CHARACTER_SHARE, OBJECT_SHARE, FLOOR_GAP, SIDE_SHARE, KINDS,
  pageFrame, frameAt, targetFrame, placeInFrame, coverCrop, backIndex, placement,
} from '../../src/core/placeInPanel.js';

const P1 = { id: 'p1', x: 0, y: 0, w: 500, h: 600 };
const P2 = { id: 'p2', x: 500, y: 0, w: 500, h: 600 };
const P3 = { id: 'p3', x: 0, y: 600, w: 1000, h: 700 };

/** A comic whose first page has three saved panels. */
function threePanels() {
  const comic = createComic('t');
  const page = comic.pages[0];
  page.panels = [{ ...P1 }, { ...P2 }, { ...P3 }];
  return { comic, page };
}

/** A panel colour exactly as the app stores one. */
function colour(panel) {
  return createObject('drawing', {
    ...panelBox(panel), locked: true, panelId: panel.id,
    strokes: [{ color: '#e53935', width: COLOUR_STROKE_WIDTH, fill: '#e53935', points: [0, 0, 1000, 0, 1000, 1000, 0, 1000, 0, 0] }],
  });
}

describe('constants', () => {
  it('match the owner defaults', () => {
    expect(CHARACTER_SHARE).toBe(0.8);
    expect(OBJECT_SHARE).toBe(0.35);
    expect(FLOOR_GAP).toBe(0.04);
    expect(SIDE_SHARE).toBe(0.9);
    expect(KINDS).toEqual(['character', 'object', 'background']);
    expect(Object.isFrozen(KINDS)).toBe(true);
  });
});

describe('pageFrame and frameAt', () => {
  it('the page is a frame with no id', () => {
    expect(pageFrame({ width: 1000, height: 1300 })).toEqual({ id: null, x: 0, y: 0, w: 1000, h: 1300 });
  });
  it('finds the frame under a point, edges inside, the last one on top', () => {
    const frames = [P1, P2, P3];
    expect(frameAt(frames, { x: 10, y: 10 })).toEqual(P1);
    expect(frameAt(frames, { x: 750, y: 300 })).toEqual(P2);
    expect(frameAt(frames, { x: 500, y: 0 })).toEqual(P2); // shared edge: the later one wins
    expect(frameAt(frames, { x: 1200, y: 10 })).toBeNull();
    expect(frameAt(frames, null)).toBeNull();
    expect(frameAt([], { x: 1, y: 1 })).toBeNull();
  });
});

describe('targetFrame: pointer, else selection, else remembered, else page', () => {
  it('the panel under the pointer wins over everything', () => {
    const { comic, page } = threePanels();
    const selected = [createObject('image', { x: 10, y: 10, w: 50, h: 50, panelId: 'p1' })];
    const got = targetFrame(comic, page, { point: { x: 700, y: 100 }, selected, rememberedId: 'p3' });
    expect(got.id).toBe('p2');
  });
  it('a pointer outside every panel falls through to the selection', () => {
    const { comic, page } = threePanels();
    const selected = [createObject('image', { x: 10, y: 10, w: 50, h: 50, panelId: 'p1' })];
    expect(targetFrame(comic, page, { point: { x: 5000, y: 5000 }, selected }).id).toBe('p1');
  });
  it('the selected object\'s panel, by its centre when it has no panelId', () => {
    const { comic, page } = threePanels();
    const selected = [createObject('image', { x: 600, y: 700, w: 100, h: 100, panelId: null })];
    expect(targetFrame(comic, page, { selected, rememberedId: 'p1' }).id).toBe('p3');
  });
  it('the remembered panel when nothing is selected', () => {
    const { comic, page } = threePanels();
    expect(targetFrame(comic, page, { selected: [], rememberedId: 'p2' }).id).toBe('p2');
  });
  it('a panel of the page when there is nothing to go on (the page only when it has no panels)', () => {
    const { comic, page } = threePanels();
    // The page's own middle is inside the bottom panel.
    expect(targetFrame(comic, page, {}).id).toBe('p3');
    expect(targetFrame(comic, page).id).toBe('p3');
  });
  it('a fresh page with only a layout still has panels (id null)', () => {
    const comic = createComic('t');
    const page = createPage('story', '2');
    comic.pages.push(page);
    const frames = effectivePanels(comic, page);
    expect(frames.length).toBe(2);
    const last = frames[1];
    const point = { x: last.x + last.w / 2, y: last.y + last.h / 2 };
    const got = targetFrame(comic, page, { point });
    expect(got).toEqual(last);
    expect(got.id).toBeNull();
  });
  it('a remembered id can never match a layout frame, so the page picks one', () => {
    const comic = createComic('t');
    const page = createPage('story', '2');
    comic.pages.push(page);
    const frames = effectivePanels(comic, page);
    const got = targetFrame(comic, page, { selected: [], rememberedId: 'p-remembered' });
    expect(got.id).toBeNull();
    expect(frames.some((f) => f.x === got.x && f.y === got.y && f.w === got.w && f.h === got.h)).toBe(true);
  });
  it('a fresh page with one layout panel: the character stands in the panel, not the page', () => {
    const comic = createComic('t');
    const page = createPage('story', '1');
    comic.pages.push(page);
    const frames = effectivePanels(comic, page);
    expect(frames.length).toBe(1);
    const panel = frames[0];
    const got = placement(comic, page, 'character', 300, 600, {});
    expect(got.frame).toEqual(panel);
    // No bigger than the share of the PANEL, and its feet inside the panel.
    expect(got.box.h).toBeLessThanOrEqual(panel.h * CHARACTER_SHARE + 0.5);
    expect(got.box.y).toBeGreaterThanOrEqual(panel.y);
    expect(got.box.y + got.box.h).toBeLessThanOrEqual(panel.y + panel.h);
    expect(got.box.x).toBeGreaterThanOrEqual(panel.x);
    expect(got.box.x + got.box.w).toBeLessThanOrEqual(panel.x + panel.w);
  });
  it('four panels and nothing selected: it lands in one panel, not across panels', () => {
    const comic = createComic('t');
    const page = createPage('story', '4');
    comic.pages.push(page);
    const frames = effectivePanels(comic, page);
    expect(frames.length).toBe(4);
    const got = placement(comic, page, 'character', 400, 800, {});
    const holding = frames.filter((f) => got.box.x >= f.x - 0.5 && got.box.x + got.box.w <= f.x + f.w + 0.5
      && got.box.y >= f.y - 0.5 && got.box.y + got.box.h <= f.y + f.h + 0.5);
    expect(holding.length).toBeGreaterThan(0);
    expect(holding.some((f) => f.x === got.frame.x && f.y === got.frame.y)).toBe(true);
  });
});

describe('placeInFrame', () => {
  it('a character stands on the panel floor at 80% of its height', () => {
    const frame = { id: 'p1', x: 0, y: 0, w: 1000, h: 1000 };
    // 300x600 -> 400x800; feet 40 px (4%) above the bottom edge, centred.
    expect(placeInFrame('character', 300, 600, frame)).toEqual({ x: 300, y: 160, w: 400, h: 800, panelId: 'p1' });
  });
  it('a wide character is narrowed to fit, shape kept, feet still on the floor', () => {
    const frame = { id: 'p9', x: 100, y: 50, w: 400, h: 1000 };
    const box = placeInFrame('character', 1000, 500, frame);
    expect(box.w).toBeLessThanOrEqual(Math.round(400 * SIDE_SHARE));
    expect(box.w / box.h).toBeCloseTo(2, 1);
    expect(box.y + box.h).toBe(50 + 1000 - Math.round(1000 * FLOOR_GAP));
    expect(box.x).toBe(100 + Math.round((400 - box.w) / 2));
  });
  it('an object is about 35% of the panel height, on the floor, centred', () => {
    const frame = { id: 'p2', x: 100, y: 100, w: 600, h: 400 };
    const box = placeInFrame('object', 200, 200, frame);
    expect(box).toEqual({ x: 330, y: 344, w: 140, h: 140, panelId: 'p2' });
  });
  it('a background is exactly the frame', () => {
    expect(placeInFrame('background', 1600, 900, P3)).toEqual({ x: 0, y: 600, w: 1000, h: 700, panelId: 'p3' });
  });
  it('a layout frame or the page gives panelId null', () => {
    expect(placeInFrame('object', 100, 100, { id: null, x: 0, y: 0, w: 1000, h: 1000 }).panelId).toBeNull();
  });
  it('whole numbers, always inside the frame', () => {
    const frame = { id: 'odd', x: 10.5, y: 20.25, w: 333.3, h: 517.7 };
    for (const kind of ['character', 'object', 'background']) {
      const b = placeInFrame(kind, 777, 1234, frame);
      for (const n of [b.x, b.y, b.w, b.h]) expect(Number.isInteger(n)).toBe(true);
      expect(b.x).toBeGreaterThanOrEqual(10);
      expect(b.y).toBeGreaterThanOrEqual(20);
      expect(b.x + b.w).toBeLessThanOrEqual(Math.ceil(10.5 + 333.3));
      expect(b.y + b.h).toBeLessThanOrEqual(Math.ceil(20.25 + 517.7));
    }
  });
  it('refuses unknown kinds and empty pictures', () => {
    expect(() => placeInFrame('sticker', 10, 10, P1)).toThrow();
    expect(() => placeInFrame('object', 0, 10, P1)).toThrow();
    expect(() => placeInFrame('object', 10, -1, P1)).toThrow();
    expect(() => placeInFrame('object', 10, 10, { id: 'z', x: 0, y: 0, w: 0, h: 10 })).toThrow();
  });
});

describe('coverCrop', () => {
  it('cuts a wide picture down to a square panel', () => {
    expect(coverCrop(1600, 900, { w: 400, h: 400 })).toEqual({ sx: 350, sy: 0, sw: 900, sh: 900 });
  });
  it('cuts a tall picture down to a wide panel', () => {
    expect(coverCrop(900, 1600, { w: 800, h: 400 })).toEqual({ sx: 0, sy: 575, sw: 900, sh: 450 });
  });
  it('keeps a picture that already has the shape', () => {
    expect(coverCrop(800, 400, { w: 400, h: 200 })).toEqual({ sx: 0, sy: 0, sw: 800, sh: 400 });
  });
  it('whole numbers, never empty, never outside the picture', () => {
    const c = coverCrop(7, 1000, { w: 1000, h: 1 });
    expect(c.sw).toBeGreaterThanOrEqual(1);
    expect(c.sh).toBeGreaterThanOrEqual(1);
    for (const n of Object.values(c)) expect(Number.isInteger(n)).toBe(true);
    expect(c.sx + c.sw).toBeLessThanOrEqual(7);
    expect(c.sy + c.sh).toBeLessThanOrEqual(1000);
  });
});

describe('backIndex: behind everything, above panel colours', () => {
  it('is 0 with no panel colours', () => {
    const page = { objects: [createObject('caption'), createObject('image')] };
    expect(backIndex(page)).toBe(0);
    expect(backIndex({ objects: [] })).toBe(0);
  });
  it('sits just above the panel colours, below whatever comes first', () => {
    const page = { objects: [colour(P1), colour(P2), createObject('image'), createObject('caption')] };
    expect(backIndex(page)).toBe(2);
    // A caption that was put on the page before the panel colours stays in
    // front of the background.
    const odd = { objects: [createObject('image'), colour(P1), createObject('caption')] };
    expect(backIndex(odd)).toBe(0);
    const all = { objects: [colour(P1), colour(P2)] };
    expect(backIndex(all)).toBe(2);
  });
});

describe('placement: one call for everybody', () => {
  it('a background: the frame, the crop, the back index', () => {
    const { comic, page } = threePanels();
    page.objects.push(colour(P2), createObject('caption', { x: 520, y: 20, w: 100, h: 50, panelId: 'p2' }));
    const got = placement(comic, page, 'background', 1600, 900, { rememberedId: 'p2' });
    expect(got.frame.id).toBe('p2');
    expect(got.box).toEqual({ x: 500, y: 0, w: 500, h: 600, panelId: 'p2' });
    expect(got.index).toBe(1);
    expect(got.crop).toEqual(coverCrop(1600, 900, P2));
  });
  it('a character: on top, no crop', () => {
    const { comic, page } = threePanels();
    const got = placement(comic, page, 'character', 300, 600, { point: { x: 100, y: 100 } });
    expect(got.frame.id).toBe('p1');
    expect(got.box).toEqual(placeInFrame('character', 300, 600, got.frame));
    expect(got.index).toBeUndefined();
    expect(got.crop).toBeNull();
  });
});
