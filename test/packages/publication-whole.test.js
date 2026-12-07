/**
 * The whole-page stop a phone reader falls back on (page shapes piece 15,
 * lead fix on publication.js).
 *
 * readingStops flags a page `uncovered` when something on it sits in no stop at
 * all. The reader then has no picture that shows that thing, so publishing adds
 * one last stop, the whole page, at the very end of the list: the child reads
 * the pictures first and the missed drawing last, and nothing is hidden.
 *
 * Plain data tests: no DOM, no browser.
 */
import { describe, it, expect } from 'vitest';
import { readingStops } from '../../src/packages/publish/panelOrder.js';
import { publicationJson, publicationStops } from '../../src/packages/publish/publication.js';

/** The whole page as the reader's last stop, in fractions. */
const WHOLE = { x: 0, y: 0, w: 1, h: 1, kind: 'whole' };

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

/** One saved panel on the left and a sticker on the right, outside every stop. */
function uncoveredComic() {
  return comicWith({ width: 1240, height: 1754 }, {
    layout: '1',
    panels: [{ id: 'panel_left', x: 100, y: 100, w: 400, h: 300 }],
    objects: [
      { id: 'in', type: 'sticker', panelId: 'panel_left', x: 200, y: 150, w: 100, h: 100, rotation: 0 },
      { id: 'far', type: 'sticker', panelId: null, x: 1100, y: 900, w: 100, h: 100, rotation: 0 },
    ],
  });
}

describe('publicationStops: an uncovered page gets the whole page last', () => {
  it('appends one whole-page stop after the page\'s own stops', () => {
    const comic = uncoveredComic();
    const { stops } = publicationStops(comic);
    expect(stops[0]).toHaveLength(2);
    expect(stops[0][0].kind).toBe('panel');
    expect(stops[0][1]).toEqual(WHOLE);
  });

  it('is the last stop, so the child reads the pictures first', () => {
    const comic = uncoveredComic();
    comic.pages[0].narration = 'Mia steps out of the pod.';
    const { stops } = publicationStops(comic);
    // panel, the narration block, then the whole page.
    expect(stops[0].map((stop) => stop.kind)).toEqual(['panel', 'story', 'whole']);
    expect(stops[0][stops[0].length - 1]).toEqual(WHOLE);
  });

  it('leaves a page with nothing missed exactly as readingStops made it', () => {
    const comic = comicWith({ width: 1760, height: 990 }, { layout: '4' });
    const own = readingStops(comic, { ...comic.pages[0] });
    const { stops } = publicationStops(comic);
    expect(stops[0].some((stop) => stop.kind === 'whole')).toBe(false);
    expect(stops[0]).toEqual(own);
  });

  it('does not add a second whole-page stop to a splash page or other comic', () => {
    // A splash page is already one whole-page stop; a page that missed nothing
    // must not grow a second one.
    const comic = comicWith({ width: 1240, height: 1754 }, {
      layout: 'splash',
      objects: [{ id: 'far', type: 'sticker', panelId: null, x: 1100, y: 1600, w: 100, h: 100, rotation: 0 }],
    });
    const { stops } = publicationStops(comic);
    expect(stops[0].filter((stop) => stop.x === 0 && stop.y === 0 && stop.w === 1 && stop.h === 1)).toHaveLength(1);
  });

  it('never changes the comic it publishes', () => {
    const comic = uncoveredComic();
    const before = JSON.stringify(comic);
    publicationStops(comic);
    expect(JSON.stringify(comic)).toBe(before);
    expect(comic.pages[0].uncovered).toBeUndefined();
  });

  it('writes the whole stop into publication.json', () => {
    const comic = uncoveredComic();
    const { pageSize, stops } = publicationStops(comic);
    const doc = JSON.parse(
      publicationJson({ title: 'Missed one', credit: 'MJ', pages: 1, date: new Date(2026, 11, 6), pageSize, stops }),
    );
    expect(doc.stops[0][doc.stops[0].length - 1]).toEqual(WHOLE);
  });
});

// ---------------------------------------------------------------------------
// A flipbook on the page (flipbook plan piece P9)
// ---------------------------------------------------------------------------

/** One flipbook object, as the page draws it: a box in page units. */
function flipbookBox(x, y, w = 400, h = 300) {
  return { id: 'obj_flip', type: 'flipbook', x, y, w, h, rotation: 0, frames: [] };
}

describe('publicationStops: a page with a flipbook', () => {
  it('reads a flipbook inside a panel like anything else in that panel', () => {
    const comic = comicWith({ width: 1240, height: 1754 }, {
      layout: '1',
      panels: [{ id: 'panel_left', x: 100, y: 100, w: 600, h: 500 }],
      objects: [flipbookBox(200, 150)],
    });
    const { stops } = publicationStops(comic);
    // The panel holds the flipbook, so no part of the page is hidden.
    expect(stops[0].some((stop) => stop.kind === 'whole')).toBe(false);
    expect(stops[0]).toEqual(readingStops(comic, { ...comic.pages[0] }));
  });

  it('adds the whole page when the flipbook is outside every stop', () => {
    const comic = comicWith({ width: 1240, height: 1754 }, {
      layout: '1',
      panels: [{ id: 'panel_left', x: 100, y: 100, w: 400, h: 300 }],
      objects: [flipbookBox(1000, 1400, 200, 150)],
    });
    const { stops } = publicationStops(comic);
    // The moving picture must be readable too, so the page comes last.
    expect(stops[0][stops[0].length - 1]).toEqual(WHOLE);
  });

  it('carries the flip data next to the stops without changing them', () => {
    const comic = uncoveredComic();
    const { pageSize, stops } = publicationStops(comic);
    const books = [{ page: 0, x: 1, y: 2, w: 3, h: 4, book: { fps: 12, loop: true, pingpong: false, frames: [{ hold: 1, strokes: [] }], actors: [] } }];
    const doc = JSON.parse(publicationJson({
      title: 'Moving', credit: 'MJ', pages: 1, date: new Date(2026, 11, 6), pageSize, stops, flipbooks: books,
    }));
    expect(doc.stops).toEqual(stops);
    expect(doc.flipbooks).toEqual(books);
  });
});
