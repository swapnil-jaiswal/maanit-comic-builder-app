// @vitest-environment jsdom
/**
 * Flipbook actor sprites (flipbook plan P4): one picture per actor and pose,
 * made with the page's own renderers on a throwaway Fabric StaticCanvas.
 *
 * A real Fabric canvas needs a browser, and a real page renderer needs the
 * whole canvas stack, so both are stood in for here: the point of these tests
 * is the contract the rest of the app relies on — a sprite is at most 256
 * pixels, a pose is drawn once, the rasterising canvas is thrown away, and a
 * poster of a flipbook draws its actors through the one painter.
 */
/* global HTMLCanvasElement -- provided by the jsdom environment */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/** What the stand-in renderers were asked to draw, and what paintAt painted. */
const calls = vi.hoisted(() => ({ built: [], painted: [], hold: null }));

// The page renderers, stood in for: a sprite is "drawn" by handing back the
// object it was asked for. A test can hold the art back (`calls.hold`) to close
// the studio while a picture is still being made.
vi.mock('../../src/canvas/page.js', () => ({
  renderContext: () => ({}),
  buildObject: vi.fn(async (object) => {
    calls.built.push(object);
    if (calls.hold) await calls.hold;
    return { object };
  }),
}));

// draw.js is real (posterSize and fitStage are the app's own); only the painter
// is stood in for, so a poster can be checked without a canvas.
vi.mock('../../src/packages/flipbook/draw.js', async (importOriginal) => {
  const real = await importOriginal();
  return {
    ...real,
    paintAt: vi.fn((ctx, book, filmMs, fit, options) => {
      // What the painter could see AT PAINT TIME (a poster frees its sprites
      // straight after, so the lookup is only usable here).
      const sprites = options && typeof options.sprites === 'function' ? options.sprites : null;
      calls.painted.push({
        book, filmMs, fit, options, hasLookup: !!sprites, star: sprites ? sprites('actor_star:art') : null,
      });
    }),
  };
});

const { createSprites } = await import('../../src/packages/flipbook/sprites.js');
const { flipbookRenderer } = await import('../../src/packages/flipbook/poster.js');
const { createComic, createObject } = await import('../../src/format/comic.js');
const { toPlaybook } = await import('../../src/format/flipbook.js');

/** The 2D context jsdom will not make, so a canvas element can be copied into. */
function fakeContext() {
  return { drawImage: vi.fn() };
}

let restoreContext = null;
beforeEach(() => {
  calls.built.length = 0;
  calls.painted.length = 0;
  const made = [];
  const real = HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext = function getContext(type) {
    if (type !== '2d') return null;
    if (!this.__ctx) this.__ctx = fakeContext();
    made.push(this);
    return this.__ctx;
  };
  restoreContext = () => { HTMLCanvasElement.prototype.getContext = real; };
});
afterEach(() => {
  if (restoreContext) restoreContext();
  restoreContext = null;
});

/**
 * A Fabric stand-in. StaticCanvas is the throwaway rasterising canvas; Rect and
 * FabricImage are the two classes poster.js builds.
 */
function fakeFabric() {
  const made = [];
  class StaticCanvas {
    constructor(el, options = {}) {
      this.el = el;
      this.width = options.width;
      this.height = options.height;
      this.objects = [];
      this.disposed = false;
      this.renderCount = 0;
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
    renderAll() { this.renderCount += 1; }
    clear() { this.objects = []; }
    dispose() { this.disposed = true; return Promise.resolve(true); }
  }
  class Shape {
    constructor(props = {}) { Object.assign(this, props); }
    set(props) { Object.assign(this, props); return this; }
  }
  return { StaticCanvas, Rect: Shape, FabricImage: Shape, made };
}

const CHARACTER = { id: 'ch_mia', name: 'Mia', style: 'blocky', parts: {}, colors: {} };

/** A flipbook with four blank frames. */
function book(props = {}) {
  return createObject('flipbook', {
    w: 400,
    h: 300,
    frames: ['f1', 'f2', 'f3', 'f4'].map((id) => ({ id, hold: 1, strokes: [] })),
    ...props,
  });
}

function key(frame, props = {}) {
  return { frame, x: 500, y: 600, scale: 1, rot: 0, flipX: false, ...props };
}

function characterActor(id, keys, props = {}) {
  return {
    id,
    ease: 'even',
    obj: createObject('character', { characterId: CHARACTER.id, expression: 'happy', w: 200, h: 400 }),
    keys,
    ...props,
  };
}

function stickerActor(id, keys) {
  return {
    id,
    ease: 'gentle',
    obj: createObject('sticker', { assetRef: 'blocky-basic/star', w: 160, h: 160 }),
    keys,
  };
}

/** A comic holding the flipbook laid over its first page. */
function comicWith(object) {
  const comic = createComic('Sprites');
  comic.characters.push({ ...CHARACTER });
  comic.pages[0].objects.push(object);
  return comic;
}

describe('createSprites', () => {
  it('draws nothing until it is warmed, then hands the picture over', async () => {
    const fb = book({ actors: [stickerActor('actor_star', [key('f1'), key('f4', { x: 800 })])] });
    const comic = comicWith(fb);
    const fabric = fakeFabric();
    const sprites = createSprites({ editor: { comic, assets: {} }, fabric });

    expect(sprites.get(fb.actors[0])).toBe(null);
    await sprites.warm(toPlaybook(fb));
    const picture = sprites.get(fb.actors[0]);
    expect(picture).toBeInstanceOf(HTMLCanvasElement);
    expect(calls.built).toHaveLength(1);
    sprites.dispose();
  });

  it('keeps a sprite at most 256 pixels on its longest side', async () => {
    const fb = book({
      actors: [
        stickerActor('actor_star', [key('f1')]),
        characterActor('actor_mia', [key('f1')], { obj: createObject('character', { characterId: CHARACTER.id, w: 1000, h: 750 }) }),
      ],
    });
    const comic = comicWith(fb);
    const sprites = createSprites({ editor: { comic, assets: {} }, fabric: fakeFabric() });
    await sprites.warm(toPlaybook(fb));

    const star = sprites.get(fb.actors[0]);
    expect([star.width, star.height]).toEqual([160, 160]); // smaller than 256: keeps its own pixels
    const big = sprites.get(fb.actors[1], 'happy');
    expect([big.width, big.height]).toEqual([256, 192]); // its own shape, longest side 256
    // The picture the renderer drew keeps the actor's shape too.
    expect(calls.built.map((o) => [o.w, o.h])).toContainEqual([256, 192]);
    sprites.dispose();
  });

  it('holds one cache entry per actor and expression, and draws each once', async () => {
    const fb = book({
      actors: [
        characterActor('actor_mia', [key('f1', { expression: 'happy' }), key('f2', { expression: 'surprised' }), key('f4', { expression: 'happy' })]),
        characterActor('actor_zed', [key('f1', { expression: 'happy' })]),
        stickerActor('actor_star', [key('f1'), key('f4')]),
      ],
    });
    const comic = comicWith(fb);
    const sprites = createSprites({ editor: { comic, assets: {} }, fabric: fakeFabric() });

    await sprites.warm(toPlaybook(fb));
    expect(sprites.keys()).toEqual(['actor_mia:happy', 'actor_mia:surprised', 'actor_zed:happy', 'actor_star:art']);
    expect(calls.built).toHaveLength(4);

    // Warming again draws nothing new: the cartoon is already in hand.
    await sprites.warm(toPlaybook(fb));
    expect(calls.built).toHaveLength(4);
    expect(sprites.keys()).toHaveLength(4);
    sprites.dispose();
  });

  it('rasterises on ONE throwaway canvas and disposes it with the sprites', async () => {
    const fb = book({
      actors: [
        characterActor('actor_mia', [key('f1'), key('f2', { expression: 'sad' })]),
        stickerActor('actor_star', [key('f1')]),
      ],
    });
    const comic = comicWith(fb);
    const fabric = fakeFabric();
    const sprites = createSprites({ editor: { comic, assets: {} }, fabric });
    await sprites.warm(toPlaybook(fb));

    expect(fabric.made).toHaveLength(1);
    const [sheet] = fabric.made;
    expect(sheet.disposed).toBe(false);
    expect(sheet.objects).toEqual([]); // nothing left added to it

    sprites.dispose();
    expect(sheet.disposed).toBe(true);
    // A disposed cache is empty: a picture must never be drawn from a freed canvas.
    expect(sprites.get(fb.actors[0], 'happy')).toBe(null);
    expect(sprites.keys()).toEqual([]);
  });

  it('draws a character at its own size with the key\'s face, never moving the comic object', async () => {
    const parent = createObject('character', { characterId: CHARACTER.id, x: 700, y: 100, w: 200, h: 400, flipX: true });
    const fb = book({ actors: [{ id: 'actor_mia', ease: 'even', obj: parent, keys: [key('f1', { expression: 'sad' })] }] });
    const comic = comicWith(fb);
    const sprites = createSprites({ editor: { comic, assets: {} }, fabric: fakeFabric() });
    await sprites.warm(toPlaybook(fb));

    expect(calls.built).toHaveLength(1);
    const drawn = calls.built[0];
    expect(drawn.expression).toBe('sad');
    expect([drawn.x, drawn.y, drawn.rotation, drawn.flipX]).toEqual([0, 0, 0, false]);
    // Drawn at the sprite's pixel size: a 200 x 400 actor is 128 x 256 at most.
    expect([drawn.w, drawn.h]).toEqual([128, 256]);
    // The flipbook's own object is untouched.
    expect([parent.x, parent.y, parent.flipX, parent.expression]).toEqual([700, 100, true, 'happy']);
    expect(fb.actors[0].obj).toBe(parent);
    sprites.dispose();
  });

  it('gives paintAt a name-to-picture lookup, and only for this book\'s poses', async () => {
    const fb = book({ actors: [characterActor('actor_mia', [key('f1')])] });
    const comic = comicWith(fb);
    const sprites = createSprites({ editor: { comic, assets: {} }, fabric: fakeFabric() });
    await sprites.warm(toPlaybook(fb));

    const lookup = sprites.lookup(toPlaybook(fb));
    expect(lookup('actor_mia:happy')).toBe(sprites.get(fb.actors[0]));
    expect(lookup('actor_someone_else:happy')).toBe(null);
    expect(lookup('nonsense')).toBe(null);

    sprites.dispose();
    expect(lookup('actor_mia:happy')).toBe(null);
  });

  it('leaves out an actor the comic no longer has instead of throwing', async () => {
    const fb = book({ actors: [characterActor('actor_mia', [key('f1')])] });
    const comic = comicWith(fb);
    const playbook = toPlaybook(fb);
    // The actor was removed while the sprites were warming.
    comic.pages[0].objects[0].actors = [];
    const sprites = createSprites({ editor: { comic, assets: {} }, fabric: fakeFabric() });
    await sprites.warm(playbook);
    expect(sprites.keys()).toEqual([]);
    sprites.dispose();
  });

  it('draws each book its own actor, even when two books give an actor the same id', async () => {
    // An actor id is unique only inside its own flipbook: two books on one comic
    // may both hold an actor called "same" showing different art.
    const same = (assetRef, w, h) => ({
      id: 'same',
      ease: 'even',
      obj: createObject('sticker', { assetRef, w, h }),
      keys: [key('f1')],
    });
    const first = book({ w: 300, h: 200, actors: [same('blocky-basic/star', 160, 160)] });
    const second = book({ w: 220, h: 180, actors: [same('blocky-basic/moon', 90, 120)] });
    const comic = createComic('Two books');
    comic.pages[0].objects.push(first, second);
    const sprites = createSprites({ editor: { comic, assets: {} }, fabric: fakeFabric() });

    await sprites.warm(toPlaybook(second));

    // The second book's picture, at its own pose, and never the first book's art.
    expect(calls.built.map((o) => o.assetRef)).toEqual(['blocky-basic/moon']);
    const picture = sprites.lookup(toPlaybook(second))('same:art');
    expect(picture).toBeInstanceOf(HTMLCanvasElement);
    expect([picture.width, picture.height]).toEqual([90, 120]);
    sprites.dispose();
  });

  it('stops dead when the studio closes while a picture is being made', async () => {
    const fb = book({ actors: [stickerActor('actor_star', [key('f1'), key('f4')])] });
    const comic = comicWith(fb);
    const fabric = fakeFabric();
    const sprites = createSprites({ editor: { comic, assets: {} }, fabric });
    let release;
    calls.hold = new Promise((done) => { release = done; });

    const warming = sprites.warm(toPlaybook(fb));
    // Let the first picture start being drawn, then close the studio under it.
    await new Promise((done) => { setTimeout(done, 0); });
    expect(calls.built).toHaveLength(1);
    sprites.dispose();
    release();
    calls.hold = null;
    await warming;

    // The art that came back was dropped, and no throwaway canvas was made.
    expect(fabric.made).toHaveLength(0);
    expect(sprites.keys()).toEqual([]);
  });
});

describe('the still picture on the page', () => {
  it('paints the flipbook at film time 0 with its actors', async () => {
    const fb = book({ actors: [stickerActor('actor_star', [key('f1', { x: 100 }), key('f4', { x: 800 })])] });
    const comic = comicWith(fb);
    const fabric = fakeFabric();
    const ctx = {
      fabric,
      comic,
      assets: {},
      fixedGroup: (children, w, h) => ({ children, w, h }),
    };

    const group = await flipbookRenderer.create(fb, ctx);

    expect(calls.painted).toHaveLength(1);
    const painted = calls.painted[0];
    expect(painted.filmMs).toBe(0);
    expect(painted.book.actors).toHaveLength(1);
    // The painter is handed a sprite lookup that really has the actor's picture.
    expect(painted.hasLookup).toBe(true);
    expect(painted.star).toBeInstanceOf(HTMLCanvasElement);
    // The group is the flipbook's own box, holding one picture.
    expect([group.w, group.h]).toEqual([400, 300]);
    expect(group.children).toHaveLength(1);
    // The poster's own sprites are freed straight afterwards.
    expect(fabric.made.every((sheet) => sheet.disposed)).toBe(true);
  });
});
