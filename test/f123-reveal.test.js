// @vitest-environment jsdom
/** C3: panel by panel. Failing first. */
import { describe, expect, it } from 'vitest';
import { createComic, createPage } from '../src/format/comic.js';
import {
  revealPlan, createReveal, stopOf, motionGroups,
} from '../src/packages/export/motion/reveal.js';

function twoPanels() {
  const comic = createComic('R');
  const page = createPage('story', '2');
  comic.pages.push(page);
  return { comic, page };
}

const thing = (id, x, y, more = {}) => ({
  id,
  type: 'character',
  characterId: 'c',
  x,
  y,
  w: 200,
  h: 200,
  rotation: 0,
  flipX: false,
  flipY: false,
  locked: false,
  panelId: null,
  ...more,
});

/** A mover in the top picture and one in the bottom picture of a two-panel page. */
function twoMovers() {
  const { comic, page } = twoPanels();
  const top = thing('top', 100, 100, { move: 'bob' });
  const bottom = thing('bottom', 100, 800, { move: 'spin' });
  page.objects.push(top, bottom);
  return { comic, page, top, bottom };
}

describe('reveal', () => {
  it('plans one rect per panel in reading order', () => {
    const { comic, page } = twoPanels();
    const plan = revealPlan(comic, page);
    expect(plan.whole).toBe(false);
    expect(plan.rects.length).toBeGreaterThanOrEqual(2);
  });
  it('a page with something across two panels is shown whole', () => {
    const { comic, page } = twoPanels();
    page.objects.push({ id: 'x', type: 'caption', text: 'hi', x: 0, y: 0, w: 2000, h: 3000, rotation: 0, flipX: false, flipY: false, locked: false, panelId: null });
    expect(revealPlan(comic, page).whole).toBe(true);
  });
  it('next() shows one panel at a time, never on a timer, then says done', async () => {
    const { comic, page } = twoPanels();
    const host = document.createElement('div');
    const r = createReveal({ host, comic, page });
    expect(r.shown()).toBe(1);
    expect(host.querySelectorAll('[data-reveal-cover]').length).toBe(r.total() - 1);
    await new Promise((res) => setTimeout(res, 50));
    expect(r.shown()).toBe(1);
    let steps = 0;
    while (r.next()) steps += 1;
    expect(steps).toBe(r.total() - 1);
    expect(r.shown()).toBe(r.total());
    r.destroy();
    expect(host.childElementCount).toBe(0);
  });
  it('whole page shows everything at once', () => {
    const { comic, page } = twoPanels();
    const r = createReveal({ host: document.createElement('div'), comic, page, whole: true });
    expect(r.shown()).toBe(r.total());
    expect(r.next()).toBe(false);
  });
  it('reduced motion shows the finished whole page: not one cover is made', () => {
    const { comic, page } = twoPanels();
    const host = document.createElement('div');
    const r = createReveal({ host, comic, page, reducedMotion: true });
    // Every panel on screen from the start, and nothing left to uncover.
    expect(r.total()).toBeGreaterThanOrEqual(2);
    expect(r.shown()).toBe(r.total());
    expect(r.next()).toBe(false);
    expect(host.querySelectorAll('[data-reveal-cover]').length).toBe(0);
    expect(host.childElementCount).toBe(0);
    r.destroy();
  });
  it('stopOf says which picture a moving thing waits for', () => {
    const { comic, page, top, bottom } = twoMovers();
    const plan = revealPlan(comic, page);
    // Two picture stops and nothing else: the top picture is read first.
    expect(stopOf(comic, page, top, plan)).toBe(0);
    expect(stopOf(comic, page, bottom, plan)).toBe(1);
  });
});

describe('motion groups', () => {
  it('splits a page read panel by panel into one group per picture', () => {
    const { comic, page, top, bottom } = twoMovers();
    const made = motionGroups(comic, page, { whole: false });
    expect(made.groups.map((group) => group.stop)).toEqual([0, 1]);
    expect(made.groups[0].page.objects.map((o) => o.id)).toEqual([top.id]);
    expect(made.groups[1].page.objects.map((o) => o.id)).toEqual([bottom.id]);
    // The still picture has nothing moving in it, so nothing is drawn twice.
    expect(made.still.objects.map((o) => o.id)).toEqual([]);
    // The page itself is never changed by asking.
    expect(page.objects.map((o) => o.id)).toEqual([top.id, bottom.id]);
  });
  it('a page read whole is one group and draws its own still picture', () => {
    const { comic, page } = twoMovers();
    const made = motionGroups(comic, page, { whole: true });
    expect(made.whole).toBe(true);
    expect(made.groups.length).toBe(1);
    expect(made.groups[0].stop).toBe(0);
    expect(made.groups[0].page).toBe(page);
    expect(made.still).toBeNull();
  });
  it('the bubbles of a slide travel with the slide, and wait with it', () => {
    const { comic, page } = twoPanels();
    const slide = thing('slide', 100, 800, { slideFrom: 'left' });
    const bubble = { id: 'bub', type: 'bubble', text: 'Hi', x: 120, y: 820, w: 200, h: 120, rotation: 0, flipX: false, flipY: false, locked: false, panelId: null, tail: { x: 10, y: 60 } };
    const other = { id: 'bub2', type: 'bubble', text: 'Bye', x: 120, y: 120, w: 200, h: 120, rotation: 0, flipX: false, flipY: false, locked: false, panelId: null, tail: { x: 10, y: 60 } };
    page.objects.push(slide, bubble, other);
    const made = motionGroups(comic, page, { whole: false });
    const ids = made.groups.map((group) => group.page.objects.map((o) => o.id));
    expect(ids).toEqual([['slide', 'bub']]);
    // Neither bubble is baked into the still picture over the moving slide.
    expect(made.still.objects.map((o) => o.id)).toEqual(['bub2']);
  });
});
