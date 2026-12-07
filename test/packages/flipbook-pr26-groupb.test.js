// @vitest-environment jsdom
/**
 * PR 26 review fixes, group B (7 Dec 2026).
 *
 * B1 The reverse leg of There and back: the frame the clock names and the
 *    frame the painters draw must always be the same one, in Play, in the
 *    viewer and in the GIF.
 * B2 The GIF's palette looks at the whole sprite, not only its top-left
 *    corner (a transparent top row used to hide every colour in it).
 * B3 The page-thread encoder is given the same actor-aware palette as the
 *    worker.
 * B4 Cinema Play gives up the big stage as soon as ONE tick after the warm-up
 *    is too slow, instead of waiting for a 24-tick average.
 * B5 A studio that cannot open tears down what it built instead of leaking
 *    the player, the sprites, the flick, the subscriptions and the observer.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const hoisted = vi.hoisted(() => ({ made: {} }));

vi.mock('../../src/packages/flipbook/stage.js', () => ({
  createStage: () => {
    const stage = {
      retired: 0,
      layouts: [],
      playheads: 0,
      layout(mode) { this.layouts.push(mode || 'auto'); },
      refresh() {},
      showGhosts() {},
      showPlayhead() { this.playheads += 1; },
      setPlaying() {},
      setGhost() {},
      retire() { this.retired += 1; },
    };
    hoisted.made.stage = stage;
    return stage;
  },
}));

vi.mock('../../src/packages/flipbook/strip.js', () => ({
  createStrip: () => {
    const strip = { retired: 0, sync() {}, refresh() {}, retire() { this.retired += 1; } };
    hoisted.made.strip = strip;
    return strip;
  },
  thumbsToRedraw: () => 'all',
  fullFramesMessage: () => '',
}));

vi.mock('../../src/packages/flipbook/actorBar.js', () => ({
  createActorBar: () => {
    const bar = { retired: 0, refresh() {}, retire() { this.retired += 1; } };
    hoisted.made.actorBar = bar;
    return bar;
  },
}));

vi.mock('../../src/packages/flipbook/controls.js', () => ({
  createControls: () => {
    const controls = { retired: 0, refresh() {}, retire() { this.retired += 1; } };
    hoisted.made.controls = controls;
    return controls;
  },
  keyAction: () => null,
  speedStep: (fps) => fps,
}));

vi.mock('../../src/packages/flipbook/sprites.js', () => ({
  createSprites: () => {
    const sprites = {
      disposed: 0,
      lookup: () => () => null,
      warm: () => Promise.resolve(),
      get: () => null,
      dispose() { this.disposed += 1; },
    };
    hoisted.made.sprites = sprites;
    return sprites;
  },
}));

vi.mock('../../src/packages/flipbook/sound.js', () => ({
  getFlick: () => {
    const flick = {
      enabled: true,
      closed: 0,
      unlock() {},
      flick() {},
      cue() {},
      setEnabled(on) { this.enabled = on; },
      close() { this.closed += 1; },
    };
    hoisted.made.flick = flick;
    return flick;
  },
  SOUND_KEY: 'flipbook-sound',
}));

// B3 is about what saveGif HANDS to the encoder, so the encoder itself is
// replaced with a spy; everything else in the module stays real.
vi.mock('../../src/packages/flipbook/gifEncode.js', async (importOriginal) => {
  const real = await importOriginal();
  return { ...real, encodeFlipbook: (...args) => hoisted.made.encodeFlipbook(...args) };
});

import { atTime } from '../../src/packages/flipbook/player.js';
import { samples } from '../../src/packages/flipbook/gifTiming.js';
import { spriteColors } from '../../src/packages/flipbook/gifEncode.js';
import { saveGif } from '../../src/packages/flipbook/gif.js';
import { paintAt, fitStage } from '../../src/packages/flipbook/draw.js';
import { openStudio, measureStep, PLAY_FRAME_BUDGET_MS } from '../../src/packages/flipbook/studio.js';
import { createComic, createObject } from '../../src/format/comic.js';

/** A fake 2D context that records what is drawn. */
function fakeCtx() {
  const calls = [];
  const state = { globalAlpha: 1, strokeStyle: '', fillStyle: '', lineWidth: 1, lineCap: '', lineJoin: '' };
  return new Proxy(state, {
    get(target, key) {
      if (key === 'calls') return calls;
      if (key in target) return target[key];
      return (...args) => calls.push([key, ...args]);
    },
    set(target, key, value) {
      target[key] = value;
      calls.push([`set:${String(key)}`, value]);
      return true;
    },
  });
}

// ---- the browser pieces jsdom does not have: a dialog, and a canvas to draw on ----

const browser = { showModal: null, close: null, getContext: null, createUrl: null, revokeUrl: null };

/** Pixels the next getImageData() hands back; null means "all transparent". */
let canvasPixels = null;

/** Just enough of a 2D context for the GIF side to run. */
function fakeCanvasCtx() {
  return {
    globalAlpha: 1,
    globalCompositeOperation: 'source-over',
    fillStyle: '',
    canvas: null,
    save() {},
    restore() {},
    setTransform() {},
    fillRect() {},
    clearRect() {},
    drawImage() {},
    getImageData(x, y, w, h) {
      return { data: canvasPixels || new Uint8ClampedArray(w * h * 4) };
    },
  };
}

beforeEach(() => {
  browser.showModal = HTMLDialogElement.prototype.showModal;
  browser.close = HTMLDialogElement.prototype.close;
  browser.getContext = HTMLCanvasElement.prototype.getContext;
  browser.createUrl = URL.createObjectURL;
  browser.revokeUrl = URL.revokeObjectURL;
  HTMLDialogElement.prototype.showModal = function open() { this.open = true; };
  HTMLDialogElement.prototype.close = function shut() { this.open = false; };
  HTMLCanvasElement.prototype.getContext = function getContext(kind) {
    return kind === '2d' ? fakeCanvasCtx() : null;
  };
  URL.createObjectURL = () => 'blob:test';
  URL.revokeObjectURL = () => {};
});

afterEach(() => {
  HTMLDialogElement.prototype.showModal = browser.showModal;
  HTMLDialogElement.prototype.close = browser.close;
  HTMLCanvasElement.prototype.getContext = browser.getContext;
  URL.createObjectURL = browser.createUrl;
  URL.revokeObjectURL = browser.revokeUrl;
  canvasPixels = null;
  for (const dialog of document.querySelectorAll('dialog')) dialog.remove();
});

const COLORS = ['#e53935', '#43a047', '#1e88e5', '#8e24aa'];

/** `count` drawings, each in its own pen colour, so a test can say which one was painted. */
function drawings(count) {
  return Array.from({ length: count }, (_, i) => ({
    hold: 1,
    strokes: [{ color: COLORS[i], width: 4, points: [0, 0, 900, 700] }],
  }));
}

/** The one actor of the review's example: hidden nowhere, moving across the film. */
function wobbler() {
  return {
    w: 100,
    h: 100,
    ease: 'even',
    sound: null,
    keys: [
      { f: 0, x: 100, y: 375, scale: 1, rot: 0, flipX: false },
      { f: 2, x: 900, y: 375, scale: 1, rot: 0, flipX: false },
    ],
  };
}

function thereAndBack(count, fps = 2) {
  return { fps, loop: true, pingpong: true, frames: drawings(count), actors: [wobbler()] };
}

/**
 * Which drawing `paintAt` paints at one film time, as its index in COLORS.
 * @param {object} book
 * @param {number} filmMs
 * @returns {number}
 */
function paintedFrame(book, filmMs) {
  const ctx = fakeCtx();
  paintAt(ctx, book, filmMs, fitStage(1000, 750), {});
  const inks = ctx.calls.filter((c) => c[0] === 'set:strokeStyle').map((c) => c[1]);
  return COLORS.indexOf(inks[inks.length - 1]);
}

describe('B1 the reverse leg paints the frame the clock names', () => {
  it('goes 0, 1, 2, 1, 0 at equal times, and paints exactly that frame each time', () => {
    const book = thereAndBack(3);
    const times = [0, 500, 1000, 1500, 2000]; // 2 a second: one beat is 500 ms
    const read = times.map((ms) => atTime(book.frames.map((f) => f.hold), book.fps, ms, { loop: true, pingpong: true }));
    expect(read.map((at) => at.index)).toEqual([0, 1, 2, 1, 0]);
    expect(times.map((ms, i) => paintedFrame(book, read[i].filmMs))).toEqual(read.map((at) => at.index));
  });

  it('four drawings at 2 a second: at 2000 ms the clock says frame 3 and frame 3 is drawn', () => {
    // The review's own example: index 2 (frame 3 of 4) used to draw frame 4.
    const book = thereAndBack(4);
    const at = atTime(book.frames.map((f) => f.hold), book.fps, 2000, { loop: true, pingpong: true });
    expect(at.index).toBe(2);
    expect(paintedFrame(book, at.filmMs)).toBe(2);
  });

  it('never disagrees anywhere in three there-and-back cycles', () => {
    const book = thereAndBack(3);
    for (let ms = 0; ms < 6000; ms += 25) {
      const at = atTime(book.frames.map((f) => f.hold), book.fps, ms, { loop: true, pingpong: true });
      expect({ ms, painted: paintedFrame(book, at.filmMs) }).toEqual({ ms, painted: at.index });
    }
  });

  it('keeps a held frame held on the way back too', () => {
    const book = { fps: 4, loop: true, pingpong: true, frames: [{ hold: 1 }, { hold: 2 }, { hold: 1 }].map((frame, i) => ({ ...frame, strokes: drawings(3)[i].strokes })), actors: [wobbler()] };
    // Frame 2 holds two beats: 500 and 750 ms both show it, forwards and back.
    for (const ms of [500, 700, 900, 1000, 1250]) {
      const at = atTime(book.frames.map((f) => f.hold), book.fps, ms, { loop: true, pingpong: true });
      expect(paintedFrame(book, at.filmMs)).toBe(at.index);
    }
  });

  it('samples the GIF inside each frame, so every GIF frame paints its own drawing', () => {
    const book = thereAndBack(3);
    const list = samples(book);
    expect(list.map((s) => s.f)).toEqual([0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 1, 1, 1, 1]);
    for (const sample of list) {
      expect({ f: sample.f, ms: sample.ms, painted: paintedFrame(book, sample.ms) })
        .toEqual({ f: sample.f, ms: sample.ms, painted: sample.f });
    }
  });
});

describe('B2 the GIF palette reads the whole sprite (B2)', () => {
  /** A 64 x 64 sprite whose top half is see-through and whose bottom half has three colours. */
  function sprite(withAlpha) {
    const w = 64;
    const h = 64;
    const data = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = (y * w + x) * 4;
        if (y < h / 2) continue; // transparent: rgba all zero
        const color = x < 21 ? '#e53935' : x < 42 ? '#43a047' : '#1e88e5';
        data[i] = parseInt(color.slice(1, 3), 16);
        data[i + 1] = parseInt(color.slice(3, 5), 16);
        data[i + 2] = parseInt(color.slice(5, 7), 16);
        data[i + 3] = withAlpha === false ? 0 : 255;
      }
    }
    return data;
  }

  it('finds the colours under a transparent top half', () => {
    const colors = spriteColors([sprite()], 24);
    expect(colors).toContain('#e53935');
    expect(colors).toContain('#43a047');
    expect(colors).toContain('#1e88e5');
  });

  it('is not fooled by a see-through picture: it adds no colours at all', () => {
    expect(spriteColors([sprite(false)], 24)).toEqual([]);
  });
});

describe('B3 the page-thread encoder gets the actor-aware palette', () => {
  it('handles the same palette the worker gets, sprite shades included', async () => {
    hoisted.made.encodeFlipbook = vi.fn(async () => new Uint8Array([0x47, 0x49, 0x46]));
    const flipbook = createObject('flipbook', {
      x: 0,
      y: 0,
      w: 400,
      h: 300,
      fps: 12,
      loop: true,
      frames: [{ id: 'f1', hold: 1, strokes: [] }],
      actors: [{
        id: 'star',
        ease: 'even',
        obj: { id: 'st1', type: 'sticker', x: 0, y: 0, w: 100, h: 100, assetRef: 'pack/star' },
        keys: [{ frame: 'f1', x: 500, y: 375, scale: 1, rot: 0, flipX: false }],
      }],
    });
    // The sprite the studio hands over is red: 4 x 4 pixels of it.
    canvasPixels = new Uint8ClampedArray(4 * 4 * 4);
    for (let i = 0; i < 16; i++) canvasPixels.set([229, 57, 53, 255], i * 4);
    const drawn = await saveGif(flipbook, {
      title: 'Stars',
      paint: () => {},
      sprites: () => ({ width: 4, height: 4 }),
      makeWorker: () => { throw new Error('no worker here'); },
    });
    expect(drawn).toBe(true);
    expect(hoisted.made.encodeFlipbook).toHaveBeenCalledTimes(1);
    const options = hoisted.made.encodeFlipbook.mock.calls[0][1];
    // The sprite is red, so the palette the fallback is given is not just pens and paper.
    expect(options.palette).toContainEqual([229, 57, 53]);
  });
});

describe('B4 Cinema Play decides on one slow tick', () => {
  it('never decides on the first (warm-up) tick', () => {
    expect(measureStep({ measured: 0, paintMs: 0 }, 40)).toEqual({ measured: 1, paintMs: 40, layout: null });
  });

  it('falls back to the drawing stage on the first slow tick after the warm-up', () => {
    const warm = measureStep({ measured: 0, paintMs: 0 }, 30);
    const slow = measureStep({ measured: warm.measured, paintMs: warm.paintMs }, PLAY_FRAME_BUDGET_MS + 1);
    expect(slow.measured).toBeLessThan(24);
    expect(slow.layout).toBe('draw');
  });

  it('still says play after 24 quick ticks', () => {
    let state = { measured: 0, paintMs: 0 };
    for (let i = 0; i < 23; i++) {
      state = measureStep(state, 5);
      expect(state.layout).toBeNull();
    }
    state = measureStep(state, 5);
    expect(state.measured).toBe(24);
    expect(state.layout).toBe('play');
  });

  it('takes a slow tick in the middle of a run of quick ones as a reason to shrink', () => {
    let state = { measured: 0, paintMs: 0 };
    let layout = null;
    let decidedAt = 0;
    const ticks = [2, 3, 4, 40, 4, 4];
    for (let i = 0; i < ticks.length && !layout; i++) {
      const step = measureStep(state, ticks[i]);
      state = { measured: step.measured, paintMs: step.paintMs };
      layout = step.layout;
      if (layout) decidedAt = i + 1;
    }
    expect(layout).toBe('draw');
    expect(decidedAt).toBe(4); // the fourth tick, long before the 24th
  });
});

describe('B5 a studio that cannot open leaves nothing behind', () => {
  const proto = HTMLDialogElement.prototype;

  /** One observer the studio makes, so a test can see it disconnected. */
  class FakeResizeObserver {
    constructor(callback) {
      this.callback = callback;
      this.disconnected = 0;
      FakeResizeObserver.instances.push(this);
    }

    observe() {}
    unobserve() {}
    disconnect() { this.disconnected += 1; }
  }
  FakeResizeObserver.instances = [];

  function fakeEditor(comic) {
    const listeners = new Map();
    return {
      comic,
      stack: { done: [], undone: [], execute() {}, sealLast() {}, undo() {}, redo() {} },
      renders: 0,
      requestRender() { this.renders += 1; },
      on(name, fn) {
        listeners.set(name, fn);
        return () => listeners.delete(name);
      },
      listeners,
    };
  }

  function setup() {
    const comic = createComic('Flip');
    const flipbook = createObject('flipbook', { x: 10, y: 10, w: 400, h: 300 });
    comic.pages[0].objects.push(flipbook);
    return { editor: fakeEditor(comic), pageId: comic.pages[0].id, objectId: flipbook.id };
  }

  beforeEach(() => {
    globalThis.ResizeObserver = FakeResizeObserver;
    FakeResizeObserver.instances = [];
  });

  afterEach(() => {
    delete globalThis.ResizeObserver;
  });

  it('tears down the player, sprites, flick, listeners and observer, then returns null', () => {
    // The browser refuses to open the dialog (a dialog already open elsewhere,
    // an old browser): showModal leaves it closed.
    proto.showModal = function staysClosed() {};
    const { editor, pageId, objectId } = setup();

    expect(openStudio(editor, pageId, objectId)).toBeNull();

    expect(document.querySelector('dialog.flipbook-studio')).toBeNull();
    expect(hoisted.made.sprites.disposed).toBe(1);
    expect(hoisted.made.flick.closed).toBe(1);
    expect(hoisted.made.stage.retired).toBe(1);
    expect(hoisted.made.strip.retired).toBe(1);
    expect(hoisted.made.actorBar.retired).toBe(1);
    expect(hoisted.made.controls.retired).toBe(1);
    expect(editor.listeners.size).toBe(0);
    expect(FakeResizeObserver.instances.length).toBeGreaterThan(0);
    for (const observer of FakeResizeObserver.instances) expect(observer.disconnected).toBe(1);
  });

  it('still opens normally, and closing it frees everything once', () => {
    const { editor, pageId, objectId } = setup();
    const close = openStudio(editor, pageId, objectId);
    expect(typeof close).toBe('function');
    expect(document.querySelector('dialog.flipbook-studio')).not.toBeNull();
    close();
    close(); // a second close is harmless
    expect(document.querySelector('dialog.flipbook-studio')).toBeNull();
    expect(hoisted.made.sprites.disposed).toBe(1);
    expect(hoisted.made.flick.closed).toBe(1);
    expect(editor.listeners.size).toBe(0);
  });
});
