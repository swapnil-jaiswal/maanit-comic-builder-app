/**
 * Review fix 6: a conversion must not throw when the new shape's template has
 * more panels than the page has saved.
 *
 * Every layout keeps its panel count today, so `saved[i].id` is safe in
 * practice - but only by accident of the layout tables, and a future template
 * with one panel more would crash the whole change with a TypeError the child
 * cannot do anything about. The extra panels get a fresh id instead.
 *
 * The mismatch is made here on purpose: panelsForLayout() hands back one panel
 * more for a Wide page than for a Tall one, which no shape does today.
 */
import { describe, it, expect, vi } from 'vitest';

vi.mock('../../src/packages/panels/layouts.js', async (importOriginal) => {
  const real = await importOriginal();
  return {
    ...real,
    panelsForLayout: (layout, pageSize, options) => {
      const frames = real.panelsForLayout(layout, pageSize, options);
      // Only the new shape grows: the page's own template (a Tall page) still
      // matches what is saved, so the conversion uses the template path.
      if (pageSize && pageSize.width === 1760) return [...frames, { x: 30, y: 500, w: 300, h: 200 }];
      return frames;
    },
  };
});

const { PAGE_SIZES } = await import('../../src/format/shapes.js');
const { createComic, createObject } = await import('../../src/format/comic.js');
const { planConversion } = await import('../../src/packages/shapes/convert.js');
const { panelsForLayout } = await import('../../src/packages/panels/layouts.js');

/** A Tall comic whose one page is the plain three-panel layout, saved. */
function threePanelComic() {
  const comic = createComic('Three panels');
  const page = comic.pages[0];
  page.layout = '3';
  page.narration = '';
  const frames = panelsForLayout('3', PAGE_SIZES.tall, { titleBar: false, storyText: true });
  page.panels = frames.map((frame, i) => ({ id: `panel_${i}`, ...frame }));
  // A bubble inside the second panel, so it has a panel to follow.
  const inside = frames[1];
  page.objects = [
    createObject('bubble', {
      panelId: 'panel_1',
      x: inside.x + 20,
      y: inside.y + 20,
      w: Math.min(200, inside.w - 40),
      h: Math.min(120, inside.h - 40),
      text: 'Hi',
    }),
  ];
  return comic;
}

describe('planConversion: a template with more panels than the page has', () => {
  it('gives the extra panels a new id instead of throwing', () => {
    const comic = threePanelComic();

    const plan = planConversion(comic, 'wide');

    expect(plan).not.toBeNull();
    const panels = plan.pages[0].panels;
    expect(panels).toHaveLength(4);
    // The three the child had keep their ids.
    expect(panels.slice(0, 3).map((panel) => panel.id)).toEqual(['panel_0', 'panel_1', 'panel_2']);
    // The one the new template added gets an id of its own.
    expect(typeof panels[3].id).toBe('string');
    expect(panels[3].id).toMatch(/^panel_[0-9a-f]{16}$/);
    expect(panels[3].id).not.toBe(panels[0].id);
  });

  it('leaves the comic itself alone', () => {
    const comic = threePanelComic();
    const before = structuredClone(comic);
    planConversion(comic, 'wide');
    expect(comic).toEqual(before);
  });

  it('still puts every object in the panel it belongs to', () => {
    const comic = threePanelComic();
    const plan = planConversion(comic, 'wide');
    const patch = plan.pages[0].objects.find((change) => change.id === comic.pages[0].objects[0].id);
    const destination = plan.pages[0].panels[1];
    expect(patch).toBeDefined();
    // The bubble was inside panel_1, so it lands inside panel_1's new frame.
    expect(patch.patch.x).toBeGreaterThanOrEqual(destination.x - 0.1);
    expect(patch.patch.x).toBeLessThan(destination.x + destination.w);
    expect(patch.patch.y).toBeGreaterThanOrEqual(destination.y - 0.1);
    expect(patch.patch.y).toBeLessThan(destination.y + destination.h);
  });
});
