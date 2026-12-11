// @vitest-environment jsdom
/* global HTMLCanvasElement -- provided by the jsdom environment */
/**
 * A mirrored sticker actor is drawn mirrored (fix1b, finding 2).
 *
 * An actor bar copies a page sticker's mirrors into the actor's own object
 * (`actor.obj.flipX` / `flipY`), but the sprite was rasterised with both flips
 * off and its cache name ignored them — so a sticker the child had mirrored
 * came out unmirrored in the cartoon. The flip has to be DRAWN (the painter's
 * `key.flipX` is the animation's own flip, a different thing), and the cache
 * name has to carry it, or the flat picture would be handed out for the
 * mirrored one.
 *
 * The page renderers are stood in for: the point is what rasterise asks for,
 * and the cache.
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

/** A flipbook with two frames and one sticker actor. */
function bookWith(props) {
  const book = createObject('flipbook', {
    w: 400,
    h: 300,
    frames: [{ id: 'f1', hold: 1, strokes: [] }, { id: 'f2', hold: 1, strokes: [] }],
  });
  book.actors = [{
    id: 'actor_star',
    ease: 'even',
    obj: createObject('sticker', { assetRef: 'blocky-basic/star', w: 160, h: 160, ...props }),
    keys: [
      { frame: 'f1', x: 500, y: 600, scale: 1, rot: 0, flipX: false },
      { frame: 'f2', x: 600, y: 600, scale: 1, rot: 0, flipX: false },
    ],
  }];
  return book;
}

function comicWith(book) {
  const comic = createComic('Sprites');
  comic.pages[0].objects.push(book);
  return comic;
}

describe('artTurnKey names the sticker\'s own mirrors', () => {
  it('adds nothing for a sticker that is not mirrored', () => {
    expect(artTurnKey(createObject('sticker', { assetRef: 'a/b' }))).toBe('');
    expect(artTurnKey({ type: 'sticker', flipX: false, flipY: false })).toBe('');
  });

  it('tells a mirror left to right, up and down, and both, apart', () => {
    expect(artTurnKey({ type: 'sticker', flipX: true })).toBe('@f10');
    expect(artTurnKey({ type: 'sticker', flipY: true })).toBe('@f01');
    expect(artTurnKey({ type: 'sticker', flipX: true, flipY: true })).toBe('@f11');
  });

  it('carries the turns and the mirrors together', () => {
    expect(artTurnKey({ type: 'sticker', turnY: 30, flipX: true })).toBe('@t30x0@f10');
  });

  it('names a character\'s own mirror too, as a character does not lose it (format v7)', () => {
    expect(artTurnKey({ type: 'character', flipX: true })).toBe('@f10');
  });
});

describe('a mirrored sticker actor is drawn mirrored', () => {
  it('asks the page renderer for the mirrored art', async () => {
    const book = bookWith({ flipX: true });
    const sprites = createSprites({ editor: { comic: comicWith(book), assets: {} }, fabric: fakeFabric() });
    await sprites.warm(toPlaybook(book));
    const drawn = calls.built[0];
    expect(drawn.flipX).toBe(true);
    expect(drawn.flipY).toBe(false);
    sprites.dispose();
  });

  it('draws both mirrors when the sticker has both', async () => {
    const book = bookWith({ flipX: true, flipY: true });
    const sprites = createSprites({ editor: { comic: comicWith(book), assets: {} }, fabric: fakeFabric() });
    await sprites.warm(toPlaybook(book));
    expect([calls.built[0].flipX, calls.built[0].flipY]).toEqual([true, true]);
    sprites.dispose();
  });

  it('draws a character actor\'s own mirror into the picture (format v7)', async () => {
    const comic = createComic('Sprites');
    comic.characters.push({ id: 'char_mia', name: 'Mia', style: 'blocky', parts: {}, colors: {} });
    const book = createObject('flipbook', { w: 400, h: 300, frames: [{ id: 'f1', hold: 1, strokes: [] }] });
    book.actors = [{
      id: 'actor_mia',
      ease: 'even',
      obj: createObject('character', { characterId: 'char_mia', w: 200, h: 400, flipX: true }),
      keys: [{ frame: 'f1', x: 100, y: 600, scale: 1, rot: 0, flipX: true }],
    }];
    comic.pages[0].objects.push(book);
    const sprites = createSprites({ editor: { comic, assets: {} }, fabric: fakeFabric() });
    await sprites.warm(toPlaybook(book));
    expect(calls.built[0].flipX).toBe(true);
    sprites.dispose();
  });

  it('draws the mirrored art again rather than handing out the flat picture', async () => {
    const book = bookWith({});
    const comic = comicWith(book);
    const sprites = createSprites({ editor: { comic, assets: {} }, fabric: fakeFabric() });
    await sprites.warm(toPlaybook(book));
    expect(calls.built).toHaveLength(1);
    expect(calls.built[0].flipX).toBe(false);

    // The child mirrors the sticker on the page: the same art, new pixels.
    book.actors[0].obj.flipX = true;
    await sprites.warm(toPlaybook(book));
    expect(calls.built).toHaveLength(2);
    expect(calls.built[1].flipX).toBe(true);
    // And the turned-out picture is the one handed back for the actor.
    expect(sprites.get(book.actors[0])).toBeInstanceOf(HTMLCanvasElement);
    sprites.dispose();
  });
});
