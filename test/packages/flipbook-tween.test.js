import { describe, it, expect } from 'vitest';
import { createComic, createObject, validateComic } from '../../src/format/comic.js';
import { CommandStack } from '../../src/core/commands.js';
import { addObject } from '../../src/core/edits.js';
import { comicBytes, recount, utf8Length } from '../../src/core/sizeBudget.js';
import { addStroke, removeStrokes } from '../../src/packages/flipbook/edits.js';
import { betweenFrames, canTween, fillInBetween, tweenStroke } from '../../src/packages/flipbook/tween.js';

const RED = { color: '#e53935', width: 6, points: [100, 100, 200, 200] };
const BLUE = { color: '#1e88e5', width: 6, points: [100, 100, 200, 200] };
const MOVED = { color: '#e53935', width: 6, points: [300, 400, 500, 600] };

/** A comic with one flipbook on its first page, already counted for the byte budget. */
function setup(frames) {
  const comic = createComic('Tween');
  const fb = createObject('flipbook', { w: 400, h: 300 });
  if (frames) fb.frames = frames;
  const stack = new CommandStack({ limit: 1000 });
  stack.execute(addObject(comic, comic.pages[0].id, fb));
  recount(comic);
  stack.clear();
  const pageId = comic.pages[0].id;
  const objectId = fb.id;
  const book = () => comic.pages[0].objects[0];
  const ids = () => book().frames.map((f) => f.id);
  return { comic, stack, pageId, objectId, book, ids };
}

describe('canTween', () => {
  it('blends two strokes only when pen, width and point count all match', () => {
    expect(canTween(RED, MOVED)).toBe(true);
    expect(canTween(RED, BLUE)).toBe(false); // another pen
    expect(canTween(RED, { ...MOVED, width: 3 })).toBe(false); // another width
    expect(canTween(RED, { ...MOVED, points: [300, 400] })).toBe(false); // fewer points
    expect(canTween(RED, { ...MOVED, points: [300, 400, 500, 600, 700, 800] })).toBe(false);
    expect(canTween(RED, null)).toBe(false);
    expect(canTween(null, RED)).toBe(false);
    expect(canTween(RED, { color: '#e53935', width: 6 })).toBe(false); // no points at all
  });
});

describe('tweenStroke', () => {
  it('is a at 0, b at 1, and halfway in the middle', () => {
    expect(tweenStroke(RED, MOVED, 0)).toEqual(RED);
    expect(tweenStroke(RED, MOVED, 1)).toEqual(MOVED);
    expect(tweenStroke(RED, MOVED, 0.5)).toEqual({
      color: '#e53935',
      width: 6,
      points: [200, 250, 350, 400],
    });
    // The pen of the first stroke is the one that stays.
    expect(tweenStroke(RED, { ...MOVED, color: '#43a047' }, 0.9).color).toBe('#e53935');
  });

  it('keeps every point whole and inside the stage, and holds t in 0 to 1', () => {
    const far = { color: '#000000', width: 2, points: [-400, -400, 4000, 4000] };
    const near = { color: '#000000', width: 2, points: [0, 0, 1000, 750] };
    const mid = tweenStroke(far, near, 0.33);
    expect(mid.points.every((n) => Number.isInteger(n))).toBe(true);
    expect(mid.points.length).toBe(4);
    expect(Math.min(...mid.points)).toBeGreaterThanOrEqual(0);
    expect(tweenStroke(RED, MOVED, -5)).toEqual(RED);
    expect(tweenStroke(RED, MOVED, 5)).toEqual(MOVED);
  });
});

describe('betweenFrames', () => {
  const from = { id: 'a', hold: 1, strokes: [RED, BLUE] };
  const to = { id: 'b', hold: 1, strokes: [MOVED, BLUE] };

  it('makes the number of frames asked for, with the ids it is given', () => {
    const made = betweenFrames(from, to, 3, (i) => `f${i}`);
    expect(made.map((f) => f.id)).toEqual(['f1', 'f2', 'f3']);
    expect(made.every((f) => f.hold === 1)).toBe(true);
    // The gap is split into count + 1 equal steps.
    expect(made[0].strokes[0].points).toEqual([150, 175, 275, 300]);
    expect(made[2].strokes[0].points).toEqual([250, 325, 425, 500]);
  });

  it('blends a matching stroke point by point and leaves an identical one alone', () => {
    const made = betweenFrames(from, to, 1, () => 'x');
    expect(made[0].strokes[0].points).toEqual([200, 250, 350, 400]);
    expect(made[0].strokes[1]).toEqual(BLUE); // same pen, same points: it just stays
  });

  it('switches a stroke that cannot blend to its next self at the halfway point', () => {
    // The first stroke keeps its points but changes colour, so it cannot blend.
    const recoloured = { ...RED, color: '#43a047' };
    const made = betweenFrames({ id: 'a', hold: 1, strokes: [RED] }, { id: 'b', hold: 1, strokes: [recoloured] }, 3, (i) => `f${i}`);
    expect(made[0].strokes[0].color).toBe('#e53935'); // before the middle
    expect(made[1].strokes[0].color).toBe('#43a047'); // at the middle: the new colour
    expect(made[2].strokes[0].color).toBe('#43a047');
  });

  it('gives a stroke that is only in one frame a halfway arrival or goodbye', () => {
    const extra = { color: '#fdd835', width: 4, points: [10, 20, 30, 40] };
    const made = betweenFrames({ id: 'a', hold: 1, strokes: [RED] }, { id: 'b', hold: 1, strokes: [RED, extra] }, 3, (i) => `f${i}`);
    expect(made.map((f) => f.strokes.length)).toEqual([1, 2, 2]);
    const gone = betweenFrames({ id: 'a', hold: 1, strokes: [RED, extra] }, { id: 'b', hold: 1, strokes: [RED] }, 3, (i) => `f${i}`);
    expect(gone.map((f) => f.strokes.length)).toEqual([2, 1, 1]);
    expect(gone[1].strokes[0]).toEqual(RED); // the matching one is still there
  });

  it('never hands out the same array twice, so editing a made frame cannot move the drawn ones', () => {
    const made = betweenFrames(from, to, 2, (i) => `f${i}`);
    made[0].strokes[1].points[0] = 999;
    expect(from.strokes[1].points[0]).toBe(100);
    expect(to.strokes[1].points[0]).toBe(100);
    expect(made[1].strokes[1].points[0]).toBe(100);
  });

  it('makes nothing at all for a count of zero or less', () => {
    expect(betweenFrames(from, to, 0, (i) => `f${i}`)).toEqual([]);
    expect(betweenFrames(from, to, -2, (i) => `f${i}`)).toEqual([]);
  });
});

describe('fillInBetween', () => {
  const withTwo = () => {
    const t = setup([
      { id: 'f1', hold: 1, strokes: [RED] },
      { id: 'f2', hold: 1, strokes: [MOVED] },
    ]);
    return t;
  };

  it('puts the frames in as real frames between the two, in one Undo', () => {
    const t = withTwo();
    const cmd = fillInBetween(t.comic, t.pageId, t.objectId, 'f1', 'f2', 3);
    expect(cmd.label).toBe('fill in between');
    expect(cmd.newFrameIds).toHaveLength(3);
    expect(cmd.noRedraw).toBe(true);
    t.stack.execute(cmd);
    expect(t.ids()).toEqual(['f1', 'f3', 'f4', 'f5', 'f2']);
    expect(t.book().frames).toHaveLength(5);
    const middle = t.book().frames[2];
    expect(middle.hold).toBe(1);
    expect(middle.strokes[0].color).toBe('#e53935');
    expect(middle.strokes[0].points).toEqual([200, 250, 350, 400]);
    expect(validateComic(t.comic).ok).toBe(true);
    expect(comicBytes(t.comic)).toBe(utf8Length(JSON.stringify(t.comic)));

    // One Undo takes the whole fill back.
    t.stack.undo();
    expect(t.ids()).toEqual(['f1', 'f2']);
    expect(t.stack.canUndo).toBe(false);
    expect(validateComic(t.comic).ok).toBe(true);
  });

  it('works from any frame to any later one, whatever sits between them', () => {
    const t = setup([
      { id: 'f1', hold: 1, strokes: [RED] },
      { id: 'f2', hold: 1, strokes: [] },
      { id: 'f3', hold: 1, strokes: [MOVED] },
    ]);
    t.stack.execute(fillInBetween(t.comic, t.pageId, t.objectId, 'f1', 'f3', 1));
    expect(t.ids()).toEqual(['f1', 'f4', 'f2', 'f3']);
    expect(t.book().frames[1].strokes[0].points).toEqual([200, 250, 350, 400]);
  });

  it('refuses two frames that are not in play order, in plain words', () => {
    const t = withTwo();
    const before = JSON.stringify(t.comic);
    expect(() => fillInBetween(t.comic, t.pageId, t.objectId, 'f2', 'f1', 2))
      .toThrow('Fill in between needs two frames, in the order they play.');
    expect(() => fillInBetween(t.comic, t.pageId, t.objectId, 'f1', 'f1', 2))
      .toThrow('Fill in between needs two frames, in the order they play.');
    expect(() => fillInBetween(t.comic, t.pageId, t.objectId, 'f1', 'zz', 2))
      .toThrow('Choose the two frames to fill in between.');
    expect(() => fillInBetween(t.comic, t.pageId, t.objectId, 'f1', 'f2', 0))
      .toThrow('Fill in between needs at least one new frame.');
    expect(JSON.stringify(t.comic)).toBe(before);
    expect(t.stack.canUndo).toBe(false);
  });

  it('refuses the 49th frame with the flipbook’s own words and changes nothing', () => {
    const frames = Array.from({ length: 48 }, (_, i) => ({ id: `f${i + 1}`, hold: 1, strokes: [RED] }));
    const t = setup(frames);
    const before = JSON.stringify(t.comic);
    expect(() => t.stack.execute(fillInBetween(t.comic, t.pageId, t.objectId, 'f1', 'f48', 1)))
      .toThrow('That is the last frame you can add (48).');
    expect(JSON.stringify(t.comic)).toBe(before);
  });

  it('refuses when there is no ink left for the new frames', () => {
    const big = (n) => {
      const points = [];
      for (let i = 0; i < n; i++) points.push(i % 1000, i % 750);
      return { color: '#000000', width: 2, points };
    };
    const t = setup([
      { id: 'f1', hold: 1, strokes: [big(4000)] },
      { id: 'f2', hold: 1, strokes: [big(4000)] },
      ...Array.from({ length: 8 }, (_, i) => ({ id: `g${i + 1}`, hold: 1, strokes: [big(4000)] })),
    ]);
    const before = JSON.stringify(t.comic);
    expect(() => t.stack.execute(fillInBetween(t.comic, t.pageId, t.objectId, 'f1', 'f2', 2)))
      .toThrow('This flipbook is out of ink. Rub something out or delete a frame.');
    expect(JSON.stringify(t.comic)).toBe(before);
  });

  it('a filled frame is an ordinary frame: you can draw on it and rub it out', () => {
    const t = withTwo();
    t.stack.execute(fillInBetween(t.comic, t.pageId, t.objectId, 'f1', 'f2', 1));
    const filled = t.ids()[1];
    expect(t.book().frames[1].strokes).toHaveLength(1);
    t.stack.execute(addStroke(t.comic, t.pageId, t.objectId, filled, BLUE));
    expect(t.book().frames[1].strokes).toHaveLength(2);
    t.stack.execute(removeStrokes(t.comic, t.pageId, t.objectId, filled, [0]));
    expect(t.book().frames[1].strokes).toEqual([BLUE]);
    // Undoing past the fill leaves the two drawn frames exactly as they were.
    while (t.stack.undo());
    expect(t.ids()).toEqual(['f1', 'f2']);
    expect(t.book().frames[0].strokes).toEqual([RED]);
    expect(t.book().frames[1].strokes).toEqual([MOVED]);
    expect(validateComic(t.comic).ok).toBe(true);
  });
});
