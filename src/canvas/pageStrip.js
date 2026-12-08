/**
 * The page thumbnails at the bottom of the screen (plan B4).
 * Only the current page is live; others are small cached JPEGs.
 *
 * On a phone the same strip is a tray (src/ui/mobile-pages.css): the Pages
 * button in the shell sends `comic:open-pages` and the tray opens over the
 * page, with words beside every button. The laptop strip is exactly as it was:
 * the same buttons, the same labels, and nothing new on screen.
 */
import { createPage } from '../format/comic.js';
import { addPage, movePage, removePage } from '../core/edits.js';
import { duplicatePage } from '../core/pageCopy.js';
import { renderPageImage } from './view.js';
// The phone tray's look (src/ui/mobile-pages.css) arrives with every other
// mobile stylesheet from src/main.js's one eager glob, in a known order; a
// laptop gets none of it, because every rule sits inside the phone query.

/** A phone as the stylesheets mean it: a narrow screen or a short one. */
export const PHONE_QUERY = '(max-width: 700px), (max-height: 500px)';

/**
 * Is this window a phone? Never the user agent, and never a thrown error: a
 * browser or a test without matchMedia simply answers "no".
 * @returns {boolean}
 */
function looksLikePhone() {
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function'
    ? window.matchMedia(PHONE_QUERY).matches
    : false;
}

/**
 * Where the current page is in the comic (0 when it is not in it).
 * @param {object} editor
 * @returns {number}
 */
function pageIndex(editor) {
  const at = editor.comic.pages.findIndex((p) => p.id === editor.currentPageId);
  return at < 0 ? 0 : at;
}

/**
 * "2/3" for the second of three pages: what the shell's ◂ Pages 2/3 ▸ shows.
 * @param {object} editor
 * @returns {string}
 */
export function pageLabel(editor) {
  return `${pageIndex(editor) + 1}/${editor.comic.pages.length}`;
}

/**
 * Go one page on. Stops at the last page (no wrap: a child pressing ▸ at the
 * end should stay put, not jump back to page one).
 * @param {object} editor
 * @returns {boolean} true when the page changed
 */
export function nextPage(editor) {
  const pages = editor.comic.pages;
  const at = pageIndex(editor);
  if (at >= pages.length - 1) return false;
  editor.setCurrentPage(pages[at + 1].id);
  return true;
}

/**
 * Go one page back. Stops at the first page.
 * @param {object} editor
 * @returns {boolean} true when the page changed
 */
export function prevPage(editor) {
  const pages = editor.comic.pages;
  const at = pageIndex(editor);
  if (at <= 0) return false;
  editor.setCurrentPage(pages[at - 1].id);
  return true;
}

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
    /** True when this window is a phone, so the strip is a tray. */
    this.mobile = looksLikePhone();
    /** True while the tray is open (a phone only; always false on a laptop). */
    this.open = false;
    this.el.dataset.open = 'false';
    // The phone shell reaches the strip through the editor (and through
    // nextPage/prevPage/pageLabel above), so ◂ Pages 2/3 ▸ steps the page
    // without opening the tray.
    /** @type {object} */ (this.editor).pageStrip = this;
    // The same handle on the element, so a test (or the shell) can reach the
    // strip from the page without holding the editor.
    /** @type {object} */ (this.el).pageStrip = this;
    // The strip is the page maths itself, and this is the moment it is really
    // made: say so, so a phone's bar - set up before the view and the strip -
    // learns it without waiting on the window's `load`. A first visit has no
    // `comic` event either (nothing was saved to open), and the bar's "n/m"
    // and its arrows must not stay blank for the whole visit because of it
    // (piece phone_boot4, item 2). Nothing listens for `page` yet that would
    // mind a second word: this strip's own listener is wired just below, and
    // the editor already said `page` once when it was made. A stand-in editor
    // in a test may have no events at all.
    if (typeof editor.emit === 'function') editor.emit('page', editor.currentPageId);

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

    // The phone shell's Pages button opens the tray ({ toggle: true } makes the
    // same button close it again).
    window.addEventListener('comic:open-pages', (e) => {
      const detail = /** @type {CustomEvent} */ (e).detail;
      if (detail && detail.toggle === true) this.toggleTray();
      else this.openTray();
    });
    // Only one sheet at a time: the dock (or any other sheet) takes the tray
    // away, and the tray says so when it opens, so they can do the same.
    // The name arrives as `id` from the shell and the dock, and as `name` from
    // an older piece's spelling; the join-up accepts both.
    window.addEventListener('comic:sheet-open', (e) => {
      const detail = /** @type {CustomEvent} */ (e).detail;
      const name = detail && typeof detail === 'object' ? (detail.id || detail.name) : '';
      if (this.open && name !== 'pages') this.closeTray();
    });
    document.addEventListener('keydown', (e) => {
      if (this.open && (e.key === 'Escape' || e.key === 'Esc')) this.closeTray();
    });
    // A tap on the page (anywhere but the tray) puts the tray away.
    document.addEventListener('pointerdown', (e) => {
      if (!this.open) return;
      const target = /** @type {Node | null} */ (e.target);
      if (target && this.el.contains(target)) return;
      this.closeTray();
    });
    this.watchPhone();
    this.render();
  }

  /** Follow the media query the phone stylesheet uses, so a turned tablet is right. */
  watchPhone() {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const list = window.matchMedia(PHONE_QUERY);
    const onChange = (e) => this.setPhone(e.matches);
    if (list.addEventListener) list.addEventListener('change', onChange);
    else if (list.addListener) list.addListener(onChange);
  }

  /**
   * Turn the tray on or off with the window (called by the media query, and by
   * a test). Turning it off closes it and takes the phone's words away.
   * @param {boolean} flag
   */
  setPhone(flag) {
    const next = Boolean(flag);
    if (next === this.mobile) return;
    // A tray that was open is being dropped without closeTray(): say so with
    // the same two events closeTray() sends, or the dock (and any other sheet
    // standing aside for `pages`) waits for a close that never comes and stays
    // hidden for good after a tablet is turned.
    const wasOpen = this.open;
    this.mobile = next;
    this.open = false;
    this.el.dataset.open = 'false';
    this.lastKey = '';
    if (wasOpen) this.announceClosed();
    this.render();
  }

  /** True while the tray is on screen. */
  get trayOpen() {
    return this.open;
  }

  /** Open the pages tray (phones only; a laptop has no tray). */
  openTray() {
    if (!this.mobile || this.open) return;
    this.open = true;
    this.el.dataset.open = 'true';
    // Tell the dock and the shell (and any other sheet) that this one is open,
    // under both names the pieces were written to read.
    this.el.dispatchEvent(new CustomEvent('comic:sheet-open', {
      bubbles: true,
      detail: { id: 'pages', name: 'pages', el: this.el },
    }));
  }

  /** Put the tray away. */
  closeTray() {
    if (!this.open) return;
    this.open = false;
    this.el.dataset.open = 'false';
    this.announceClosed();
  }

  /**
   * Say the tray closed, under both spellings, so every listener hears it once.
   * Used by closeTray() and by a screen that takes the tray away (setPhone).
   */
  announceClosed() {
    const detail = { id: 'pages', name: 'pages', el: this.el };
    this.el.dispatchEvent(new CustomEvent('comic:sheet-closed', { bubbles: true, detail }));
    this.el.dispatchEvent(new CustomEvent('comic:sheet-close', { bubbles: true, detail }));
  }

  /** The Pages button again: open if closed, closed if open. */
  toggleTray() {
    if (this.open) this.closeTray();
    else this.openTray();
  }

  /** One page on, for the shell's ▸ (see nextPage above). */
  nextPage() {
    return nextPage(this.editor);
  }

  /** One page back, for the shell's ◂ (see prevPage above). */
  prevPage() {
    return prevPage(this.editor);
  }

  /** "2/3", for the shell's Pages button (see pageLabel above). */
  pageLabel() {
    return pageLabel(this.editor);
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
    // Undo can happen anywhere (the top bar, a key on a keyboard), so the
    // tray's own Undo follows the stack rather than only the page list.
    const undo = this.el.querySelector('[data-page-action="undo"]');
    if (undo) /** @type {HTMLButtonElement} */ (undo).disabled = !this.editor.stack.canUndo;
  }

  /** The row above the pages on a phone: what this is, which page, and Done. */
  makeHead(at) {
    const head = document.createElement('div');
    head.className = 'pages-head';
    const title = document.createElement('span');
    title.className = 'pages-title';
    title.textContent = 'Pages';
    const count = document.createElement('span');
    count.className = 'pages-count';
    count.textContent = `Page ${at + 1} of ${this.editor.comic.pages.length}`;
    const done = document.createElement('button');
    done.type = 'button';
    done.className = 'pages-done';
    done.textContent = '✅ Done';
    done.addEventListener('click', () => this.closeTray());
    head.append(title, count, done);
    return head;
  }

  /** Make the page buttons and the page actions. */
  build() {
    const { comic, currentPageId } = this.editor;
    this.el.textContent = '';
    const at = comic.pages.findIndex((p) => p.id === currentPageId);
    // On a phone the pages wrap into a grid and the buttons get words, so a
    // child can read them; the laptop keeps one row and its short labels.
    /** @type {HTMLElement} */
    let pagesBox = this.el;
    /** @type {HTMLElement} */
    let actionsBox = this.el;
    if (this.mobile) {
      this.el.append(this.makeHead(at));
      pagesBox = document.createElement('div');
      pagesBox.className = 'pages-list';
      actionsBox = document.createElement('div');
      actionsBox.className = 'pages-actions';
      this.el.append(pagesBox);
    }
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
      b.addEventListener('click', () => {
        this.editor.setCurrentPage(page.id);
        // The child picked a page to look at, so the tray gets out of the way.
        this.closeTray();
      });
      pagesBox.append(b);
    });
    if (this.mobile) this.el.append(actionsBox);
    const action = (label, aria, onClick, disabled = false, name = '') => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'page-action';
      b.textContent = label;
      if (aria) b.setAttribute('aria-label', aria);
      if (aria) b.title = aria;
      if (name) b.dataset.pageAction = name;
      b.disabled = disabled;
      b.addEventListener('click', () => {
        try {
          onClick();
        } catch (e) {
          this.tellProblem(e);
        }
      });
      actionsBox.append(b);
      return b;
    };
    // On a phone the words on the button are the button's name (a screen
    // reader reads "Move left"); the laptop keeps its short glyphs and the
    // spoken names it always had.
    const words = this.mobile;
    action(words ? '➕ New page' : '➕ Page', null, () => {
      const page = createPage('story', '1');
      this.editor.stack.execute(addPage(comic, page, at + 1));
      this.editor.setCurrentPage(page.id);
      // The child wants to see the new page, so the tray gets out of the way.
      this.closeTray();
    }, false, 'add').classList.add('page-add');
    action('📄 Copy page', words ? null : 'Copy this page', () => {
      const page = duplicatePage(this.editor.currentPage);
      this.editor.stack.execute(addPage(comic, page, at + 1));
      this.editor.setCurrentPage(page.id);
      this.closeTray();
    }, false, 'copy');
    action(words ? '⬅️ Move left' : '⬅️', words ? null : 'Move this page left', () => {
      this.editor.stack.execute(movePage(comic, currentPageId, at - 1));
    }, at <= 0, 'left');
    action(words ? '➡️ Move right' : '➡️', words ? null : 'Move this page right', () => {
      this.editor.stack.execute(movePage(comic, currentPageId, at + 1));
    }, at >= comic.pages.length - 1, 'right');
    action(words ? '🗑️ Delete page' : '🗑️', words ? null : 'Delete this page', () => this.confirmDelete(at), comic.pages.length <= 1, 'delete');
    if (words) {
      action('↩️ Undo', null, () => this.editor.stack.undo(), !this.editor.stack.canUndo, 'undo');
    }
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
      this.closeTray();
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