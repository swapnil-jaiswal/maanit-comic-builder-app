// @vitest-environment jsdom
/** C3: panel by panel. Failing first. */
import { describe, expect, it } from 'vitest';
import { createComic, createPage } from '../src/format/comic.js';
import { revealPlan, createReveal } from '../src/packages/export/motion/reveal.js';

function twoPanels() {
  const comic = createComic('R');
  const page = createPage('story', '2');
  comic.pages.push(page);
  return { comic, page };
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
    const r = createReveal({ host, comic, page, reducedMotion: true });
    expect(r.shown()).toBe(1);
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
});
