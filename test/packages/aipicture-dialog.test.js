// @vitest-environment jsdom
/* global document, window -- this test runs in the jsdom environment */
/**
 * The Make with ChatGPT dialog's lifetime (review fix 4).
 *
 * The dialog sizes a fade hint from a `resize` listener on the window and a
 * `scroll` listener on its body. Both belong to one opening of the dialog: a
 * child who opens it, closes it and opens it again must leave nothing behind,
 * or every opening adds one more listener that keeps a removed dialog's body
 * alive and runs on every later resize.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Editor } from '../../src/core/editor.js';
import { registry } from '../../src/core/registry.js';
import { createComic } from '../../src/format/comic.js';
import { setup } from '../../src/packages/aipicture/index.js';

/** The live `resize` listeners on the window and `scroll` ones on each body. */
const resizeListeners = new Set();
const scrollListeners = new Set();

/** The dialog's own Close button, as the child presses it. */
function closeButton() {
  const dialog = document.querySelector('dialog.aipic-dialog');
  return dialog ? [...dialog.querySelectorAll('button')].find((b) => /Close/.test(b.textContent)) : null;
}

beforeEach(() => {
  const realAdd = window.addEventListener.bind(window);
  const realRemove = window.removeEventListener.bind(window);
  vi.spyOn(window, 'addEventListener').mockImplementation((type, fn, options) => {
    if (type === 'resize') resizeListeners.add(fn);
    return realAdd(type, fn, options);
  });
  vi.spyOn(window, 'removeEventListener').mockImplementation((type, fn, options) => {
    if (type === 'resize') resizeListeners.delete(fn);
    return realRemove(type, fn, options);
  });
  const realBodyAdd = Element.prototype.addEventListener;
  vi.spyOn(Element.prototype, 'addEventListener').mockImplementation(function (type, fn, options) {
    if (type === 'scroll' && this.classList && this.classList.contains('aipic-body')) scrollListeners.add(fn);
    return realBodyAdd.call(this, type, fn, options);
  });
  const realBodyRemove = Element.prototype.removeEventListener;
  vi.spyOn(Element.prototype, 'removeEventListener').mockImplementation(function (type, fn, options) {
    if (type === 'scroll' && this.classList && this.classList.contains('aipic-body')) scrollListeners.delete(fn);
    return realBodyRemove.call(this, type, fn, options);
  });
});

afterEach(() => {
  const close = closeButton();
  if (close) close.click();
  resizeListeners.clear();
  scrollListeners.clear();
  vi.restoreAllMocks();
  while (document.body.firstChild) document.body.removeChild(document.body.firstChild);
  while (document.head.firstChild) document.head.removeChild(document.head.firstChild);
});

describe('Make with ChatGPT dialog', () => {
  it('takes its window and body listeners away when it closes', () => {
    const editor = new Editor({ comic: createComic('Listen test') });
    const cleanUp = setup(editor);
    for (let i = 0; i < 3; i += 1) {
      registry.get('ai-picture').activate(editor);
      expect(resizeListeners.size).toBe(1);
      expect(scrollListeners.size).toBe(1);
      closeButton().click();
      expect(resizeListeners.size).toBe(0);
      expect(scrollListeners.size).toBe(0);
    }
    cleanUp();
  });

  it('takes them away when the browser closes the dialog instead', () => {
    const editor = new Editor({ comic: createComic('Escape test') });
    const cleanUp = setup(editor);
    registry.get('ai-picture').activate(editor);
    expect(resizeListeners.size).toBe(1);
    // Esc, and the browser's own way of closing a <dialog>: the close event
    // (jsdom has no dialog.close(), so the event is sent as the browser sends it).
    document.querySelector('dialog.aipic-dialog').dispatchEvent(new Event('close'));
    expect(resizeListeners.size).toBe(0);
    expect(scrollListeners.size).toBe(0);
    cleanUp();
  });
});
