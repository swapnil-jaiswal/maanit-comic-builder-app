/**
 * The page thumbnails at the bottom of the screen (plan B4).
 * Only the current page is live; others are small cached JPEGs.
 */
import { createPage } from '../format/comic.js';
import { addPage } from '../core/edits.js';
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
    this.queue = Promise.resolve();

    view.stage.addEventListener('page-rendered', (e) => this.refreshCurrent(e.detail.pageId));
    view.stage.addEventListener('page-changed', (e) => { this.thumbs.delete(e.detail.pageId); this.render(); });
    editor.on('comic', () => { this.thumbs.clear(); this.render(); });
    editor.on('page', () => this.render());
    editor.on('change', () => this.render());
    this.render();
  }

  refreshCurrent(pageId) {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      if (pageId !== this.editor.currentPageId) return;
      const url = this.view.thumbnail();
      if (!url) { this.refreshCurrent(pageId); return; } // mid-drag: try again soon
      this.thumbs.set(pageId, url);
      this.render();
    }, 300);
  }

  render() {
    const { comic, currentPageId } = this.editor;
    const ids = new Set(comic.pages.map((p) => p.id));
    for (const id of [...this.thumbs.keys()]) if (!ids.has(id)) this.thumbs.delete(id);
    this.el.textContent = '';
    comic.pages.forEach((page, i) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'page-thumb';
      b.dataset.pageId = page.id;
      b.setAttribute('aria-current', String(page.id === currentPageId));
      b.setAttribute('aria-label', `Page ${i + 1}`);
      const url = this.thumbs.get(page.id);
      if (url) {
        const img = document.createElement('img');
        img.src = url;
        img.alt = '';
        b.append(img);
      } else {
        this.makeThumb(page);
      }
      const n = document.createElement('span');
      n.textContent = String(i + 1);
      b.append(n);
      b.addEventListener('click', () => this.editor.setCurrentPage(page.id));
      this.el.append(b);
    });
    const add = document.createElement('button');
    add.type = 'button';
    add.className = 'page-add';
    add.textContent = '➕ Page';
    add.addEventListener('click', () => {
      const page = createPage('story', '1');
      const at = comic.pages.findIndex((p) => p.id === this.editor.currentPageId) + 1;
      try {
        this.editor.stack.execute(addPage(comic, page, at));
        this.editor.setCurrentPage(page.id);
      } catch (e) {
        this.el.dispatchEvent(new CustomEvent('app-message', { bubbles: true, detail: e.message }));
      }
    });
    this.el.append(add);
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
