/**
 * Reading stops for the phone reader (page shapes piece 10, plan v2 section 7).
 *
 * A "stop" is one rectangle the reader shows at a time on a phone held
 * upright: the title bar, one picture, the narration block. The numbers are
 * fractions of the page (0..1, four decimals) so the reader needs no page
 * units and no shape knowledge of its own.
 *
 * These are plain data tests: no DOM, no browser. The wide fixture
 * (test/fixtures/wide-3page.json, piece 3) is the comic the plan asked for.
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it, expect } from 'vitest';
import { readingStops } from '../../src/packages/publish/panelOrder.js';
import { publicationJson, publicationStops } from '../../src/packages/publish/publication.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const WIDE = JSON.parse(readFileSync(join(HERE, '..', 'fixtures', 'wide-3page.json'), 'utf8'));

/** A fresh copy of the wide fixture, so a test can change one page. */
function wideComic() {
  return JSON.parse(JSON.stringify(WIDE));
}

/** A comic with one page, in the shape given (defaults to Tall). */
function comicWith(pageShape, pageChanges = {}) {
  const size = pageShape || { width: 1240, height: 1754 };
  return {
    page: { width: size.width, height: size.height },
    pages: [
      {
        id: 'page_1',
        kind: 'story',
        layout: '4',
        titleBar: null,
        narration: '',
        dialogue: [],
        panels: [],
        objects: [],
        ...pageChanges,
      },
    ],
  };
}

/** Four decimals, as the reader stores them. */
function round4(value) {
  return Math.round(value * 10000) / 10000;
}

describe('readingStops: the wide fixture, page 2 (w3, three saved panels)', () => {
  const comic = wideComic();
  const page = comic.pages[1];
  const stops = readingStops(comic, page);

  it('has no title stop (this page has no title bar)', () => {
    expect(stops.filter((s) => s.kind === 'title')).toHaveLength(0);
    expect(stops).toHaveLength(3);
  });

  it('reads the three panels left to right', () => {
    expect(stops.map((s) => s.kind)).toEqual(['panel', 'panel', 'panel']);
    expect(stops[0].x).toBe(round4(30 / 1760));
    expect(stops[1].x).toBe(round4(605 / 1760));
    expect(stops[2].x).toBe(round4(1180 / 1760));
    // One row: same top, same height.
    expect(stops[1].y).toBe(stops[0].y);
    expect(stops[2].y).toBe(stops[0].y);
    expect(stops[1].h).toBe(stops[0].h);
  });

  it('gives the panel rectangles as page fractions', () => {
    expect(stops[0]).toEqual({ x: 0.017, y: 0.0303, w: 0.3131, h: 0.7131, kind: 'panel' });
    expect(stops[1]).toEqual({ x: 0.3438, y: 0.0303, w: 0.3131, h: 0.7131, kind: 'panel' });
    // The last column takes the remainder, so it is one unit narrower.
    expect(stops[2]).toEqual({ x: 0.6705, y: 0.0303, w: 0.3125, h: 0.7131, kind: 'panel' });
  });

  it('keeps every number a fraction of the page, in 0..1, four decimals', () => {
    for (const stop of stops) {
      for (const key of ['x', 'y', 'w', 'h']) {
        expect(stop[key]).toBeGreaterThanOrEqual(0);
        expect(stop[key]).toBeLessThanOrEqual(1);
        expect(stop[key]).toBe(round4(stop[key]));
      }
      expect(['title', 'panel', 'story']).toContain(stop.kind);
    }
  });

  it('grows a stop to include its bubble tail', () => {
    // Each panel of the fixture has a sticker and a speech bubble whose tail
    // hangs below the bubble box: the stop must hold the tail, not just the box.
    const bubbles = page.objects.filter((o) => o.type === 'bubble');
    expect(bubbles).toHaveLength(3);
    bubbles.forEach((bubble, i) => {
      const tailX = round4((bubble.x + bubble.tail.x) / 1760);
      const tailY = round4((bubble.y + bubble.tail.y) / 990);
      const stop = stops[i];
      expect(tailX).toBeGreaterThanOrEqual(stop.x);
      expect(tailX).toBeLessThanOrEqual(stop.x + stop.w);
      expect(tailY).toBeGreaterThanOrEqual(stop.y);
      expect(tailY).toBeLessThanOrEqual(stop.y + stop.h);
    });
  });
});

describe('readingStops: a tail that sticks out of a saved panel', () => {
  const comic = comicWith({ width: 1240, height: 1754 }, {
    layout: '1',
    panels: [{ id: 'panel_a', x: 100, y: 100, w: 400, h: 300 }],
    objects: [
      {
        id: 'bubble_a',
        type: 'bubble',
        panelId: 'panel_a',
        x: 150,
        y: 150,
        w: 200,
        h: 120,
        rotation: 0,
        text: 'Down here!',
        tail: { x: 100, y: 400 },
      },
    ],
  });
  const [stop] = readingStops(comic, comic.pages[0]);

  it('reaches the tail point, past the bottom of the panel', () => {
    // The tail sits at page y = 150 + 400 = 550; the panel ends at 400.
    expect(stop.y + stop.h).toBeGreaterThanOrEqual(round4(550 / 1754));
    expect(stop.y).toBe(round4(100 / 1754));
    expect(stop.x).toBe(round4(100 / 1240));
  });

  it('does not grow a stop for the bubble box alone', () => {
    // The bubble box ends at y = 270, well above the panel bottom of 400.
    expect(stop.y + stop.h).toBe(round4(550 / 1754));
  });
});

describe('readingStops: an implicit layout (no saved panels)', () => {
  it('reads the four pictures of layout 4 in row order, narration last', () => {
    const comic = wideComic();
    const page = comic.pages[2]; // layout 4, no panels, narration text
    const stops = readingStops(comic, page);
    expect(stops.map((s) => s.kind)).toEqual(['panel', 'panel', 'panel', 'panel', 'story']);
    // Row 1 left, row 1 right, row 2 left, row 2 right.
    expect(stops[0].x).toBeLessThan(stops[1].x);
    expect(stops[1].y).toBe(stops[0].y);
    expect(stops[2].y).toBeGreaterThan(stops[0].y);
    expect(stops[2].x).toBe(stops[0].x);
    expect(stops[3].x).toBe(stops[1].x);
    expect(stops[3].y).toBe(stops[2].y);
    expect(stops[0].x).toBe(round4(30 / 1760));
    expect(stops[1].x).toBe(round4(892 / 1760));
    expect(stops[2].y).toBe(round4(395 / 990));
    expect(stops[3]).toEqual({ x: 0.5068, y: 0.399, w: 0.4761, h: 0.3444, kind: 'panel' });
    // The narration block sits at the bottom of the page.
    expect(stops[4]).toEqual({ x: 0.017, y: 0.7677, w: 0.9659, h: 0.202, kind: 'story' });
    // The character stands in the last picture, so nothing is missed.
    expect(page.uncovered).toBeUndefined();
  });

  it('reads the tall layout 3 top, then left, then right', () => {
    const comic = comicWith(null, { layout: '3' });
    const stops = readingStops(comic, comic.pages[0]);
    expect(stops).toHaveLength(3);
    expect(stops[0].w).toBe(round4(1160 / 1240));
    expect(stops[0].y).toBe(round4(40 / 1754));
    expect(stops[1].x).toBe(round4(40 / 1240));
    expect(stops[2].x).toBe(round4(635 / 1240));
    expect(stops[1].y).toBe(stops[2].y);
    expect(stops[1].y).toBeGreaterThan(stops[0].y);
  });

  it('reads w3b big-left, then right-top, then right-bottom', () => {
    const comic = wideComic();
    const page = comic.pages[1];
    page.layout = 'w3b';
    page.panels = [];
    // The fixture's three objects were placed for w3 and would each widen a
    // stop here; the order of the frames is what this test is about.
    page.objects = [];
    const stops = readingStops(comic, page);
    expect(stops.map((s) => s.kind)).toEqual(['panel', 'panel', 'panel']);
    // The big picture on the left is the whole height.
    expect(stops[0]).toEqual({ x: 0.017, y: 0.0303, w: 0.4761, h: 0.7131, kind: 'panel' });
    expect(stops[1]).toEqual({ x: 0.5068, y: 0.0303, w: 0.4761, h: 0.3444, kind: 'panel' });
    expect(stops[2]).toEqual({ x: 0.5068, y: 0.399, w: 0.4761, h: 0.3444, kind: 'panel' });
    // The w3b order is not "left to right first": the big picture wins.
    expect(stops[0].h).toBeGreaterThan(stops[1].h);
  });

  it('reads w3 (three across) left to right on a layout with no saved panels', () => {
    const comic = wideComic();
    const page = comic.pages[1];
    page.panels = [];
    const stops = readingStops(comic, page);
    expect(stops.map((s) => s.kind)).toEqual(['panel', 'panel', 'panel']);
    expect(stops[0].x).toBeLessThan(stops[1].x);
    expect(stops[1].x).toBeLessThan(stops[2].x);
    expect(stops[1].y).toBe(stops[0].y);
    expect(stops[2].y).toBe(stops[0].y);
  });
});

describe('readingStops: real-world page shapes', () => {
  it('reads saved panels in visual order even when the array is reversed', () => {
    const comic = wideComic();
    const page = comic.pages[1];
    page.panels = page.panels.slice().reverse();
    const stops = readingStops(comic, page);
    expect(stops.map((s) => s.x)).toEqual([
      round4(30 / 1760),
      round4(605 / 1760),
      round4(1180 / 1760),
    ]);
    expect(page.panels.map((p) => p.id)).toEqual([
      'panel_wide_w3_3',
      'panel_wide_w3_2',
      'panel_wide_w3_1',
    ]);
  });

  it('gives a splash page one whole stop', () => {
    const comic = comicWith({ width: 1760, height: 990 }, { layout: 'splash' });
    const stops = readingStops(comic, comic.pages[0]);
    expect(stops).toEqual([{ x: 0, y: 0, w: 1, h: 1, kind: 'panel' }]);
  });

  it('gives a page with no frames one whole stop', () => {
    const comic = comicWith({ width: 1760, height: 990 }, { layout: '', panels: [] });
    expect(readingStops(comic, comic.pages[0])).toEqual([{ x: 0, y: 0, w: 1, h: 1, kind: 'panel' }]);
  });

  it('puts a title bar with text first, and leaves an empty one out', () => {
    const comic = wideComic();
    const page = comic.pages[1];
    page.layout = '1';
    page.panels = [];
    page.titleBar = { text: 'Mia lands', color: '#1e88e5' };
    const stops = readingStops(comic, page);
    expect(stops.map((s) => s.kind)).toEqual(['title', 'panel']);
    // The title band is drawn edge to edge from the page's top-left corner,
    // so the stop starts there too: measuring from the margin cut the tops
    // off the title letters (review fix 2).
    expect(stops[0]).toEqual({ x: 0, y: 0, w: 1, h: 0.0909, kind: 'title' });

    page.titleBar = { text: '   ', color: '#1e88e5' };
    const noTitle = readingStops(comic, page);
    expect(noTitle.map((s) => s.kind)).toEqual(['panel']);
  });

  it('starts a Tall page\'s title stop at the corner and reaches the band height', () => {
    const comic = comicWith(null, { layout: '4', titleBar: { text: 'My Tall Adventure', color: '#7fd3ff' } });
    const [title] = readingStops(comic, comic.pages[0]);
    // Tall's title bar is 110 units of a 1754-unit page.
    expect(title).toEqual({ x: 0, y: 0, w: 1, h: round4(110 / 1754), kind: 'title' });
  });

  it('adds no story stop when there is nothing to read', () => {
    const comic = comicWith(null, { layout: '4', narration: '  ', dialogue: [{ speaker: 'Mia', text: ' ' }] });
    const stops = readingStops(comic, comic.pages[0]);
    expect(stops).toHaveLength(4);
    expect(stops.every((s) => s.kind === 'panel')).toBe(true);
  });

  it('adds a story stop for a line of dialogue only', () => {
    const comic = comicWith(null, { layout: '1', dialogue: [{ speaker: 'Mia', text: 'Hello!' }] });
    const stops = readingStops(comic, comic.pages[0]);
    expect(stops.map((s) => s.kind)).toEqual(['panel', 'story']);
  });

  it('flags the page when an object is in no stop at all', () => {
    // One saved panel on the left, and a sticker on the right that belongs to
    // no panel: the reader must offer the whole page instead of hiding it.
    const comic = comicWith({ width: 1240, height: 1754 }, {
      layout: '1',
      panels: [{ id: 'panel_left', x: 100, y: 100, w: 400, h: 300 }],
      objects: [{ id: 'far', type: 'sticker', panelId: null, x: 1100, y: 900, w: 100, h: 100, rotation: 0 }],
    });
    const page = comic.pages[0];
    const stops = readingStops(comic, page);
    expect(stops).toHaveLength(1);
    expect(page.uncovered).toBe(true);
  });

  it('flags a page when art spills outside every stop, even though its middle is in one', () => {
    // The review's example: a Wide w3 page and a 1760 x 990 sticker pinned to
    // no panel. Its middle sits in the middle picture, so the centre-only
    // check called it covered and nothing showed the child's art whole.
    const comic = wideComic();
    const page = comic.pages[1];
    page.objects = [{
      id: 'obj_wide_big', type: 'sticker', panelId: null, x: 0, y: 0, w: 1760, h: 990, rotation: 0,
    }];
    const stops = readingStops(comic, page);
    expect(stops.map((s) => s.kind)).toEqual(['panel', 'panel', 'panel']);
    expect(page.uncovered).toBe(true);
  });

  it('flags a page whose picture spans the gutter between two panels', () => {
    // An unpinned picture over both left panels: its middle sits in the left
    // one, but 100 units of it (the gutter) are in no stop at all.
    const comic = comicWith({ width: 1240, height: 1754 }, {
      layout: '1',
      panels: [
        { id: 'panel_left', x: 100, y: 100, w: 400, h: 300 },
        { id: 'panel_right', x: 600, y: 100, w: 400, h: 300 },
      ],
      objects: [{
        id: 'obj_across', type: 'sticker', panelId: null, x: 100, y: 100, w: 600, h: 300, rotation: 0,
      }],
    });
    const page = comic.pages[0];
    readingStops(comic, page);
    expect(page.uncovered).toBe(true);
  });

  it('adds the whole page as the last stop when art spills outside the panels', () => {
    const comic = wideComic();
    comic.pages[1].objects = [{
      id: 'obj_wide_big', type: 'sticker', panelId: null, x: 0, y: 0, w: 1760, h: 990, rotation: 0,
    }];
    const { stops } = publicationStops(comic);
    expect(stops[1].at(-1)).toEqual({ x: 0, y: 0, w: 1, h: 1, kind: 'whole' });
  });

  it('does not flag a page whose objects all sit in a stop', () => {
    const comic = comicWith({ width: 1240, height: 1754 }, {
      layout: '1',
      panels: [{ id: 'panel_a', x: 100, y: 100, w: 400, h: 300 }],
      objects: [{ id: 'in', type: 'sticker', panelId: null, x: 200, y: 150, w: 100, h: 100, rotation: 0 }],
    });
    const page = comic.pages[0];
    readingStops(comic, page);
    expect(page.uncovered).toBeUndefined();
  });
});

describe('publication.json carries the stops', () => {
  const comic = wideComic();
  const { pageSize, stops } = publicationStops(comic);
  const doc = JSON.parse(
    publicationJson({ title: 'Wide test comic', credit: 'MJ', pages: 3, date: new Date(2026, 11, 6), pageSize, stops }),
  );

  it('names the page size once, for the whole publication', () => {
    expect(doc.pageSize).toEqual({ width: 1760, height: 990 });
  });

  it('has one stop list per page', () => {
    expect(doc.stops).toHaveLength(3);
    expect(doc.stops[0]).toHaveLength(2); // title bar, then the splash
    expect(doc.stops[1]).toHaveLength(3);
    expect(doc.stops[2]).toHaveLength(5); // four pictures and the narration
  });

  it('writes each stop as fractions of the page', () => {
    expect(doc.stops[1][0]).toEqual({ x: 0.017, y: 0.0303, w: 0.3131, h: 0.7131, kind: 'panel' });
    expect(doc.stops[2][4].kind).toBe('story');
  });

  it('leaves the comic itself untouched', () => {
    expect(JSON.stringify(comic)).toBe(JSON.stringify(WIDE));
  });

  it('still writes the old fields', () => {
    expect(doc.format).toBe('comic-studio-publication');
    expect(doc.title).toBe('Wide test comic');
    expect(doc.pages).toBe(3);
    expect(doc.published).toBe('2026-12-06');
  });
});
