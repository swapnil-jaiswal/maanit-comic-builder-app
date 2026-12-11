// @vitest-environment jsdom
/**
 * The page-strip thumbnail never shows the 🔗 marks (continuity review, FY4).
 * The marks are on the live stage only; Fabric's toDataURL still draws them
 * (excludeFromExport does not apply to it), so thumbnail() hides them around
 * the snapshot and puts them back after.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const snapshots = [];

vi.mock('fabric', () => {
  class Canvas {
    constructor(el, options) {
      this.el = el;
      this.options = options;
      this.width = 600;
      this.height = 800;
      this.objects = [];
      this.upperCanvasEl = el;
    }
    on() {}
    setDimensions({ width, height }) { this.width = width; this.height = height; }
    setZoom() {}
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
    toDataURL() {
      // What would be drawn: every object that is not hidden.
      snapshots.push(this.objects.filter((o) => o.visible !== false).map((o) => o.text || 'object'));
      return 'data:image/jpeg;base64,';
    }
    dispose() {}
  }
  class FabricText {
    constructor(text, options) { this.text = text; Object.assign(this, options); }
  }
  class ActiveSelection {
    constructor(objs) { this.objs = objs; }
    getObjects() { return this.objs; }
  }
  return { Canvas, StaticCanvas: Canvas, FabricText, ActiveSelection };
});

vi.mock('../src/canvas/page.js', () => ({
  renderContext: () => ({}),
  buildDecorations: () => [],
  buildObject: async (object) => ({ comicId: object.id, text: 'picture' }),
  updateObject: () => false,
  geometryPatch: () => ({}),
}));

import { CanvasView } from '../src/canvas/view.js';
import { Editor } from '../src/core/editor.js';
import { createComic, createObject } from '../src/format/comic.js';

if (!globalThis.ResizeObserver) {
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
}

const HASH = '0000000000000000000000000000000000000000000000000000000000000001';
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

async function continuedView() {
  const comic = createComic('Marks', 'tall');
  comic.assets[HASH] = { hash: HASH, mime: 'image/png', width: 10, height: 10, scene: { at: '2026-12-11T10:00:00.000Z', continued: true } };
  const page = comic.pages[0];
  page.panels = [{ id: 'panel_1', x: 0, y: 0, w: 500, h: 500 }];
  page.objects.push(createObject('image', { assetHash: HASH, panelId: 'panel_1' }));
  const editor = new Editor({ comic });
  const stage = document.createElement('div');
  document.body.append(stage);
  const view = new CanvasView(editor, stage);
  await view.renderPage();
  await flush();
  return view;
}

describe('thumbnail and the 🔗 marks', () => {
  beforeEach(() => {
    document.body.textContent = '';
    snapshots.length = 0;
  });

  it('leaves the marks out of the snapshot and puts them back on the stage', async () => {
    const view = await continuedView();
    const marks = view.canvas.getObjects().filter((o) => o.text === '🔗');
    expect(marks.length).toBe(1); // the stage does show it
    expect(view.thumbnail()).toBe('data:image/jpeg;base64,');
    expect(snapshots.at(-1)).not.toContain('🔗');
    expect(snapshots.at(-1)).toContain('picture');
    expect(marks[0].visible).not.toBe(false); // visible again for the child
  });

  it('puts the marks back even when the snapshot throws', async () => {
    const view = await continuedView();
    view.canvas.toDataURL = () => { throw new Error('boom'); };
    expect(() => view.thumbnail()).toThrow('boom');
    const mark = view.canvas.getObjects().find((o) => o.text === '🔗');
    expect(mark.visible).not.toBe(false);
  });
});
