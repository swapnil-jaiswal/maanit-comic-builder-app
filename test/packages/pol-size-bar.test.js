// @vitest-environment jsdom
/* global document -- this test runs in the jsdom environment */
/**
 * ➕ Bigger and ➖ Smaller on the object bar (round 2, piece "size").
 *
 * The two buttons sit beside 🔄 Turn and show only while a sticker is chosen.
 * A press grows or shrinks each chosen sticker a step about its centre, skips
 * a locked one, and is one Undo; the button that has nowhere to go is closed
 * (disabled) rather than nudging the sticker.
 *
 * The bar is the real setup() on a real Editor with the real undo stack, on a
 * two-panel page, so the panel limits are the app's own layout.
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

/** The objects bar on a two-panel page holding `objects`. */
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

function press(label) {
  button(label).click();
}

/** The size of the only object on the page. */
function box(page) {
  const { x, y, w, h } = page.objects[0];
  return { x, y, w, h };
}

describe('the two buttons', () => {
  it('sit right after 🔄 Turn, and show only while a sticker is chosen', () => {
    const bubble = createObject('bubble', { text: 'Hi!', x: 100, y: 100, w: 300, h: 160 });
    const { editor, page } = make([bubble]);
    editor.select([bubble.id]);
    expect(button('➕ Bigger').hidden).toBe(true);
    expect(button('➖ Smaller').hidden).toBe(true);

    page.objects.push(sticker());
    editor.select([page.objects[1].id]);
    expect(button('➕ Bigger').hidden).toBe(false);
    expect(button('➖ Smaller').hidden).toBe(false);

    const labels = [...document.querySelectorAll('.objects-bar > .objects-button')].map((el) => el.textContent);
    expect(labels.indexOf('➕ Bigger')).toBe(labels.indexOf('🔄 Turn') + 1);
    expect(labels.indexOf('➖ Smaller')).toBe(labels.indexOf('🔄 Turn') + 2);
  });

  it('are the bar\'s own 44 px buttons, with a label on each', () => {
    const obj = sticker();
    const { editor } = make([obj]);
    editor.select([obj.id]);
    for (const label of ['➕ Bigger', '➖ Smaller']) {
      const el = button(label);
      expect(el.className).toBe('objects-button');
      expect(el.type).toBe('button');
      expect(el.title || el.getAttribute('aria-label')).toBeTruthy();
    }
    expect(document.getElementById('objects-styles').textContent).toContain('min-height: 44px');
  });

  it('gives the Turn pop-up the dock\'s whole width, so its buttons stay in one row', () => {
    // The dock lays the bar out as a two-column grid on a phone. The two new
    // buttons make it one row taller, and the pop-up on half the width wrapped
    // into two rows of its own and pushed the bar past a 390 x 844 screen
    // (e2e-mobile/mob-sticker-turn.spec.js holds it inside).
    const obj = sticker();
    const { editor } = make([obj]);
    editor.select([obj.id]);
    expect(document.getElementById('objects-styles').textContent)
      .toContain('.dock-panel.objects-bar > .objects-turn { grid-column: 1 / -1; }');
  });

  it('are hidden again the moment a bubble is the only thing chosen', () => {
    const obj = sticker();
    const bubble = createObject('bubble', { text: 'Hi!', x: 400, y: 400, w: 300, h: 160 });
    const { editor } = make([obj, bubble]);
    editor.select([obj.id]);
    expect(button('➕ Bigger').hidden).toBe(false);
    editor.select([bubble.id]);
    expect(button('➕ Bigger').hidden).toBe(true);
    expect(button('➖ Smaller').hidden).toBe(true);
  });
});

describe('growing and shrinking', () => {
  it('grows the sticker by 1.25 a press, about its centre', () => {
    const obj = sticker();
    const { editor, page } = make([obj]);
    editor.select([obj.id]);
    press('➕ Bigger');
    expect(box(page)).toEqual({ x: 75, y: 75, w: 250, h: 250 });
    press('➕ Bigger');
    expect(box(page)).toEqual({ x: 44, y: 44, w: 313, h: 313 });
  });

  it('shrinks it by 1/1.25 a press', () => {
    const obj = sticker();
    const { editor, page } = make([obj]);
    editor.select([obj.id]);
    press('➖ Smaller');
    expect(box(page)).toEqual({ x: 120, y: 120, w: 160, h: 160 });
  });

  it('keeps a sticker that is not square in shape', () => {
    const obj = sticker({ w: 300, h: 120 });
    const { editor, page } = make([obj]);
    editor.select([obj.id]);
    press('➕ Bigger');
    expect(box(page).w).toBe(375);
    expect(box(page).h).toBe(150);
  });

  it('resizes every chosen sticker and leaves anything that is not one alone', () => {
    const one = sticker({ x: 140, y: 140 });
    const two = sticker({ x: 600, y: 140 });
    const bubble = createObject('bubble', { text: 'Hi!', x: 300, y: 400, w: 300, h: 160 });
    const { editor, page } = make([one, two, bubble]);
    editor.select([one.id, two.id, bubble.id]);
    press('➕ Bigger');
    expect(page.objects.map((o) => o.w)).toEqual([250, 250, 300]);
    expect(page.objects.map((o) => o.h)).toEqual([250, 250, 160]);
  });

  it('is one Undo per press', () => {
    const obj = sticker();
    const { editor, page } = make([obj]);
    editor.select([obj.id]);
    press('➕ Bigger');
    press('➕ Bigger');
    expect(box(page).w).toBe(313);
    editor.stack.undo();
    expect(box(page).w).toBe(250);
    editor.stack.undo();
    expect(box(page)).toEqual({ x: 100, y: 100, w: 200, h: 200 });
  });

  it('labels each press for the Undo button', () => {
    const obj = sticker();
    const { editor } = make([obj]);
    editor.select([obj.id]);
    press('➕ Bigger');
    expect(editor.stack.undoLabel).toBe('bigger');
    press('➖ Smaller');
    expect(editor.stack.undoLabel).toBe('smaller');
  });
});

describe('a sticker dragged to another panel', () => {
  /** A page whose two panels are saved, so each has an id a sticker can name. */
  function twoSavedPanels(objects) {
    const comic = createComic('Test');
    const page = createPage('story', '2');
    page.panels = [
      { id: 'pn_top', x: 40, y: 40, w: 1160, h: 822 },
      { id: 'pn_low', x: 40, y: 892, w: 1160, h: 822 },
    ];
    page.objects.push(...objects);
    comic.pages.push(page);
    const editor = new Editor({ comic });
    editor.setCurrentPage(page.id);
    const stop = setup(editor);
    running.push(stop);
    return { editor, page };
  }

  it('grows and shrinks where it now sits, not in the panel it was saved in', () => {
    // Placed into the top panel, then dragged into the bottom one: a drag
    // never rewrites panelId, so it still says pn_top.
    const obj = sticker({ x: 500, y: 1000, w: 200, h: 200, panelId: 'pn_top' });
    const { editor, page } = twoSavedPanels([obj]);
    editor.select([obj.id]);
    expect(button('➕ Bigger').disabled).toBe(false); // was stuck closed
    press('➕ Bigger');
    expect(box(page)).toEqual({ x: 475, y: 975, w: 250, h: 250 });
    press('➖ Smaller');
    // Back where it started, still over the bottom panel, not across the page.
    expect(box(page)).toEqual({ x: 500, y: 1000, w: 200, h: 200 });
    expect(box(page).y).toBeGreaterThanOrEqual(892);
  });

  it('leaves a sticker that hangs over an edge alone, scaling it in place', () => {
    const obj = sticker({ x: 500, y: 800, w: 200, h: 200, panelId: 'pn_top' });
    const { editor, page } = twoSavedPanels([obj]);
    editor.select([obj.id]);
    press('➖ Smaller');
    // Centre (600, 900) kept, and the bottom of it is still over the edge.
    expect(box(page)).toEqual({ x: 520, y: 820, w: 160, h: 160 });
    expect(box(page).y + box(page).h).toBeGreaterThan(862);
  });
});

describe('nowhere left to go', () => {
  it('leaves a locked sticker alone and closes both buttons for it', () => {
    const obj = sticker({ locked: true });
    const { editor, page } = make([obj]);
    editor.select([obj.id]);
    expect(button('➕ Bigger').disabled).toBe(true);
    expect(button('➖ Smaller').disabled).toBe(true);
    press('➕ Bigger'); // a disabled button does nothing
    expect(box(page)).toEqual({ x: 100, y: 100, w: 200, h: 200 });
  });

  it('closes Smaller at 40 page units and leaves the sticker at 40', () => {
    const obj = sticker({ x: 400, y: 400, w: 60, h: 60 });
    const { editor, page } = make([obj]);
    editor.select([obj.id]);
    press('➖ Smaller');
    expect(box(page).w).toBe(48); // 60 * 0.8
    press('➖ Smaller');
    expect(box(page).w).toBe(40); // the step gives way, the size does not
    expect(button('➖ Smaller').disabled).toBe(true);
    press('➖ Smaller');
    expect(box(page).w).toBe(40);
    expect(button('➕ Bigger').disabled).toBe(false);
  });

  it('closes Bigger when the sticker fills its panel', () => {
    // The page's own top panel: x 40, y 40, 1160 x 822.
    const obj = sticker({ x: 40, y: 40, w: 1160, h: 400 });
    const { editor, page } = make([obj]);
    editor.select([obj.id]);
    press('➕ Bigger');
    expect(box(page).w).toBe(1160);
    expect(box(page).h).toBe(400);
    expect(button('➕ Bigger').disabled).toBe(true);
  });

  it('opens no undo step for a press that would change nothing', () => {
    // A sticker that fills its panel: Bigger is closed, and a press on it
    // must not leave an empty step for Undo to walk back through.
    const obj = sticker({ x: 40, y: 40, w: 1160, h: 400 });
    const { editor, page } = make([obj]);
    editor.select([obj.id]);
    expect(button('➕ Bigger').disabled).toBe(true);
    press('➕ Bigger');
    expect(box(page)).toEqual({ x: 40, y: 40, w: 1160, h: 400 });
    expect(editor.stack.canUndo).toBe(false);
    expect(editor.stack.undoLabel).toBeNull();
  });

  it('never lets a growing sticker leave its panel', () => {
    const obj = sticker({ x: 60, y: 60, w: 200, h: 200 });
    const { editor, page } = make([obj]);
    editor.select([obj.id]);
    for (let i = 0; i < 12; i += 1) {
      if (button('➕ Bigger').disabled) break;
      press('➕ Bigger');
    }
    const grown = box(page);
    // The top panel of a two-panel story page.
    expect(grown.x).toBeGreaterThanOrEqual(40);
    expect(grown.y).toBeGreaterThanOrEqual(40);
    expect(grown.x + grown.w).toBeLessThanOrEqual(1200);
    expect(grown.y + grown.h).toBeLessThanOrEqual(862);
    expect(button('➕ Bigger').disabled).toBe(true);
    expect(grown.w).toBeGreaterThan(200);
  });
});
