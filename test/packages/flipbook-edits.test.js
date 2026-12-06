import { describe, it, expect } from 'vitest';
import { createComic, createObject, validateComic } from '../../src/format/comic.js';
import { FLIP_LIMITS, flipbookProblem } from '../../src/format/flipbook.js';
import { CommandStack } from '../../src/core/commands.js';
import { addObject } from '../../src/core/edits.js';
import { ComicFullError, chargeGrowth, comicBytes, recount, utf8Length } from '../../src/core/sizeBudget.js';
import {
  addFrame, copyFrame, deleteFrame, moveFrame, clearFrame, addStroke, removeStrokes, setPlayback, replaceFrames,
} from '../../src/packages/flipbook/edits.js';
import { findFrameIndex, inkLeft, makeStroke } from '../../src/packages/flipbook/model.js';
import { bouncingBall } from '../../src/packages/flipbook/starter.js';

const LINE = { color: '#000000', width: 6, points: [10, 10, 500, 400] };

/** A comic with one flipbook on its first page, already counted for the byte budget. */
function setup(frames) {
  const comic = createComic('Flip');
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

describe('frame commands', () => {
  it('Next frame adds a blank frame after the one given, with a new id', () => {
    const t = setup();
    t.stack.execute(addStroke(t.comic, t.pageId, t.objectId, 'f1', LINE));
    const cmd = addFrame(t.comic, t.pageId, t.objectId, 'f1');
    t.stack.execute(cmd);
    expect(t.ids()).toEqual(['f1', 'f2']);
    expect(cmd.newFrameId).toBe('f2');
    expect(t.book().frames[1]).toEqual({ id: 'f2', hold: 1, strokes: [] });
    t.stack.execute(addFrame(t.comic, t.pageId, t.objectId, 'f1'));
    expect(t.ids()).toEqual(['f1', 'f3', 'f2']);
  });

  it('Copy frame puts a copy right after it', () => {
    const t = setup();
    t.stack.execute(addStroke(t.comic, t.pageId, t.objectId, 'f1', LINE));
    const cmd = copyFrame(t.comic, t.pageId, t.objectId, 'f1');
    t.stack.execute(cmd);
    expect(t.ids()).toEqual(['f1', 'f2']);
    expect(t.book().frames[1].strokes).toEqual([LINE]);
    t.book().frames[1].strokes[0].points[0] = 999;
    expect(t.book().frames[0].strokes[0].points[0]).toBe(10); // a real copy
  });

  it('Delete removes a frame; the last frame is cleared instead', () => {
    const t = setup();
    t.stack.execute(addStroke(t.comic, t.pageId, t.objectId, 'f1', LINE));
    t.stack.execute(copyFrame(t.comic, t.pageId, t.objectId, 'f1'));
    t.stack.execute(deleteFrame(t.comic, t.pageId, t.objectId, 'f1'));
    expect(t.ids()).toEqual(['f2']);
    const last = deleteFrame(t.comic, t.pageId, t.objectId, 'f2');
    t.stack.execute(last);
    expect(t.ids()).toEqual(['f2']);
    expect(t.book().frames[0].strokes).toEqual([]);
    expect(last.label).toBe('clear frame');
  });

  it('Move swaps a frame with its neighbour and refuses to go past either end', () => {
    const t = setup();
    t.stack.execute(addFrame(t.comic, t.pageId, t.objectId, 'f1'));
    t.stack.execute(addFrame(t.comic, t.pageId, t.objectId, 'f2'));
    t.stack.execute(moveFrame(t.comic, t.pageId, t.objectId, 'f3', -1));
    expect(t.ids()).toEqual(['f1', 'f3', 'f2']);
    t.stack.execute(moveFrame(t.comic, t.pageId, t.objectId, 'f1', 1));
    expect(t.ids()).toEqual(['f3', 'f1', 'f2']);
    expect(() => t.stack.execute(moveFrame(t.comic, t.pageId, t.objectId, 'f3', -1))).toThrow();
    expect(() => t.stack.execute(moveFrame(t.comic, t.pageId, t.objectId, 'f2', 1))).toThrow();
    expect(t.ids()).toEqual(['f3', 'f1', 'f2']);
  });

  it('Clear empties one frame', () => {
    const t = setup();
    t.stack.execute(addStroke(t.comic, t.pageId, t.objectId, 'f1', LINE));
    t.stack.execute(clearFrame(t.comic, t.pageId, t.objectId, 'f1'));
    expect(t.book().frames[0].strokes).toEqual([]);
    t.stack.undo();
    expect(t.book().frames[0].strokes).toEqual([LINE]);
  });

  it('refuses frame 49 with friendly words and leaves everything as it was', () => {
    const frames = Array.from({ length: 48 }, (_, i) => ({ id: `f${i + 1}`, hold: 1, strokes: [] }));
    const t = setup(frames);
    const before = JSON.stringify(t.comic);
    expect(() => t.stack.execute(addFrame(t.comic, t.pageId, t.objectId, 'f48'))).toThrow('That is the last frame you can add (48).');
    expect(() => t.stack.execute(copyFrame(t.comic, t.pageId, t.objectId, 'f1'))).toThrow('That is the last frame you can add (48).');
    expect(JSON.stringify(t.comic)).toBe(before);
    expect(t.stack.canUndo).toBe(false);
  });
});

describe('stroke commands', () => {
  it('adds and rubs out strokes; undo puts them back in place', () => {
    const t = setup();
    const a = { ...LINE, color: '#e53935' };
    const b = { ...LINE, color: '#1e88e5' };
    const c = { ...LINE, color: '#43a047' };
    for (const s of [a, b, c]) t.stack.execute(addStroke(t.comic, t.pageId, t.objectId, 'f1', s));
    t.stack.execute(removeStrokes(t.comic, t.pageId, t.objectId, 'f1', [0, 2]));
    expect(t.book().frames[0].strokes).toEqual([b]);
    t.stack.undo();
    expect(t.book().frames[0].strokes).toEqual([a, b, c]);
  });

  it('refuses ink past the per-frame and per-flipbook limits', () => {
    const big = (n) => {
      const points = [];
      for (let i = 0; i < n; i++) points.push(i % 1000, i % 750);
      return { color: '#000000', width: 2, points };
    };
    const t = setup();
    t.stack.execute(addStroke(t.comic, t.pageId, t.objectId, 'f1', big(4000)));
    expect(() => t.stack.execute(addStroke(t.comic, t.pageId, t.objectId, 'f1', big(1)))).toThrow('This frame is full. Start the next frame.');
    const frames = Array.from({ length: 10 }, (_, i) => ({ id: `f${i + 1}`, hold: 1, strokes: [big(4000)] }));
    frames.push({ id: 'f11', hold: 1, strokes: [] });
    const u = setup(frames);
    expect(() => u.stack.execute(addStroke(u.comic, u.pageId, u.objectId, 'f11', big(1))))
      .toThrow('This flipbook is out of ink. Rub something out or delete a frame.');
    expect(() => u.stack.execute(copyFrame(u.comic, u.pageId, u.objectId, 'f1')))
      .toThrow('This flipbook is out of ink. Rub something out or delete a frame.');
  });

  it('one more stroke past 8,000,000 bytes is refused; comic and history unchanged', () => {
    const t = setup();
    const size = utf8Length(JSON.stringify(t.comic));
    chargeGrowth(t.comic, FLIP_LIMITS.maxComicBytes - size - 10);
    const before = JSON.stringify(t.comic);
    const bytes = comicBytes(t.comic);
    expect(() => t.stack.execute(addStroke(t.comic, t.pageId, t.objectId, 'f1', LINE))).toThrow(ComicFullError);
    expect(JSON.stringify(t.comic)).toBe(before);
    expect(comicBytes(t.comic)).toBe(bytes);
    expect(t.stack.canUndo).toBe(false);
  });

  it('keeps the byte total exact through every command, undo and redo', () => {
    const t = setup();
    const exact = () => utf8Length(JSON.stringify(t.comic));
    const steps = [
      () => addStroke(t.comic, t.pageId, t.objectId, 'f1', LINE),
      () => addFrame(t.comic, t.pageId, t.objectId, 'f1'),
      () => copyFrame(t.comic, t.pageId, t.objectId, 'f1'),
      () => addStroke(t.comic, t.pageId, t.objectId, 'f2', { ...LINE, color: '#123456' }),
      () => moveFrame(t.comic, t.pageId, t.objectId, 'f2', -1),
      () => removeStrokes(t.comic, t.pageId, t.objectId, 'f1', [0]),
      () => clearFrame(t.comic, t.pageId, t.objectId, 'f3'),
      () => deleteFrame(t.comic, t.pageId, t.objectId, 'f2'),
      () => setPlayback(t.comic, t.pageId, t.objectId, { fps: 12, loop: false }),
      () => replaceFrames(t.comic, t.pageId, t.objectId, bouncingBall()),
    ];
    for (const make of steps) {
      t.stack.execute(make());
      t.stack.sealLast();
      expect(comicBytes(t.comic)).toBe(exact());
    }
    while (t.stack.undo()) expect(comicBytes(t.comic)).toBe(exact());
    while (t.stack.redo()) expect(comicBytes(t.comic)).toBe(exact());
  });
});

describe('playback settings', () => {
  it('sets speed and loop, refuses a speed that is not a step', () => {
    const t = setup();
    t.stack.execute(setPlayback(t.comic, t.pageId, t.objectId, { fps: 12 }));
    t.stack.execute(setPlayback(t.comic, t.pageId, t.objectId, { loop: false }));
    expect(t.book().fps).toBe(12);
    expect(t.book().loop).toBe(false);
    expect(() => setPlayback(t.comic, t.pageId, t.objectId, { fps: 7 })).toThrow();
  });
});

describe('command metadata', () => {
  it('every command names its page, object and frames, and says when frame 1 is untouched', () => {
    const t = setup();
    const run = (cmd) => { t.stack.execute(cmd); t.stack.sealLast(); return cmd; };
    let c = run(addStroke(t.comic, t.pageId, t.objectId, 'f1', LINE));
    expect(c).toMatchObject({ kind: 'flipbook', pageId: t.pageId, objectId: t.objectId, frameIds: ['f1'], noRedraw: false });
    c = run(addFrame(t.comic, t.pageId, t.objectId, 'f1'));
    expect(c).toMatchObject({ frameIds: ['f2'], noRedraw: true });
    c = run(addStroke(t.comic, t.pageId, t.objectId, 'f2', LINE));
    expect(c).toMatchObject({ frameIds: ['f2'], noRedraw: true });
    c = run(copyFrame(t.comic, t.pageId, t.objectId, 'f2'));
    expect(c).toMatchObject({ frameIds: ['f3'], noRedraw: true });
    c = run(moveFrame(t.comic, t.pageId, t.objectId, 'f2', 1)); // f1 f3 f2
    expect(c.noRedraw).toBe(true);
    c = run(moveFrame(t.comic, t.pageId, t.objectId, 'f3', -1)); // f3 f1 f2
    expect(c.noRedraw).toBe(false); // frame 1 changes
    c = run(setPlayback(t.comic, t.pageId, t.objectId, { fps: 2 }));
    expect(c.noRedraw).toBe(true);
    c = run(deleteFrame(t.comic, t.pageId, t.objectId, 'f2'));
    expect(c).toMatchObject({ frameIds: ['f2'], noRedraw: true });
    c = run(deleteFrame(t.comic, t.pageId, t.objectId, t.ids()[0]));
    expect(c.noRedraw).toBe(false);
  });
});

describe('undo across a long history (laptop acceptance test 5)', () => {
  it('200 mixed steps undo back to the start and redo to the end exactly', () => {
    const t = setup();
    let seed = 7;
    const rnd = (n) => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n; };
    const start = JSON.stringify(t.book());
    let steps = 0;
    while (steps < 200) {
      const ids = t.ids();
      const pick = ids[rnd(ids.length)];
      const kind = rnd(7);
      let cmd;
      if (kind === 0) cmd = addFrame(t.comic, t.pageId, t.objectId, pick);
      else if (kind === 1) cmd = copyFrame(t.comic, t.pageId, t.objectId, pick);
      else if (kind === 2) cmd = deleteFrame(t.comic, t.pageId, t.objectId, pick);
      else if (kind === 3) cmd = moveFrame(t.comic, t.pageId, t.objectId, pick, rnd(2) ? 1 : -1);
      else if (kind === 4) cmd = clearFrame(t.comic, t.pageId, t.objectId, pick);
      else cmd = addStroke(t.comic, t.pageId, t.objectId, pick, { color: '#000000', width: 3, points: [rnd(1000), rnd(750), rnd(1000), rnd(750)] });
      try {
        t.stack.execute(cmd);
        t.stack.sealLast();
        steps += 1;
      } catch {
        // a move past the end or frame 49: refused, nothing changed
      }
    }
    const end = JSON.stringify(t.book());
    while (t.stack.undo());
    expect(JSON.stringify(t.book())).toBe(start);
    while (t.stack.redo());
    expect(JSON.stringify(t.book())).toBe(end);
    expect(validateComic(t.comic).ok).toBe(true);
  });
});

describe('model helpers', () => {
  it('findFrameIndex and inkLeft', () => {
    const fb = createObject('flipbook', { frames: [{ id: 'a', hold: 1, strokes: [LINE] }, { id: 'b', hold: 1, strokes: [] }] });
    expect(findFrameIndex(fb, 'b')).toBe(1);
    expect(findFrameIndex(fb, 'zz')).toBe(-1);
    expect(inkLeft(fb)).toEqual({ used: 2, left: 39998, fraction: 39998 / 40000 });
  });

  it('makeStroke rounds to whole stage units and clamps to the stage', () => {
    expect(makeStroke([10.4, 10.6, -5, 800, 1200.2, 30], '#E53935', 6.6)).toEqual({ color: '#e53935', width: 7, points: [10, 11, 0, 750, 1000, 30] });
    expect(makeStroke([1, 1], '#000000', 0.2).width).toBe(1);
    expect(makeStroke([1, 1], '#000000', 500).width).toBe(100);
  });
});

describe('bouncing ball starter', () => {
  const ballBox = (frame) => {
    const pts = frame.strokes.filter((s) => s.color === '#e53935').flatMap((s) => s.points);
    const xs = pts.filter((_, i) => i % 2 === 0);
    const ys = pts.filter((_, i) => i % 2 === 1);
    return { w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys), cy: (Math.max(...ys) + Math.min(...ys)) / 2 };
  };

  it('makes three valid frames: down, squashed on the ground, back up', () => {
    const frames = bouncingBall();
    expect(frames.map((f) => f.id)).toEqual(['f1', 'f2', 'f3']);
    const fb = createObject('flipbook', { frames });
    expect(flipbookProblem(fb)).toBeNull();
    const [a, b, c] = frames.map(ballBox);
    expect(b.cy).toBeGreaterThan(a.cy);
    expect(c.cy).toBeLessThan(b.cy);
    expect(b.w).toBeGreaterThan(b.h); // squashed
    expect(Math.abs(a.w - a.h)).toBeLessThanOrEqual(2); // round in the air
    expect(bouncingBall()).toEqual(frames); // the same every time
  });

  it('replaceFrames puts the starter in as one undo step', () => {
    const t = setup();
    t.stack.execute(replaceFrames(t.comic, t.pageId, t.objectId, bouncingBall()));
    expect(t.ids()).toEqual(['f1', 'f2', 'f3']);
    t.stack.undo();
    expect(t.book().frames).toEqual([{ id: 'f1', hold: 1, strokes: [] }]);
  });
});
