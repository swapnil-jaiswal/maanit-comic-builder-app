// @vitest-environment jsdom
/* global document -- this test runs in the jsdom environment */
/**
 * The object bar (src/packages/objects/index.js) against panel colours
 * (findings 3 and 6).
 *
 * A panel colour is a locked drawing at the back of the page. Backward must
 * never move a child's object under it, where it would disappear; and a press
 * that fails is said in plain words and stays on screen until it is read.
 *
 * The bar is built with the real setup() on a real Editor with the real undo
 * stack, so the buttons press the same code the child presses.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { createComic, createObject, createPage } from '../../src/format/comic.js';
import { Editor } from '../../src/core/editor.js';
import { setup } from '../../src/packages/objects/index.js';
import { panelBox, panelColourStrokes } from '../../src/packages/panels/colour.js';

/** @type {(() => void)[]} */
const running = [];

afterEach(() => {
  while (running.length) running.pop()();
  document.body.innerHTML = '';
});

const PANEL = { id: 'panel_1', x: 40, y: 40, w: 600, h: 700 };

/** A panel colour as applyPanelColour stores one. */
function colour() {
  return createObject('drawing', {
    ...panelBox(PANEL),
    locked: true,
    panelId: PANEL.id,
    strokes: panelColourStrokes('#e53935'),
  });
}

/**
 * The objects bar on a page holding `objects`, and the plain-words messages
 * it sends.
 * @param {object[]} objects
 */
function make(objects) {
  const comic = createComic('Test');
  const page = createPage('story', '2');
  page.panels = [{ ...PANEL }];
  page.objects.push(...objects);
  comic.pages.push(page);
  const editor = new Editor({ comic });
  editor.setCurrentPage(page.id);
  const messages = [];
  const listen = (e) => messages.push(e.detail);
  document.addEventListener('app-message', listen);
  const stop = setup(editor);
  running.push(() => {
    stop();
    document.removeEventListener('app-message', listen);
  });
  return { editor, page, messages };
}

/** Press a bar button by its visible label, e.g. "Backward". */
function press(label) {
  const button = [...document.querySelectorAll('.objects-button')]
    .find((el) => el.textContent.includes(label));
  if (!button) throw new Error(`no bar button "${label}"`);
  button.click();
}

describe('Backward and the panel colours', () => {
  it('never moves an object under a panel colour, where it would vanish', () => {
    const fill = colour();
    const bubble = createObject('bubble', {
      x: 120, y: 120, w: 300, h: 160, text: 'Hi!', panelId: PANEL.id,
    });
    const { editor, page } = make([fill, bubble]);
    editor.select([bubble.id]);
    press('Backward');
    press('Backward');
    // The colour keeps the back of the page: the bubble is still drawn over it.
    expect(page.objects.map((object) => object.id)).toEqual([fill.id, bubble.id]);
  });

  it('still sends an object back while it stays above every colour', () => {
    const fill = colour();
    const below = createObject('bubble', { x: 120, y: 120, w: 300, h: 160, text: 'Under' });
    const top = createObject('bubble', { x: 140, y: 140, w: 300, h: 160, text: 'Over' });
    const { editor, page } = make([fill, below, top]);
    editor.select([top.id]);
    press('Backward');
    expect(page.objects.map((object) => object.id)).toEqual([fill.id, top.id, below.id]);
  });
});

describe('a press that fails', () => {
  it('says so in plain words and keeps the message on screen', () => {
    const bubble = createObject('bubble', { x: 100, y: 100, w: 300, h: 160, text: 'Hi!' });
    const { editor, messages } = make([bubble]);
    editor.select([bubble.id]);
    // The stack refusing a change is what a full comic or a broken command looks like.
    editor.stack.transaction = () => {
      throw new Error('the stack refused');
    };
    press('Delete');
    expect(messages).toEqual([{ message: 'That did not work. Try again?', sticky: true }]);
  });
});
