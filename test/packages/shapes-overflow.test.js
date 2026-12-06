/**
 * Piece 5: the overflow warnings shown before a page changes shape.
 *
 * The plan object is built by hand here (conversion itself is piece 4), so the
 * test states exactly what a plan hands to checkOverflow: the new page size,
 * each page's new layout and the new box of every object that moved.
 *
 * The bounds come from the plan (section 4 of PAGE-SHAPES-PLAN.md): story text
 * must fit at 16 in the new story box, the title bar text at its fixed 60 must
 * be narrower than the new page minus two margins, and a text object must fit
 * at 8 in its new box.
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { migrateComic } from '../../src/format/comic.js';
import { PAGE_SIZES } from '../../src/format/shapes.js';
import { checkOverflow } from '../../src/packages/shapes/overflow.js';

const here = dirname(fileURLToPath(import.meta.url));
const legacyJson = JSON.parse(readFileSync(join(here, '..', 'fixtures', 'tall-legacy-v2.json'), 'utf8'));

/** A fresh v3 copy of the checked-in old Tall comic, page 2 is the 20-line page. */
const legacy = () => migrateComic(structuredClone(legacyJson));

/** A plan with the given pages and no object moves. */
const planFor = (shape, pageIds, objects = {}) => ({
  pageSize: PAGE_SIZES[shape],
  pages: pageIds.map((pageId) => ({
    pageId,
    layout: '4',
    panels: [],
    objects: objects[pageId] || [],
  })),
});

/** Thirty words, enough that a 40 x 20 box cannot show them at size 8. */
const THIRTY_WORDS = Array.from({ length: 30 }, (_, i) => `word${i + 1}`).join(' ');

describe('checkOverflow: story text', () => {
  it('warns once for the 20-line dialogue page on Wide', () => {
    const comic = legacy();
    expect(checkOverflow(comic, planFor('wide', ['page_legacy_2']))).toEqual([
      { pageId: 'page_legacy_2', pageNumber: 2, kind: 'story-text' },
    ]);
  });

  it('warns once for the 20-line dialogue page on Square', () => {
    const comic = legacy();
    expect(checkOverflow(comic, planFor('square', ['page_legacy_2']))).toEqual([
      { pageId: 'page_legacy_2', pageNumber: 2, kind: 'story-text' },
    ]);
  });

  it('does not warn for the same page on Tall, whose story box is 420 high', () => {
    const comic = legacy();
    expect(checkOverflow(comic, planFor('tall', ['page_legacy_2']))).toEqual([]);
  });

  it('does not warn for a two-line narration', () => {
    const comic = legacy();
    const page = comic.pages[1];
    page.narration = 'Two short lines of words.\nBoth of them fit easily.';
    page.dialogue = [];
    expect(checkOverflow(comic, planFor('wide', ['page_legacy_2']))).toEqual([]);
  });
});

describe('checkOverflow: title bar', () => {
  it('warns for a 60-character title on Square', () => {
    const title = 'Mia and Sam and the Giant Robot · Chapter Two · Page Three!!';
    expect(title).toHaveLength(60);
    const comic = legacy();
    const page = comic.pages[1];
    page.titleBar = { text: title, color: '#7fd3ff' };
    page.narration = '';
    page.dialogue = [];
    expect(checkOverflow(comic, planFor('square', ['page_legacy_2']))).toEqual([
      { pageId: 'page_legacy_2', pageNumber: 2, kind: 'title' },
    ]);
  });

  it('does not warn for a short title', () => {
    const comic = legacy();
    const page = comic.pages[1];
    page.titleBar = { text: 'Page 2', color: '#7fd3ff' };
    page.narration = '';
    page.dialogue = [];
    expect(checkOverflow(comic, planFor('square', ['page_legacy_2']))).toEqual([]);
  });
});

describe('checkOverflow: text objects', () => {
  it('warns when a caption is shrunk to 40 x 20 with 30 words, naming the object', () => {
    const comic = legacy();
    const page = comic.pages[1];
    page.narration = '';
    page.dialogue = [];
    page.objects = [{
      id: 'obj_caption_small',
      type: 'caption',
      x: 100,
      y: 100,
      w: 300,
      h: 80,
      rotation: 0,
      flipX: false,
      flipY: false,
      locked: false,
      panelId: null,
      text: THIRTY_WORDS,
      fill: '#ffffff',
      stroke: '#000000',
      font: 'core/comic-body',
      fontSize: null,
      color: '#000000',
      align: 'left',
    }];
    const plan = planFor('wide', ['page_legacy_2'], {
      page_legacy_2: [{ id: 'obj_caption_small', patch: { x: 100, y: 100, w: 40, h: 20 } }],
    });
    expect(checkOverflow(comic, plan)).toEqual([
      { pageId: 'page_legacy_2', pageNumber: 2, kind: 'text-object', objectId: 'obj_caption_small' },
    ]);
  });

  it('does not warn when the caption box is still big enough', () => {
    const comic = legacy();
    const page = comic.pages[1];
    page.narration = '';
    page.dialogue = [];
    page.objects = [{
      id: 'obj_caption_ok',
      type: 'caption',
      x: 100,
      y: 100,
      w: 300,
      h: 80,
      rotation: 0,
      flipX: false,
      flipY: false,
      locked: false,
      panelId: null,
      text: 'Three words only.',
      fill: '#ffffff',
      stroke: '#000000',
      font: 'core/comic-body',
      fontSize: null,
      color: '#000000',
      align: 'left',
    }];
    const plan = planFor('wide', ['page_legacy_2'], {
      page_legacy_2: [{ id: 'obj_caption_ok', patch: { x: 100, y: 100, w: 300, h: 80 } }],
    });
    expect(checkOverflow(comic, plan)).toEqual([]);
  });
});

describe('checkOverflow: a text object is measured in its own text box', () => {
  /** Page 2 of the old comic with one text object and no story text. */
  function pageWithText(object) {
    const comic = legacy();
    const page = comic.pages[1];
    page.narration = '';
    page.dialogue = [];
    page.objects = [{
      id: 'obj_text',
      type: 'caption',
      x: 100,
      y: 100,
      w: 300,
      h: 80,
      rotation: 0,
      flipX: false,
      flipY: false,
      locked: false,
      panelId: null,
      text: 'Hello world',
      fill: '#ffffff',
      stroke: '#000000',
      font: 'core/comic-body',
      fontSize: null,
      color: '#000000',
      align: 'left',
      ...object,
    }];
    return comic;
  }

  /** A Wide plan that moves the one object to the given box. */
  function movedTo(patch) {
    return planFor('wide', ['page_legacy_2'], { page_legacy_2: [{ id: 'obj_text', patch }] });
  }

  const warning = { pageId: 'page_legacy_2', pageNumber: 2, kind: 'text-object', objectId: 'obj_text' };

  it('warns for the review example: 200 x 80 caption on Wide is 115.4 x 46.1', () => {
    // Tall: 200 x 80, automatic size. Inside the caption's 16-unit padding
    // that is 168 x 48, which "Hello world" fills.
    const comic = pageWithText({ w: 200, h: 80 });
    expect(checkOverflow(comic, movedTo({ x: 100, y: 100, w: 200, h: 80 }))).toEqual([]);
    // Wide: 115.4 x 46.1. The padded text box is 83.4 x 14.1: "Hello world"
    // fits across it at the renderer's smallest size, 14, but not in 14.1
    // of height. The old check measured the whole object at size 8 and saw
    // nothing wrong.
    expect(checkOverflow(comic, movedTo({ x: 30, y: 120, w: 115.4, h: 46.1 }))).toEqual([warning]);
  });

  it('measures a caption in its padded box, not the whole object', () => {
    // 60 x 60: the 16-unit padding leaves 28 x 28, and "Hello world" needs
    // two lines at 14 (32.5 high). The whole 60 x 60 object would have taken
    // one line at 8.
    const comic = pageWithText({ w: 60, h: 60 });
    expect(checkOverflow(comic, movedTo({ x: 100, y: 100, w: 60, h: 60 }))).toEqual([warning]);
  });

  it('measures a bubble in the inner box of its style', () => {
    // A speech bubble keeps 70% x 62% of the box for its words: 100 x 50
    // leaves 70 x 31, and "Hello world" is 74.8 wide at 14, so it wraps to
    // two lines (32.5), too high.
    const comic = pageWithText({ type: 'bubble', style: 'speech', w: 100, h: 50 });
    expect(checkOverflow(comic, movedTo({ x: 100, y: 100, w: 100, h: 50 }))).toEqual([warning]);
  });

  it('measures a sound effect at its bold minimum in its padded box', () => {
    // A sound effect keeps a 14-unit padding and never draws below 24:
    // 100 x 50 leaves 72 x 22, which "BANG!" (70.6 wide) no longer fits in.
    const comic = pageWithText({ type: 'sfx', w: 100, h: 50, text: 'BANG!' });
    expect(checkOverflow(comic, movedTo({ x: 100, y: 100, w: 100, h: 50 }))).toEqual([warning]);
  });

  it('uses the converted fixed font size instead of assuming the smallest', () => {
    // A caption saved at 26 keeps 26 through the conversion. 168 x 48 holds
    // "Hello world" at 26, but the Wide box's 83.4 x 14.1 does not.
    const comic = pageWithText({ w: 200, h: 80, fontSize: 26 });
    expect(checkOverflow(comic, movedTo({ x: 100, y: 100, w: 200, h: 80 }))).toEqual([]);
    expect(checkOverflow(comic, movedTo({ x: 30, y: 120, w: 115.4, h: 46.1, fontSize: 26 })))
      .toEqual([warning]);
    // A fixed font that still fits says nothing, however small the plan's
    // font would have made it.
    expect(checkOverflow(comic, movedTo({ x: 30, y: 120, w: 200, h: 80, fontSize: 20 }))).toEqual([]);
  });
});

describe('checkOverflow: order and numbering', () => {
  it('numbers pages from 1 and sorts by page number, then by kind', () => {
    const comic = legacy();
    pageSetup(comic);
    // The pages are handed over backwards, so only the sort can produce this.
    const plan = planFor('square', ['page_legacy_2', 'page_legacy_1']);
    expect(checkOverflow(comic, plan)).toEqual([
      { pageId: 'page_legacy_1', pageNumber: 1, kind: 'title' },
      { pageId: 'page_legacy_2', pageNumber: 2, kind: 'story-text' },
    ]);
  });

  it('puts the story-text warning before the title warning on one page', () => {
    const comic = legacy();
    const page = comic.pages[1];
    page.titleBar = { text: 'The Long Title That Runs Off A Square Page When It Changes Shape', color: '#7fd3ff' };
    expect(checkOverflow(comic, planFor('square', ['page_legacy_2']))).toEqual([
      { pageId: 'page_legacy_2', pageNumber: 2, kind: 'story-text' },
      { pageId: 'page_legacy_2', pageNumber: 2, kind: 'title' },
    ]);
  });

  it('returns [] for an empty plan', () => {
    expect(checkOverflow(legacy(), { pageSize: PAGE_SIZES.wide, pages: [] })).toEqual([]);
  });
});

/** Give page 1 (already a Talk page with a long title) nothing else to warn about. */
function pageSetup(comic) {
  comic.pages[0].narration = 'One short line.';
  comic.pages[0].dialogue = [];
}
