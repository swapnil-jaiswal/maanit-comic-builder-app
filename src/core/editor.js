/**
 * The editor: the one object every package is given.
 *
 * It holds the comic, the undo stack, the current page, the selection and the
 * image store, and it tells packages when any of them change. Packages read
 * the comic through `editor.comic` each time (never keep their own copy),
 * because loading a saved comic replaces it.
 *
 * Events (subscribe with `editor.on(name, fn)`):
 * - "comic"      a different comic was loaded
 * - "page"       the current page changed
 * - "selection"  the selected objects changed
 * - "change"     the comic was edited, undone or redone; fn gets the stack's Change
 *
 * @typedef {object} EditorView   Set by the canvas core in M1.
 * @property {(p: { x: number, y: number }) => { x: number, y: number }} pageToScreen
 * @property {(p: { x: number, y: number }) => { x: number, y: number }} screenToPage
 * @property {() => void} requestRender
 */

import { CommandStack } from './commands.js';
import { migrateComic, validateComic } from '../format/comic.js';
import { recount } from './sizeBudget.js';

export class Editor {
  /**
   * @param {{ comic: object, stack?: CommandStack, assets?: import('./assets.js').AssetStore | null }} options
   */
  constructor({ comic, stack = new CommandStack(), assets = null }) {
    this._comic = comic;
    this.stack = stack;
    this.assets = assets;
    // The byte budget starts exact, so the first edit is measured fairly.
    recount(comic);
    /** @type {EditorView | null} */
    this.view = null;
    this._pageId = comic.pages[0].id;
    /** @type {string[]} */
    this._selection = [];
    /** @type {Map<string, Set<Function>>} */
    this.listeners = new Map();
    stack.subscribe((_s, change) => {
      this.fixPageAndSelection();
      this.emit('change', change);
    });
  }

  get comic() {
    return this._comic;
  }

  /**
   * Replace the comic (open a file or recover after a crash).
   * Clears undo history, selection and the current page.
   * @param {object} comic
   */
  loadComic(comic) {
    migrateComic(comic);
    const result = validateComic(comic);
    if (!result.ok) throw new Error(`This comic file is damaged:\n${result.errors.slice(0, 5).join('\n')}`);
    recount(comic);
    this._comic = comic;
    this._pageId = comic.pages[0].id;
    this._selection = [];
    this.stack.clear();
    if (this.assets) this.assets.releaseAll();
    this.emit('comic', comic);
    this.emit('page', this._pageId);
    this.emit('selection', []);
  }

  get currentPageId() {
    return this._pageId;
  }

  get currentPage() {
    return this._comic.pages.find((p) => p.id === this._pageId) || this._comic.pages[0];
  }

  /** @param {string} pageId */
  setCurrentPage(pageId) {
    if (!this._comic.pages.some((p) => p.id === pageId)) throw new Error(`No page ${pageId}`);
    if (pageId === this._pageId) return;
    this._pageId = pageId;
    this.select([]);
    this.emit('page', pageId);
  }

  /** @returns {string[]} ids of selected objects on the current page */
  get selection() {
    return [...this._selection];
  }

  /** @param {string[]} objectIds */
  select(objectIds) {
    const onPage = new Set(this.currentPage.objects.map((o) => o.id));
    const next = [...new Set(objectIds)].filter((id) => onPage.has(id));
    if (next.length === this._selection.length && next.every((id, i) => id === this._selection[i])) return;
    this._selection = next;
    this.emit('selection', this.selection);
  }

  requestRender() {
    if (this.view) this.view.requestRender();
  }

  /**
   * @param {'comic' | 'page' | 'selection' | 'change'} name
   * @param {Function} fn
   * @returns {() => void} call to unsubscribe
   */
  on(name, fn) {
    if (!this.listeners.has(name)) this.listeners.set(name, new Set());
    this.listeners.get(name).add(fn);
    return () => this.listeners.get(name).delete(fn);
  }

  emit(name, value) {
    const set = this.listeners.get(name);
    if (!set) return;
    for (const fn of set) {
      try {
        fn(value);
      } catch (e) {
        console.error(`A "${name}" listener failed:`, e);
      }
    }
  }

  /** After undo or redo, a page or objects may have gone; keep state valid. */
  fixPageAndSelection() {
    if (!this._comic.pages.some((p) => p.id === this._pageId)) {
      this._pageId = this._comic.pages[0].id;
      this.emit('page', this._pageId);
    }
    this.select(this._selection);
  }
}
