// @vitest-environment jsdom
/**
 * The page is drawn once when the app starts (piece phone_boot5).
 *
 * The page strip used to say `page` inside its own constructor, so a start made
 * the view draw the page and then made it draw again - on a laptop as much as on
 * a phone. The strip says nothing to the editor now: src/main.js hands the
 * shell the strip's own word that it is built (shell.stripReady()), and the page
 * maths the bar shows comes from there.
 *
 * Fabric and the page builder are stubbed, as in canvas-refit.test.js, so this
 * counts the view's draws rather than painting anything.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('fabric', () => {
  class Canvas {
    constructor(el, options) {
      this.el = el;
      this.options = options;
      this.width = 0;
      this.height = 0;
      this.zoom = 1;
      this.objects = [];
      this.upperCanvasEl = el;
    }
    on() {}
    setDimensions({ width, height }) { this.width = width; this.height = height; }
    setZoom(zoom) { this.zoom = zoom; }
    requestRenderAll() {}
    discardActiveObject() {}
    clear() { this.objects = []; }
    add(...objs) { this.objects.push(...objs); }
    insertAt(index, obj) { this.objects.splice(index, 0, obj); }
    remove() {}
    getObjects() { return [...this.objects]; }
    getActiveObjects() { return []; }
    getActiveObject() { return null; }
    setActiveObject() {}
    getWidth() { return this.width; }
    getHeight() { return this.height; }
    getRetinaScaling() { return 1; }
    toDataURL() { return 'data:image/jpeg;base64,'; }
    dispose() {}
  }
  class ActiveSelection {
    constructor(objs) { this.objs = objs; }
    getObjects() { return this.objs; }
  }
  return {
    Canvas,
    StaticCanvas: Canvas,
    ActiveSelection,
    // The view sets this on a touch screen, where the page is drawn at 2x.
    config: { devicePixelRatio: 1 },
  };
});

vi.mock('../src/canvas/page.js', () => ({
  renderContext: () => ({}),
  buildDecorations: () => [],
  buildObject: async (object) => ({ comicId: object.id }),
  updateObject: () => false,
  geometryPatch: () => ({}),
}));

import { CanvasView } from '../src/canvas/view.js';
import { PageStrip, PHONE_QUERY } from '../src/canvas/pageStrip.js';
import { Editor } from '../src/core/editor.js';
import { createComic } from '../src/format/comic.js';

if (!globalThis.ResizeObserver) {
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
}

/** Let the view's async redraw finish. */
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

/**
 * Answer the strip's phone test (and only that one) with `matches`.
 * @param {boolean} matches
 */
function setPhone(matches) {
  window.matchMedia = (query) => ({
    media: query,
    matches: matches && query === PHONE_QUERY,
    onchange: null,
    addListener() {},
    removeListener() {},
    addEventListener() {},
    removeEventListener() {},
    dispatchEvent() { return false; },
  });
}

/**
 * A start as src/main.js makes it: the editor, the view, the strip.
 * @param {string} name
 * @returns {{ draws: import('vitest').MockInstance }}
 */
function start(name) {
  const editor = new Editor({ comic: createComic(name) });
  const stage = document.createElement('div');
  stage.id = 'stage';
  document.body.append(stage);
  const pages = document.createElement('div');
  pages.id = 'pages';
  document.body.append(pages);
  const draws = vi.spyOn(CanvasView.prototype, 'renderPage');
  const view = new CanvasView(editor, stage);
  new PageStrip(editor, view, pages);
  return { draws };
}

beforeEach(() => {
  document.body.textContent = '';
});

describe('a start draws the page once', () => {
  it('on a laptop', async () => {
    setPhone(false);
    const { draws } = start('Laptop start');
    await flush();
    expect(draws, 'one draw, not a second from the strip').toHaveBeenCalledTimes(1);
    draws.mockRestore();
    delete window.matchMedia;
  });

  it('on a phone, with the tray built', async () => {
    setPhone(true);
    const { draws } = start('Phone start');
    await flush();
    // The tray is made (its head is on the page), and still one draw.
    const pages = /** @type {HTMLElement} */ (document.getElementById('pages'));
    expect(pages.querySelector('.pages-head'), 'the phone strip is a tray').not.toBeNull();
    expect(draws, 'one draw, not a second from the strip').toHaveBeenCalledTimes(1);
    draws.mockRestore();
    delete window.matchMedia;
  });

  it('and the strip tells the editor nothing when it is made', async () => {
    setPhone(true);
    const editor = new Editor({ comic: createComic('Quiet strip') });
    const seen = vi.fn();
    editor.on('page', seen);
    const stage = document.createElement('div');
    const pages = document.createElement('div');
    document.body.append(stage, pages);
    new PageStrip(editor, { stage, thumbnail: () => '' }, pages);
    await flush();
    expect(seen, 'no `page` from the strip: the shell has its own word').not.toHaveBeenCalled();
    delete window.matchMedia;
  });
});
