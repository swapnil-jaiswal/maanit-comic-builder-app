// @vitest-environment jsdom
/**
 * PR 26 review fixes, group D (7 Dec 2026).
 *
 * D1 The published reader's painter carries its own copy of `atTime`, and its
 *    copy still had the old reverse-leg line: at a There-and-back boundary the
 *    reader painted the NEXT frame while the app painted the one the clock
 *    named. The film time must stay inside the named frame's own span.
 * D2 A playbook now carries the id of the flipbook object it came from, so a
 *    sprite lookup can tell apart two books that are identical except for the
 *    art of an actor with the same id.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

/** What the stand-in page renderer was asked to draw. */
const calls = vi.hoisted(() => ({ built: [] }));

vi.mock('../../src/canvas/page.js', () => ({
  renderContext: () => ({}),
  buildObject: vi.fn(async (object) => {
    calls.built.push(object);
    return { object };
  }),
}));

import { atTime } from '../../src/packages/flipbook/player.js';
import { paintAt, fitStage } from '../../src/packages/flipbook/draw.js';
import { atTimeEs5, paintAtEs5 } from '../../src/packages/flipbook/paintEs5.js';
import { createSprites, scopedSpriteName } from '../../src/packages/flipbook/sprites.js';
import { bookSpriteName } from '../../src/packages/publish/flipData.js';
import { createComic, createObject } from '../../src/format/comic.js';
import { toPlaybook } from '../../src/format/flipbook.js';

/** A fake 2D context that records what is drawn, like flipbook-paint-es5's. */
function fakeCtx() {
  const recorded = [];
  const state = { globalAlpha: 1, strokeStyle: '', fillStyle: '', lineWidth: 1, lineCap: '', lineJoin: '' };
  const ctx = new Proxy(state, {
    get(target, key) {
      if (key === 'calls') return recorded;
      if (key in target) return target[key];
      return (...args) => recorded.push([key, ...args]);
    },
    set(target, key, value) {
      target[key] = value;
      recorded.push([`set:${String(key)}`, value]);
      return true;
    },
  });
  return ctx;
}

/** The colours a painter put on the canvas, in order. */
function inks(recorded) {
  return recorded.filter((call) => call[0] === 'set:strokeStyle').map((call) => call[1]);
}

// ---------------------------------------------------------------------------
// D1: the reverse leg in the published reader
// ---------------------------------------------------------------------------

/** Four frames at 2 a second, There and back: 6 beats a cycle, 3 seconds. */
const HOLDS = [1, 1, 1, 1];
const PINGPONG = { loop: true, pingpong: true };
const COLOURS = ['#e53935', '#1e88e5', '#43a047', '#8e24aa'];

/** The same four frames as a playbook, one pen colour each, so a frame shows. */
const BOOK = {
  fps: 2,
  loop: true,
  pingpong: true,
  frames: COLOURS.map((color) => ({ hold: 1, strokes: [{ color, width: 6, points: [0, 0, 100, 75] }] })),
  actors: [],
};

const FIT = fitStage(800, 600);

describe('D1 the reader painter on a There-and-back reverse leg', () => {
  it('names the same frame as the app at a reverse boundary, and past it', () => {
    // 2000 ms is exactly the turning point: 4 beats in, the film starts back
    // through frame 3 (index 2). Every moment after it is checked too.
    for (let ms = 1500; ms <= 3000; ms += 250) {
      expect(atTimeEs5(HOLDS, 2, ms, PINGPONG), `at ${ms} ms`).toEqual(atTime(HOLDS, 2, ms, PINGPONG));
    }
  });

  it('keeps the film time inside the frame it names at that boundary', () => {
    const reader = atTimeEs5(HOLDS, 2, 2000, PINGPONG);
    expect(reader.index).toBe(2);
    // Frame 2's own span is beats [2, 3), so the reader must not sit on 3.
    expect(reader.filmBeat).toBeGreaterThanOrEqual(2);
    expect(reader.filmBeat).toBeLessThan(3);
  });

  it('paints the frame it names, not the next one, at that boundary', () => {
    const app = atTime(HOLDS, 2, 2000, PINGPONG);
    const reader = atTimeEs5(HOLDS, 2, 2000, PINGPONG);
    const appCtx = fakeCtx();
    paintAt(appCtx, BOOK, app.filmMs, FIT, {});
    const readerCtx = fakeCtx();
    paintAtEs5(readerCtx, BOOK, reader.filmMs, FIT, {});

    // Frame 3 of 4 (index 2) has its own colour; the old reader drew frame 4.
    expect(inks(readerCtx.calls)).toEqual([COLOURS[2]]);
    expect(inks(appCtx.calls)).toEqual([COLOURS[2]]);
    expect(readerCtx.calls).toEqual(appCtx.calls);
  });
});

// ---------------------------------------------------------------------------
// D2: which book a playbook is
// ---------------------------------------------------------------------------

/** A flipbook with four blank frames, as the comic holds it. */
function book(props = {}) {
  return createObject('flipbook', {
    w: 400,
    h: 300,
    frames: ['f1', 'f2', 'f3', 'f4'].map((id) => ({ id, hold: 1, strokes: [] })),
    ...props,
  });
}

function key(frame) {
  return { frame, x: 500, y: 600, scale: 1, rot: 0, flipX: false };
}

/** An actor called "same" showing one sticker: only its art differs between books. */
function sameActor(assetRef) {
  return {
    id: 'same',
    ease: 'even',
    obj: createObject('sticker', { assetRef, w: 160, h: 160 }),
    keys: [key('f1')],
  };
}

/** A comic holding these flipbooks on its first page. */
function comicWith(...objects) {
  const comic = createComic('Two books');
  comic.pages[0].objects.push(...objects);
  return comic;
}

/** The 2D context jsdom will not make, so a canvas element can be copied into. */
function fakeContext() {
  return { drawImage: vi.fn() };
}

let restoreContext = null;
beforeEach(() => {
  calls.built.length = 0;
  const real = HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext = function getContext(type) {
    if (type !== '2d') return null;
    if (!this.__ctx) this.__ctx = fakeContext();
    return this.__ctx;
  };
  restoreContext = () => { HTMLCanvasElement.prototype.getContext = real; };
});
afterEach(() => {
  if (restoreContext) restoreContext();
  restoreContext = null;
});

/** A Fabric stand-in: the throwaway StaticCanvas, and the two classes poster.js builds. */
function fakeFabric() {
  const made = [];
  class StaticCanvas {
    constructor(el, options = {}) {
      this.el = el;
      this.width = options.width;
      this.height = options.height;
      this.objects = [];
      this.disposed = false;
      made.push(this);
    }

    get lowerCanvasEl() { return this.el; }

    setDimensions({ width, height }) {
      this.width = width;
      this.height = height;
      this.el.width = width;
      this.el.height = height;
    }

    add(...objects) { this.objects.push(...objects); }
    remove(object) { this.objects = this.objects.filter((o) => o !== object); }
    renderAll() {}
    clear() { this.objects = []; }
    dispose() { this.disposed = true; return Promise.resolve(true); }
  }
  class Shape {
    constructor(props = {}) { Object.assign(this, props); }
    set(props) { Object.assign(this, props); return this; }
  }
  return { StaticCanvas, Rect: Shape, FabricImage: Shape, made };
}

describe('D2 a playbook knows which flipbook object it came from', () => {
  it('carries the object id, and adds nothing when there is no object', () => {
    const fb = book({ actors: [sameActor('blocky-basic/star')] });
    expect(toPlaybook(fb).objectId).toBe(fb.id);
    // A hand-made book (no object, so no id) is shaped exactly as before.
    const handMade = { fps: 6, loop: true, frames: [{ hold: 1, strokes: [] }], actors: [] };
    expect(toPlaybook(handMade)).not.toHaveProperty('objectId');
  });

  it('names pictures exactly as the publisher does', () => {
    for (const [scope, name] of [['obj_1f2a', 'actor_9c:happy'], ['obj_2b', 'same:art'], ['', 'same:art']]) {
      expect(scopedSpriteName(scope, name)).toBe(bookSpriteName(scope, name));
    }
  });

  it('draws the art of the book it was given, not of the twin before it on the page', async () => {
    // The two books are identical apart from the art of an actor called "same":
    // the old projection match could not tell them apart and took the first.
    const first = book({ actors: [sameActor('blocky-basic/star')] });
    const second = book({ actors: [sameActor('blocky-basic/moon')] });
    const comic = comicWith(first, second);
    const sprites = createSprites({ editor: { comic, assets: {} }, fabric: fakeFabric() });

    await sprites.warm(toPlaybook(second));

    expect(calls.built.map((object) => object.assetRef)).toEqual(['blocky-basic/moon']);
    const picture = sprites.lookup(toPlaybook(second))('same:art');
    expect(picture).toBeInstanceOf(HTMLCanvasElement);
    expect([picture.width, picture.height]).toEqual([160, 160]);
    sprites.dispose();
  });

  it('still matches a book with no id by what it holds', async () => {
    // A playbook from somewhere else (no objectId) keeps working the old way.
    const fb = book({ actors: [sameActor('blocky-basic/star')] });
    const comic = comicWith(fb);
    const plain = { ...toPlaybook(fb) };
    delete plain.objectId;
    const sprites = createSprites({ editor: { comic, assets: {} }, fabric: fakeFabric() });

    await sprites.warm(plain);

    expect(calls.built.map((object) => object.assetRef)).toEqual(['blocky-basic/star']);
    sprites.dispose();
  });
});
