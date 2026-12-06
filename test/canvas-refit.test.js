// @vitest-environment jsdom
/**
 * The canvas refits when the comic's page size changes (plan C2, piece 7).
 *
 * Opening a Wide comic, Change shape, and its undo and redo all change
 * `comic.page`, but the canvas used to fit only on a window resize, so a Wide
 * page stayed drawn at the Tall size. The view now remembers the last page size
 * it fitted and fits again before drawing when that size changed.
 *
 * Fabric and the page builder are stubbed so this tests only the wiring:
 * `needsRefit` by itself, then a real Editor and command stack making a page
 * size change refit exactly once, while ordinary edits (and page switches)
 * do not.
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
    toDataURL() { return 'data:image/jpeg;base64,'; }
    dispose() {}
  }
  class ActiveSelection {
    constructor(objs) { this.objs = objs; }
    getObjects() { return this.objs; }
  }
  return { Canvas, StaticCanvas: Canvas, ActiveSelection };
});

vi.mock('../src/canvas/page.js', () => ({
  renderContext: () => ({}),
  buildDecorations: () => [],
  buildObject: async (object) => ({ comicId: object.id }),
  updateObject: () => false,
  geometryPatch: () => ({}),
}));

import { CanvasView, needsRefit } from '../src/canvas/view.js';
import { Editor } from '../src/core/editor.js';
import { createComic } from '../src/format/comic.js';

// jsdom has no ResizeObserver; the view fits itself on construction anyway.
if (!globalThis.ResizeObserver) {
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
}

/** Let the view's async redraw finish. */
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

function makeView(shape = 'tall') {
  const editor = new Editor({ comic: createComic('Refit', shape) });
  const stage = document.createElement('div');
  document.body.append(stage);
  const view = new CanvasView(editor, stage);
  return { editor, view };
}

describe('needsRefit', () => {
  it('is true for the first page and for a different size', () => {
    expect(needsRefit(null, { width: 1240, height: 1754 })).toBe(true);
    expect(needsRefit({ width: 1240, height: 1754 }, { width: 1240, height: 1754 })).toBe(false);
    expect(needsRefit({ width: 1240, height: 1754 }, { width: 1760, height: 990 })).toBe(true);
  });
});

describe('CanvasView', () => {
  beforeEach(() => {
    document.body.textContent = '';
  });

  it('fits once when a command changes comic.page, and not for ordinary changes', async () => {
    const { editor, view } = makeView('tall');
    const fit = vi.spyOn(view, 'fit');

    // An ordinary edit (a new layout on the page) must not refit.
    const page = editor.currentPage;
    const layoutBefore = page.layout;
    editor.stack.execute({
      label: 'Change layout',
      pageId: page.id,
      do() { page.layout = '1'; },
      undo() { page.layout = layoutBefore; },
    });
    await flush();
    expect(fit).not.toHaveBeenCalled();

    // Change shape: the command replaces comic.page and the canvas refits once.
    const sizeBefore = { width: editor.comic.page.width, height: editor.comic.page.height };
    editor.stack.execute({
      label: 'Change shape',
      affectsAllPages: true,
      do() { editor.comic.page = { width: 1760, height: 990 }; },
      undo() { editor.comic.page = { ...sizeBefore }; },
    });
    await vi.waitFor(() => expect(fit).toHaveBeenCalledTimes(1));
    expect(view.canvas.getWidth() / view.canvas.getHeight()).toBeCloseTo(1760 / 990, 1);

    // Undo (back to Tall) and redo (Wide again) each refit once.
    fit.mockClear();
    editor.stack.undo();
    await vi.waitFor(() => expect(fit).toHaveBeenCalledTimes(1));
    expect(view.canvas.getWidth() / view.canvas.getHeight()).toBeCloseTo(1240 / 1754, 1);

    fit.mockClear();
    editor.stack.redo();
    await vi.waitFor(() => expect(fit).toHaveBeenCalledTimes(1));
    expect(view.canvas.getWidth() / view.canvas.getHeight()).toBeCloseTo(1760 / 990, 1);
    expect(fit).toHaveBeenCalledTimes(1);
  });

  it('fits once when a Wide comic is loaded, and not when the size is unchanged', async () => {
    const { editor, view } = makeView('tall');
    const fit = vi.spyOn(view, 'fit');

    // Another page of the same comic keeps the page size: no refit.
    const second = structuredClone(editor.comic.pages[0]);
    second.id = 'page_two';
    editor.comic.pages.push(second);
    editor.setCurrentPage(second.id);
    await flush();
    expect(fit).not.toHaveBeenCalled();

    // Loading another Tall comic also keeps the size.
    editor.loadComic(createComic('Still Tall', 'tall'));
    await flush();
    expect(fit).not.toHaveBeenCalled();

    // A Wide comic replaces the Tall one: the fit happens before the redraw.
    editor.loadComic(createComic('Now Wide', 'wide'));
    await vi.waitFor(() => expect(fit).toHaveBeenCalledTimes(1));
    expect(view.canvas.getWidth() / view.canvas.getHeight()).toBeCloseTo(1760 / 990, 1);
  });
});
