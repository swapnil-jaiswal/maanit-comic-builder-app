// @vitest-environment jsdom
/* global document, Event */
/**
 * The page strip's actions (src/canvas/pageStrip.js): when a page cannot be
 * added or deleted - the comic is at its page limit, or the change is refused -
 * the strip says so in the app's message bar as a sticky message, so the child
 * sees it and presses ✖ (review 20, src/main.js's say()).
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { PageStrip } from '../src/canvas/pageStrip.js';
import { createComic, createPage } from '../src/format/comic.js';

/** Record the app-message detail the strip sends up. */
function hear(el) {
  /** @type {any[]} */
  const seen = [];
  el.addEventListener('app-message', (e) => seen.push(e.detail));
  return { seen, last: () => seen[seen.length - 1] };
}

/** A strip on a two-page comic, with a stack that refuses every change. */
function build() {
  const comic = createComic('Test');
  comic.pages = [createPage('story', '1'), createPage('story', '1')];
  const editor = {
    comic,
    currentPageId: comic.pages[0].id,
    on: vi.fn(() => () => {}),
    setCurrentPage: vi.fn(),
    stack: { execute() { throw new Error('A comic can have at most 20 pages.'); } },
  };
  const stage = document.createElement('div');
  const view = { stage, thumbnail: () => '' };
  const el = document.createElement('div');
  document.body.append(el);
  const strip = new PageStrip(editor, view, el);
  return { editor, el, strip, heard: hear(el) };
}

/** The strip's button with this aria-label (or its text, for the page adder). */
function button(box, label) {
  const found = [...box.querySelectorAll('button')]
    .find((b) => b.getAttribute('aria-label') === label || b.textContent.trim() === label);
  if (!found) throw new Error(`no button ${label}`);
  return found;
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

describe('the page strip speaks up when a page cannot change', () => {
  it('says a page could not be added, and keeps saying it', () => {
    const { el, heard } = build();
    button(el, '➕ Page').click();
    expect(heard.last()).toEqual({ message: 'A comic can have at most 20 pages.', sticky: true });
  });

  it('says a page could not be deleted, and keeps saying it', async () => {
    const { el, heard } = build();
    button(el, 'Delete this page').click();
    // The browser closes the confirm dialog with the pressed button's value.
    const dialog = /** @type {HTMLDialogElement} */ (document.querySelector('dialog[aria-label="Delete page"]'));
    expect(dialog).not.toBeNull();
    dialog.returnValue = 'delete';
    dialog.close();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(heard.last()).toEqual({ message: 'A comic can have at most 20 pages.', sticky: true });
  });
});
