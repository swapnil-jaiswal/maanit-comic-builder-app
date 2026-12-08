// @vitest-environment jsdom
/* global window, document, Event, CustomEvent */
/**
 * The pages tray on a phone (src/canvas/pageStrip.js + src/ui/mobile-pages.css).
 *
 * A phone has no room for the strip of thumbnails along the bottom, so the
 * strip becomes a tray that opens over the page from the Pages button. The
 * laptop keeps its strip exactly as it was: no extra buttons, no extra words.
 *
 * The step buttons in the phone shell (◂ Pages 2/3 ▸) must work without
 * opening the tray, so the strip offers nextPage / prevPage / pageLabel.
 */
import 'fake-indexeddb/auto';
import { describe, it, expect, beforeEach } from 'vitest';
import { PageStrip, nextPage, prevPage, pageLabel } from '../../src/canvas/pageStrip.js';
import { Editor } from '../../src/core/editor.js';
import { createComic, createPage } from '../../src/format/comic.js';

/** Make the page look like a phone (or a laptop) to the strip. */
function phone(matches) {
  // jsdom has no matchMedia at all, so the test stands one in.
  window.matchMedia = (query) => ({
    media: query,
    matches,
    onchange: null,
    addListener() {},
    removeListener() {},
    addEventListener() {},
    removeEventListener() {},
    dispatchEvent() { return false; },
  });
}

/** A real editor on a comic of `count` pages, with a strip beside it. */
function build(count = 3, isPhone = true) {
  phone(isPhone);
  const comic = createComic('Test');
  comic.pages = Array.from({ length: count }, (_, i) => createPage('story', String(i + 1)));
  const editor = new Editor({ comic });
  editor.setCurrentPage(comic.pages[0].id);
  const stage = document.createElement('div');
  const view = { stage, thumbnail: () => '' };
  const el = document.createElement('div');
  el.id = 'pages';
  el.className = 'pages';
  document.body.append(el);
  const strip = new PageStrip(editor, view, el);
  return { comic, editor, el, strip, view };
}

/** The button in the strip for this page action. */
function action(box, name) {
  const found = box.querySelector(`[data-page-action="${name}"]`);
  if (!found) throw new Error(`no ${name} button`);
  return /** @type {HTMLElement} */ (found);
}

beforeEach(() => {
  document.body.textContent = '';
  // jsdom has no <dialog> methods; the browser's own behaviour is enough here.
  const dialogProto = document.createElement('dialog').constructor.prototype;
  if (!dialogProto.showModal) {
    /** @this {HTMLElement} */
    dialogProto.showModal = function showModal() { this.open = true; };
    /** @this {HTMLElement} */
    dialogProto.close = function close(value) {
      if (value !== undefined) this.returnValue = value;
      this.open = false;
      this.dispatchEvent(new Event('close'));
    };
  }
});

describe('the pages tray tells the shell which page is showing', () => {
  it('says 2/3 for the second of three pages', () => {
    const { comic, editor } = build(3);
    editor.setCurrentPage(comic.pages[1].id);
    expect(pageLabel(editor)).toBe('2/3');
  });

  it('steps forward and back, and stops at the ends', () => {
    const { comic, editor } = build(3);
    expect(prevPage(editor)).toBe(false);
    expect(editor.currentPageId).toBe(comic.pages[0].id);
    expect(nextPage(editor)).toBe(true);
    expect(editor.currentPageId).toBe(comic.pages[1].id);
    expect(pageLabel(editor)).toBe('2/3');
    expect(nextPage(editor)).toBe(true);
    expect(nextPage(editor)).toBe(false);
    expect(pageLabel(editor)).toBe('3/3');
    expect(prevPage(editor)).toBe(true);
    expect(pageLabel(editor)).toBe('2/3');
  });

  it('lets the shell reach the same API through the strip it owns', () => {
    const { comic, editor, strip } = build(2);
    expect(editor.pageStrip).toBe(strip);
    expect(strip.pageLabel()).toBe('1/2');
    expect(strip.nextPage()).toBe(true);
    expect(strip.pageLabel()).toBe('2/2');
    expect(editor.currentPageId).toBe(comic.pages[1].id);
  });
});

describe('on a phone the strip is a tray that opens from the Pages button', () => {
  it('opens when the shell asks for it, with a Done button', () => {
    const { el } = build(3, true);
    expect(el.dataset.open).toBe('false');
    window.dispatchEvent(new CustomEvent('comic:open-pages'));
    expect(el.dataset.open).toBe('true');
    expect(el.querySelector('.pages-done')).not.toBeNull();
    expect(el.querySelector('.pages-head')).not.toBeNull();
  });

  it('closes when Done is pressed, and on Escape', () => {
    const { el } = build(3, true);
    window.dispatchEvent(new CustomEvent('comic:open-pages'));
    /** @type {HTMLElement} */ (el.querySelector('.pages-done')).click();
    expect(el.dataset.open).toBe('false');
    window.dispatchEvent(new CustomEvent('comic:open-pages'));
    expect(el.dataset.open).toBe('true');
    document.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(el.dataset.open).toBe('false');
  });

  it('closes as soon as the child picks a page', () => {
    const { comic, editor, el } = build(3, true);
    window.dispatchEvent(new CustomEvent('comic:open-pages'));
    /** @type {HTMLElement} */ (el.querySelectorAll('.page-thumb')[2]).click();
    expect(editor.currentPageId).toBe(comic.pages[2].id);
    expect(el.dataset.open).toBe('false');
  });

  it('says how many pages there are, and keeps saying it', () => {
    const { el, strip, editor } = build(3, true);
    window.dispatchEvent(new CustomEvent('comic:open-pages'));
    expect(el.querySelector('.pages-count').textContent).toBe('Page 1 of 3');
    strip.nextPage();
    expect(el.querySelector('.pages-count').textContent).toBe('Page 2 of 3');
    editor.stack.undo();
    expect(el.querySelector('.pages-count').textContent).toBe('Page 2 of 3');
  });

  it('is the only open sheet: another one takes it away, and it says when it opens', () => {
    const { el } = build(3, true);
    const heard = [];
    window.addEventListener('comic:sheet-open', (e) => heard.push(e.detail));
    window.dispatchEvent(new CustomEvent('comic:open-pages'));
    expect(heard[heard.length - 1]).toMatchObject({ name: 'pages' });
    window.dispatchEvent(new CustomEvent('comic:sheet-open', { detail: { name: 'dock' } }));
    expect(el.dataset.open).toBe('false');
  });

  it('has a labelled button for every page change, and Undo', () => {
    const { el } = build(3, true);
    window.dispatchEvent(new CustomEvent('comic:open-pages'));
    for (const name of ['add', 'copy', 'left', 'right', 'delete', 'undo']) {
      expect(action(el, name), name).toBeTruthy();
    }
    // Every page button the phone shows has a word, not just a picture, and
    // every thumbnail says which page it is for a screen reader.
    for (const b of el.querySelectorAll('.pages-actions button')) {
      const word = (b.textContent || '').replace(/[^\p{L}]/gu, '');
      expect(word.length, b.outerHTML).toBeGreaterThan(1);
    }
    for (const b of el.querySelectorAll('.page-thumb')) {
      expect(b.getAttribute('aria-label')).toMatch(/^Page \d+$/);
    }
  });

  it('leaves the laptop strip exactly as it was', () => {
    const { el } = build(3, false);
    window.dispatchEvent(new CustomEvent('comic:open-pages'));
    expect(el.dataset.open).toBe('false');
    expect(el.querySelector('.pages-head')).toBeNull();
    expect(el.querySelector('.pages-done')).toBeNull();
    expect(el.querySelector('.pages-count')).toBeNull();
    // The same five buttons, in the same order, with the same labels.
    const labels = [...el.querySelectorAll('button')].map((b) => b.textContent.trim());
    expect(labels).toEqual(['1', '2', '3', '➕ Page', '📄 Copy page', '⬅️', '➡️', '🗑️']);
  });
});

describe('a page change on a phone keeps the child where they were', () => {
  it('adds the new page after this one and shows it', () => {
    const { comic, editor, el } = build(2, true);
    window.dispatchEvent(new CustomEvent('comic:open-pages'));
    action(el, 'add').click();
    expect(comic.pages.length).toBe(3);
    expect(comic.pages[1].id).toBe(editor.currentPageId);
    expect(el.dataset.open).toBe('false');
    editor.stack.undo();
    expect(comic.pages.length).toBe(2);
    expect(editor.comic.pages.some((p) => p.id === editor.currentPageId)).toBe(true);
  });

  it('copies this page and shows the copy', () => {
    const { comic, editor, el } = build(2, true);
    editor.setCurrentPage(comic.pages[0].id);
    window.dispatchEvent(new CustomEvent('comic:open-pages'));
    action(el, 'copy').click();
    expect(comic.pages.length).toBe(3);
    expect(comic.pages[1].id).toBe(editor.currentPageId);
    expect(comic.pages[1].id).not.toBe(comic.pages[0].id);
    editor.stack.undo();
    expect(comic.pages.length).toBe(2);
  });

  it('moves this page and stays on it', () => {
    const { comic, editor, el } = build(3, true);
    const id = comic.pages[1].id;
    editor.setCurrentPage(id);
    window.dispatchEvent(new CustomEvent('comic:open-pages'));
    action(el, 'right').click();
    expect(comic.pages[2].id).toBe(id);
    expect(editor.currentPageId).toBe(id);
    editor.stack.undo();
    expect(comic.pages[1].id).toBe(id);
    expect(editor.currentPageId).toBe(id);
  });

  it('deletes this page after a yes, shows a neighbour, and Undo brings it back', async () => {
    const { comic, editor, el } = build(3, true);
    const id = comic.pages[1].id;
    editor.setCurrentPage(id);
    window.dispatchEvent(new CustomEvent('comic:open-pages'));
    action(el, 'delete').click();
    const dialog = /** @type {HTMLDialogElement} */ (document.querySelector('dialog[aria-label="Delete page"]'));
    expect(dialog).not.toBeNull();
    dialog.returnValue = 'delete';
    dialog.close();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(comic.pages.length).toBe(2);
    expect(editor.currentPageId).not.toBe(id);
    expect(comic.pages.some((p) => p.id === editor.currentPageId)).toBe(true);
    editor.stack.undo();
    expect(comic.pages.length).toBe(3);
    expect(comic.pages[1].id).toBe(id);
  });

  it('undoes a page change from the tray, and says when there is nothing to undo', () => {
    const { comic, editor, el } = build(2, true);
    window.dispatchEvent(new CustomEvent('comic:open-pages'));
    const undo = action(el, 'undo');
    expect(/** @type {HTMLButtonElement} */ (undo).disabled).toBe(true);
    action(el, 'add').click();
    window.dispatchEvent(new CustomEvent('comic:open-pages'));
    expect(/** @type {HTMLButtonElement} */ (action(el, 'undo')).disabled).toBe(false);
    action(el, 'undo').click();
    expect(comic.pages.length).toBe(2);
    expect(editor.currentPageId).toBe(comic.pages[0].id);
  });

  it('cannot delete the only page', () => {
    const { comic, el } = build(1, true);
    window.dispatchEvent(new CustomEvent('comic:open-pages'));
    expect(/** @type {HTMLButtonElement} */ (action(el, 'delete')).disabled).toBe(true);
    expect(comic.pages.length).toBe(1);
  });

  it('says a page could not be added, in the app message bar', () => {
    const { comic, editor, el } = build(2, true);
    const heard = [];
    el.addEventListener('app-message', (e) => heard.push(e.detail));
    editor.stack.execute = () => { throw new Error('A comic can have at most 20 pages.'); };
    window.dispatchEvent(new CustomEvent('comic:open-pages'));
    action(el, 'add').click();
    expect(heard[heard.length - 1]).toEqual({ message: 'A comic can have at most 20 pages.', sticky: true });
    expect(comic.pages.length).toBe(2);
  });
});

describe('the phone tray follows the phone', () => {
  it('grows its buttons and loses its head when the window becomes a laptop', () => {
    const { el, strip } = build(2, true);
    window.dispatchEvent(new CustomEvent('comic:open-pages'));
    expect(el.querySelector('.pages-head')).not.toBeNull();
    // The strip listens for the same media query the CSS uses.
    phone(false);
    strip.setPhone(false);
    expect(el.querySelector('.pages-head')).toBeNull();
    expect(el.dataset.open).toBe('false');
  });

  it('says the tray closed when a turned screen takes it away', () => {
    // A tablet turned from phone width to laptop width drops the tray inside
    // setPhone(), without going through closeTray(). The dock (and any other
    // sheet) is standing aside for `pages`; if that drop says nothing, the dock
    // is still waiting for a close that never comes and stays hidden.
    const { el, strip } = build(2, true);
    window.dispatchEvent(new CustomEvent('comic:open-pages'));
    expect(el.dataset.open).toBe('true');
    const heard = [];
    window.addEventListener('comic:sheet-closed', (e) => heard.push(e.detail && e.detail.id));
    window.addEventListener('comic:sheet-close', (e) => heard.push(e.detail && e.detail.id));

    phone(false);
    strip.setPhone(false);
    expect(el.dataset.open).toBe('false');
    expect(heard, 'the same two events closeTray() sends, in the same order').toEqual(['pages', 'pages']);
  });

  it('ignores the Pages button’s spares: a second open is harmless', () => {
    const { el } = build(2, true);
    window.dispatchEvent(new CustomEvent('comic:open-pages'));
    const count = el.querySelectorAll('button').length;
    window.dispatchEvent(new CustomEvent('comic:open-pages'));
    expect(el.querySelectorAll('button').length).toBe(count);
    expect(el.dataset.open).toBe('true');
  });

  it('never throws when a browser has no matchMedia (jsdom, old browsers)', () => {
    const comic = createComic('Test');
    comic.pages = [createPage('story', '1'), createPage('story', '2')];
    const editor = new Editor({ comic });
    delete window.matchMedia;
    const stage = document.createElement('div');
    const el = document.createElement('div');
    document.body.append(el);
    const strip = new PageStrip(editor, { stage, thumbnail: () => '' }, el);
    expect(strip.mobile).toBe(false);
    expect(el.dataset.open).toBe('false');
    window.dispatchEvent(new CustomEvent('comic:open-pages'));
    expect(el.dataset.open).toBe('false');
  });
});
