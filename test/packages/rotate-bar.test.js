// @vitest-environment jsdom
/* global document -- this test runs in the jsdom environment */
/**
 * The object bar's Flip upside-down, Turn and Tip (format 6, findings 1 and 4).
 *
 * ↕️ Flip follows exactly the rules of ↔️ Flip: it skips a locked object, it is
 * hidden when nothing chosen can flip that way, and one press is one Undo.
 *
 * 🔄 Turn opens a small pop-up: ⬅️ ➡️ turn the sticker around the up-down
 * line, ⬆️ ⬇️ tip it forwards or back, and "Flat again" lays it flat. A press
 * moves it 15 degrees and is its own Undo; the ends are closed at ±60; Escape
 * closes the pop-up; locked stickers stay put.
 *
 * The bar is the real setup() on a real Editor with the real undo stack.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { createComic, createObject, createPage } from '../../src/format/comic.js';
import { Editor } from '../../src/core/editor.js';
import { setup } from '../../src/packages/objects/index.js';

/** @type {(() => void)[]} */
const running = [];

afterEach(() => {
  while (running.length) running.pop()();
  document.body.innerHTML = '';
});

/**
 * The objects bar on a page holding `objects`.
 * @param {object[]} objects
 */
function make(objects) {
  const comic = createComic('Test');
  const page = createPage('story', '2');
  page.objects.push(...objects);
  comic.pages.push(page);
  const editor = new Editor({ comic });
  editor.setCurrentPage(page.id);
  const stop = setup(editor);
  running.push(stop);
  return { editor, page };
}

/** A sticker on the page. */
function sticker(props = {}) {
  return createObject('sticker', { assetRef: 'blocky-basic/star', x: 100, y: 100, w: 200, h: 200, ...props });
}

/** The bar button whose words include `label`. */
function button(label) {
  return [...document.querySelectorAll('.objects-bar > .objects-button')]
    .find((el) => el.textContent.includes(label));
}

/** One button of the Turn pop-up. */
function turnButton(key, direction) {
  return document.querySelector(`#objects-turn [data-turn="${key}"][data-direction="${direction}"]`);
}

function pressTurn(key, direction) {
  turnButton(key, direction).click();
}

function press(label) {
  button(label).click();
}

function escape() {
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
}

describe('↕️ Flip', () => {
  it('turns a selected sticker upside-down, and back', () => {
    const obj = sticker();
    const { editor, page } = make([obj]);
    editor.select([obj.id]);
    press('↕️ Flip');
    expect(page.objects[0].flipY).toBe(true);
    press('↕️ Flip');
    expect(page.objects[0].flipY).toBe(false);
  });

  it('sits beside ↔️ Flip and shows only when something can flip', () => {
    const bubble = createObject('bubble', { text: 'Hi!', x: 100, y: 100, w: 300, h: 160 });
    const { editor, page } = make([bubble]);
    editor.select([bubble.id]);
    expect(button('↕️ Flip').hidden).toBe(true);
    expect(button('↔️ Flip').hidden).toBe(false);
    page.objects.push(sticker());
    editor.select([page.objects[1].id]);
    expect(button('↕️ Flip').hidden).toBe(false);
  });

  it('leaves a locked sticker alone', () => {
    const obj = sticker({ locked: true });
    const { editor, page } = make([obj]);
    editor.select([obj.id]);
    press('↕️ Flip');
    expect(page.objects[0].flipY).toBe(false);
  });

  it('is one Undo, however many objects are chosen', () => {
    const one = sticker({ x: 10 });
    const two = sticker({ x: 300 });
    const { editor, page } = make([one, two]);
    editor.select([one.id, two.id]);
    press('↕️ Flip');
    expect(page.objects.map((o) => o.flipY)).toEqual([true, true]);
    editor.stack.undo();
    expect(page.objects.map((o) => o.flipY)).toEqual([false, false]);
  });
});

describe('🔄 Turn', () => {
  it('is hidden unless a sticker is chosen, and opens its pop-up', () => {
    const bubble = createObject('bubble', { text: 'Hi!', x: 100, y: 100, w: 300, h: 160 });
    const { editor, page } = make([bubble]);
    editor.select([bubble.id]);
    expect(button('🔄 Turn').hidden).toBe(true);
    page.objects.push(sticker());
    editor.select([page.objects[1].id]);
    expect(button('🔄 Turn').hidden).toBe(false);
    expect(document.getElementById('objects-turn').hidden).toBe(true);
    press('🔄 Turn');
    expect(document.getElementById('objects-turn').hidden).toBe(false);
    expect(button('🔄 Turn').getAttribute('aria-expanded')).toBe('true');
  });

  it('turns a sticker twice and tips it once, a quarter-turn each press', () => {
    const obj = sticker();
    const { editor, page } = make([obj]);
    editor.select([obj.id]);
    press('🔄 Turn');
    pressTurn('turnY', 1);
    expect(page.objects[0].turnY).toBe(15);
    pressTurn('turnY', 1);
    expect(page.objects[0].turnY).toBe(30);
    pressTurn('tipX', -1);
    expect(page.objects[0].tipX).toBe(-15);
    expect(page.objects[0].turnY).toBe(30);
  });

  it('is one Undo per press', () => {
    const obj = sticker();
    const { editor, page } = make([obj]);
    editor.select([obj.id]);
    press('🔄 Turn');
    pressTurn('turnY', 1);
    pressTurn('turnY', 1);
    expect(page.objects[0].turnY).toBe(30);
    editor.stack.undo();
    expect(page.objects[0].turnY).toBe(15);
    editor.stack.undo();
    expect(page.objects[0].turnY).toBeUndefined();
  });

  it('stops at 60 degrees and closes the button there', () => {
    const obj = sticker({ turnY: 60 });
    const { editor, page } = make([obj]);
    editor.select([obj.id]);
    press('🔄 Turn');
    expect(turnButton('turnY', 1).disabled).toBe(true);
    expect(turnButton('turnY', -1).disabled).toBe(false);
    pressTurn('turnY', 1); // a pressed disabled button does nothing
    expect(page.objects[0].turnY).toBe(60);
    pressTurn('turnY', -1);
    expect(page.objects[0].turnY).toBe(45);
    expect(turnButton('turnY', 1).disabled).toBe(false);
  });

  it('leaves a locked sticker alone and closes Flat for it', () => {
    const obj = sticker({ locked: true });
    const { editor, page } = make([obj]);
    editor.select([obj.id]);
    press('🔄 Turn');
    expect(turnButton('turnY', 1).disabled).toBe(true);
    pressTurn('turnY', 1);
    expect(page.objects[0].turnY).toBeUndefined();
  });

  it('goes flat again in one press, one Undo, and takes the fields off', () => {
    const obj = sticker({ turnY: 45, tipX: -15 });
    const { editor, page } = make([obj]);
    editor.select([obj.id]);
    press('🔄 Turn');
    [...document.querySelectorAll('#objects-turn .objects-button')].find((b) => b.textContent === 'Flat again').click();
    expect('turnY' in page.objects[0]).toBe(false);
    expect('tipX' in page.objects[0]).toBe(false);
    editor.stack.undo();
    expect(page.objects[0].turnY).toBe(45);
    expect(page.objects[0].tipX).toBe(-15);
  });

  it('closes the pop-up on Escape and puts the focus back on 🔄 Turn', () => {
    const obj = sticker();
    const { editor } = make([obj]);
    editor.select([obj.id]);
    press('🔄 Turn');
    turnButton('turnY', 1).focus();
    escape();
    expect(document.getElementById('objects-turn').hidden).toBe(true);
    expect(document.activeElement).toBe(button('🔄 Turn'));
  });

  it('is a phone-sized pop-up: every button is 44 px tall and it wraps', () => {
    const obj = sticker();
    const { editor } = make([obj]);
    editor.select([obj.id]);
    press('🔄 Turn');
    const style = document.getElementById('objects-styles').textContent;
    expect(style).toContain('.objects-button {\n  min-height: 44px;');
    expect(style).toContain('.objects-turn .objects-button { min-width: 44px; }');
    expect(style).toContain('.objects-turn {\n  display: flex;\n  flex-wrap: wrap;');
    const buttons = document.querySelectorAll('#objects-turn .objects-button');
    expect(buttons).toHaveLength(5);
    for (const b of buttons) expect(b.type).toBe('button');
  });
});
