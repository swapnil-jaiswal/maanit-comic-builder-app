// @vitest-environment jsdom
/**
 * R2: the Read-viewer motion layer keeps the page's own stacking order, replays
 * a once-only move on a tap, and lets a Try-it run settle when the tab returns.
 *
 * Sol's report: a zooming background was composited over the whole still page,
 * so it hid every character and word drawn on top of it (motion/layer.js:195);
 * a once-only tap could never replay (layer.js:169); and hiding the tab during
 * Try it paused the run for good, so the preview overlay never went away
 * (layer.js:409).
 */
import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { pageHasMotion, paintOrder, mountMotion } from '../src/packages/export/motion/layer.js';

/** Every drawn thing comes back as its own see-through picture, named after its id. */
vi.mock('../src/packages/export/motion/objectImage.js', () => ({
  renderObjectImage: vi.fn(async (_comic, object) => ({
    url: `data:obj-${object.id}`,
    box: { x: object.x, y: object.y, w: object.w, h: object.h },
  })),
}));

const obj = (id, p = {}) => ({
  id, type: 'image', x: 0, y: 0, w: 50, h: 50, rotation: 0, flipX: false, flipY: false,
  locked: false, panelId: null, ...p,
});
const page = (objects) => ({ id: 'p1', kind: 'story', layout: '1', panels: [], objects });

/** A Web Animations stand-in: jsdom has none, and the layer needs one to play. */
function fakeAnimations() {
  const made = [];
  Element.prototype.animate = function animate(keyframes, timing) {
    const animation = {
      keyframes,
      timing,
      node: this,
      playState: 'running',
      pause: vi.fn(() => { animation.playState = 'paused'; }),
      play: vi.fn(() => { animation.playState = 'running'; }),
      cancel: vi.fn(() => { animation.playState = 'idle'; animation.settle(); }),
      finished: null,
      settle: () => {},
    };
    animation.finished = new Promise((resolve) => { animation.settle = () => resolve(); });
    made.push(animation);
    return animation;
  };
  return made;
}

/** The order the layer paints its pictures in: the browser paints children last-on-top. */
function pictureUrls(host) {
  return [...host.querySelectorAll('img')].map((img) => img.getAttribute('src'));
}

let made = [];
beforeEach(() => {
  made = fakeAnimations();
});
afterEach(() => {
  delete Element.prototype.animate;
  vi.restoreAllMocks();
});

describe('paintOrder', () => {
  it('keeps everything under the lowest moving thing for the still page', () => {
    const objects = [obj('under'), obj('bg', { camera: 'zoom' }), obj('over'), obj('over2')];
    const order = paintOrder(objects, new Set(['bg']), new Set());
    expect(order.below.map((o) => o.id)).toEqual(['under']);
    expect(order.above.map((i) => [i.object.id, i.kind])).toEqual([['bg', 'mover'], ['over', 'still'], ['over2', 'still']]);
  });
  it('treats a bubble waiting for a slide like a moving thing', () => {
    const objects = [obj('a'), obj('bubble'), obj('c')];
    const order = paintOrder(objects, new Set(), new Set(['bubble']));
    expect(order.below.map((o) => o.id)).toEqual(['a']);
    expect(order.above.map((i) => [i.object.id, i.kind])).toEqual([['bubble', 'waiting'], ['c', 'still']]);
  });
  it('gives a page with nothing moving one still slice and nothing after it', () => {
    const objects = [obj('a'), obj('b')];
    expect(paintOrder(objects).above).toEqual([]);
    expect(paintOrder(objects).below.map((o) => o.id)).toEqual(['a', 'b']);
  });
});

describe('stacking order', () => {
  it('draws a foreground picture ABOVE the zooming background, never under it', async () => {
    const host = document.createElement('div');
    const stillPages = [];
    const renderPageImage = vi.fn(async (_comic, pg) => {
      stillPages.push(pg.objects.map((o) => o.id));
      return 'data:base';
    });
    const pg = page([obj('bg', { camera: 'zoom' }), obj('fg')]);
    const m = await mountMotion({ host, comic: { pages: [pg] }, page: pg, assets: {}, renderPageImage });

    // The still raster may not carry the foreground: the mover would cover it.
    expect(stillPages[0]).not.toContain('fg');
    expect(stillPages[0]).not.toContain('bg');
    // ...and the foreground is drawn on its own, after the moving background.
    expect(pictureUrls(host)).toEqual(['data:base', 'data:obj-bg', 'data:obj-fg']);
    m.destroy();
  });

  it('keeps page order when a mover sits between two ordinary things', async () => {
    const host = document.createElement('div');
    const stillPages = [];
    const renderPageImage = vi.fn(async (_comic, pg) => {
      stillPages.push(pg.objects.map((o) => o.id));
      return 'data:base';
    });
    const pg = page([obj('under'), obj('bg', { camera: 'zoom' }), obj('over')]);
    const m = await mountMotion({ host, comic: { pages: [pg] }, page: pg, assets: {}, renderPageImage });

    expect(stillPages[0]).toEqual(['under']);
    expect(pictureUrls(host)).toEqual(['data:base', 'data:obj-bg', 'data:obj-over']);
    m.destroy();
  });

  it('still draws a page whose only mover is on top exactly as before', async () => {
    const host = document.createElement('div');
    const stillPages = [];
    const renderPageImage = vi.fn(async (_comic, pg) => {
      stillPages.push(pg.objects.map((o) => o.id));
      return 'data:base';
    });
    const pg = page([obj('under'), obj('spin', { move: 'spin' })]);
    const m = await mountMotion({ host, comic: { pages: [pg] }, page: pg, assets: {}, renderPageImage });

    expect(stillPages[0]).toEqual(['under']);
    expect(pictureUrls(host)).toEqual(['data:base', 'data:obj-spin']);
    m.destroy();
  });
});

describe('a tap on a once-only move', () => {
  it('plays that one again, and takes the pointer only over that thing', async () => {
    const host = document.createElement('div');
    const renderPageImage = vi.fn(async () => 'data:base');
    const pg = page([obj('under'), obj('shaker', { move: 'shake' })]);
    const m = await mountMotion({ host, comic: { pages: [pg] }, page: pg, assets: {}, renderPageImage });

    const layer = host.firstElementChild;
    expect(layer.style.pointerEvents).toBe('none');
    const taps = [...layer.querySelectorAll('*')].filter((el) => el.style.pointerEvents === 'auto');
    expect(taps).toHaveLength(1);
    expect(made).toHaveLength(1);
    taps[0].dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(made).toHaveLength(2);
    expect(made[1].keyframes).toEqual(made[0].keyframes);

    m.destroy();
    expect(host.childElementCount).toBe(0);
    taps[0].dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(made).toHaveLength(2);
  });

  it('a tap does nothing while the layer is held by Pause', async () => {
    const host = document.createElement('div');
    const renderPageImage = vi.fn(async () => 'data:base');
    const pg = page([obj('spinner', { move: 'spin' })]);
    const m = await mountMotion({ host, comic: { pages: [pg] }, page: pg, assets: {}, renderPageImage });
    const layer = host.firstElementChild;
    const tap = [...layer.querySelectorAll('*')].filter((el) => el.style.pointerEvents === 'auto')[0];

    m.pause();
    tap.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    // Nothing restarts under a still page: the child pressed Pause.
    expect(made).toHaveLength(1);

    m.play();
    tap.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    // Once it is playing again, a tap works as it always did.
    expect(made).toHaveLength(2);
    m.destroy();
  });

  it('gives a looping move no tap target at all', async () => {
    const host = document.createElement('div');
    const renderPageImage = vi.fn(async () => 'data:base');
    const pg = page([obj('bobber', { move: 'bob' })]);
    const m = await mountMotion({ host, comic: { pages: [pg] }, page: pg, assets: {}, renderPageImage });
    const layer = host.firstElementChild;
    expect([...layer.querySelectorAll('*')].filter((el) => el.style.pointerEvents === 'auto')).toHaveLength(0);
    m.destroy();
  });

  it('a Try-it run takes no taps: it plays its one round and goes', async () => {
    const host = document.createElement('div');
    const renderPageImage = vi.fn(async () => 'data:base');
    const pg = page([obj('spinner', { move: 'spin' })]);
    const m = await mountMotion({ host, comic: { pages: [pg] }, page: pg, assets: {}, once: true, renderPageImage });
    const layer = host.firstElementChild;
    expect([...layer.querySelectorAll('*')].filter((el) => el.style.pointerEvents === 'auto')).toHaveLength(0);
    m.destroy();
  });
});

describe('a hidden tab', () => {
  it('a Try-it run resumes when the tab comes back, so its promise settles', async () => {
    const host = document.createElement('div');
    const renderPageImage = vi.fn(async () => 'data:base');
    const pg = page([obj('spinner', { move: 'spin' })]);
    const m = await mountMotion({ host, comic: { pages: [pg] }, page: pg, assets: {}, once: true, renderPageImage });

    const setHidden = (hidden) => Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden });
    setHidden(true);
    document.dispatchEvent(new Event('visibilitychange'));
    expect(made[0].pause).toHaveBeenCalled();
    expect(made[0].playState).toBe('paused');

    setHidden(false);
    document.dispatchEvent(new Event('visibilitychange'));
    expect(made[0].play).toHaveBeenCalled();
    expect(made[0].playState).toBe('running');

    // The animations finish: the awaited promise settles and the overlay goes.
    for (const animation of made) animation.settle();
    const result = await Promise.race([
      m.finished.then(() => 'settled'),
      new Promise((resolve) => setTimeout(() => resolve('stuck'), 50)),
    ]);
    expect(result).toBe('settled');
    m.destroy();
  });

  it('a Read run stays paused after Pause when the tab comes back', async () => {
    const host = document.createElement('div');
    const renderPageImage = vi.fn(async () => 'data:base');
    const pg = page([obj('bobber', { move: 'bob' })]);
    const m = await mountMotion({ host, comic: { pages: [pg] }, page: pg, assets: {}, renderPageImage });

    m.pause();
    const setHidden = (hidden) => Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden });
    setHidden(true);
    document.dispatchEvent(new Event('visibilitychange'));
    setHidden(false);
    document.dispatchEvent(new Event('visibilitychange'));
    // Read's caller decides; the layer itself never overrules Pause.
    expect(made[0].play).not.toHaveBeenCalled();
    m.destroy();
  });
});

describe('pages with no motion', () => {
  it('still mounts nothing', async () => {
    const host = document.createElement('div');
    const renderPageImage = vi.fn(async () => 'data:base');
    const pg = page([obj('a')]);
    expect(pageHasMotion(pg)).toBe(false);
    expect(await mountMotion({ host, comic: { pages: [pg] }, page: pg, assets: {}, renderPageImage })).toBeNull();
    expect(host.childElementCount).toBe(0);
  });
});
