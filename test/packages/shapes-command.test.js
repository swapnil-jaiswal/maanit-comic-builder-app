import { describe, it, expect, vi, afterEach } from 'vitest';
import { createComic, createPage, createObject } from '../../src/format/comic.js';
import { PAGE_SIZES } from '../../src/format/shapes.js';
import { FLIP_LIMITS } from '../../src/format/flipbook.js';
import { CommandStack } from '../../src/core/commands.js';
import { updatePage } from '../../src/core/edits.js';
import { ComicFullError, comicBytes, recount, utf8Length } from '../../src/core/sizeBudget.js';
import { changeShapeCommand } from '../../src/packages/shapes/command.js';

const HASH = 'a'.repeat(64);

/** The compact bytes of any value, the way the comic budget counts them. */
const size = (value) => utf8Length(JSON.stringify(value));

/** The comic as it would be saved, without the one field every change touches. */
function withoutUpdatedAt(comic) {
  const copy = structuredClone(comic);
  delete copy.updatedAt;
  return copy;
}

/** comicBytes must still equal a fresh recount: the running total stayed exact. */
function expectExactBytes(comic) {
  const running = comicBytes(comic);
  const counted = recount(comic);
  expect(running).toBe(counted);
}

/**
 * Grow a comic to exactly `target` bytes with credit lines and page 1's
 * narration. The size is tracked by arithmetic, so an 8 MB comic is
 * stringified only twice (the first page's narration must be empty).
 */
function padTo(comic, target) {
  const LINE = 2000;
  let now = size(comic);
  while (target - now > 2 * LINE + 10) {
    now += LINE + 2 + (comic.credits.length > 0 ? 1 : 0);
    comic.credits.push('x'.repeat(LINE));
  }
  let rest = target - now;
  if (rest > LINE) {
    const extra = comic.credits.length > 0 ? 3 : 2;
    comic.credits.push('x'.repeat(rest - LINE - extra));
    rest = LINE;
  }
  comic.pages[0].narration = 'n'.repeat(rest);
  if (size(comic) !== target) throw new Error(`padTo missed: ${size(comic)} vs ${target}`);
  recount(comic);
  return comic;
}

/** Two pages: a cover with a bubble, and a story page with a caption. */
function comicWithTwoPages() {
  const comic = createComic('Shape');
  const first = comic.pages[0];
  first.titleBar = { text: 'Day one', color: '#000000' };
  const bubble = createObject('bubble', {
    x: 100, y: 200, w: 300, h: 160, fontSize: 20, tail: { x: 12, y: 34 }, text: 'Hi!',
  });
  first.objects.push(bubble);
  const second = createPage('story', '2');
  comic.pages.push(second);
  const caption = createObject('caption', { x: 40, y: 160, w: 1160, h: 300, text: 'Once upon a time' });
  second.objects.push(caption);
  return { comic, first, second, bubble, caption };
}

/** A hand-built Wide plan for comicWithTwoPages, in the shape planConversion returns. */
function widePlan(f) {
  return {
    pageSize: { ...PAGE_SIZES.wide },
    pages: [
      {
        pageId: f.first.id,
        layout: 'splash',
        panels: [],
        objects: [{
          id: f.bubble.id,
          patch: { x: 30.5, y: 40.2, w: 400.6, h: 213.3, fontSize: 24, tail: { x: 3.2, y: 4.1 } },
        }],
      },
      {
        pageId: f.second.id,
        layout: 'w2',
        panels: [{ x: 30, y: 120, w: 1690, h: 425 }, { x: 30, y: 569, w: 1690, h: 425 }],
        objects: [{ id: f.caption.id, patch: { x: 30, y: 96, w: 1700, h: 180 } }],
      },
    ],
    warnings: [],
  };
}

afterEach(() => {
  vi.useRealTimers();
});

describe('changeShapeCommand: one command for the whole conversion', () => {
  it('applies the page size, layouts, panels and object patches', () => {
    const f = comicWithTwoPages();
    const stack = new CommandStack();
    const plan = widePlan(f);
    stack.execute(changeShapeCommand(f.comic, plan));

    expect(f.comic.page).toEqual(PAGE_SIZES.wide);
    expect(f.first.layout).toBe('splash');
    expect(f.first.panels).toEqual([]);
    expect(f.bubble).toMatchObject({
      x: 30.5, y: 40.2, w: 400.6, h: 213.3, fontSize: 24, tail: { x: 3.2, y: 4.1 },
    });
    expect(f.second.layout).toBe('w2');
    expect(f.second.panels).toEqual(plan.pages[1].panels);
    expect(f.caption).toMatchObject({ x: 30, y: 96, w: 1700, h: 180 });
    // The comic never shares an array with the plan that built it.
    expect(f.second.panels).not.toBe(plan.pages[1].panels);
  });

  it('undo restores the comic exactly and redo puts the change back', () => {
    const f = comicWithTwoPages();
    const stack = new CommandStack();
    const original = withoutUpdatedAt(f.comic);
    stack.execute(changeShapeCommand(f.comic, widePlan(f)));
    const changed = withoutUpdatedAt(f.comic);

    stack.undo();
    expect(withoutUpdatedAt(f.comic)).toEqual(original);
    stack.redo();
    expect(withoutUpdatedAt(f.comic)).toEqual(changed);
  });

  it('sets a fresh, strictly newer updatedAt on execute, undo and redo', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-06T10:00:00.000Z'));
    const f = comicWithTwoPages();
    f.comic.updatedAt = '2026-12-06T09:00:00.000Z';
    const stack = new CommandStack();
    const at = (iso) => Date.parse(iso);
    const start = at(f.comic.updatedAt);

    stack.execute(changeShapeCommand(f.comic, widePlan(f)));
    const executed = at(f.comic.updatedAt);
    expect(executed).toBeGreaterThan(start);

    stack.undo();
    const undone = at(f.comic.updatedAt);
    expect(undone).toBeGreaterThan(executed);

    stack.redo();
    const redone = at(f.comic.updatedAt);
    expect(redone).toBeGreaterThan(undone);
    expect(new Date(f.comic.updatedAt).toISOString()).toBe(f.comic.updatedAt);
  });

  it('keeps comicBytes equal to recount after execute, undo and redo', () => {
    const f = comicWithTwoPages();
    const stack = new CommandStack();
    expectExactBytes(f.comic);

    stack.execute(changeShapeCommand(f.comic, widePlan(f)));
    expectExactBytes(f.comic);
    stack.undo();
    expectExactBytes(f.comic);
    stack.redo();
    expectExactBytes(f.comic);
  });
});

describe('changeShapeCommand: the 8,000,000-byte limit', () => {
  it('refuses positive growth past the cap and changes nothing at all', () => {
    const f = comicWithTwoPages();
    const stack = new CommandStack();
    stack.execute(updatePage(f.comic, f.first.id, { narration: 'One' }));
    stack.undo(); // one step waiting on the redo stack
    padTo(f.comic, FLIP_LIMITS.maxComicBytes - 20);
    const before = structuredClone(f.comic);
    const done = stack.done.length;
    const undone = stack.undone.length;

    const plan = {
      pageSize: { ...PAGE_SIZES.wide },
      pages: [{
        pageId: f.first.id,
        layout: 'w3',
        panels: Array.from({ length: 12 }, (_, i) => ({ x: 30, y: 120 + i * 40, w: 500.5, h: 39.5 })),
        objects: [],
      }],
      warnings: [],
    };
    expect(() => stack.execute(changeShapeCommand(f.comic, plan))).toThrow(ComicFullError);
    expect(f.comic).toStrictEqual(before);
    expect(stack.done.length).toBe(done);
    expect(stack.undone.length).toBe(undone);
  });

  it('can be checked before anything is written, and checks what do() checks', () => {
    const f = comicWithTwoPages();
    padTo(f.comic, FLIP_LIMITS.maxComicBytes - 20);
    const before = structuredClone(f.comic);
    const plan = {
      pageSize: { ...PAGE_SIZES.wide },
      pages: [{
        pageId: f.first.id,
        layout: 'w3',
        panels: Array.from({ length: 12 }, (_, i) => ({ x: 30, y: 120 + i * 40, w: 500.5, h: 39.5 })),
        objects: [],
      }],
      warnings: [],
    };
    const command = changeShapeCommand(f.comic, plan);

    // The Change shape dialog asks this before it keeps a copy of the comic
    // (review fix 2), so a refused conversion leaves no copy behind.
    expect(() => command.check()).toThrow(ComicFullError);
    expect(f.comic).toStrictEqual(before);

    const stack = new CommandStack();
    expect(() => stack.execute(command)).toThrow(ComicFullError);
    expect(f.comic).toStrictEqual(before);
    expect(stack.done.length).toBe(0);
  });

  it('allows zero and negative growth on a comic that is already over the cap', () => {
    const f = comicWithTwoPages();
    const stack = new CommandStack();
    padTo(f.comic, FLIP_LIMITS.maxComicBytes + 500);
    expect(comicBytes(f.comic)).toBeGreaterThan(FLIP_LIMITS.maxComicBytes);

    // x 100 -> 200 writes the same number of bytes: exactly zero growth.
    const zero = {
      pageSize: { ...f.comic.page },
      pages: [{ pageId: f.first.id, layout: f.first.layout, panels: [], objects: [{ id: f.bubble.id, patch: { x: 200 } }] }],
      warnings: [],
    };
    expect(() => stack.execute(changeShapeCommand(f.comic, zero))).not.toThrow();
    expect(f.bubble.x).toBe(200);
    expectExactBytes(f.comic);

    // Dropping the bubble tail shrinks the comic: allowed even over the cap.
    const shrink = {
      pageSize: { ...f.comic.page },
      pages: [{ pageId: f.first.id, layout: f.first.layout, panels: [], objects: [{ id: f.bubble.id, patch: { tail: undefined } }] }],
      warnings: [],
    };
    expect(() => stack.execute(changeShapeCommand(f.comic, shrink))).not.toThrow();
    expect(Object.prototype.hasOwnProperty.call(f.bubble, 'tail')).toBe(false);
    expectExactBytes(f.comic);
  });
});

describe('changeShapeCommand: fields that are added or removed', () => {
  it('restores a removed field on undo and leaves a field that was never there absent', () => {
    const f = comicWithTwoPages();
    const image = createObject('image', { assetHash: HASH, x: 0, y: 0, ...PAGE_SIZES.tall });
    f.first.objects.push(image);
    const before = withoutUpdatedAt(f.comic);

    const plan = {
      pageSize: { ...PAGE_SIZES.square },
      pages: [{
        pageId: f.first.id,
        layout: f.first.layout,
        panels: [],
        objects: [
          { id: f.bubble.id, patch: { tail: undefined } },
          { id: image.id, patch: { x: 40, tail: undefined } },
        ],
      }],
      warnings: [],
    };
    const stack = new CommandStack();
    stack.execute(changeShapeCommand(f.comic, plan));

    expect(Object.prototype.hasOwnProperty.call(f.bubble, 'tail')).toBe(false);
    expect(Object.prototype.hasOwnProperty.call(image, 'tail')).toBe(false);
    expect(image.x).toBe(40);

    stack.undo();
    expect(f.bubble.tail).toEqual({ x: 12, y: 34 });
    expect(Object.prototype.hasOwnProperty.call(image, 'tail')).toBe(false);
    expect(withoutUpdatedAt(f.comic)).toEqual(before);

    stack.redo();
    expect(Object.prototype.hasOwnProperty.call(f.bubble, 'tail')).toBe(false);
    expectExactBytes(f.comic);
  });
});

describe('changeShapeCommand: what the history keeps', () => {
  it('keeps only field values for a 60-object plan, never flipbook frames', () => {
    const comic = createComic('Size');
    const pages = comic.pages;
    const entries = [];
    let n = 0;
    for (let p = 0; p < 6; p++) {
      const page = p === 0 ? pages[0] : createPage('story', '4');
      if (p > 0) pages.push(page);
      page.objects.length = 0;
      const objects = [];
      for (let i = 0; i < 10; i++) {
        n += 1;
        const book = createObject('flipbook', {
          id: `o${n}`,
          x: 0, y: 0, w: 200, h: 120,
          frames: [{ id: 'f1', hold: 1, strokes: [{ color: '#000000', width: 6, points: [1.5, 2.5, 3.5, 4.5] }] }],
        });
        page.objects.push(book);
        objects.push({ id: book.id, patch: { x: 30, y: 40, w: 400, h: 200 } });
      }
      entries.push({ pageId: page.id, layout: page.layout, panels: [], objects });
    }
    const plan = { pageSize: { ...PAGE_SIZES.wide }, pages: entries, warnings: [] };

    const stack = new CommandStack();
    const command = changeShapeCommand(comic, plan);
    const entry = JSON.stringify(command);
    expect(entry.length).toBeLessThan(5 * 1024);
    expect(entry).not.toMatch(/frames|points/);

    stack.execute(command);
    expect(JSON.stringify(stack.done[0]).length).toBeLessThan(5 * 1024);
    expect(comic.pages[0].objects[0].frames[0].strokes.length).toBe(1);

    stack.undo();
    expect(comic.pages[0].objects[0].frames[0].strokes.length).toBe(1);
    expect(comic.pages[0].objects[0].x).toBe(0);
    expectExactBytes(comic);
  });

  it('is one undo step labelled "Change shape" that redraws every page', () => {
    const f = comicWithTwoPages();
    const stack = new CommandStack();
    const command = changeShapeCommand(f.comic, widePlan(f));
    expect(command.label).toBe('Change shape');
    expect(command.affectsAllPages).toBe(true);

    stack.execute(command);
    expect(stack.done.length).toBe(1);
    expect(stack.undone.length).toBe(0);
    expect(stack.undoLabel).toBe('Change shape');
  });
});
