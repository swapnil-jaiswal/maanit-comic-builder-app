// @vitest-environment jsdom
/**
 * Retina on touch only (plan item "Gestures", piece mob-gestures).
 *
 * A phone draws the page sharper than 1x, up to 2x and never more than 3
 * megapixels, and only while the page is fitted; zooming in falls back to 1x.
 * The mouse laptop draws at 1x exactly as it did before, so this also proves
 * the laptop path is untouched.
 *
 * Fabric and the page builder are stubbed, like canvas-refit.test.js does, so
 * this tests the view's own rule and nothing about drawing.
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
      this.enableRetinaScaling = options.enableRetinaScaling;
      this.sizes = [];
    }
    on() {}
    setDimensions({ width, height }) {
      this.width = width;
      this.height = height;
      this.sizes.push({ width, height, retina: this.enableRetinaScaling });
    }
    setZoom(zoom) { this.zoom = zoom; }
    requestRenderAll() {}
    discardActiveObject() {}
    clear() { this.objects = []; }
    add(...objs) { this.objects.push(...objs); }
    getObjects() { return [...this.objects]; }
    getActiveObjects() { return []; }
    getActiveObject() { return null; }
    setActiveObject() {}
    getWidth() { return this.width; }
    getHeight() { return this.height; }
    getRetinaScaling() { return this.enableRetinaScaling ? 2 : 1; }
    toDataURL(options) {
      this.dataUrls = this.dataUrls || [];
      this.dataUrls.push(options);
      return 'data:image/jpeg;base64,x';
    }
  }
  class ActiveSelection {
    constructor(objs) { this.objs = objs; }
    getObjects() { return this.objs; }
  }
  return { Canvas, StaticCanvas: Canvas, ActiveSelection, config: { devicePixelRatio: 1 } };
});

vi.mock('../src/canvas/page.js', () => ({
  renderContext: () => ({}),
  buildDecorations: () => [],
  buildObject: async (object) => ({ comicId: object.id }),
  updateObject: () => false,
  geometryPatch: () => ({}),
}));

import { CanvasView, ZOOM_LEVELS } from '../src/canvas/view.js';
import { Editor } from '../src/core/editor.js';
import { createComic } from '../src/format/comic.js';

if (!globalThis.ResizeObserver) {
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

function makeView() {
  const editor = new Editor({ comic: createComic('Sharp', 'tall') });
  const stage = document.createElement('div');
  document.body.append(stage);
  // Give the stage a size, since jsdom lays nothing out.
  Object.defineProperty(stage, 'clientWidth', { value: 400, configurable: true });
  Object.defineProperty(stage, 'clientHeight', { value: 800, configurable: true });
  return { editor, stage, view: new CanvasView(editor, stage) };
}

describe('CanvasView on a touch screen', () => {
  beforeEach(() => {
    document.body.textContent = '';
    vi.stubGlobal('matchMedia', () => ({ matches: true }));
    vi.stubGlobal('devicePixelRatio', 3);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('draws the page at up to 2x while it is fitted', async () => {
    const { view } = makeView();
    await flush();
    expect(view.touch).toBe(true);
    expect(view.pixelRatio).toBe(2);
    expect(view.canvas.enableRetinaScaling).toBe(true);
    // The canvas is still asked for the same CSS size: only the backing grew.
    const fit = view.canvas.sizes[0];
    expect(fit.width).toBe(Math.round(view.editor.comic.page.width * view.zoom));
  });

  it('falls back to 1x when zoomed in, and back to 2x when fitted again', async () => {
    const { view } = makeView();
    await flush();
    view.setZoom(1);
    expect(view.zoomLevel).toBe(ZOOM_LEVELS[1]);
    expect(view.pixelRatio).toBe(1);
    expect(view.canvas.enableRetinaScaling).toBe(false);

    view.setZoom(0);
    expect(view.pixelRatio).toBe(2);
    expect(view.canvas.enableRetinaScaling).toBe(true);
  });

  it('makes page-strip thumbnails the same number of pixels as on the laptop', async () => {
    const { view } = makeView();
    await flush();
    // Retina is on: the page itself is drawn at 2x.
    expect(view.canvas.getRetinaScaling()).toBe(2);
    expect(view.thumbnail(120)).toBe('data:image/jpeg;base64,x');
    const options = view.canvas.dataUrls[0];
    expect(options.format).toBe('jpeg');
    // The call says what it wants: no scale left for Fabric to apply by itself.
    expect(typeof options.enableRetinaScaling).toBe('boolean');
    // Whatever retina does to the page, the strip's little picture is exactly
    // 120 pixels across, as it is on the laptop: the multiplier carries the
    // scale, so Fabric never applies it twice.
    const retina = options.enableRetinaScaling ? view.canvas.getRetinaScaling() : 1;
    expect(Math.round(view.canvas.getWidth() * options.multiplier * retina)).toBe(120);
    // Made once per page, not four times the pixels of the laptop's.
    const laptop = makeView();
    await flush();
    laptop.view.canvas.enableRetinaScaling = false;
    laptop.view.thumbnail(120);
    expect(Math.round(laptop.view.canvas.getWidth() * laptop.view.canvas.dataUrls[0].multiplier)).toBe(120);
  });
});

describe('CanvasView with a mouse', () => {
  beforeEach(() => {
    document.body.textContent = '';
    vi.stubGlobal('matchMedia', () => ({ matches: false }));
    vi.stubGlobal('devicePixelRatio', 2);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('stays at 1x, exactly as the laptop is today', async () => {
    const { view } = makeView();
    await flush();
    expect(view.touch).toBe(false);
    expect(view.pixelRatio).toBe(1);
    expect(view.canvas.enableRetinaScaling).toBe(false);
    view.setZoom(1);
    expect(view.canvas.enableRetinaScaling).toBe(false);
  });
});
