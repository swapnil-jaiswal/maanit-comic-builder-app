/**
 * The canvas core: one live Fabric canvas for the current page (plan B5).
 *
 * It draws the page from the comic model, keeps selection in step with the
 * editor, and turns the user's drags, resizes and turns into undoable
 * commands. Other pages are shown only as small JPEG thumbnails.
 */
import * as fabric from 'fabric';
import { config } from 'fabric';
import { updateObject as updateObjectCmd } from '../core/edits.js';
import { ensureFonts } from '../core/fonts.js';
import { buildDecorations, buildObject, updateObject, geometryPatch, renderContext } from './page.js';
import { StageGestures, backingPixelRatio, isTouchScreen } from './gestures.js';
import { continuedPanelIds, markPlace } from '../packages/aipicture/continuity/mark.js';

/** Zoom steps, as multiples of "fit the page on screen". */
export const ZOOM_LEVELS = Object.freeze([1, 1.5, 2, 2.5]);

/**
 * Must the canvas be fitted again? Yes the first time a page is drawn, and
 * whenever the page size changed: opening a Wide comic, Change shape, and its
 * undo and redo all replace `comic.page` without resizing the window (plan C2).
 * @param {{ width: number, height: number } | null} prev size last fitted
 * @param {{ width: number, height: number } | null | undefined} page comic.page
 * @returns {boolean}
 */
export function needsRefit(prev, page) {
  if (!prev || !page) return true;
  return prev.width !== page.width || prev.height !== page.height;
}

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
    /** @type {Map<string, number>} newest rebuild number per object */
    this.revisions = new Map();
    this.renderToken = 0;
    this.syncingSelection = false;
    this.zoom = 1;
    /** How much bigger than "fit the screen" the page is drawn. */
    this.zoomLevel = 1;
    this.zoomIndex = 0;
    /** @type {{ width: number, height: number } | null} page size last fitted */
    this.pageSize = null;
    /** Is this a phone or tablet? A mouse laptop keeps everything as it was. */
    this.touch = isTouchScreen();
    /** The sharpness the page is drawn at; 1 on a mouse. */
    this.pixelRatio = 1;

    this.fit();
    this.resizeObserver = new ResizeObserver(() => this.fit());
    this.resizeObserver.observe(stage);

    this.canvas.on('selection:created', () => this.pushSelection());
    this.canvas.on('selection:updated', () => this.pushSelection());
    this.canvas.on('selection:cleared', () => this.pushSelection());
    this.canvas.on('object:modified', (e) => this.onModified(e.target));

    editor.on('comic', () => {
      this.refitIfPageChanged();
      this.renderPage();
    });
    editor.on('page', () => {
      this.refitIfPageChanged();
      this.renderPage();
    });
    editor.on('selection', (ids) => this.pullSelection(ids));
    editor.on('change', (change) => this.onChange(change));
    editor.view = this;
    // One finger edits and draws as before; two fingers pinch and pan, and a
    // second finger throws away a half-finished drag (canvas/gestures.js).
    this.gestures = new StageGestures(this, { levels: ZOOM_LEVELS });
    this.renderPage();
  }

  /** Scale the page to fill the stage height (and width if narrower). */
  fit() {
    const { width, height } = this.editor.comic.page;
    const pad = 24;
    const availW = Math.max(100, this.stage.clientWidth - pad);
    const availH = Math.max(100, this.stage.clientHeight - pad);
    this.zoom = Math.min(availW / width, availH / height) * this.zoomLevel;
    const cssWidth = Math.round(width * this.zoom);
    const cssHeight = Math.round(height * this.zoom);
    this.usePixelRatio(cssWidth, cssHeight);
    this.canvas.setDimensions({ width: cssWidth, height: cssHeight });
    this.canvas.setZoom(this.zoom);
    this.canvas.requestRenderAll();
    this.pageSize = { width, height };
  }

  /**
   * How sharp to draw the page: 1x on a mouse, and on a touch screen up to 2x
   * but never more than 3 megapixels, and only while the page is fitted
   * (plan: Retina is capped, and a zoomed page falls back to 1x). The laptop
   * is left exactly as it was.
   * @param {number} cssWidth @param {number} cssHeight
   */
  usePixelRatio(cssWidth, cssHeight) {
    if (!this.touch) return;
    const ratio = backingPixelRatio({
      touch: true,
      devicePixelRatio: (typeof window !== 'undefined' && window.devicePixelRatio) || 1,
      zoomLevel: this.zoomLevel,
      width: cssWidth,
      height: cssHeight,
    });
    this.pixelRatio = ratio;
    this.canvas.enableRetinaScaling = ratio > 1;
    // Fabric reads this when it sizes a canvas; only ours is retina-scaled.
    config.devicePixelRatio = ratio;
  }

  /**
   * Fit again when the comic's page size changed since the last fit, so a Wide
   * page is drawn Wide without the child resizing the window. Running it
   * straight away keeps the fit before the redraw, and twice for the same size
   * (a comic load sends "comic" then "page") fits only once.
   * @returns {boolean} true if it refitted
   */
  refitIfPageChanged() {
    // A view made without a comic yet (a bare CanvasView.prototype stub in a
    // test, or the first onChange) has nothing to fit to.
    const page = this.editor.comic ? this.editor.comic.page : null;
    if (!page || !needsRefit(this.pageSize, page)) return false;
    this.fit();
    return true;
  }

  /**
   * Zoom in or out in steps; 1 fits the page on screen. The biggest step is
   * kept small enough for the old laptop's memory.
   * @param {number} direction 1 for in, -1 for out, 0 to fit
   */
  zoomStep(direction) {
    return this.setZoom(direction === 0 ? 0 : this.zoomIndex + direction);
  }

  /**
   * Go to one zoom step and keep one spot of the page under one spot on the
   * screen. The zoom buttons hold the middle of the screen still; a pinch hands
   * in the spot its fingers grabbed, so it lands there after the snap.
   * @param {number} index into ZOOM_LEVELS
   * @param {{ page: {x: number, y: number}, screen: {x: number, y: number} }} [anchor]
   * @returns {number} the new zoom level
   */
  setZoom(index, anchor) {
    const next = Math.max(0, Math.min(ZOOM_LEVELS.length - 1, Math.round(index) || 0));
    if (!anchor) {
      // Keep the part of the page in the middle of the screen in the middle.
      const r = this.stage.getBoundingClientRect();
      const screen = { x: r.left + this.stage.clientWidth / 2, y: r.top + this.stage.clientHeight / 2 };
      anchor = { page: this.screenToPage(screen), screen };
    }
    this.zoomIndex = next;
    this.zoomLevel = ZOOM_LEVELS[next];
    this.fit();
    const after = this.pageToScreen(anchor.page);
    this.stage.scrollLeft += after.x - anchor.screen.x;
    this.stage.scrollTop += after.y - anchor.screen.y;
    this.stage.dispatchEvent(new CustomEvent('zoom-changed', { detail: { level: this.zoomLevel } }));
    return this.zoomLevel;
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
    // Wait for a drag to finish so the redraw does not pull the object away
    // from under the child's mouse.
    while (this.isTransforming()) {
      await new Promise((resolve) => setTimeout(resolve, 50));
      if (token !== this.renderToken) return;
    }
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
      this.revisions.clear();
      this.canvas.add(...buildDecorations(comic, page, ctx));
      for (const fo of built) {
        this.byId.set(fo.comicId, fo);
        this.canvas.add(fo);
      }
      this.canvas.add(...this.buildContinueMarks(comic, page)); // on top, screen only
    } finally {
      this.syncingSelection = false;
    }
    this.pullSelection(this.editor.selection);
    this.canvas.requestRenderAll();
    this.stage.dispatchEvent(new CustomEvent('page-rendered', { detail: { pageId: page.id } }));
  }

  /**
   * The 🔗 marks for panels whose background was made as a continuation. Live
   * stage only: not selectable, not clickable, left out of any export, and not
   * in byId. The page-strip thumbnails and export/pages.js never call this.
   */
  buildContinueMarks(comic, page) {
    const out = [];
    try {
      const ids = continuedPanelIds(comic, page);
      if (!ids.size) return out;
      for (const panel of page.panels || []) {
        if (!ids.has(panel.id)) continue;
        const place = markPlace(panel);
        out.push(new fabric.FabricText(place.text, {
          left: place.x,
          top: place.y,
          fontSize: place.size,
          selectable: false,
          evented: false,
          hasControls: false,
          hasBorders: false,
          excludeFromExport: true,
          isContinueMark: true,
        }));
      }
    } catch (e) {
      console.warn('Could not draw the 🔗 marks:', e);
    }
    return out;
  }

  /** @param {import('../core/commands.js').Change} change */
  async onChange(change) {
    const cmd = change.command;
    const pageId = this.editor.currentPageId;
    if (change.type === 'clear') return;
    // Change shape (and its undo and redo) replaces comic.page; the canvas must
    // take the new size before the page is drawn.
    this.refitIfPageChanged();
    // A change on another page still moves the view to that page; only the
    // redraw is skipped when the command says the page picture is unchanged.
    if (cmd && cmd.pageId && cmd.pageId !== pageId) {
      this.stage.dispatchEvent(new CustomEvent('page-changed', { detail: { pageId: cmd.pageId } }));
      return;
    }
    if (cmd && cmd.noRedraw === true) return;
    // Fast path: one existing object changed. Update it in place, or rebuild
    // just that object and swap it in.
    if (cmd && cmd.objectId && cmd.kind === 'updateObject') {
      const object = this.editor.currentPage.objects.find((o) => o.id === cmd.objectId);
      const fo = this.byId.get(cmd.objectId);
      if (object && fo) {
        const ctx = renderContext(this.editor.comic, this.editor.assets);
        this.revisions.set(object.id, (this.revisions.get(object.id) || 0) + 1); // older rebuilds are now stale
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
    // Each rebuild gets a number; only the newest one for an object is shown,
    // even if an older one (waiting on a picture) finishes later.
    const revision = (this.revisions.get(object.id) || 0) + 1;
    this.revisions.set(object.id, revision);
    const snapshot = structuredClone(object);
    await ensureFonts(snapshot.font ? [snapshot.font] : []);
    const fresh = await buildObject(snapshot, ctx);
    if (token !== this.renderToken || this.revisions.get(object.id) !== revision) return; // superseded
    fo = this.byId.get(object.id) || fo;
    if (!this.canvas.getObjects().includes(fo)) return;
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
    if (target instanceof fabric.ActiveSelection) {
      // Fabric reports positions relative to the group. Dropping the group
      // puts every object back in page coordinates, but doing that inside
      // Fabric's own object:modified handler re-enters it, so wait a tick.
      setTimeout(() => {
        if (this.canvas.getActiveObject() !== target) return; // already gone
        const targets = target.getObjects();
        this.syncingSelection = true;
        try {
          this.canvas.discardActiveObject();
        } finally {
          this.syncingSelection = false;
        }
        this.commitMove(targets);
      }, 0);
      return;
    }
    this.commitMove([target]);
  }

  /** Save the new place of each moved object as one undo step. */
  commitMove(targets) {
    // Belt and braces: a locked object never saves a new place.
    targets = targets.filter((t) => !t.lockMovementX);
    const page = this.editor.currentPage;
    const ids = targets.map((t) => t.comicId).filter(Boolean);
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

  /** A group that holds a locked object cannot move, turn or resize. */
  lockGroup() {
    const active = this.canvas.getActiveObject();
    if (!(active instanceof fabric.ActiveSelection)) return;
    const locked = active.getObjects().some((o) => o.lockMovementX);
    active.set({
      lockMovementX: locked, lockMovementY: locked, lockScalingX: locked, lockScalingY: locked,
      lockRotation: locked, hasControls: !locked,
    });
  }

  pushSelection() {
    this.lockGroup();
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
      this.lockGroup();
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
    // Never touch the selection here: that would break a drag in progress.
    // toDataURL leaves out the selection handles by itself.
    if (this.isTransforming()) return null;
    const canvas = this.canvas;
    // A phone draws the page at 2x (retina). The strip's pictures are made
    // once per page and shown a finger-width wide, so they stay the size they
    // are on the laptop: the retina scale is folded into the multiplier and
    // Fabric is asked to apply it, so the scale is never counted twice and the
    // JPEG is exactly `width` pixels on every screen.
    const retina = typeof canvas.getRetinaScaling === 'function' ? canvas.getRetinaScaling() || 1 : 1;
    const cssWidth = Math.max(1, canvas.getWidth());
    // The 🔗 marks are for the live stage only (excludeFromExport does not
    // keep them out of toDataURL), so hide them for the one snapshot.
    const marks = canvas.getObjects().filter((o) => o.isContinueMark && o.visible !== false);
    for (const mark of marks) mark.visible = false;
    try {
      return canvas.toDataURL({
        format: 'jpeg',
        quality: 0.6,
        multiplier: width / (cssWidth * retina),
        enableRetinaScaling: true,
      });
    } finally {
      for (const mark of marks) mark.visible = true;
    }
  }

  /** True while the child is dragging, resizing or turning something. */
  isTransforming() {
    return Boolean(this.canvas._currentTransform);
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
    await canvas.dispose();
  }
}
