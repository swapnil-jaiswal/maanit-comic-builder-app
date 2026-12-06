import { describe, expect, it } from 'vitest';
import { PAGE_SIZES, SHAPES } from '../../src/format/shapes.js';
import {
  GUTTER,
  LAYOUTS_BY_SHAPE,
  contentArea,
  layoutFor,
  metricsFor,
  panelsForLayout,
  previewFrames,
  reservesStoryText,
  storyTextBox as layoutsStoryTextBox,
} from '../../src/packages/panels/layouts.js';
import { effectivePanels, frameOf } from '../../src/packages/panels/effective.js';
import { storyTextBox as captionsStoryTextBox } from '../../src/packages/captions/story.js';
import { pagesFromStoryboard } from '../../src/packages/storyboard/plan.js';
import { createComic, createPage } from '../../src/format/comic.js';

const EPS = 1e-6;

/** Tall panelsForLayout, captured from shape-base before piece 2 changed anything. */
const TALL_SNAPSHOT = {
  'splash|f|f': [{ x: 40, y: 40, w: 1160, h: 1674 }],
  'splash|f|t': [{ x: 40, y: 40, w: 1160, h: 1674 }],
  'splash|t|f': [{ x: 40, y: 180, w: 1160, h: 1534 }],
  'splash|t|t': [{ x: 40, y: 180, w: 1160, h: 1534 }],
  '1|f|f': [{ x: 40, y: 40, w: 1160, h: 1674 }],
  '1|f|t': [{ x: 40, y: 40, w: 1160, h: 1224 }],
  '1|t|f': [{ x: 40, y: 180, w: 1160, h: 1534 }],
  '1|t|t': [{ x: 40, y: 180, w: 1160, h: 1084 }],
  '2|f|f': [{ x: 40, y: 40, w: 1160, h: 822 }, { x: 40, y: 892, w: 1160, h: 822 }],
  '2|f|t': [{ x: 40, y: 40, w: 1160, h: 597 }, { x: 40, y: 667, w: 1160, h: 597 }],
  '2|t|f': [{ x: 40, y: 180, w: 1160, h: 752 }, { x: 40, y: 962, w: 1160, h: 752 }],
  '2|t|t': [{ x: 40, y: 180, w: 1160, h: 527 }, { x: 40, y: 737, w: 1160, h: 527 }],
  '3|f|f': [
    { x: 40, y: 40, w: 1160, h: 822 },
    { x: 40, y: 892, w: 565, h: 822 },
    { x: 635, y: 892, w: 565, h: 822 },
  ],
  '3|f|t': [
    { x: 40, y: 40, w: 1160, h: 597 },
    { x: 40, y: 667, w: 565, h: 597 },
    { x: 635, y: 667, w: 565, h: 597 },
  ],
  '3|t|f': [
    { x: 40, y: 180, w: 1160, h: 752 },
    { x: 40, y: 962, w: 565, h: 752 },
    { x: 635, y: 962, w: 565, h: 752 },
  ],
  '3|t|t': [
    { x: 40, y: 180, w: 1160, h: 527 },
    { x: 40, y: 737, w: 565, h: 527 },
    { x: 635, y: 737, w: 565, h: 527 },
  ],
  '4|f|f': [
    { x: 40, y: 40, w: 565, h: 822 },
    { x: 635, y: 40, w: 565, h: 822 },
    { x: 40, y: 892, w: 565, h: 822 },
    { x: 635, y: 892, w: 565, h: 822 },
  ],
  '4|f|t': [
    { x: 40, y: 40, w: 565, h: 597 },
    { x: 635, y: 40, w: 565, h: 597 },
    { x: 40, y: 667, w: 565, h: 597 },
    { x: 635, y: 667, w: 565, h: 597 },
  ],
  '4|t|f': [
    { x: 40, y: 180, w: 565, h: 752 },
    { x: 635, y: 180, w: 565, h: 752 },
    { x: 40, y: 962, w: 565, h: 752 },
    { x: 635, y: 962, w: 565, h: 752 },
  ],
  '4|t|t': [
    { x: 40, y: 180, w: 565, h: 527 },
    { x: 635, y: 180, w: 565, h: 527 },
    { x: 40, y: 737, w: 565, h: 527 },
    { x: 635, y: 737, w: 565, h: 527 },
  ],
};

function overlap(a, b) {
  return a.x < b.x + b.w - EPS && b.x < a.x + a.w - EPS && a.y < b.y + b.h - EPS && b.y < a.y + a.h - EPS;
}

function gapBetween(a, b) {
  const gapX = Math.max(b.x - (a.x + a.w), a.x - (b.x + b.w));
  const gapY = Math.max(b.y - (a.y + a.h), a.y - (b.y + b.h));
  return Math.max(gapX, gapY);
}

describe('tall layouts are byte-identical to shape-base', () => {
  it('gives the same rectangles for splash, 1, 2, 3, 4 with and without the reserved blocks', () => {
    for (const [key, rects] of Object.entries(TALL_SNAPSHOT)) {
      const [layout, titleBar, storyText] = key.split('|');
      expect(panelsForLayout(layout, PAGE_SIZES.tall, { titleBar: titleBar === 't', storyText: storyText === 't' }))
        .toEqual(rects);
    }
  });
});

describe('metricsFor', () => {
  it('gives margin, gutter, title bar and story text for each shape', () => {
    expect(metricsFor(PAGE_SIZES.tall)).toEqual({ margin: 40, gutter: 30, titleBar: 110, storyText: 420 });
    expect(metricsFor(PAGE_SIZES.wide)).toEqual({ margin: 30, gutter: 24, titleBar: 90, storyText: 200 });
    expect(metricsFor(PAGE_SIZES.square)).toEqual({ margin: 36, gutter: 28, titleBar: 100, storyText: 300 });
  });
});

describe('wide and square layouts', () => {
  it('keeps every panel inside the content area, without overlap and with a full gutter', () => {
    for (const shape of ['wide', 'square']) {
      const size = PAGE_SIZES[shape];
      const { gutter } = metricsFor(size);
      for (const layout of LAYOUTS_BY_SHAPE[shape]) {
        for (const titleBar of [false, true]) {
          for (const storyText of [false, true]) {
            const rects = panelsForLayout(layout, size, {
              titleBar,
              storyText: reservesStoryText(layout) ? storyText : false,
            });
            const area = contentArea(size, { titleBar, storyText: reservesStoryText(layout) ? storyText : false });
            expect(rects.length).toBeGreaterThan(0);
            for (const r of rects) {
              expect(r.w).toBeGreaterThan(0);
              expect(r.h).toBeGreaterThan(0);
              expect(r.x).toBeGreaterThanOrEqual(area.x - EPS);
              expect(r.y).toBeGreaterThanOrEqual(area.y - EPS);
              expect(r.x + r.w).toBeLessThanOrEqual(area.x + area.w + EPS);
              expect(r.y + r.h).toBeLessThanOrEqual(area.y + area.h + EPS);
            }
            for (let i = 0; i < rects.length; i++) {
              for (let j = i + 1; j < rects.length; j++) {
                expect(overlap(rects[i], rects[j])).toBe(false);
                expect(gapBetween(rects[i], rects[j])).toBeGreaterThanOrEqual(gutter - 0.5);
              }
            }
          }
        }
      }
    }
  });

  it('splits w2 into two equal panels side by side', () => {
    const size = PAGE_SIZES.wide;
    const { gutter } = metricsFor(size);
    const area = contentArea(size, { titleBar: false, storyText: false });
    const [left, right] = panelsForLayout('w2', size, { titleBar: false, storyText: false });
    expect(left.y).toBe(right.y);
    expect(left.h).toBe(area.h);
    expect(right.h).toBe(area.h);
    expect(left.w).toBeCloseTo(right.w, 6);
    expect(left.w).toBeCloseTo((area.w - gutter) / 2, 6);
    expect(right.x).toBeCloseTo(left.x + left.w + gutter, 6);
    expect(left.x).toBeCloseTo(area.x, 6);
  });

  it('splits w3 into three equal columns side by side, the full content height', () => {
    const size = PAGE_SIZES.wide;
    const { gutter } = metricsFor(size);
    const area = contentArea(size, { titleBar: false, storyText: false });
    const rects = panelsForLayout('w3', size, { titleBar: false, storyText: false });
    expect(rects).toHaveLength(3);
    for (const r of rects) {
      expect(r.y).toBe(area.y);
      expect(r.h).toBe(area.h);
    }
    for (let i = 1; i < rects.length; i++) expect(rects[i].x).toBeGreaterThan(rects[i - 1].x);
    const widths = rects.map((r) => r.w);
    expect(Math.max(...widths) - Math.min(...widths)).toBeLessThanOrEqual(1);
    expect(rects[0].x).toBeCloseTo(area.x, 6);
    expect(rects[1].x).toBeCloseTo(rects[0].x + rects[0].w + gutter, 6);
    expect(rects[2].x).toBeCloseTo(rects[1].x + rects[1].w + gutter, 6);
    expect(rects[2].x + rects[2].w).toBeCloseTo(area.x + area.w, 6);
  });

  it('places the three w3 columns at 551/551/550 from x 30 with the wide metrics', () => {
    const rects = panelsForLayout('w3', PAGE_SIZES.wide, { titleBar: false, storyText: false });
    const wanted = [
      { x: 30, w: 551 },
      { x: 605, w: 551 },
      { x: 1180, w: 550 },
    ];
    rects.forEach((r, i) => {
      expect(Math.abs(r.x - wanted[i].x)).toBeLessThanOrEqual(1);
      expect(Math.abs(r.w - wanted[i].w)).toBeLessThanOrEqual(1);
    });
  });

  it('keeps w3 full-height columns when the title bar and story text take their room', () => {
    const size = PAGE_SIZES.wide;
    for (const titleBar of [false, true]) {
      for (const storyText of [false, true]) {
        const area = contentArea(size, { titleBar, storyText });
        const rects = panelsForLayout('w3', size, { titleBar, storyText });
        expect(rects).toHaveLength(3);
        for (const r of rects) {
          expect(r.y).toBe(area.y);
          expect(r.h).toBe(area.h);
        }
      }
    }
  });

  it('splits w3b into one full-height panel on the left and two stacked on the right', () => {
    const size = PAGE_SIZES.wide;
    const { gutter } = metricsFor(size);
    const area = contentArea(size, { titleBar: false, storyText: false });
    const [left, top, bottom] = panelsForLayout('w3b', size, { titleBar: false, storyText: false });
    expect(left.y).toBe(area.y);
    expect(left.h).toBe(area.h);
    expect(left.x).toBe(area.x);
    expect(top.x).toBeCloseTo(left.x + left.w + gutter, 6);
    expect(top.y).toBe(area.y);
    expect(bottom.x).toBeCloseTo(top.x, 6);
    expect(top.w).toBeCloseTo(bottom.w, 6);
    expect(top.w).toBeCloseTo(area.x + area.w - top.x, 6);
    expect(bottom.y).toBeCloseTo(top.y + top.h + gutter, 6);
    expect(bottom.y + bottom.h).toBeCloseTo(area.y + area.h, 6);
    expect(top.h).toBeCloseTo(bottom.h, 6);
  });
});

describe('LAYOUTS_BY_SHAPE', () => {
  it('lists exactly the layouts of each shape', () => {
    expect(LAYOUTS_BY_SHAPE).toEqual({
      tall: ['splash', '1', '2', '3', '4'],
      wide: ['splash', '1', 'w2', 'w3', 'w3b', '4'],
      square: ['splash', '1', 's2', '3', '4'],
    });
  });
});

describe('layoutFor', () => {
  it('picks the layout of the target shape with the same number of panels', () => {
    expect(layoutFor('2', 'wide')).toBe('w2');
    expect(layoutFor('3', 'wide')).toBe('w3');
    expect(layoutFor('2', 'square')).toBe('s2');
    expect(layoutFor('3', 'square')).toBe('3');
    expect(layoutFor('w2', 'tall')).toBe('2');
    expect(layoutFor('s2', 'tall')).toBe('2');
    expect(layoutFor('w3', 'tall')).toBe('3');
    expect(layoutFor('w3b', 'tall')).toBe('3');
    for (const shape of SHAPES) {
      for (const layout of ['splash', '1', '4']) expect(layoutFor(layout, shape)).toBe(layout);
      expect(LAYOUTS_BY_SHAPE[shape]).toContain(layoutFor('2', shape));
      expect(LAYOUTS_BY_SHAPE[shape]).toContain(layoutFor('3', shape));
    }
  });
});

describe('captions storyTextBox', () => {
  it('is the panels package story box for all three shapes', () => {
    for (const shape of SHAPES) {
      const size = PAGE_SIZES[shape];
      for (const layout of LAYOUTS_BY_SHAPE[shape]) {
        expect(captionsStoryTextBox(size, layout)).toEqual(layoutsStoryTextBox(size, layout));
      }
    }
  });

  it('uses the shape metrics, not the tall numbers', () => {
    expect(layoutsStoryTextBox(PAGE_SIZES.wide, '2')).toEqual({ x: 30, y: 760, w: 1700, h: 200 });
    expect(layoutsStoryTextBox(PAGE_SIZES.square, '2')).toEqual({ x: 36, y: 904, w: 1168, h: 300 });
  });
});

describe('previewFrames', () => {
  it('keeps the aspect of the shape it draws', () => {
    for (const shape of SHAPES) {
      const page = PAGE_SIZES[shape];
      for (const layout of LAYOUTS_BY_SHAPE[shape]) {
        const frames = previewFrames(layout, shape);
        const maxX = Math.max(...frames.map((r) => r.x + r.w));
        const maxY = Math.max(...frames.map((r) => r.y + r.h));
        const minX = Math.min(...frames.map((r) => r.x));
        const minY = Math.min(...frames.map((r) => r.y));
        const drew = (maxX - minX) / (maxY - minY);
        const wanted = page.width / page.height;
        expect(Math.abs(drew / wanted - 1)).toBeLessThan(0.01);
      }
    }
  });
});

describe('effectivePanels', () => {
  it('gives the layout frames, with no ids, for a page with no saved panels', () => {
    const comic = createComic();
    const page = { ...createPage('story', '3'), panels: [] };
    const frames = effectivePanels(comic, page);
    const wanted = panelsForLayout('3', comic.page, { titleBar: false, storyText: true })
      .map((r) => ({ id: null, x: r.x, y: r.y, w: r.w, h: r.h }));
    expect(frames).toEqual(wanted);
    for (const frame of frames) expect(frame.id).toBeNull();
  });

  it('gives the saved panels back when the page has some', () => {
    const comic = createComic();
    const saved = [
      { id: 'panel_a', x: 10, y: 20, w: 300, h: 400 },
      { id: 'panel_b', x: 330, y: 20, w: 300, h: 400 },
    ];
    const page = { ...createPage('story', '2'), panels: saved };
    expect(effectivePanels(comic, page)).toEqual(saved);
  });
});

describe('frameOf', () => {
  const frames = [
    { x: 0, y: 0, w: 100, h: 100 },
    { x: 100, y: 0, w: 100, h: 100 },
  ];

  it('finds the frame the object sits in', () => {
    expect(frameOf({ x: 20, y: 20, w: 60, h: 60 }, frames)).toBe(0);
    expect(frameOf({ x: 120, y: 20, w: 60, h: 60 }, frames)).toBe(1);
  });

  it('says no frame when the object spans two', () => {
    expect(frameOf({ x: 80, y: 20, w: 80, h: 60 }, frames)).toBe(-1);
  });

  it('uses the rotated bounds, turning about the top left corner', () => {
    const standing = { x: 105, y: 10, w: 20, h: 60 };
    expect(frameOf(standing, frames)).toBe(1);
    expect(frameOf({ ...standing, rotation: 90 }, frames)).toBe(0);
  });
});

describe('storyboard on a wide comic', () => {
  it('uses only the wide layouts, with the wide rectangles', () => {
    const board = {
      panelsPerPage: 3,
      beats: [0, 1, 2, 3].map((i) => ({ id: `beat_${i}`, what: `Beat ${i}`, lines: [] })),
    };
    const pages = pagesFromStoryboard(board, PAGE_SIZES.wide, []);
    expect(pages.map((p) => p.layout)).toEqual(['w3', '1']);
    for (const page of pages) {
      expect(LAYOUTS_BY_SHAPE.wide).toContain(page.layout);
      const rects = panelsForLayout(page.layout, PAGE_SIZES.wide, {
        titleBar: false,
        storyText: reservesStoryText(page.layout),
      });
      page.beats.forEach((beat, i) => expect(beat.panel).toEqual(rects[i]));
    }
  });
});

// A guard so a future edit of GUTTER fails here rather than in the geometry above.
describe('gutters', () => {
  it('stays above half a gutter in every layout of every shape', () => {
    expect(GUTTER).toBe(30);
    for (const shape of SHAPES) {
      const { gutter } = metricsFor(PAGE_SIZES[shape]);
      const rects = panelsForLayout('4', PAGE_SIZES[shape], { titleBar: false, storyText: false });
      for (let i = 0; i < rects.length; i++) {
        for (let j = i + 1; j < rects.length; j++) {
          if (overlap(rects[i], rects[j])) continue;
          expect(gapBetween(rects[i], rects[j])).toBeGreaterThanOrEqual(gutter - 0.5);
        }
      }
    }
  });
});
