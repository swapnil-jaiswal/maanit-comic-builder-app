// @vitest-environment jsdom
/**
 * The stage, as the plan's P5 asks for it: the move tool (drawings through
 * `transformStrokes`, actors and their handle through `setActor` on the open
 * frame), the previous frame ghosted in blue and the next in green, the play
 * layout with its own 1000 x 750 cap, and the hidden stroke cache that makes a
 * play tick one blit plus the actors from draw.js's paintAt.
 *
 * jsdom has no real canvas, so every 2D context here is a stand-in that records
 * what was drawn. That is enough: the tests say WHICH pictures are drawn, in
 * which colour, and that no stroke is re-stroked on a tick.
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { createComic, createObject } from '../../src/format/comic.js';
import { FLIP_SIZES, toPlaybook } from '../../src/format/flipbook.js';
import { CommandStack } from '../../src/core/commands.js';
import { addObject } from '../../src/core/edits.js';
import { recount } from '../../src/core/sizeBudget.js';
import { GHOST_COLOR } from '../../src/packages/flipbook/draw.js';
import {
  NEXT_GHOST_COLOR,
  STAGE_TOOLS,
  actorHits,
  createStage,
  frameShownAt,
  handleAt,
  insertSpot,
  onHandle,
  stageTime,
  strokesUnder,
} from '../../src/packages/flipbook/stage.js';

const LINE = { color: '#000000', width: 6, points: [100, 100, 300, 100] };
const RED_LINE = { color: '#e53935', width: 6, points: [500, 300, 700, 500] };
const STICKER = () => createObject('sticker', { w: 200, h: 200, assetRef: 'stickers/star' });

/** A complete key on one frame. */
function key(frame, extra = {}) {
  return { frame, x: 500, y: 400, scale: 1, rot: 0, flipX: false, ...extra };
}

/** A sticker actor with one key on each frame id given. */
function stickerActor(id, frameIds, extra = {}) {
  return { id, ease: 'even', obj: STICKER(), keys: frameIds.map((f) => key(f, extra)) };
}

/** A fake 2D context that records every call, like flipbook-paint's. */
function fakeCtx() {
  const calls = [];
  const state = { globalAlpha: 1, strokeStyle: '', fillStyle: '', lineWidth: 1, lineCap: '', lineJoin: '' };
  return new Proxy(state, {
    get(target, name) {
      if (name === 'calls') return calls;
      if (name in target) return target[name];
      return (...args) => calls.push([name, ...args]);
    },
    set(target, name, value) {
      target[name] = value;
      calls.push([`set:${String(name)}`, value]);
      return true;
    },
  });
}

/** One recorder per canvas, so a test can tell the stage from the hidden ones. */
let contexts = [];
let putBack = null;

beforeEach(() => {
  contexts = [];
  const proto = globalThis.HTMLCanvasElement.prototype;
  const original = proto.getContext;
  proto.getContext = function getContext(kind) {
    if (kind !== '2d') return null;
    let entry = contexts.find((one) => one.canvas === this);
    if (!entry) {
      entry = { canvas: this, ctx: fakeCtx() };
      contexts.push(entry);
    }
    return entry.ctx;
  };
  putBack = () => {
    proto.getContext = original;
  };
});

afterEach(() => {
  if (putBack) putBack();
  putBack = null;
  document.body.innerHTML = '';
});

/** Every canvas call made so far, in order. */
function calls() {
  return contexts.flatMap((one) => one.ctx.calls);
}

/** How many polyline strokes have been draw anywhere (the cost of a tick). */
function strokeCount() {
  return calls().filter((call) => call[0] === 'stroke').length;
}

/** Every colour a stroke has been drawn in. */
function strokeColours() {
  return calls().filter((call) => call[0] === 'set:strokeStyle').map((call) => call[1]);
}

/**
 * A comic with one flipbook, the stage on it, and the studio's little api.
 * `centre` has room for the Cinema Play canvas, so the play cap is measurable.
 */
function harness({ frames, actors } = {}) {
  const comic = createComic('Stage');
  const flipbook = createObject('flipbook', { w: 400, h: 300 });
  // The plan's film runs at 6 a second, so the tests can name whole beats.
  flipbook.fps = 6;
  if (frames) flipbook.frames = frames;
  if (actors) flipbook.actors = actors;
  const stack = new CommandStack({ limit: 1000 });
  stack.execute(addObject(comic, comic.pages[0].id, flipbook));
  recount(comic);
  stack.clear();
  const pageId = comic.pages[0].id;
  const objectId = flipbook.id;
  const book = () => comic.pages[0].objects[0];
  const said = [];
  let index = 0;

  const left = document.createElement('div');
  const centre = document.createElement('div');
  document.body.append(left, centre);
  centre.getBoundingClientRect = () => ({
    left: 0, top: 0, right: 1200, bottom: 900, width: 1200, height: 900,
  });

  const api = {
    editor: { comic },
    pageId,
    objectId,
    getObject: () => book(),
    getFrames: () => book().frames,
    getIndex: () => index,
    getFrame: () => book().frames[index] || null,
    getActors: () => book().actors || [],
    isPlaying: () => false,
    say: (text) => said.push(text || ''),
    run: (command) => {
      stack.execute(command);
      return true;
    },
  };

  const stage = createStage({ toolsHost: left, canvasHost: centre, api });
  const canvas = centre.querySelector('canvas.flipbook-stage');
  canvas.getBoundingClientRect = () => ({
    left: 0, top: 0, width: canvas.width || 800, height: canvas.height || 600,
  });

  const contextOf = (element) => contexts.find((one) => one.canvas === element);
  const open = (at) => {
    index = at;
    stage.refresh();
  };
  return { comic, stack, pageId, objectId, book, stage, canvas, api, said, open, contextOf };
}

/** A stage point as a viewport point on the stage canvas. */
function clientOf(canvas, x, y) {
  const width = canvas.width || 800;
  const height = canvas.height || 600;
  return { x: (x * width) / 1000, y: (y * height) / 750 };
}

/** Send a pointer event the way a finger would. */
function send(canvas, type, x, y) {
  const at = clientOf(canvas, x, y);
  const event = new MouseEvent(type, {
    clientX: at.x, clientY: at.y, bubbles: true, cancelable: true, button: 0,
  });
  Object.defineProperty(event, 'pointerId', { value: 1 });
  Object.defineProperty(event, 'pointerType', { value: 'mouse' });
  canvas.dispatchEvent(event);
}

/** Press on a stage point, drag to a second one, and let go. */
function drag(canvas, from, to) {
  send(canvas, 'pointerdown', from.x, from.y);
  send(canvas, 'pointermove', to.x, to.y);
  send(canvas, 'pointerup', to.x, to.y);
}

/** The film used by the pose tests: four beats of 6 fps frames. */
function fourFrames() {
  return [
    { hold: 1, strokes: [] },
    { hold: 1, strokes: [] },
    { hold: 2, strokes: [] },
    { hold: 1, strokes: [] },
  ];
}

describe('the stage tools', () => {
  it('adds the move tool after the six drawing tools', () => {
    expect(STAGE_TOOLS.map((tool) => tool.id))
      .toEqual(['pencil', 'brush', 'line', 'rect', 'ellipse', 'eraser', 'move']);
    expect(STAGE_TOOLS.find((tool) => tool.id === 'move').label).toBe('Move');
  });

  it('picks up the drawing under a press, and none that is out of reach', () => {
    const frame = {
      id: 'f1',
      hold: 1,
      strokes: [LINE, { color: '#000000', width: 6, points: [600, 600, 900, 600] }],
    };
    expect(strokesUnder(frame, 200, 104)).toEqual([0]);
    expect(strokesUnder(frame, 200, 118)).toEqual([0]); // a 6-unit pen reaches 21
    expect(strokesUnder(frame, 200, 300)).toEqual([]);
    expect(strokesUnder(frame, 700, 604)).toEqual([1]);
    expect(strokesUnder(null, 200, 100)).toEqual([]);
  });
});

describe('the stage clock', () => {
  it('says when each frame starts, holds included', () => {
    const frames = fourFrames();
    expect(stageTime(frames, 6, 0)).toBe(0);
    expect(stageTime(frames, 6, 2)).toBeCloseTo(333.33, 1);
    expect(stageTime(frames, 6, 3)).toBeCloseTo(666.67, 1);
    expect(stageTime(frames, 6, 9)).toBeCloseTo(833.33, 1); // past the end: where the film ends
    expect(stageTime(frames, 0, 2)).toBeCloseTo(166.67, 1); // a silly speed falls back
  });

  it('finds the frame showing at a moment, by paintAt’s own rule', () => {
    const frames = fourFrames();
    expect(frameShownAt(frames, 6, 0)).toBe(0);
    expect(frameShownAt(frames, 6, 100)).toBe(0);
    expect(frameShownAt(frames, 6, 200)).toBe(1);
    expect(frameShownAt(frames, 6, 400)).toBe(2);
    expect(frameShownAt(frames, 6, 600)).toBe(2); // the held frame
    expect(frameShownAt(frames, 6, 700)).toBe(3);
    expect(frameShownAt(frames, 6, 99999)).toBe(3);
  });
});

describe('picking an actor', () => {
  const book = () => ({
    fps: 6,
    frames: fourFrames(),
    actors: [
      {
        w: 200,
        h: 200,
        ease: 'even',
        sound: null,
        keys: [
          { f: 0, x: 100, y: 600, scale: 1, rot: 0, flipX: false, sprite: 'a1:art' },
          { f: 3, x: 800, y: 600, scale: 1, rot: 0, flipX: false, sprite: 'a1:art' },
        ],
      },
    ],
  });

  it('finds the actor under a stage point, and nothing outside its box', () => {
    expect(actorHits(book(), 120, 620, 0)).toBe(0);
    expect(actorHits(book(), 100, 600, 0)).toBe(0);
    expect(actorHits(book(), 500, 600, 0)).toBe(-1);
    expect(actorHits(book(), 120, 300, 0)).toBe(-1);
  });

  it('never picks a hidden actor, and picks the one on top', () => {
    const hidden = book();
    hidden.actors[0].keys[0].hide = true;
    expect(actorHits(hidden, 100, 600, 0)).toBe(-1);
    expect(actorHits(book(), 800, 600, 1000)).toBe(0); // in sight again at the last key

    const stacked = book();
    stacked.actors.push({
      w: 100, h: 100, ease: 'even', sound: null,
      keys: [{ f: 0, x: 120, y: 620, scale: 1, rot: 0, flipX: false, sprite: 'a2:art' }],
    });
    expect(actorHits(stacked, 120, 620, 0)).toBe(1);
  });

  it('puts the resize handle on the bottom corner of the actor’s box', () => {
    const flat = book();
    flat.actors[0].keys[0].x = 500;
    flat.actors[0].keys[0].y = 400;
    expect(handleAt(flat, 0, 0)).toEqual({ x: 600, y: 500 });
    expect(onHandle(flat, 0, 605, 505, 0)).toBe(true);
    expect(onHandle(flat, 0, 500, 400, 0)).toBe(false);

    const turned = book();
    turned.actors[0].keys[0].x = 500;
    turned.actors[0].keys[0].y = 400;
    turned.actors[0].keys[0].rot = 90;
    const at = handleAt(turned, 0, 0);
    expect(at.x).toBeCloseTo(400, 5);
    expect(at.y).toBeCloseTo(500, 5);
  });

  it('keeps a new key in frame order', () => {
    const frames = [{ id: 'f1' }, { id: 'f2' }, { id: 'f3' }];
    const keys = [{ frame: 'f1' }, { frame: 'f3' }];
    expect(insertSpot(keys, frames, 'f2')).toBe(1);
    expect(insertSpot(keys, frames, 'f3')).toBe(1);
    expect(insertSpot([], frames, 'f1')).toBe(0);
  });
});

describe('the stage itself', () => {
  it('ghosts the frame before in blue and the frame after in green', () => {
    const t = harness({
      frames: [
        { id: 'f1', hold: 1, strokes: [LINE] },
        { id: 'f2', hold: 1, strokes: [RED_LINE] },
        { id: 'f3', hold: 1, strokes: [{ color: '#1e88e5', width: 6, points: [50, 700, 950, 700] }] },
      ],
    });
    t.stage.layout('draw');
    t.open(1);
    const colours = strokeColours();
    expect(colours).toContain(GHOST_COLOR);
    expect(colours).toContain(NEXT_GHOST_COLOR);
    // The open frame keeps its own pen colour.
    expect(colours).toContain('#e53935');

    // Ghost off: neither hidden canvas gets a new picture.
    const before = strokeColours().filter((c) => c === GHOST_COLOR).length;
    t.stage.setGhost(false);
    expect(strokeColours().filter((c) => c === GHOST_COLOR).length).toBe(before);
  });

  it('draws a play tick as one blit of the open frame plus the actors', () => {
    const t = harness({
      frames: [
        { id: 'f1', hold: 1, strokes: [LINE] },
        { id: 'f2', hold: 1, strokes: [RED_LINE] },
      ],
    });
    t.stage.layout('draw');
    const stage2d = t.contextOf(t.canvas).ctx;
    const blits = () => stage2d.calls.filter((call) => call[0] === 'drawImage' && call.length === 4).length;

    t.stage.showPlayhead(0);
    const strokesAfterFirstTick = strokeCount();
    const blitsAfterFirstTick = blits();
    expect(strokesAfterFirstTick).toBeGreaterThan(0);

    // Same frame, later in the beat: one more blit, and not one more stroke.
    t.stage.showPlayhead(40);
    expect(strokeCount()).toBe(strokesAfterFirstTick);
    expect(blits()).toBe(blitsAfterFirstTick + 1);

    // The next frame starts at 167 ms: its strokes are drawn once, then cached.
    t.stage.showPlayhead(200);
    expect(strokeCount()).toBe(strokesAfterFirstTick + 1);
    t.stage.showPlayhead(240);
    expect(strokeCount()).toBe(strokesAfterFirstTick + 1);
    expect(blits()).toBe(blitsAfterFirstTick + 3);
  });

  it('draws actors on the playhead through paintAt', () => {
    const picture = { name: 'sprite' };
    const t = harness({
      frames: [{ id: 'f1', hold: 1, strokes: [] }, { id: 'f2', hold: 1, strokes: [] }],
      actors: [
        {
          id: 'actor_a1',
          ease: 'even',
          obj: STICKER(),
          keys: [key('f1', { x: 200, y: 400 }), key('f2', { x: 800, y: 400 })],
        },
      ],
    });
    const asked = [];
    t.api.getSprites = () => (name) => {
      asked.push(name);
      return picture;
    };
    t.stage.layout('play');
    const stage2d = t.contextOf(t.canvas).ctx;
    const actorCount = () => stage2d.calls.filter((call) => call[0] === 'drawImage' && call.length === 6).length;
    const before = actorCount();

    t.stage.showPlayhead(0);
    expect(actorCount()).toBe(before + 1);
    const first = stage2d.calls.filter((call) => call[0] === 'drawImage' && call.length === 6).pop();
    expect(first[1]).toBe(picture);
    expect(asked[0]).toBe('actor_a1:art');

    // Half way through the beat it is drawn half way across the stage: the
    // box's left edge is the actor's centre less its half width.
    t.stage.showPlayhead(83);
    expect(actorCount()).toBe(before + 2);
    const moved = stage2d.calls.filter((call) => call[0] === 'drawImage' && call.length === 6).pop();
    expect(moved[1]).toBe(picture);
    const centreX = 200 + 600 * ((83 * 6) / 1000);
    const placed = stage2d.calls.filter((call) => call[0] === 'translate').pop();
    expect(placed[1]).toBeCloseTo(centreX * (t.canvas.width / 1000), 1);
  });

  it('keeps drawing at 800 x 600 and plays at up to 1000 x 750', () => {
    const t = harness({ frames: [{ id: 'f1', hold: 1, strokes: [LINE] }] });
    t.stage.layout('draw');
    expect(t.canvas.width).toBe(FLIP_SIZES.stageCanvasMaxWidth);
    expect(t.canvas.height).toBe(FLIP_SIZES.stageCanvasMaxHeight);

    t.stage.setPlaying(true);
    expect(t.canvas.width).toBe(FLIP_SIZES.playMaxWidth);
    expect(t.canvas.height).toBe(FLIP_SIZES.playMaxHeight);

    t.stage.setPlaying(false);
    expect(t.canvas.width).toBe(FLIP_SIZES.stageCanvasMaxWidth);
    expect(t.canvas.height).toBe(FLIP_SIZES.stageCanvasMaxHeight);
  });

  it('moves a picked-up drawing with one transformStrokes command', () => {
    const t = harness({ frames: [{ id: 'f1', hold: 1, strokes: [{ ...LINE, points: LINE.points.slice() }] }] });
    t.stage.layout('draw');
    t.stage.setMoveMode(true);

    drag(t.canvas, { x: 200, y: 100 }, { x: 300, y: 150 });

    expect(t.book().frames[0].strokes[0].points).toEqual([200, 150, 400, 150]);
    // The point COUNT is what keeps tweens matching, so it never changes.
    expect(t.book().frames[0].strokes[0].points).toHaveLength(4);
    expect(t.stack.done).toHaveLength(1);
    expect(t.stack.done[0].label).toBe('move drawing');

    t.stack.undo();
    expect(t.book().frames[0].strokes[0].points).toEqual([100, 100, 300, 100]);
  });

  it('says what the move tool is for, and does nothing on empty paper', () => {
    const t = harness({ frames: [{ id: 'f1', hold: 1, strokes: [LINE] }] });
    t.stage.layout('draw');
    t.stage.setMoveMode(true);
    expect(t.said).toContain('Drag a drawing, or a sticker, to move it.');
    drag(t.canvas, { x: 800, y: 700 }, { x: 900, y: 700 });
    expect(t.stack.done).toHaveLength(0);
    expect(t.book().frames[0].strokes[0].points).toEqual([100, 100, 300, 100]);
  });

  it('drags an actor on the open frame and writes its key through setActor', () => {
    const t = harness({
      frames: [{ id: 'f1', hold: 1, strokes: [] }, { id: 'f2', hold: 1, strokes: [] }],
      actors: [stickerActor('actor_a1', ['f1', 'f2'])],
    });
    t.book().actors[0].keys = [
      key('f1', { x: 300, y: 300 }),
      key('f2', { x: 700, y: 300 }),
    ];
    t.stage.layout('draw');
    t.stage.setMoveMode(true);
    expect(t.stage.hitActor(300, 300)).toBe(0);
    expect(t.stage.hitActor(500, 600)).toBe(-1);

    drag(t.canvas, { x: 300, y: 300 }, { x: 500, y: 400 });

    const keys = t.book().actors[0].keys;
    expect(keys).toHaveLength(2);
    expect(keys[0]).toMatchObject({ frame: 'f1', x: 500, y: 400, scale: 1 });
    expect(keys[1]).toMatchObject({ frame: 'f2', x: 700, y: 300 });
    expect(t.stack.done).toHaveLength(1);
    expect(t.stack.done[0].label).toBe('change actor');

    t.stack.undo();
    expect(t.book().actors[0].keys[0]).toMatchObject({ x: 300, y: 300 });
  });

  it('gives an actor a key on a frame that had none, where the child can see it', () => {
    const t = harness({
      frames: [
        { id: 'f1', hold: 1, strokes: [] },
        { id: 'f2', hold: 1, strokes: [] },
        { id: 'f3', hold: 1, strokes: [] },
      ],
      actors: [stickerActor('actor_b2', ['f1', 'f3'])],
    });
    t.book().actors[0].keys = [
      key('f1', { x: 200, y: 300 }),
      key('f3', { x: 600, y: 300 }),
    ];
    t.stage.layout('draw');
    t.open(1); // the middle frame: half way, so the sticker shows at x = 400
    t.stage.setMoveMode(true);
    expect(t.stage.hitActor(400, 300)).toBe(0);

    drag(t.canvas, { x: 400, y: 300 }, { x: 500, y: 300 });

    const keys = t.book().actors[0].keys;
    expect(keys.map((one) => one.frame)).toEqual(['f1', 'f2', 'f3']);
    expect(keys[1]).toMatchObject({ x: 500, y: 300 });
    expect(keys[0]).toMatchObject({ x: 200, y: 300 });
    expect(keys[2]).toMatchObject({ x: 600, y: 300 });

    t.stack.undo();
    expect(t.book().actors[0].keys.map((one) => one.frame)).toEqual(['f1', 'f3']);
  });

  it('resizes an actor from its corner handle', () => {
    const t = harness({
      frames: [{ id: 'f1', hold: 1, strokes: [] }],
      actors: [stickerActor('actor_c3', ['f1'])],
    });
    t.book().actors[0].keys = [key('f1', { x: 300, y: 300 })];
    t.stage.layout('draw');
    t.stage.setMoveMode(true);

    // The box is 200 x 200, so its bottom corner is at (400, 400): pulling it
    // to (500, 500) doubles the distance from the centre, so the actor doubles.
    drag(t.canvas, { x: 400, y: 400 }, { x: 500, y: 500 });
    expect(t.book().actors[0].keys[0]).toMatchObject({ x: 300, y: 300, scale: 2 });
    expect(t.stack.done).toHaveLength(1);
  });

  it('previews a dragged actor without touching the comic until it is let go', () => {
    const t = harness({
      frames: [{ id: 'f1', hold: 1, strokes: [] }],
      actors: [stickerActor('actor_d4', ['f1'])],
    });
    t.book().actors[0].keys = [key('f1', { x: 300, y: 300 })];
    const picture = { name: 'sprite' };
    t.api.getSprites = () => () => picture;
    t.stage.layout('draw');
    t.stage.setMoveMode(true);

    send(t.canvas, 'pointerdown', 300, 300);
    send(t.canvas, 'pointermove', 400, 300);
    // Still one command away: the comic has not moved, the picture has.
    expect(t.book().actors[0].keys[0].x).toBe(300);
    expect(t.stack.done).toHaveLength(0);
    const stage2d = t.contextOf(t.canvas).ctx;
    expect(stage2d.calls.filter((call) => call[0] === 'drawImage' && call.length === 6).length).toBeGreaterThan(0);

    send(t.canvas, 'pointermove', 300, 300); // back where it started
    send(t.canvas, 'pointerup', 300, 300);
    expect(t.book().actors[0].keys[0].x).toBe(300);
    expect(t.stack.done).toHaveLength(0);
  });

  it('draws actors in the book on the open frame, not only while playing', () => {
    const t = harness({
      frames: [{ id: 'f1', hold: 1, strokes: [LINE] }],
      actors: [stickerActor('actor_e5', ['f1'])],
    });
    const picture = { name: 'sprite' };
    t.api.getSprites = () => () => picture;
    t.stage.layout('draw');
    t.open(0);
    const stage2d = t.contextOf(t.canvas).ctx;
    const actorDraws = stage2d.calls.filter((call) => call[0] === 'drawImage' && call.length === 6 && call[1] === picture);
    expect(actorDraws.length).toBeGreaterThan(0);
  });
});

describe('the playbook the stage draws from', () => {
  it('names the frame index and the sprite the way toPlaybook does', () => {
    const actor = stickerActor('actor_f6', ['f2']);
    const frames = [{ id: 'f1', hold: 1, strokes: [] }, { id: 'f2', hold: 1, strokes: [] }];
    const book = toPlaybook({ fps: 6, loop: true, frames, actors: [actor] });
    // The stage's own preview mapping must land on the same names as the real one.
    expect(book.actors[0].keys).toHaveLength(1);
    expect(book.actors[0].keys[0].f).toBe(1);
    expect(book.actors[0].keys[0].sprite).toBe('actor_f6:art');
  });
});
