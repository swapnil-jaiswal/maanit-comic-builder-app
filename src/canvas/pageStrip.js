/**
 * The page thumbnails at the bottom of the screen (plan B4).
 * Only the current page is live; others are small cached JPEGs.
 */
import { createPage } from '../format/comic.js';
import { addPage, movePage, removePage } from '../core/edits.js';
import { duplicatePage } from '../core/pageCopy.js';
import { renderPageImage } from './view.js';

export class PageStrip {
  /**
   * @param {import('../core/editor.js').Editor} editor
   * @param {import('./view.js').CanvasView} view
   * @param {HTMLElement} el
   */
  constructor(editor, view, el) {
    this.editor = editor;
    this.view = view;
    this.el = el;
    /** @type {Map<string, string>} page id to JPEG data URL */
    this.thumbs = new Map();
    this.timer = 0;
    this.lastKey = '';
    this.queue = Promise.resolve();

    view.stage.addEventListener('page-rendered', (e) => this.refreshCurrent(e.detail.pageId));
    view.stage.addEventListener('page-changed', (e) => { this.thumbs.delete(e.detail.pageId); this.render(); });
    editor.on('comic', () => { this.thumbs.clear(); this.lastKey = ''; this.render(); });
    editor.on('page', () => this.render());
    editor.on('change', (change) => {
      // A change to a character can show on every page.
      if (change && change.command && change.command.affectsAllPages && change.type !== 'clear') {
        for (const id of [...this.thumbs.keys()]) if (id !== editor.currentPageId) this.thumbs.delete(id);
      }
      this.render();
    });
    this.render();
  }

  refreshCurrent(pageId, attempt = 0) {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      if (pageId !== this.editor.currentPageId) return;
      const url = this.view.thumbnail();
      if (!url) {
        // Mid-drag: try again soon, but not for ever (the next change retries).
        if (attempt < 20) this.refreshCurrent(pageId, attempt + 1);
        return;
      }
      this.thumbs.set(pageId, url);
      this.render();
    }, 300);
  }

  render() {
    const { comic, currentPageId } = this.editor;
    const ids = new Set(comic.pages.map((p) => p.id));
    for (const id of [...this.thumbs.keys()]) if (!ids.has(id)) this.thumbs.delete(id);
    // Rebuild the buttons only when the pages or the current page change;
    // typing on a page just updates its picture (keeps typing smooth).
    const key = `${currentPageId}|${comic.pages.map((p) => p.id).join(',')}`;
    if (key !== this.lastKey) {
      this.lastKey = key;
      this.build();
    }
    for (const b of this.el.querySelectorAll('.page-thumb')) {
      const page = comic.pages.find((p) => p.id === b.dataset.pageId);
      if (!page) continue;
      const url = this.thumbs.get(page.id);
      let img = b.querySelector('img');
      if (url) {
        if (!img) {
          img = document.createElement('img');
          img.alt = '';
          b.prepend(img);
        }
        if (img.src !== url) img.src = url;
      } else {
        this.makeThumb(page);
      }
    }
  }

  /** Make the page buttons and the page actions. */
  build() {
    const { comic, currentPageId } = this.editor;
    this.el.textContent = '';
    comic.pages.forEach((page, i) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'page-thumb';
      b.dataset.pageId = page.id;
      b.setAttribute('aria-current', String(page.id === currentPageId));
      b.setAttribute('aria-label', `Page ${i + 1}`);
      const n = document.createElement('span');
      n.textContent = String(i + 1);
      b.append(n);
      b.addEventListener('click', () => this.editor.setCurrentPage(page.id));
      this.el.append(b);
    });
    const at = comic.pages.findIndex((p) => p.id === currentPageId);
    const action = (label, aria, onClick, disabled = false) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'page-action';
      b.textContent = label;
      if (aria) b.setAttribute('aria-label', aria);
      if (aria) b.title = aria;
      b.disabled = disabled;
      b.addEventListener('click', () => {
        try {
          onClick();
        } catch (e) {
          this.tellProblem(e);
        }
      });
      this.el.append(b);
      return b;
    };
    const add = action('➕ Page', null, () => {
      const page = createPage('story', '1');
      this.editor.stack.execute(addPage(comic, page, at + 1));
      this.editor.setCurrentPage(page.id);
    });
    add.classList.add('page-add');
    action('📄 Copy page', 'Copy this page', () => {
      const page = duplicatePage(this.editor.currentPage);
      this.editor.stack.execute(addPage(comic, page, at + 1));
      this.editor.setCurrentPage(page.id);
    });
    action('⬅️', 'Move this page left', () => {
      this.editor.stack.execute(movePage(comic, currentPageId, at - 1));
    }, at <= 0);
    action('➡️', 'Move this page right', () => {
      this.editor.stack.execute(movePage(comic, currentPageId, at + 1));
    }, at >= comic.pages.length - 1);
    action('🗑️', 'Delete this page', () => this.confirmDelete(at), comic.pages.length <= 1);
  }

  /** Deleting a page needs a "yes" first (plan B3). */
  async confirmDelete(at) {
    const { comic } = this.editor;
    const page = comic.pages[at];
    if (!page) return;
    const dialog = document.createElement('dialog');
    dialog.className = 'words-dialog';
    dialog.setAttribute('aria-label', 'Delete page');
    const form = document.createElement('form');
    form.method = 'dialog';
    const p = document.createElement('p');
    p.textContent = `Delete page ${at + 1}? You can get it back with ↩️ Undo.`;
    const buttons = document.createElement('div');
    buttons.className = 'dialog-buttons';
    const keep = document.createElement('button');
    keep.value = 'keep';
    keep.textContent = 'Keep it';
    const del = document.createElement('button');
    del.value = 'delete';
    del.className = 'primary';
    del.textContent = '🗑️ Delete page';
    buttons.append(keep, del);
    form.append(p, buttons);
    dialog.append(form);
    document.body.append(dialog);
    dialog.returnValue = 'keep';
    dialog.showModal();
    keep.focus();
    const answer = await new Promise((resolve) => dialog.addEventListener('close', () => resolve(dialog.returnValue), { once: true }));
    dialog.remove();
    if (answer !== 'delete' || !comic.pages.includes(page)) return;
    // Show a neighbour first, so the deleted page is not on screen.
    const next = comic.pages[at + 1] || comic.pages[at - 1];
    if (page.id === this.editor.currentPageId && next) this.editor.setCurrentPage(next.id);
    try {
      this.editor.stack.execute(removePage(comic, page.id));
    } catch (e) {
      this.tellProblem(e);
    }
  }

  /**
   * Say that a page could not be added, moved or deleted. A refused change is
   * a real failure (the page limit, a locked comic), so the line stays until
   * the child presses ✖ instead of hiding after six seconds (review 20).
   * @param {unknown} error
   */
  tellProblem(error) {
    const text = error && typeof (/** @type {Error} */ (error).message) === 'string'
      ? /** @type {Error} */ (error).message
      : '';
    const message = text || 'That page could not be changed. Please try again.';
    this.el.dispatchEvent(new CustomEvent('app-message', {
      bubbles: true,
      detail: { message, sticky: true },
    }));
  }

  /** Draw another page's thumbnail off-screen, one at a time. */
  makeThumb(page) {
    if (page.id === this.editor.currentPageId || this.thumbs.has(page.id)) return;
    this.thumbs.set(page.id, '');
    this.queue = this.queue.then(async () => {
      try {
        const url = await renderPageImage(this.editor.comic, page, { width: 120, assets: this.editor.assets });
        if (this.thumbs.get(page.id) === '') {
          this.thumbs.set(page.id, url);
          this.render();
        }
      } catch (e) {
        console.error('Thumbnail failed:', e);
      }
    });
  }
}
