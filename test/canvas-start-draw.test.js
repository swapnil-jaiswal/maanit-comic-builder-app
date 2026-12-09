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
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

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
import { setupMobileShell } from '../src/ui/mobileShell.js';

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

/** The shell the last start() made, so afterEach can take it off again. */
let shell = null;
/** The draw spy the last start() made, so afterEach can put it back. */
let lastDraws = null;

/**
 * A start as src/main.js makes it: the editor, then - on a phone - the phone
 * shell, then the view, the page strip, and the strip's own word that it is
 * built. That order is the real one (src/main.js: setupMobileShell, the
 * canvas view, `new PageStrip`, shell.stripReady), and the phone start is only
 * honest if it is followed: a shell set up after the strip would never be the
 * one a start has.
 * @param {string} name
 * @param {{ withShell?: boolean, phone?: boolean }} [options] `withShell: true`
 *   is the phone start, with the bars the shell puts up; `phone: true` gives
 *   the shell a 390x844 window and a coarse pointer, because jsdom's own
 *   1024x768 makes every shell take the laptop path (item 2).
 * @returns {{ draws: import('vitest').MockInstance }}
 */
function start(name, { withShell = false, phone = false } = {}) {
  const editor = new Editor({ comic: createComic(name) });
  const stage = document.createElement('div');
  stage.id = 'stage';
  document.body.append(stage);
  const pages = document.createElement('div');
  pages.id = 'pages';
  document.body.append(pages);
  lastDraws = vi.spyOn(CanvasView.prototype, 'renderPage');
  if (withShell) {
    shell = setupMobileShell(editor, phone
      ? { viewport: () => ({ width: 390, height: 844 }), coarse: () => true }
      : {});
  }
  const view = new CanvasView(editor, stage);
  new PageStrip(editor, view, pages);
  if (shell) shell.stripReady();
  return { draws: lastDraws };
}

beforeEach(() => {
  document.body.textContent = '';
});

// The spy and the phone stub are put back for every test, not just the one
// that made them: a test that throws between them used to leave the next one
// counting a spy or answering as a phone (item 4).
afterEach(() => {
  if (lastDraws) lastDraws.mockRestore();
  lastDraws = null;
  if (shell) shell.destroy();
  shell = null;
  delete window.matchMedia;
});

describe('a start draws the page once', () => {
  it('on a laptop', async () => {
    setPhone(false);
    const { draws } = start('Laptop start');
    await flush();
    expect(draws, 'one draw, not a second from the strip').toHaveBeenCalledTimes(1);
  });

  it('on a phone, with the tray built', async () => {
    setPhone(true);
    // The phone start in the order src/main.js makes it: the shell up before
    // the view, the strip after it, and the shell given the strip's word
    // (stripReady) straight after - which is the word that counts the pages
    // and answers kept presses, and which says nothing to the editor.
    const { draws } = start('Phone start', { withShell: true, phone: true });
    // The shell really took the phone path: jsdom's own window is 1024x768, so
    // without these the shell would be a laptop's and this test would prove
    // nothing about a phone (item 2).
    expect(document.documentElement.dataset.phone, 'the shell is set up as a phone').toBe('portrait');
    await flush();
    // The tray is made (its head is on the page), and still one draw.
    const pages = /** @type {HTMLElement} */ (document.getElementById('pages'));
    expect(pages.querySelector('.pages-head'), 'the phone strip is a tray').not.toBeNull();
    expect(draws, 'one draw, not a second from the strip').toHaveBeenCalledTimes(1);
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
  });
});
