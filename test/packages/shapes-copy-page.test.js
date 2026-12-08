/**
 * Change shape F2, the pure half: a one-page copy of the current page as a new
 * comic of the picked shape (hermes/convert/PLAN.md, D3-D5). Nothing here
 * touches the open comic, an editor or an undo stack.
 */
import { describe, it, expect } from 'vitest';
import { ComicFullError, comicBytes, jsonBytes } from '../../src/core/sizeBudget.js';
import { createComic, createObject, createPage, validateComic } from '../../src/format/comic.js';
import { FLIP_LIMITS } from '../../src/format/flipbook.js';
import { PAGE_SIZES, shapeOf } from '../../src/format/shapes.js';
import { COPY_TITLE_MAX, makePageCopy, onePageComic, pageCopyTitle } from '../../src/packages/shapes/copyPage.js';

/** A three-page Tall comic; page 2 is a 4-panel template page with a caption and a flipbook. */
function threePages() {
  const comic = createComic('Dragon Day', 'tall');
  const two = createPage('story', '4');
  const caption = createObject('caption', { x: 100, y: 100, w: 300, h: 120, text: 'Roar', fontSize: 40 });
  const flip = createObject('flipbook', { x: 500, y: 300, w: 400, h: 300 });
  // A second frame, so "frames come along" means more than the default one.
  flip.frames.push({ ...structuredClone(flip.frames[0]), id: 'f2' });
  two.objects = [caption, flip];
  comic.pages.push(two, createPage('story', '2'));
  return comic;
}

describe('pageCopyTitle', () => {
  it('names the page and the shape', () => {
    expect(pageCopyTitle({ title: 'Dragon Day', page: PAGE_SIZES.tall }, 2, 'wide')).toBe('Dragon Day - page 2 (Wide)');
    expect(pageCopyTitle({ title: 'Dragon Day', page: PAGE_SIZES.tall }, 1, 'tall')).toBe('Dragon Day - page 1 (Tall)');
  });

  it('gives a blank title a plain name', () => {
    expect(pageCopyTitle({ title: '', page: PAGE_SIZES.tall }, 3, 'square')).toBe('My comic - page 3 (Square)');
    expect(pageCopyTitle({ page: PAGE_SIZES.tall }, 3, 'square')).toBe('My comic - page 3 (Square)');
  });

  it('cuts a long title, never the page and shape', () => {
    const title = pageCopyTitle({ title: 'a '.repeat(150), page: PAGE_SIZES.tall }, 12, 'wide');
    expect(COPY_TITLE_MAX).toBe(120);
    expect(title.length).toBeLessThanOrEqual(120);
    expect(title.endsWith('a - page 12 (Wide)')).toBe(true);
  });
});

describe('onePageComic', () => {
  it('copies one page into a new comic and leaves the original alone', () => {
    const comic = threePages();
    const before = JSON.stringify(comic);
    const start = Date.now();
    const copy = onePageComic(comic, comic.pages[1].id);
    expect(JSON.stringify(comic)).toBe(before);
    expect(copy.id).not.toBe(comic.id);
    expect(copy.pages).toHaveLength(1);
    expect(copy.pages[0]).toEqual(comic.pages[1]);
    expect(copy.pages[0]).not.toBe(comic.pages[1]);
    expect(copy.characters).toEqual(comic.characters);
    expect(copy.assets).toEqual(comic.assets);
    expect(copy.credits).toEqual(comic.credits);
    expect(Date.parse(copy.createdAt)).toBeGreaterThanOrEqual(start - 1);
    expect(validateComic(copy).errors).toEqual([]);
  });

  it('refuses a page that is not there', () => {
    expect(() => onePageComic(threePages(), 'page_missing')).toThrow();
  });
});

describe('makePageCopy', () => {
  it('makes a Wide one-page comic of page 2, titled, valid, original untouched', () => {
    const comic = threePages();
    const before = JSON.stringify(comic);
    const { comic: copy, warnings } = makePageCopy(comic, comic.pages[1].id, 'wide');
    expect(JSON.stringify(comic)).toBe(before);
    expect(shapeOf(copy.page)).toBe('wide');
    expect(copy.page).toEqual(PAGE_SIZES.wide);
    expect(copy.pages).toHaveLength(1);
    expect(copy.pages[0].id).toBe(comic.pages[1].id);
    expect(copy.title).toBe('Dragon Day - page 2 (Wide)');
    expect(copy.id).not.toBe(comic.id);
    expect(Array.isArray(warnings)).toBe(true);
    expect(validateComic(copy).errors).toEqual([]);
  });

  it('brings a flipbook along with its frames, its box scaled without stretching', () => {
    const comic = threePages();
    const { comic: copy } = makePageCopy(comic, comic.pages[1].id, 'wide');
    const old = comic.pages[1].objects.find((o) => o.type === 'flipbook');
    const moved = copy.pages[0].objects.find((o) => o.type === 'flipbook');
    expect(moved.frames).toEqual(old.frames);
    expect(moved.w / moved.h).toBeCloseTo(old.w / old.h, 2);
    expect(moved.x + moved.w).toBeLessThanOrEqual(PAGE_SIZES.wide.width);
    expect(moved.y + moved.h).toBeLessThanOrEqual(PAGE_SIZES.wide.height);
  });

  it('with the current shape makes a plain one-page copy', () => {
    const comic = threePages();
    const { comic: copy, warnings } = makePageCopy(comic, comic.pages[1].id, 'tall');
    expect(copy.page).toEqual(PAGE_SIZES.tall);
    expect(copy.pages[0]).toEqual(comic.pages[1]);
    expect(copy.title).toBe('Dragon Day - page 2 (Tall)');
    expect(warnings).toEqual([]);
  });

  it('passes the overflow checker through and returns its warnings', () => {
    const comic = threePages();
    const seen = [];
    const { warnings } = makePageCopy(comic, comic.pages[0].id, 'square', {
      check: (context) => {
        seen.push(context);
        return [{ kind: 'title', pageNumber: 1, pageId: context.pages[0].pageId }];
      },
    });
    expect(seen).toHaveLength(1);
    expect(seen[0].comic.pages).toHaveLength(1); // checked against the copy, not the whole comic
    expect(warnings).toHaveLength(1);
  });

  it('can be made from every shape to every shape', () => {
    for (const from of ['tall', 'wide', 'square']) {
      const comic = createComic('Any', from);
      comic.pages[0].objects = [createObject('caption', { x: 80, y: 80, w: 300, h: 100, text: 'Hi' })];
      for (const to of ['tall', 'wide', 'square']) {
        const { comic: copy } = makePageCopy(comic, comic.pages[0].id, to);
        expect(shapeOf(copy.page)).toBe(to);
        expect(validateComic(copy).errors).toEqual([]);
      }
    }
  });
});

/**
 * The comic size limit (8,000,000 bytes of compact comic.json, the same one
 * every edit is checked against) applies to the copy too, for every shape and
 * for the page's own shape. A copy is saved as a comic of its own in My comics,
 * so a copy past the limit is a comic the child can never save again.
 *
 * The copy's new title is what tips a full one-page comic over: the comic was
 * 7,999,995 bytes and the copies of 8,000,010 and 8,000,011 bytes were accepted
 * (review finding 3).
 */
const LIMIT = FLIP_LIMITS.maxComicBytes;
/** A hash-shaped asset key: the padding rides in the comic's assets map, which a copy keeps. */
const PAD_KEY = 'f'.repeat(64);

/** One Tall page with a caption and `pad` spare bytes of asset data. */
function paddedPage(pad) {
  const comic = createComic('Dragon Day', 'tall');
  comic.pages[0].objects = [createObject('caption', { x: 80, y: 80, w: 300, h: 100, text: 'Roar' })];
  comic.assets[PAD_KEY] = 'A'.repeat(pad);
  return comic;
}

/** The padding that makes the copy of a one-page comic `over` bytes past the limit. */
function padFor(shape, over = 11) {
  const spare = paddedPage(0);
  const { comic: trial } = makePageCopy(spare, spare.pages[0].id, shape);
  return LIMIT + over - jsonBytes(trial);
}

describe('a copy that would be too big', () => {
  it('refuses a copy of the page own shape, when the new title tips it over the limit', () => {
    const comic = paddedPage(padFor('tall'));
    // The comic itself is still legal: the copy's title is what passes the cap.
    expect(jsonBytes(comic)).toBeLessThanOrEqual(LIMIT);
    expect(() => makePageCopy(comic, comic.pages[0].id, 'tall')).toThrow(ComicFullError);
  });

  it('refuses a converted copy too, in every other shape', () => {
    for (const shape of ['wide', 'square']) {
      const comic = paddedPage(padFor(shape));
      expect(() => makePageCopy(comic, comic.pages[0].id, shape), `copy as ${shape}`)
        .toThrow(ComicFullError);
    }
  });

  it('still makes a copy that fits, and its cached byte total is a fresh recount', () => {
    const comic = paddedPage(padFor('wide', -5));
    const { comic: copy } = makePageCopy(comic, comic.pages[0].id, 'wide');
    expect(jsonBytes(copy)).toBeLessThanOrEqual(LIMIT);
    expect(comicBytes(copy)).toBe(jsonBytes(copy));
  });
});
