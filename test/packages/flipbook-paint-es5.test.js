import { describe, it, expect } from 'vitest';
import { fitStage, poseAt, paintAt } from '../../src/packages/flipbook/draw.js';
import { atTime } from '../../src/packages/flipbook/player.js';
import {
  PAINT_SOURCE, fitStageEs5, atTimeEs5, poseAtEs5, paintAtEs5,
} from '../../src/packages/flipbook/paintEs5.js';

/** A fake 2D context that records what is drawn, like flipbook-playback's. */
function fakeCtx() {
  const calls = [];
  const state = { globalAlpha: 1, strokeStyle: '', fillStyle: '', lineWidth: 1, lineCap: '', lineJoin: '' };
  const ctx = new Proxy(state, {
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
  return ctx;
}

function sprite(name) {
  return { name, width: 160, height: 160 };
}

/** Two actors, uneven holds and pen strokes: everything a painter can meet. */
const BOOK = {
  fps: 6,
  loop: true,
  pingpong: true,
  frames: [
    { hold: 1, strokes: [{ color: '#e53935', width: 10, points: [0, 0, 1000, 750] }] },
    { hold: 2, strokes: [] },
    {
      hold: 2,
      strokes: [
        { color: '#1e88e5', width: 4, points: [500, 375] },
        { color: '#43a047', width: 8, points: [10, 20, 30, 40, 50, 60] },
      ],
    },
    { hold: 1, strokes: [{ color: '#000000', width: 2, points: [900, 700, 950, 700] }] },
  ],
  actors: [
    {
      w: 160,
      h: 120,
      ease: 'gentle',
      sound: null,
      squash: true,
      keys: [
        { f: 0, x: 100, y: 600, scale: 1, rot: 0, flipX: false, sprite: 'a1:art' },
        { f: 1, x: 400, y: 200, scale: 1.5, rot: 30, flipX: true, sprite: 'a1:art' },
        { f: 2, x: 700, y: 620, scale: 1, rot: -20, flipX: false, sprite: 'a1:art' },
        { f: 3, x: 900, y: 400, scale: 0.75, rot: 0, flipX: false, sprite: 'a1:art' },
      ],
    },
    {
      w: 120,
      h: 60,
      ease: 'even',
      sound: 'boom',
      keys: [
        { f: 0, x: 500, y: 200, scale: 1, rot: 0, flipX: false, hide: true, sprite: 'a2:word' },
        { f: 1, x: 520, y: 210, scale: 1, rot: 0, flipX: false, sprite: 'a2:word' },
        { f: 2, x: 560, y: 230, scale: 1.2, rot: 0, flipX: false, hide: true, sprite: 'a2:word' },
        { f: 3, x: 600, y: 240, scale: 1, rot: 0, flipX: false, sprite: 'a2:word' },
      ],
    },
  ],
};

const SPRITES = { 'a1:art': sprite('a1:art'), 'a2:word': sprite('a2:word') };
const lookup = (key) => (Object.prototype.hasOwnProperty.call(SPRITES, key) ? SPRITES[key] : null);

/** Twenty moments across a full there-and-back cycle (833 ms at 6 a second) and past it. */
const TIMES = [0, 16.7, 41, 83, 120, 166.7, 200, 250, 291.5, 333.4,
  400, 450, 500, 583.3, 640, 700, 750, 833, 916.5, 1250];

const FIT = fitStage(800, 600);

describe('PAINT_SOURCE', () => {
  it('is ES5: no let, arrow functions, default parameters, template strings or Object.assign', () => {
    expect(typeof PAINT_SOURCE).toBe('string');
    expect(PAINT_SOURCE.length).toBeGreaterThan(500);
    expect(PAINT_SOURCE).not.toMatch(/\blet\s/);
    expect(PAINT_SOURCE).not.toMatch(/\bconst\s/);
    expect(PAINT_SOURCE).not.toMatch(/=>/);
    expect(PAINT_SOURCE).not.toMatch(/`/);
    expect(PAINT_SOURCE).not.toMatch(/Object\.assign/);
    expect(PAINT_SOURCE).not.toMatch(/\bclass\s/);
    expect(PAINT_SOURCE).not.toMatch(/\.\.\./);
    // No default parameters and no shorthand methods.
    expect(PAINT_SOURCE).not.toMatch(/function\s*[\w$]*\s*\([^)]*=/);
    // The reader gets exactly one global.
    expect(PAINT_SOURCE).toMatch(/var csFlip\s*=/);
  });

  it('is plain enough to run in a page with no build step', () => {
    const csFlip = new Function(`${PAINT_SOURCE}\nreturn csFlip;`)();
    expect(Object.keys(csFlip).sort()).toEqual(['atTime', 'fitStage', 'paintAt', 'poseAt']);
  });
});

describe('the reader painter and the app painter', () => {
  it('fit the stage the same way', () => {
    for (const [w, h] of [[400, 300], [800, 300], [400, 600], [1366, 768]]) {
      expect(fitStageEs5(w, h)).toEqual(fitStage(w, h));
    }
  });

  it('work out the same moment of the film', () => {
    for (const ms of TIMES) {
      for (const opts of [{ loop: true, pingpong: false }, { loop: true, pingpong: true }, { loop: false, pingpong: true }]) {
        expect(atTimeEs5([1, 2, 2, 1], 6, ms, opts)).toEqual(atTime([1, 2, 2, 1], 6, ms, opts));
      }
      expect(atTimeEs5([1, 1], 12, ms, { loop: true })).toEqual(atTime([1, 1], 12, ms, { loop: true }));
    }
  });

  it('put every actor in the same place', () => {
    for (const ms of TIMES) {
      expect(poseAtEs5(BOOK, 0, ms)).toEqual(poseAt(BOOK, 0, ms));
      expect(poseAtEs5(BOOK, 1, ms)).toEqual(poseAt(BOOK, 1, ms));
    }
  });

  it('make identical canvas calls at 20 timestamps', () => {
    let compared = 0;
    for (const ms of TIMES) {
      const app = fakeCtx();
      paintAt(app, BOOK, ms, FIT, { sprites: lookup, paper: '#ffffff' });
      const reader = fakeCtx();
      paintAtEs5(reader, BOOK, ms, FIT, { sprites: lookup, paper: '#ffffff' });
      expect(reader.calls, `at ${ms} ms`).toEqual(app.calls);
      compared += 1;
    }
    expect(compared).toBe(20);
  });

  it('make identical canvas calls for a drawings-only book, so old cartoons do not move', () => {
    const drawingsOnly = { ...BOOK, actors: [] };
    for (const ms of TIMES.slice(0, 8)) {
      const app = fakeCtx();
      paintAt(app, drawingsOnly, ms, FIT, {});
      const reader = fakeCtx();
      paintAtEs5(reader, drawingsOnly, ms, FIT, {});
      expect(reader.calls, `at ${ms} ms`).toEqual(app.calls);
      expect(reader.calls.some((c) => c[0] === 'drawImage')).toBe(false);
    }
  });

  it('both do nothing with no canvas context to paint on', () => {
    expect(() => paintAtEs5(fakeCtx(), { ...BOOK, frames: [] }, 0, FIT, {})).not.toThrow();
    expect(() => paintAt(fakeCtx(), null, 0, FIT, {})).not.toThrow();
  });
});
