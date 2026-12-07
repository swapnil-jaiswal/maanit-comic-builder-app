/**
 * Opus QA fixes for the flipbook feature (7 Dec 2026).
 *
 * These tests are additive: they cover the checks added to the flipbook
 * commands (replaceFrames limits, stroke rules, a frame id already taken) and
 * the exact byte total around removeAssetCommand. The existing test files keep
 * their own assertions untouched.
 */
import { describe, it, expect } from 'vitest';
import { createComic, createPage, createObject, validateComic } from '../../src/format/comic.js';
import { FLIP_LIMITS, comicInk, flipbookInk } from '../../src/format/flipbook.js';
import { CommandStack } from '../../src/core/commands.js';
import { addObject } from '../../src/core/edits.js';
import { addAssetCommand, removeAssetCommand } from '../../src/core/assetEdits.js';
import { comicBytes, recount, utf8Length } from '../../src/core/sizeBudget.js';
import {
  addFrame, copyFrame, addStroke, replaceFrames,
} from '../../src/packages/flipbook/edits.js';
import { bouncingBall } from '../../src/packages/flipbook/starter.js';

const LINE = { color: '#000000', width: 6, points: [10, 10, 500, 400] };
const size = (comic) => utf8Length(JSON.stringify(comic));

function frameWithPoints(id, n) {
  const points = [];
  for (let i = 0; i < n; i++) points.push(i % 1000, i % 750);
  return { id, hold: 1, strokes: [{ color: '#000000', width: 4, points }] };
}

/** A flipbook of `frames` frames, each holding `points` points. */
function flipbook(frames, points) {
  return createObject('flipbook', {
    w: 400,
    h: 300,
    frames: Array.from({ length: frames }, (_, i) => frameWithPoints(`f${i + 1}`, points)),
  });
}

/** A comic with one flipbook on its first page, already counted for the byte budget. */
function setup() {
  const comic = createComic('Flip');
  const fb = createObject('flipbook', { w: 400, h: 300 });
  const stack = new CommandStack({ limit: 1000 });
  stack.execute(addObject(comic, comic.pages[0].id, fb));
  recount(comic);
  stack.clear();
  return {
    comic,
    stack,
    pageId: comic.pages[0].id,
    objectId: fb.id,
    ids: () => comic.pages[0].objects[0].frames.map((f) => f.id),
    book: () => comic.pages[0].objects[0],
  };
}

describe('replaceFrames runs every limit check first (fix 1)', () => {
  it('refuses 49 frames and leaves the comic, the bytes and the history alone', () => {
    const t = setup();
    const before = size(t.comic);
    const tooMany = Array.from({ length: FLIP_LIMITS.maxFrames + 1 }, (_, i) => ({ id: `f${i + 1}`, hold: 1, strokes: [] }));
    expect(() => t.stack.execute(replaceFrames(t.comic, t.pageId, t.objectId, tooMany)))
      .toThrow(`That is the last frame you can add (${FLIP_LIMITS.maxFrames}).`);
    expect(t.ids()).toEqual(['f1']);
    expect(size(t.comic)).toBe(before);
    expect(comicBytes(t.comic)).toBe(size(t.comic));
    expect(t.stack.canUndo).toBe(false);
  });

  it('refuses the bouncing ball when the comic has used all its ink; validateComic still passes', () => {
    const comic = createComic('Ink');
    for (let p = 0; p < 4; p++) {
      const page = p === 0 ? comic.pages[0] : createPage();
      if (p > 0) comic.pages.push(page);
      page.objects.push(flipbook(10, 4000)); // 40,000 points each
    }
    const nearlyFull = createPage();
    comic.pages.push(nearlyFull);
    nearlyFull.objects.push(flipbook(10, 3999)); // 39,990 points: 199,990 in total
    const last = createPage();
    comic.pages.push(last);
    const target = createObject('flipbook', { w: 400, h: 300 }); // one blank frame
    last.objects.push(target);
    recount(comic);

    const used = comicInk(comic).points;
    const added = flipbookInk({ frames: bouncingBall() }).points;
    expect(used).toBeLessThanOrEqual(FLIP_LIMITS.maxPointsPerComic);
    expect(used + added).toBeGreaterThan(FLIP_LIMITS.maxPointsPerComic);
    expect(validateComic(comic).ok).toBe(true);

    const stack = new CommandStack();
    const before = size(comic);
    expect(() => stack.execute(replaceFrames(comic, last.id, target.id, bouncingBall())))
      .toThrow(/used all its flipbook ink/);
    expect(target.frames).toEqual([{ id: 'f1', hold: 1, strokes: [] }]);
    expect(size(comic)).toBe(before);
    expect(comicBytes(comic)).toBe(size(comic));
    expect(stack.canUndo).toBe(false);
    expect(validateComic(comic).ok).toBe(true);
  });

  it('still puts the starter in when there is room', () => {
    const t = setup();
    t.stack.execute(replaceFrames(t.comic, t.pageId, t.objectId, bouncingBall()));
    expect(t.ids()).toEqual(['f1', 'f2', 'f3', 'f4', 'f5', 'f6']);
    expect(validateComic(t.comic).ok).toBe(true);
    expect(comicBytes(t.comic)).toBe(size(t.comic));
  });
});

describe('addStroke follows the format stroke rules (fix 2)', () => {
  it('refuses a red pen that is not a hex colour, with friendly words', () => {
    const t = setup();
    const before = size(t.comic);
    expect(() => t.stack.execute(addStroke(t.comic, t.pageId, t.objectId, 'f1', { color: 'red', width: 0.5, points: [1.5, 2, 3] })))
      .toThrow('A stroke must use a colour like #e53935.');
    expect(size(t.comic)).toBe(before);
    expect(t.book().frames[0].strokes).toEqual([]);
    expect(t.stack.canUndo).toBe(false);
  });

  it('refuses a width that is not a whole number and points that are not pairs inside the stage', () => {
    const t = setup();
    expect(() => t.stack.execute(addStroke(t.comic, t.pageId, t.objectId, 'f1', { ...LINE, width: 0.5 })))
      .toThrow(`A stroke line must be a whole number from 1 to ${FLIP_LIMITS.maxStrokeWidth}.`);
    expect(() => t.stack.execute(addStroke(t.comic, t.pageId, t.objectId, 'f1', { ...LINE, width: FLIP_LIMITS.maxStrokeWidth + 1 })))
      .toThrow(`A stroke line must be a whole number from 1 to ${FLIP_LIMITS.maxStrokeWidth}.`);
    expect(() => t.stack.execute(addStroke(t.comic, t.pageId, t.objectId, 'f1', { ...LINE, points: [1, 2, 3] })))
      .toThrow('A stroke needs its points in pairs (x then y).');
    expect(() => t.stack.execute(addStroke(t.comic, t.pageId, t.objectId, 'f1', { ...LINE, points: [1, 2, 1200, 3] })))
      .toThrow('Stroke points must be whole numbers inside 1000 x 750.');
    expect(() => t.stack.execute(addStroke(t.comic, t.pageId, t.objectId, 'f1', { ...LINE, points: [1.5, 2, 3, 4] })))
      .toThrow('Stroke points must be whole numbers inside 1000 x 750.');
    expect(t.book().frames[0].strokes).toEqual([]);
    expect(t.stack.canUndo).toBe(false);
  });

  it('accepts a good stroke, in any letter case, and the comic still validates', () => {
    const t = setup();
    t.stack.execute(addStroke(t.comic, t.pageId, t.objectId, 'f1', { ...LINE, color: '#E53935' }));
    expect(t.book().frames[0].strokes).toEqual([{ ...LINE, color: '#E53935' }]);
    // A saved comic may hold any hex colour, so the format rule is #rrggbb.
    t.stack.execute(addStroke(t.comic, t.pageId, t.objectId, 'f1', { ...LINE, color: '#123456' }));
    expect(validateComic(t.comic).ok).toBe(true);
    expect(comicBytes(t.comic)).toBe(size(t.comic));
  });
});

describe('a frame id can only be used once (fix 3)', () => {
  it('refuses an addFrame whose new id was taken while it waited', () => {
    const t = setup();
    const stale = addFrame(t.comic, t.pageId, t.objectId, 'f1'); // wants f2
    t.stack.execute(addFrame(t.comic, t.pageId, t.objectId, 'f1')); // takes f2
    expect(() => t.stack.execute(stale)).toThrow('That frame is already here.');
    expect(t.ids()).toEqual(['f1', 'f2']);
    const ids = t.ids();
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('refuses a copyFrame whose new id was taken while it waited', () => {
    const t = setup();
    const stale = copyFrame(t.comic, t.pageId, t.objectId, 'f1'); // wants f2
    t.stack.execute(copyFrame(t.comic, t.pageId, t.objectId, 'f1')); // takes f2
    expect(() => t.stack.execute(stale)).toThrow('That frame is already here.');
    expect(t.ids()).toEqual(['f1', 'f2']);
    expect(validateComic(t.comic).ok).toBe(true);
  });
});

describe('removeAssetCommand keeps the byte total exact (fix 9)', () => {
  const HASH = 'b'.repeat(64);
  const ENTRY = { hash: HASH, mime: 'image/png', width: 40, height: 30 };

  it('counts the entry out in do() and back in undo(), through redo too', () => {
    const comic = createComic('Pictures');
    recount(comic);
    const stack = new CommandStack();

    stack.execute(addAssetCommand(comic, ENTRY));
    expect(comic.assets[HASH]).toEqual(ENTRY);
    expect(comicBytes(comic)).toBe(size(comic));

    stack.execute(removeAssetCommand(comic, HASH));
    expect(comic.assets[HASH]).toBeUndefined();
    expect(comicBytes(comic)).toBe(size(comic));

    stack.undo();
    expect(comic.assets[HASH]).toEqual(ENTRY);
    expect(comicBytes(comic)).toBe(size(comic));

    stack.redo();
    expect(comic.assets[HASH]).toBeUndefined();
    expect(comicBytes(comic)).toBe(size(comic));

    stack.undo();
    stack.undo();
    expect(comic.assets[HASH]).toBeUndefined();
    expect(comicBytes(comic)).toBe(size(comic));
  });

  it('leaves the total alone when there is no entry to remove', () => {
    const comic = createComic('Empty');
    recount(comic);
    const stack = new CommandStack();
    stack.execute(removeAssetCommand(comic, HASH));
    expect(comicBytes(comic)).toBe(size(comic));
    stack.undo();
    expect(comicBytes(comic)).toBe(size(comic));
  });
});
