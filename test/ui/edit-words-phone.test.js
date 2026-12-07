// @vitest-environment jsdom
/**
 * The words editor on a phone (src/ui/editWords.js).
 *
 * The editor is the one dialog a child types in longest, so it is the one the
 * keyboard is most likely to cover. Opening it on a phone must also ask the
 * field to show itself above the keys; on a laptop nothing new happens, so the
 * 1366x768 look is untouched.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { setupEditWords } from '../../src/ui/editWords.js';

/** A comic with one caption on the page. */
function fakeEditor() {
  const caption = { id: 'c1', text: 'My rocket is ready' };
  return {
    selection: ['c1'],
    currentPageId: 'p1',
    currentPage: { id: 'p1', objects: [caption] },
    comic: { pages: [{ id: 'p1', objects: [caption] }] },
    on() {},
    stack: { sealLast() {}, execute() {} },
  };
}

/** The words dialog as index.html has it. */
function makeMarkup() {
  const button = document.createElement('button');
  button.id = 'edit-words';
  const dialog = document.createElement('dialog');
  dialog.innerHTML = '<form method="dialog"><label>Words</label><textarea></textarea>'
    + '<div class="dialog-buttons"><button value="cancel">Cancel</button>'
    + '<button value="save">Save</button></div></form>';
  // jsdom has no top layer; the two calls are all setupEditWords needs.
  dialog.showModal = function showModal() { this.setAttribute('open', ''); };
  dialog.close = function close() { this.removeAttribute('open'); };
  document.body.append(button, dialog);
  return { button, dialog };
}

describe('setupEditWords on a phone', () => {
  /** @type {ReturnType<typeof makeMarkup>} */
  let markup;

  beforeEach(() => {
    markup = makeMarkup();
  });

  afterEach(() => {
    markup.button.remove();
    markup.dialog.remove();
    delete window.matchMedia;
  });

  it('brings the field into view when the keyboard may cover it', () => {
    const query = vi.fn((q) => ({ matches: q.includes('max-width') }));
    // This jsdom build has no matchMedia of its own, so one is lent to it.
    Object.defineProperty(window, 'matchMedia', { configurable: true, value: query });
    const scroll = vi.fn();
    markup.dialog.querySelector('textarea').scrollIntoView = scroll;

    const words = setupEditWords(fakeEditor(), markup.button, markup.dialog);
    words.open();

    expect(markup.dialog.hasAttribute('open')).toBe(true);
    expect(scroll).toHaveBeenCalledWith({ block: 'nearest', inline: 'nearest' });
    expect(query).toHaveBeenCalledWith('(max-width: 700px), (max-height: 500px)');
  });

  it('leaves a laptop alone: the field is filled and focused, nothing scrolls', () => {
    // jsdom answers every media query with "no", which is the laptop case.
    const scroll = vi.fn();
    markup.dialog.querySelector('textarea').scrollIntoView = scroll;

    const words = setupEditWords(fakeEditor(), markup.button, markup.dialog);
    words.open();

    expect(markup.dialog.querySelector('textarea').value).toBe('My rocket is ready');
    expect(markup.dialog.hasAttribute('open')).toBe(true);
    expect(scroll).not.toHaveBeenCalled();
  });
});
