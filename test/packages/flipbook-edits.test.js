import { describe, it, expect } from 'vitest';
import { createComic, createObject, validateComic } from '../../src/format/comic.js';
import { FLIP_LIMITS, flipbookProblem } from '../../src/format/flipbook.js';
import { CommandStack } from '../../src/core/commands.js';
import { addObject } from '../../src/core/edits.js';
import { ComicFullError, chargeGrowth, comicBytes, recount, utf8Length } from '../../src/core/sizeBudget.js';
import {
  addFrame, copyFrame, deleteFrame, moveFrame, clearFrame, addStroke, removeStrokes, setPlayback, replaceFrames,
  insertFrames, setHold, transformStrokes, addActor, setActor, removeActor,
} from '../../src/packages/flipbook/edits.js';
import {
  findActorIndex, findFrameIndex, inkLeft, keyForFrame, makeStroke, newActorId,
} from '../../src/packages/flipbook/model.js';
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

  it('makes six valid frames: three steps down, the landing, two back up', () => {
    const frames = bouncingBall();
    expect(frames.map((f) => f.id)).toEqual(['f1', 'f2', 'f3', 'f4', 'f5', 'f6']);
    const fb = createObject('flipbook', { frames });
    expect(flipbookProblem(fb)).toBeNull();
    const boxes = frames.map(ballBox);
    // The ball falls, lands on the floor and comes back up.
    for (let i = 1; i < 4; i += 1) expect(boxes[i].cy).toBeGreaterThan(boxes[i - 1].cy);
    expect(boxes[4].cy).toBeLessThan(boxes[3].cy);
    expect(boxes[5].cy).toBeLessThan(boxes[4].cy);
    expect(boxes[3].w).toBeGreaterThan(boxes[3].h); // squashed on the ground
    expect(Math.abs(boxes[0].w - boxes[0].h)).toBeLessThanOrEqual(2); // round in the air
    // Height is lost in bigger steps near the floor than near the top.
    expect(boxes[1].cy - boxes[0].cy).toBeLessThan(boxes[3].cy - boxes[2].cy);
    expect(frames[3].hold).toBe(2); // the landing stays for two turns
    expect(bouncingBall()).toEqual(frames); // the same every time
  });

  it('replaceFrames puts the starter in as one undo step', () => {
    const t = setup();
    t.stack.execute(replaceFrames(t.comic, t.pageId, t.objectId, bouncingBall()));
    expect(t.ids()).toEqual(['f1', 'f2', 'f3', 'f4', 'f5', 'f6']);
    t.stack.undo();
    expect(t.book().frames).toEqual([{ id: 'f1', hold: 1, strokes: [] }]);
  });
});

/* ------------------------------------------------------------------ */
/* Version 5: actors, holds, the move tool, filling in, there and back */
/* ------------------------------------------------------------------ */

const STICKER = () => createObject('sticker', { w: 200, h: 200, assetRef: 'stickers/star' });

/** A key on one frame, complete, at (500, 400). */
function key(frame, extra = {}) {
  return { frame, x: 500, y: 400, scale: 1, rot: 0, flipX: false, ...extra };
}

/** One sticker actor with a key on each frame id given. */
function stickerActor(id, frameIds, extra = {}) {
  return { id, ease: 'even', obj: STICKER(), keys: frameIds.map((f) => key(f, extra)) };
}

describe('insertFrames', () => {
  const made = () => [
    { id: 'a', hold: 1, strokes: [LINE] },
    { id: 'b', hold: 1, strokes: [] },
    { id: 'c', hold: 2, strokes: [] },
  ];

  it('puts several frames in at once, after the one given, in one command', () => {
    const t = setup();
    const cmd = insertFrames(t.comic, t.pageId, t.objectId, 'f1', made());
    t.stack.execute(cmd);
    expect(t.ids()).toEqual(['f1', 'a', 'b', 'c']);
    expect(cmd.newFrameIds).toEqual(['a', 'b', 'c']);
    expect(cmd.frameIds).toEqual(['a', 'b', 'c']);
    expect(cmd.noRedraw).toBe(true);
    expect(t.book().frames[3]).toEqual({ id: 'c', hold: 2, strokes: [] });
    expect(validateComic(t.comic).ok).toBe(true);
    // One Undo takes the whole fill back.
    t.stack.undo();
    expect(t.ids()).toEqual(['f1']);
    expect(t.stack.canUndo).toBe(false);
  });

  it('refuses frame 49 in the flipbook’s own words and changes nothing', () => {
    const frames = Array.from({ length: 47 }, (_, i) => ({ id: `f${i + 1}`, hold: 1, strokes: [] }));
    const t = setup(frames); // 47 frames, room for one more
    const before = JSON.stringify(t.comic);
    expect(() => t.stack.execute(insertFrames(t.comic, t.pageId, t.objectId, 'f47', made())))
      .toThrow('That is the last frame you can add (48).');
    expect(JSON.stringify(t.comic)).toBe(before);
    expect(t.stack.canUndo).toBe(false);
  });

  it('refuses ink its frames could not hold, and nothing is charged', () => {
    const big = (n) => {
      const points = [];
      for (let i = 0; i < n; i++) points.push(i % 1000, i % 750);
      return { color: '#000000', width: 2, points };
    };
    const frames = Array.from({ length: 10 }, (_, i) => ({ id: `f${i + 1}`, hold: 1, strokes: [big(4000)] }));
    const t = setup(frames);
    const bytes = comicBytes(t.comic);
    expect(() => t.stack.execute(insertFrames(t.comic, t.pageId, t.objectId, 'f1', [{ id: 'x', hold: 1, strokes: [big(10)] }])))
      .toThrow('This flipbook is out of ink. Rub something out or delete a frame.');
    expect(comicBytes(t.comic)).toBe(bytes);
  });

  it('refuses a frame that is not a frame at all', () => {
    const t = setup();
    expect(() => insertFrames(t.comic, t.pageId, t.objectId, 'f1', [])).toThrow('There is nothing to add.');
    expect(() => insertFrames(t.comic, t.pageId, t.objectId, 'f1', [{ id: '', hold: 1, strokes: [] }])).toThrow('A new frame needs an id.');
    expect(() => insertFrames(t.comic, t.pageId, t.objectId, 'f1', [{ id: 'a', hold: 4, strokes: [] }])).toThrow('A frame can be held 1 to 3 times.');
    expect(() => insertFrames(t.comic, t.pageId, t.objectId, 'f1', [{ id: 'a', hold: 1, strokes: [{ color: 'red', width: 2, points: [1, 1] }] }]))
      .toThrow('A stroke must use a colour like #e53935.');
  });
});

describe('setHold', () => {
  it('saves a hold of 2 or 3 beats and puts it back on undo', () => {
    const t = setup();
    t.stack.execute(addStroke(t.comic, t.pageId, t.objectId, 'f1', LINE));
    const cmd = setHold(t.comic, t.pageId, t.objectId, 'f1', 3);
    expect(cmd.noRedraw).toBe(false); // frame 1 is the page's picture
    t.stack.execute(cmd);
    expect(t.book().frames[0].hold).toBe(3);
    t.stack.undo();
    expect(t.book().frames[0].hold).toBe(1);
    expect(validateComic(t.comic).ok).toBe(true);
  });

  it('refuses a hold that is not 1, 2 or 3, in plain words', () => {
    const t = setup();
    for (const bad of [0, 4, 1.5, '2']) {
      expect(() => setHold(t.comic, t.pageId, t.objectId, 'f1', bad)).toThrow('A frame can be held 1 to 3 times.');
    }
  });
});

describe('the move tool (transformStrokes)', () => {
  it('slides and resizes strokes about a point, keeping every point and its order', () => {
    const t = setup();
    t.stack.execute(addStroke(t.comic, t.pageId, t.objectId, 'f1', { color: '#e53935', width: 4, points: [100, 100, 200, 200] }));
    t.stack.execute(addStroke(t.comic, t.pageId, t.objectId, 'f1', LINE));
    const before = JSON.parse(JSON.stringify(t.book().frames[0].strokes));
    t.stack.execute(transformStrokes(t.comic, t.pageId, t.objectId, 'f1', [0], { x: 50, y: 20 }, { x: 2, y: 2 }, { x: 100, y: 100 }));
    expect(t.book().frames[0].strokes[0]).toEqual({ color: '#e53935', width: 4, points: [150, 120, 350, 320] });
    expect(t.book().frames[0].strokes[1]).toEqual(LINE); // only the picked stroke moved
    expect(t.book().frames[0].strokes[0].points.length).toBe(before[0].points.length);
    t.stack.undo();
    expect(t.book().frames[0].strokes).toEqual(before);
    expect(validateComic(t.comic).ok).toBe(true);
  });

  it('keeps points whole and inside the stage, and works about the strokes’ own middle', () => {
    const t = setup();
    t.stack.execute(addStroke(t.comic, t.pageId, t.objectId, 'f1', { color: '#000000', width: 2, points: [0, 0, 100, 100] }));
    t.stack.execute(transformStrokes(t.comic, t.pageId, t.objectId, 'f1', [0], { x: -400, y: -400 }, { x: 3, y: 3 }));
    const stroke = t.book().frames[0].strokes[0];
    expect(stroke.points.every((n) => Number.isInteger(n))).toBe(true);
    expect(Math.min(...stroke.points)).toBeGreaterThanOrEqual(0);
    expect(Math.max(...stroke.points.filter((_, i) => i % 2 === 0))).toBeLessThanOrEqual(1000);
    expect(Math.max(...stroke.points.filter((_, i) => i % 2 === 1))).toBeLessThanOrEqual(750);
    expect(stroke.points.length).toBe(4);
  });

  it('refuses a size of nothing and leaves the drawing alone', () => {
    const t = setup();
    t.stack.execute(addStroke(t.comic, t.pageId, t.objectId, 'f1', LINE));
    expect(() => transformStrokes(t.comic, t.pageId, t.objectId, 'f1', [0], null, { x: 0, y: 1 }))
      .toThrow('The size must be more than zero.');
    expect(t.book().frames[0].strokes).toEqual([LINE]);
  });
});

describe('there and back (pingpong)', () => {
  it('saves true, and false leaves no field behind at all', () => {
    const t = setup();
    t.stack.execute(setPlayback(t.comic, t.pageId, t.objectId, { pingpong: true }));
    expect(t.book().pingpong).toBe(true);
    t.stack.execute(setPlayback(t.comic, t.pageId, t.objectId, { pingpong: false }));
    expect('pingpong' in t.book()).toBe(false);
    t.stack.undo();
    expect(t.book().pingpong).toBe(true);
    expect(validateComic(t.comic).ok).toBe(true);
  });

  it('refuses something that is not true or false', () => {
    const t = setup();
    expect(() => setPlayback(t.comic, t.pageId, t.objectId, { pingpong: 'yes' })).toThrow('There and back must be true or false.');
  });
});

describe('actors', () => {
  it('adds a sticker actor with a key on frame 1, and the page needs a redraw', () => {
    const t = setup();
    const actor = stickerActor('actor_a1', ['f1']);
    const cmd = addActor(t.comic, t.pageId, t.objectId, actor);
    expect(cmd.noRedraw).toBe(false); // it is on the first picture now
    t.stack.execute(cmd);
    expect(t.book().actors).toHaveLength(1);
    expect(t.book().actors[0].id).toBe('actor_a1');
    expect(validateComic(t.comic).ok).toBe(true);
    t.stack.undo();
    expect('actors' in t.book()).toBe(false);
  });

  it('leaves the page alone when the actor’s first key is a later frame', () => {
    const t = setup();
    t.stack.execute(addFrame(t.comic, t.pageId, t.objectId, 'f1'));
    const cmd = addActor(t.comic, t.pageId, t.objectId, stickerActor('actor_b2', ['f2']));
    expect(cmd.noRedraw).toBe(true); // before its first key it is not there
    t.stack.execute(cmd);
    expect(validateComic(t.comic).ok).toBe(true);
  });

  it('refuses a seventh actor, a taken id and an object a page would not accept', () => {
    const t = setup();
    t.stack.execute(addActor(t.comic, t.pageId, t.objectId, stickerActor('actor_00', ['f1'])));
    expect(() => t.stack.execute(addActor(t.comic, t.pageId, t.objectId, stickerActor('actor_00', ['f1']))))
      .toThrow('That actor is already here.');
    for (let i = 1; i < 6; i += 1) {
      t.stack.execute(addActor(t.comic, t.pageId, t.objectId, stickerActor(`actor_${i}0`, ['f1'])));
    }
    expect(() => t.stack.execute(addActor(t.comic, t.pageId, t.objectId, stickerActor('actor_77', ['f1']))))
      .toThrow('A flipbook can have up to 6 actors.');
    expect(t.book().actors).toHaveLength(6);
    expect(validateComic(t.comic).ok).toBe(true);

    // A character nobody has drawn cannot go in, on a book with room for it.
    const u = setup();
    const ghost = stickerActor('actor_88', ['f1']);
    ghost.obj = createObject('character', { characterId: 'nobody', expression: 'happy', w: 200, h: 200 });
    expect(() => u.stack.execute(addActor(u.comic, u.pageId, u.objectId, ghost)))
      .toThrow(/That actor cannot go in this flipbook/);
    expect('actors' in u.book()).toBe(false);
  });

  it('changes an actor’s easing and keys, and puts them back on undo', () => {
    const t = setup();
    t.stack.execute(addFrame(t.comic, t.pageId, t.objectId, 'f1'));
    t.stack.execute(addActor(t.comic, t.pageId, t.objectId, stickerActor('actor_c3', ['f1', 'f2'])));
    const keys = [key('f1', { x: 100, y: 600 }), key('f2', { x: 800, y: 600, scale: 2 })];
    const cmd = setActor(t.comic, t.pageId, t.objectId, 'actor_c3', { ease: 'gentle', keys });
    t.stack.execute(cmd);
    expect(t.book().actors[0].ease).toBe('gentle');
    expect(t.book().actors[0].keys.map((k) => k.x)).toEqual([100, 800]);
    expect(validateComic(t.comic).ok).toBe(true);
    t.stack.undo();
    expect(t.book().actors[0].ease).toBe('even');
    expect(t.book().actors[0].keys.map((k) => k.x)).toEqual([500, 500]);
  });

  it('refuses a field an actor does not have, and keys out of frame order', () => {
    const t = setup();
    t.stack.execute(addFrame(t.comic, t.pageId, t.objectId, 'f1'));
    t.stack.execute(addActor(t.comic, t.pageId, t.objectId, stickerActor('actor_d4', ['f1', 'f2'])));
    expect(() => setActor(t.comic, t.pageId, t.objectId, 'actor_d4', { colour: 'red' }))
      .toThrow('An actor can change how it moves, what it is, or where it goes.');
    const backwards = [key('f2'), key('f1')];
    const before = JSON.stringify(t.comic);
    expect(() => t.stack.execute(setActor(t.comic, t.pageId, t.objectId, 'actor_d4', { keys: backwards })))
      .toThrow(/That actor cannot go in this flipbook/);
    expect(JSON.stringify(t.comic)).toBe(before);
  });

  it('removes an actor, leaving no empty actors field; undo restores it', () => {
    const t = setup();
    const cmd = addActor(t.comic, t.pageId, t.objectId, stickerActor('actor_e5', ['f1']));
    t.stack.execute(cmd);
    const removal = removeActor(t.comic, t.pageId, t.objectId, 'actor_e5');
    expect(removal.noRedraw).toBe(false); // it is on the first picture
    t.stack.execute(removal);
    expect('actors' in t.book()).toBe(false);
    t.stack.undo();
    expect(t.book().actors[0].id).toBe('actor_e5');
    expect(validateComic(t.comic).ok).toBe(true);
  });

  it('copying a frame brings its actors’ keys along; deleting it takes them away', () => {
    const t = setup();
    t.stack.execute(addFrame(t.comic, t.pageId, t.objectId, 'f1'));
    t.stack.execute(addActor(t.comic, t.pageId, t.objectId, stickerActor('actor_f6', ['f1', 'f2'])));
    t.stack.execute(copyFrame(t.comic, t.pageId, t.objectId, 'f1')); // f1, f3, f2
    expect(t.ids()).toEqual(['f1', 'f3', 'f2']);
    const actor = t.book().actors[0];
    expect(actor.keys.map((k) => k.frame)).toEqual(['f1', 'f3', 'f2']);
    expect(validateComic(t.comic).ok).toBe(true);

    // Deleting the only frame an actor is on takes the actor with it.
    t.stack.execute(deleteFrame(t.comic, t.pageId, t.objectId, 'f2'));
    expect(t.book().actors[0].keys.map((k) => k.frame)).toEqual(['f1', 'f3']);
    t.stack.undo();
    expect(t.book().actors[0].keys.map((k) => k.frame)).toEqual(['f1', 'f3', 'f2']);
    expect(validateComic(t.comic).ok).toBe(true);
  });

  it('moving a frame keeps every actor’s keys in frame order', () => {
    const t = setup();
    t.stack.execute(addFrame(t.comic, t.pageId, t.objectId, 'f1'));
    t.stack.execute(addActor(t.comic, t.pageId, t.objectId, stickerActor('actor_g7', ['f1', 'f2'])));
    t.stack.execute(moveFrame(t.comic, t.pageId, t.objectId, 'f2', -1)); // f2, f1
    expect(t.ids()).toEqual(['f2', 'f1']);
    expect(t.book().actors[0].keys.map((k) => k.frame)).toEqual(['f2', 'f1']);
    expect(validateComic(t.comic).ok).toBe(true);
    t.stack.undo();
    expect(t.book().actors[0].keys.map((k) => k.frame)).toEqual(['f1', 'f2']);
  });

  it('keeps the comic’s byte total exact through every new command, undo and redo', () => {
    const t = setup();
    const exact = () => utf8Length(JSON.stringify(t.comic));
    const steps = [
      () => insertFrames(t.comic, t.pageId, t.objectId, 'f1', [
        { id: 'a', hold: 1, strokes: [LINE] },
        { id: 'b', hold: 2, strokes: [] },
      ]),
      () => addActor(t.comic, t.pageId, t.objectId, stickerActor('actor_h8', ['f1', 'a'])),
      () => setActor(t.comic, t.pageId, t.objectId, 'actor_h8', { ease: 'gentle' }),
      () => setActor(t.comic, t.pageId, t.objectId, 'actor_h8', { keys: [key('f1', { x: -100 }), key('b', { x: 1200 })] }),
      () => copyFrame(t.comic, t.pageId, t.objectId, 'a'),
      () => deleteFrame(t.comic, t.pageId, t.objectId, 'a'),
      () => transformStrokes(t.comic, t.pageId, t.objectId, 'f1', [0], { x: 33, y: -12 }, { x: 1.5, y: 1.5 }),
      () => setPlayback(t.comic, t.pageId, t.objectId, { pingpong: true }),
      () => setPlayback(t.comic, t.pageId, t.objectId, { pingpong: false, fps: 6 }),
      () => setHold(t.comic, t.pageId, t.objectId, 'f1', 2),
      () => removeActor(t.comic, t.pageId, t.objectId, 'actor_h8'),
    ];
    for (const make of steps) {
      t.stack.execute(make());
      t.stack.sealLast();
      expect(comicBytes(t.comic)).toBe(exact());
    }
    while (t.stack.undo()) expect(comicBytes(t.comic)).toBe(exact());
    while (t.stack.redo()) expect(comicBytes(t.comic)).toBe(exact());
    expect(validateComic(t.comic).ok).toBe(true);
  });
});

describe('model helpers for actors', () => {
  it('finds an actor, finds a key on a frame, and names a new actor', () => {
    const fb = createObject('flipbook', {
      frames: [{ id: 'a', hold: 1, strokes: [] }, { id: 'b', hold: 1, strokes: [] }],
      actors: [stickerActor('actor_1', ['a', 'b'])],
    });
    expect(findActorIndex(fb, 'actor_1')).toBe(0);
    expect(findActorIndex(fb, 'nobody')).toBe(-1);
    expect(keyForFrame(fb, fb.actors[0], 'b')).toBe(1);
    expect(keyForFrame(fb, fb.actors[0], 'zz')).toBe(-1);
    const id = newActorId(fb);
    expect(id).toMatch(/^actor_[0-9a-f]{6}$/);
    expect(id.length).toBeLessThanOrEqual(40);
    expect(findActorIndex(fb, id)).toBe(-1);
    // Never the same one twice, even with a crowded list.
    const seen = new Set();
    for (let i = 0; i < 40; i++) seen.add(newActorId(fb));
    expect(seen.size).toBe(40);
  });
});
