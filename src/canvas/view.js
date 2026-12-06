/**
 * The canvas core: one live Fabric canvas for the current page (plan B5).
 *
 * It draws the page from the comic model, keeps selection in step with the
 * editor, and turns the user's drags, resizes and turns into undoable
 * commands. Other pages are shown only as small JPEG thumbnails.
 */
import * as fabric from 'fabric';
import { updateObject as updateObjectCmd } from '../core/edits.js';
import { ensureFonts } from '../core/fonts.js';
import { buildDecorations, buildObject, updateObject, geometryPatch, renderContext } from './page.js';

export class CanvasView {
  /**
   * @param {import('../core/editor.js').Editor} editor
   * @param {HTMLElement} stage element that holds the canvas
   */
  constructor(editor, stage) {
    this.editor = editor;
    this.stage = stage;
    const el = document.createElement('canvas');
    stage.textContent = '';
    stage.append(el);
    this.canvas = new fabric.Canvas(el, {
      preserveObjectStacking: true,
      selection: true,
      uniformScaling: false,
      enableRetinaScaling: false, // keeps memory low on the old laptop
    });
    /** @type {Map<string, fabric.FabricObject>} */
    this.byId = new Map();
    this.renderToken = 0;
    this.syncingSelection = false;
    this.zoom = 1;

    this.fit();
    this.resizeObserver = new ResizeObserver(() => this.fit());
    this.resizeObserver.observe(stage);

    this.canvas.on('selection:created', () => this.pushSelection());
    this.canvas.on('selection:updated', () => this.pushSelection());
    this.canvas.on('selection:cleared', () => this.pushSelection());
    this.canvas.on('object:modified', (e) => this.onModified(e.target));

    editor.on('comic', () => this.renderPage());
    editor.on('page', () => this.renderPage());
    editor.on('selection', (ids) => this.pullSelection(ids));
    editor.on('change', (change) => this.onChange(change));
    editor.view = this;
    this.renderPage();
  }

  /** Scale the page to fill the stage height (and width if narrower). */
  fit() {
    const { width, height } = this.editor.comic.page;
    const pad = 24;
    const availW = Math.max(100, this.stage.clientWidth - pad);
    const availH = Math.max(100, this.stage.clientHeight - pad);
    this.zoom = Math.min(availW / width, availH / height);
    this.canvas.setDimensions({ width: Math.round(width * this.zoom), height: Math.round(height * this.zoom) });
    this.canvas.setZoom(this.zoom);
    this.canvas.requestRenderAll();
  }

  /** @param {{ x: number, y: number }} p */
  pageToScreen(p) {
    const r = this.canvas.upperCanvasEl.getBoundingClientRect();
    return { x: r.left + p.x * this.zoom, y: r.top + p.y * this.zoom };
  }

  /** @param {{ x: number, y: number }} p */
  screenToPage(p) {
    const r = this.canvas.upperCanvasEl.getBoundingClientRect();
    return { x: (p.x - r.left) / this.zoom, y: (p.y - r.top) / this.zoom };
  }

  requestRender() {
    this.canvas.requestRenderAll();
  }

  /** Redraw the whole current page from the model. */
  async renderPage() {
    const token = ++this.renderToken;
    const { comic } = this.editor;
    const page = this.editor.currentPage;
    const ctx = renderContext(comic, this.editor.assets);
    await ensureFonts(page.objects.filter((o) => o.font).map((o) => o.font));
    const built = [];
    for (const object of page.objects) built.push(await buildObject(object, ctx));
    if (token !== this.renderToken) return; // a newer render started
    // Redrawing must not count as the child clearing the selection.
    this.syncingSelection = true;
    try {
      this.canvas.discardActiveObject();
      this.canvas.clear();
      this.byId.clear();
      this.canvas.add(...buildDecorations(comic, page, ctx));
      for (const fo of built) {
        this.byId.set(fo.comicId, fo);
        this.canvas.add(fo);
      }
    } finally {
      this.syncingSelection = false;
    }
    this.pullSelection(this.editor.selection);
    this.canvas.requestRenderAll();
    this.stage.dispatchEvent(new CustomEvent('page-rendered', { detail: { pageId: page.id } }));
  }

  /** @param {import('../core/commands.js').Change} change */
  async onChange(change) {
    const cmd = change.command;
    const pageId = this.editor.currentPageId;
    if (change.type === 'clear') return;
    if (cmd && cmd.pageId && cmd.pageId !== pageId) {
      this.stage.dispatchEvent(new CustomEvent('page-changed', { detail: { pageId: cmd.pageId } }));
      return;
    }
    // Fast path: one existing object changed. Update it in place, or rebuild
    // just that object and swap it in.
    if (cmd && cmd.objectId && cmd.kind === 'updateObject') {
      const object = this.editor.currentPage.objects.find((o) => o.id === cmd.objectId);
      const fo = this.byId.get(cmd.objectId);
      if (object && fo) {
        const ctx = renderContext(this.editor.comic, this.editor.assets);
        if (!updateObject(fo, object, ctx)) await this.swapObject(fo, object, ctx);
        this.canvas.requestRenderAll();
        this.stage.dispatchEvent(new CustomEvent('page-rendered', { detail: { pageId } }));
        return;
      }
    }
    await this.renderPage();
  }

  /** Rebuild one object and put it where the old one was. */
  async swapObject(fo, object, ctx) {
    const token = this.renderToken;
    await ensureFonts(object.font ? [object.font] : []);
    const fresh = await buildObject(object, ctx);
    if (token !== this.renderToken || this.byId.get(object.id) !== fo) return; // page redrawn meanwhile
    const wasSelected = this.canvas.getActiveObjects().includes(fo);
    const index = this.canvas.getObjects().indexOf(fo);
    this.syncingSelection = true;
    try {
      if (wasSelected) this.canvas.discardActiveObject();
      this.canvas.remove(fo);
      this.canvas.insertAt(index, fresh);
      this.byId.set(object.id, fresh);
      if (wasSelected) this.canvas.setActiveObject(fresh);
    } finally {
      this.syncingSelection = false;
    }
  }

  onModified(target) {
    if (!target) return;
    const page = this.editor.currentPage;
    // For a multi-selection, Fabric reports positions relative to the group;
    // dropping the group puts every object back in page coordinates.
    const targets = target instanceof fabric.ActiveSelection ? target.getObjects() : [target];
    const ids = targets.map((t) => t.comicId).filter(Boolean);
    if (target instanceof fabric.ActiveSelection) this.canvas.discardActiveObject();
    const { stack } = this.editor;
    stack.sealLast();
    stack.transaction('move', () => {
      for (const fo of targets) {
        const object = page.objects.find((o) => o.id === fo.comicId);
        if (object) stack.execute(updateObjectCmd(this.editor.comic, page.id, object.id, geometryPatch(fo, object), 'move'));
      }
    });
    stack.sealLast();
    this.editor.select(ids);
  }

  pushSelection() {
    if (this.syncingSelection) return;
    const ids = this.canvas.getActiveObjects().map((o) => o.comicId).filter(Boolean);
    this.syncingSelection = true;
    try {
      this.editor.select(ids);
    } finally {
      this.syncingSelection = false;
    }
  }

  /** @param {string[]} ids */
  pullSelection(ids) {
    if (this.syncingSelection) return;
    this.syncingSelection = true;
    try {
      const objs = ids.map((id) => this.byId.get(id)).filter(Boolean);
      const current = this.canvas.getActiveObjects();
      if (objs.length === current.length && objs.every((o) => current.includes(o))) return;
      this.canvas.discardActiveObject();
      if (objs.length === 1) this.canvas.setActiveObject(objs[0]);
      else if (objs.length > 1) this.canvas.setActiveObject(new fabric.ActiveSelection(objs, { canvas: this.canvas }));
      this.canvas.requestRenderAll();
    } finally {
      this.syncingSelection = false;
    }
  }

  /**
   * A small JPEG of the current page for the page strip.
   * @param {number} [width] thumbnail width in pixels
   */
  thumbnail(width = 120) {
    const active = this.canvas.getActiveObjects();
    this.canvas.discardActiveObject();
    const url = this.canvas.toDataURL({ format: 'jpeg', quality: 0.6, multiplier: width / this.canvas.getWidth() });
    if (active.length === 1) this.canvas.setActiveObject(active[0]);
    return url;
  }
}

/**
 * Draw any page off-screen and return a JPEG data URL. The temporary canvas
 * is freed straight away (plan B7).
 * @param {object} comic
 * @param {object} page
 * @param {{ width: number, assets?: object, quality?: number }} options
 */
export async function renderPageImage(comic, page, { width, assets = null, quality = 0.6 }) {
  const scale = width / comic.page.width;
  const el = document.createElement('canvas');
  const canvas = new fabric.StaticCanvas(el, {
    width: Math.round(comic.page.width * scale),
    height: Math.round(comic.page.height * scale),
    enableRetinaScaling: false,
    renderOnAddRemove: false,
  });
  try {
    canvas.setZoom(scale);
    const ctx = renderContext(comic, assets);
    await ensureFonts(page.objects.filter((o) => o.font).map((o) => o.font));
    canvas.add(...buildDecorations(comic, page, ctx));
    for (const object of page.objects) canvas.add(await buildObject(object, ctx));
    canvas.renderAll();
    return canvas.toDataURL({ format: 'jpeg', quality, multiplier: 1 });
  } finally {
    canvas.dispose();
  }
}
