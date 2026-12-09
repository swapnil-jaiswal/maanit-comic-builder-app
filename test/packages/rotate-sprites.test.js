// @vitest-environment jsdom
/* global HTMLCanvasElement -- provided by the jsdom environment */
/**
 * A sticker actor's sprite notices a turn (format 6, finding 3).
 *
 * A sprite is one picture per actor and pose, kept by name. A sticker turned on
 * the page draws different pixels for the same pose, so a picture drawn before
 * the turn must not be handed out after it: the cache name carries the actor's
 * turns (artTurnKey). A flat sticker's names are exactly what they were, so no
 * cartoon is drawn twice for nothing.
 *
 * The page renderers are stood in for, as in flipbook-sprites.test.js: the
 * point is the cache contract, not Fabric.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/** What the stand-in renderers were asked to draw. */
const calls = vi.hoisted(() => ({ built: [] }));

vi.mock('../../src/canvas/page.js', () => ({
  renderContext: () => ({}),
  buildObject: vi.fn(async (object) => {
    calls.built.push(object);
    return { object };
  }),
}));

const { createSprites, artTurnKey } = await import('../../src/packages/flipbook/sprites.js');
const { createComic, createObject } = await import('../../src/format/comic.js');
const { toPlaybook } = await import('../../src/format/flipbook.js');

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

/** The one throwaway canvas the studio rasterises on. */
function fakeFabric() {
  class StaticCanvas {
    constructor(el, options = {}) {
      this.el = el;
      this.width = options.width;
      this.height = options.height;
      this.objects = [];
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
    dispose() { return Promise.resolve(true); }
  }
  return { StaticCanvas };
}

/** A flipbook with two frames and one sticker actor on both. */
function bookWith(turns) {
  const actor = {
    id: 'actor_star',
    ease: 'even',
    obj: createObject('sticker', { assetRef: 'blocky-basic/star', w: 160, h: 160, ...turns }),
    keys: [
      { frame: 'f1', x: 500, y: 600, scale: 1, rot: 0, flipX: false },
      { frame: 'f2', x: 600, y: 600, scale: 1, rot: 0, flipX: false },
    ],
  };
  return createObject('flipbook', {
    w: 400,
    h: 300,
    frames: [{ id: 'f1', hold: 1, strokes: [] }, { id: 'f2', hold: 1, strokes: [] }],
    actors: [actor],
  });
}

function comicWith(book) {
  const comic = createComic('Sprites');
  comic.pages[0].objects.push(book);
  return comic;
}

describe('artTurnKey', () => {
  it('adds nothing for a flat sticker, so its names do not change', () => {
    expect(artTurnKey(createObject('sticker', { assetRef: 'a/b' }))).toBe('');
    expect(artTurnKey(createObject('character', { turnY: 30 }))).toBe('');
  });

  it('names the two turns', () => {
    expect(artTurnKey({ type: 'sticker', turnY: 30 })).toBe('@t30x0');
    expect(artTurnKey({ type: 'sticker', tipX: -15 })).toBe('@t0x-15');
    expect(artTurnKey({ type: 'sticker', turnY: 60, tipX: 45 })).toBe('@t60x45');
  });
});

describe('the sprite cache', () => {
  it('draws a sticker again once it is turned', async () => {
    const book = bookWith({});
    const comic = comicWith(book);
    const sprites = createSprites({ editor: { comic, assets: {} }, fabric: fakeFabric() });
    await sprites.warm(toPlaybook(book));
    expect(calls.built).toHaveLength(1);

    // The child turns the sticker on the page: the same pose, new pixels.
    book.actors[0].obj.turnY = 30;
    await sprites.warm(toPlaybook(book));
    expect(calls.built).toHaveLength(2);
    expect(calls.built[1].turnY).toBe(30);

    // Warm again: both pictures are in hand, so nothing is drawn a third time.
    await sprites.warm(toPlaybook(book));
    expect(calls.built).toHaveLength(2);
    sprites.dispose();
  });

  it('hands back the turned picture for the actor, not the flat one', async () => {
    const book = bookWith({ turnY: 30 });
    const comic = comicWith(book);
    const sprites = createSprites({ editor: { comic, assets: {} }, fabric: fakeFabric() });
    await sprites.warm(toPlaybook(book));
    expect(calls.built[0].turnY).toBe(30);
    // The lookup the painter uses finds it under the same pose name.
    const lookup = sprites.lookup(toPlaybook(book));
    expect(lookup('actor_star:art')).toBe(sprites.get(book.actors[0]));
    expect(sprites.get(book.actors[0])).toBeInstanceOf(HTMLCanvasElement);
    sprites.dispose();
  });

  it('keeps the turn out of the drawing itself, but draws the sticker\'s own mirror', async () => {
    const book = bookWith({ turnY: 45, tipX: 30, flipX: true });
    const comic = comicWith(book);
    const sprites = createSprites({ editor: { comic, assets: {} }, fabric: fakeFabric() });
    await sprites.warm(toPlaybook(book));
    const drawn = calls.built[0];
    expect([drawn.turnY, drawn.tipX]).toEqual([45, 30]);
    // The flip in the object is the sticker's own mirror (the actor bar copies
    // it off the page), so it is drawn; a key's flipX is the painter's job.
    expect(drawn.flipX).toBe(true);
    sprites.dispose();
  });
});
