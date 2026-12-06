// @vitest-environment jsdom
/* global document, window -- this test runs in the jsdom environment */
/**
 * The storyboard dialog itself: it opens, remembers its draft, adds a beat and
 * makes the pages. The maths is tested in storyboard.test.js; this checks the
 * buttons are wired to it.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Editor } from '../../src/core/editor.js';
import { registry } from '../../src/core/registry.js';
import { createComic } from '../../src/format/comic.js';
import { setup } from '../../src/packages/storyboard/index.js';

/** @returns {Editor} */
function makeEditor() {
  return new Editor({ comic: createComic() });
}

/**
 * Set the package up for this editor and open it through its tool button.
 * @param {Editor} editor
 * @returns {() => void} the package's clean-up
 */
function openTool(editor) {
  const cleanUp = setup(editor);
  registry.get('storyboard').activate(editor);
  return cleanUp;
}

/** The dialog the package appends to the body. */
function dialog() {
  return document.querySelector('dialog.storyboard-dialog');
}

/** @param {Element} element @param {number} index */
function field(element, index) {
  return element.querySelectorAll('.storyboard-field')[index];
}

/** @param {HTMLTextAreaElement} box @param {string} text */
function type(box, text) {
  box.value = text;
  box.dispatchEvent(new window.Event('input'));
}

describe('storyboard dialog', () => {
  /** @type {null | (() => void)} */
  let cleanUp = null;
  /** @type {Editor} */
  let editor = null;

  beforeEach(() => {
    while (document.body.firstChild) document.body.removeChild(document.body.firstChild);
    window.localStorage.clear();
    editor = makeEditor();
    cleanUp = openTool(editor);
  });

  afterEach(() => {
    if (cleanUp) cleanUp();
    cleanUp = null;
  });

  it('builds one dialog with the four panel buttons, 3 chosen', () => {
    const box = dialog();
    expect(box).toBeTruthy();
    const toggles = [...box.querySelectorAll('.storyboard-toggle')];
    expect(toggles.map((b) => b.textContent)).toEqual(['1', '2', '3', '4']);
    expect(toggles[2].getAttribute('aria-pressed')).toBe('true');
    expect(box.querySelectorAll('.storyboard-beat')).toHaveLength(3);
    // Everything the package adds uses a "storyboard-" class name.
    for (const node of document.querySelectorAll('[class]')) {
      for (const name of node.classList) expect(name.startsWith('storyboard-')).toBe(true);
    }
  });

  it('counts the beats and remembers the draft as it is typed', () => {
    const box = dialog();
    type(field(box, 0), 'Mikey finds a map');
    expect(box.querySelector('.storyboard-summary').textContent).toBe('1 beat → 1 page');
    type(field(box, 1), 'JJ: Look, a map!');
    const saved = JSON.parse(window.localStorage.getItem(`comic-studio:storyboard:${editor.comic.id}`));
    expect(saved.panelsPerPage).toBe(3);
    // The first card holds the first beat: "what" then "who says what".
    expect(saved.beats[0].what).toBe('Mikey finds a map');
    expect(saved.beats[0].lines[0]).toEqual({ who: 'JJ', says: 'Look, a map!' });
  });

  it('remembers the panel choice', () => {
    const box = dialog();
    [...box.querySelectorAll('.storyboard-toggle')][3].click();
    expect(box.querySelectorAll('.storyboard-toggle')[3].getAttribute('aria-pressed')).toBe('true');
    expect(JSON.parse(window.localStorage.getItem(`comic-studio:storyboard:${editor.comic.id}`)).panelsPerPage).toBe(4);
  });

  it('adds, moves and removes beats', () => {
    const box = dialog();
    box.querySelector('.storyboard-add').click();
    expect(box.querySelectorAll('.storyboard-beat')).toHaveLength(4);
    const labels = [...box.querySelectorAll('.storyboard-num')].map((n) => n.textContent);
    expect(labels).toEqual(['1', '2', '3', '4']);
    // Move the last beat up one place.
    const cards = box.querySelectorAll('.storyboard-beat');
    type(field(cards[3], 0), 'Last beat');
    cards[3].querySelectorAll('.storyboard-icon-btn')[0].click();
    const moved = field(box.querySelectorAll('.storyboard-beat')[2], 0);
    expect(moved.value).toBe('Last beat');
    // And remove it.
    box.querySelectorAll('.storyboard-beat')[2].querySelectorAll('.storyboard-icon-btn')[2].click();
    expect(box.querySelectorAll('.storyboard-beat')).toHaveLength(3);
  });

  it('makes the pages from what was typed, and leaves the dialog', () => {
    const box = dialog();
    type(field(box, 0), 'Mikey finds a map');
    type(field(box, 1), 'JJ: Look, a map!');
    const before = editor.comic.pages.length;
    box.querySelector('.storyboard-primary').click();
    expect(editor.comic.pages.length).toBe(before + 1);
    const page = editor.comic.pages[1];
    // One filled beat means a one-panel page.
    expect(page.layout).toBe('1');
    expect(page.kind).toBe('story');
    expect(page.panels).toHaveLength(1);
    expect(page.objects.filter((o) => o.type === 'bubble')).toHaveLength(1);
    expect(page.objects.filter((o) => o.type === 'caption')).toHaveLength(1);
    expect(editor.currentPageId).toBe(page.id);
    // Undo takes the whole page away again.
    editor.stack.undo();
    expect(editor.comic.pages.length).toBe(before);
  });

  it('says so when there is nothing to make', () => {
    const box = dialog();
    box.querySelector('.storyboard-primary').click();
    expect(box.querySelector('.storyboard-msg').textContent).toMatch(/beat first/);
    expect(editor.comic.pages.length).toBe(1);
  });

  it('keeps the draft when it is closed and opened again', () => {
    const box = dialog();
    type(field(box, 0), 'A big splash');
    box.querySelector('.storyboard-secondary').click();
    registry.get('storyboard').activate(editor);
    expect(field(dialog(), 0).value).toBe('A big splash');
    expect(dialog().querySelector('.storyboard-summary').textContent).toBe('1 beat → 1 page');
  });
});
