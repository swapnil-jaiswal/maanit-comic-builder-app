// @vitest-environment jsdom
/* global document -- this test runs in the jsdom environment */
/**
 * The "Page shape" row at the top of the 🔲 Layout pop-up.
 *
 * The shape of a comic used to be chosen only by the 📐 tile. It is now part of
 * the Layout pop-up, because the shape decides which layouts a page is offered.
 * The row must not change anything itself: a tap on another shape opens the
 * Change shape dialog with that shape picked, so the child still sees the
 * preview, the warnings and "📄 Copy this page as a … comic".
 *
 * The opener is stubbed through the shapes package's side-effect-free api
 * module (review fix 4); the dialog itself, and its own file, test the
 * preselected shape. Everything below the row - the layouts, the title bar -
 * must be exactly as it was.
 *
 * The review round added the rest: the pop-up opens the dialog *before* it
 * closes itself and stays put when the dialog is not ready (fix 2), leaves the
 * focus on a button that survives (fix 3), steps aside when the comic's shape
 * changes under it (fix 5), and the row a screen reader meets is the row a
 * child sees (fix 6).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Editor } from '../../src/core/editor.js';
import { registry } from '../../src/core/registry.js';
import { createComic } from '../../src/format/comic.js';
import { LAYOUTS_BY_SHAPE } from '../../src/packages/panels/layouts.js';
// Importing the package registers its "layout" tool, which is how a window
// opens the pop-up in the first place.
import '../../src/packages/panels/index.js';

const { openShapeDialog, shapeDialogAlreadyOpen, shapeDialogDidNotStart } = vi.hoisted(() => ({
  openShapeDialog: vi.fn(() => true),
  shapeDialogAlreadyOpen: vi.fn(() => false),
  shapeDialogDidNotStart: vi.fn(() => false),
}));
vi.mock('../../src/packages/shapes/api.js', () => ({
  openShapeDialog,
  shapeDialogAlreadyOpen,
  shapeDialogDidNotStart,
}));

/** The words a window that has not built the dialog yet gets (review fix 2). */
const STILL_LOADING = 'The page shape box is still loading. Try again.';

/** The words a window gets when the box is built but already on screen. */
const ALREADY_OPEN = 'Close the Change shape box first.';

/** Everything the pop-up said on the app's message line, in order. */
const said = [];
document.addEventListener('app-message', (event) => {
  const detail = /** @type {CustomEvent} */ (event).detail;
  said.push(detail && typeof detail === 'object' ? detail.message : detail);
});

/** An editor on a fresh Tall comic: the pop-up's own case. */
function makeEditor() {
  return new Editor({ comic: createComic('Shape row test') });
}

/** The pop-up the tool appends to the body. */
function popover() {
  return document.querySelector('.panels-popover');
}

/** The shape buttons, in the order the child sees them. */
function shapeTiles() {
  return [...document.querySelectorAll('.panels-shapes button[data-shape]')];
}

/** @param {string} shape */
function shapeTile(shape) {
  return document.querySelector(`.panels-shapes button[data-shape="${shape}"]`);
}

/** The 🔲 Layout tile on a laptop's rail: the button the child pressed. */
function railTile() {
  return document.querySelector('#tools button[data-tool="layout"]');
}

/** The ✅ Done button at the bottom of the pop-up. */
function doneButton() {
  return [...popover().querySelectorAll('button')].find((button) => button.textContent === '✅ Done');
}

/** Press Escape, as a keyboard child does. */
function pressEscape() {
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
}

describe('the Page shape row in the Layout pop-up', () => {
  /** @type {Editor} */
  let editor = null;
  /** @type {() => void} */
  let close = null;

  beforeEach(() => {
    while (document.body.firstChild) document.body.removeChild(document.body.firstChild);
    // The rail the pop-up came from, and the phone's ➕ Add button: one of the
    // two is where the focus must be left (review fix 3).
    document.body.innerHTML = `
      <nav id="tools"><button type="button" data-tool="layout">🔲 Layout</button></nav>
      <button type="button" id="mob-add">➕ Add</button>
    `;
    delete document.documentElement.dataset.phone;
    said.length = 0;
    openShapeDialog.mockClear();
    openShapeDialog.mockImplementation(() => true);
    shapeDialogDidNotStart.mockClear();
    shapeDialogDidNotStart.mockImplementation(() => false);
    shapeDialogAlreadyOpen.mockClear();
    shapeDialogAlreadyOpen.mockImplementation(() => false);
    editor = makeEditor();
    registry.get('layout').activate(editor);
    close = () => registry.get('layout').deactivate();
  });

  afterEach(() => {
    close();
    delete document.documentElement.dataset.phone;
    vi.restoreAllMocks();
  });

  it('shows Tall, Wide and Square, with the comic\'s own shape pressed', () => {
    const tiles = shapeTiles();
    expect(tiles).toHaveLength(3);
    expect(tiles.map((tile) => tile.textContent)).toEqual(['▯ Tall', '▭ Wide', '◻ Square']);
    // The comic is Tall, so Tall is the one that is pressed.
    expect(shapeTile('tall').getAttribute('aria-pressed')).toBe('true');
    expect(shapeTile('wide').getAttribute('aria-pressed')).toBe('false');
    expect(shapeTile('square').getAttribute('aria-pressed')).toBe('false');
    // It is a row (not a list of tools), named by the words on it.
    const row = popover().querySelector('.panels-shapes');
    const name = document.getElementById(row.getAttribute('aria-labelledby'));
    expect(name).not.toBeNull();
    expect(name.textContent).toBe('Page shape');
  });

  it('sits at the top, above the layouts, and leaves them exactly as they were', () => {
    const children = [...popover().children];
    expect(children[0].tagName).toBe('H2');
    expect(children[1].className).toContain('panels-shapes');
    expect(children[2].className).toBe('panels-choices');
    // Every layout the Tall page is offered is still there, still in order.
    const layouts = [...popover().querySelectorAll('.panels-choices .panels-choice')];
    expect(layouts.map((button) => button.textContent).length).toBe(LAYOUTS_BY_SHAPE.tall.length);
    expect(layouts.every((button) => !button.dataset.shape)).toBe(true);
    // `.panels-choice` is the list of layouts and nothing else: e2e/shapes.spec.js
    // counts them and reads their words, so the shape buttons keep their own
    // class rather than borrowing this one.
    expect(popover().querySelectorAll('.panels-choice')).toHaveLength(LAYOUTS_BY_SHAPE.tall.length);
  });

  it('opens the Change shape dialog with the tapped shape, and closes itself', () => {
    shapeTile('wide').click();
    expect(openShapeDialog).toHaveBeenCalledTimes(1);
    expect(openShapeDialog).toHaveBeenCalledWith('wide');
    // The pop-up is gone: the dialog is the one thing on screen now.
    expect(popover()).toBeNull();
  });

  it('does nothing at all when the shape it already has is tapped', () => {
    shapeTile('tall').click();
    expect(openShapeDialog).not.toHaveBeenCalled();
    expect(popover()).not.toBeNull();
    expect(shapeTile('tall').getAttribute('aria-pressed')).toBe('true');
  });

  it('keeps the pop-up, and says why, when the dialog is not built yet', () => {
    openShapeDialog.mockImplementation(() => false);
    shapeTile('wide').click();
    // Nothing opened, so the pop-up the child was using is still there, and the
    // focus is back on the shape they pressed.
    expect(popover()).not.toBeNull();
    expect(shapeTile('wide').getAttribute('aria-pressed')).toBe('false');
    expect(document.activeElement).toBe(shapeTile('wide'));
    // Plain words, on the app's message line: no error box, nothing changed.
    expect(said).toEqual([STILL_LOADING]);
  });

  it('leaves the focus on the laptop rail tile before the dialog opens', () => {
    // A modal dialog gives the focus back to whatever held it when it opened,
    // and this pop-up is removed a moment later. So the focus has to have left
    // it already, before Cancel or Esc can hand it back (review fix 3).
    let focusedWhenOpened = null;
    openShapeDialog.mockImplementation(() => {
      focusedWhenOpened = document.activeElement;
      return true;
    });
    shapeTile('wide').click();
    expect(focusedWhenOpened).toBe(railTile());
    expect(document.activeElement).toBe(railTile());
  });

  it('leaves the focus on the phone\'s ➕ Add button, where the tile lives', () => {
    document.documentElement.dataset.phone = 'portrait';
    let focusedWhenOpened = null;
    openShapeDialog.mockImplementation(() => {
      focusedWhenOpened = document.activeElement;
      return true;
    });
    shapeTile('wide').click();
    expect(focusedWhenOpened).toBe(document.getElementById('mob-add'));
    expect(document.activeElement).toBe(document.getElementById('mob-add'));
  });

  it('closes itself when the comic\'s shape changes under it', () => {
    // The layout buttons were built from LAYOUTS_BY_SHAPE for the shape the
    // page had when the pop-up opened: a page that is Wide now would be offered
    // Tall's layouts, so the pop-up steps aside (review fix 5).
    editor.comic.page.width = 1760;
    editor.comic.page.height = 990;
    editor.emit('change', 'shape');
    expect(popover()).toBeNull();
  });

  it('moves the focus out of itself before it closes on a shape change', () => {
    // The pop-up steps aside when the comic's shape changes under it (review
    // fix 5). The child's focus is on one of its buttons at that moment, and a
    // removed button leaves a browser's focus on the body: it has to leave
    // first, for the tile that is still there (review round 2, fix 1).
    expect(popover().contains(document.activeElement), 'the focus starts in the pop-up').toBe(true);
    editor.comic.page.width = 1760;
    editor.comic.page.height = 990;
    editor.emit('change', 'shape');
    expect(popover()).toBeNull();
    expect(document.activeElement).toBe(railTile());
    expect(document.activeElement).not.toBe(document.body);
  });

  it('moves the focus to the phone\'s ➕ Add before it closes on a shape change', () => {
    // The same close, on a phone: the 🔲 Layout tile lives inside the Add
    // sheet, so the button that survives is ➕ Add (review round 3, fix 2).
    document.documentElement.dataset.phone = 'portrait';
    expect(popover().contains(document.activeElement), 'the focus starts in the pop-up').toBe(true);
    editor.comic.page.width = 1760;
    editor.comic.page.height = 990;
    editor.emit('change', 'shape');
    expect(popover()).toBeNull();
    expect(document.activeElement).toBe(document.getElementById('mob-add'));
  });

  it('leaves the focus on the rail tile when Esc closes it', () => {
    // Every way out has to take the focus with it: the pop-up autofocuses its
    // own shape button, and removing a focused element drops the focus on the
    // body (review round 3, fix 1).
    expect(popover().contains(document.activeElement), 'the focus starts in the pop-up').toBe(true);
    pressEscape();
    expect(popover()).toBeNull();
    expect(document.activeElement).toBe(railTile());
  });

  it('leaves the focus on the rail tile when ✅ Done closes it', () => {
    expect(popover().contains(document.activeElement), 'the focus starts in the pop-up').toBe(true);
    doneButton().click();
    expect(popover()).toBeNull();
    expect(document.activeElement).toBe(railTile());
  });

  it('leaves the focus on the phone\'s ➕ Add when Esc closes it', () => {
    document.documentElement.dataset.phone = 'portrait';
    expect(popover().contains(document.activeElement), 'the focus starts in the pop-up').toBe(true);
    pressEscape();
    expect(popover()).toBeNull();
    expect(document.activeElement).toBe(document.getElementById('mob-add'));
  });

  it('leaves the focus on the phone\'s ➕ Add when ✅ Done closes it', () => {
    document.documentElement.dataset.phone = 'portrait';
    expect(popover().contains(document.activeElement), 'the focus starts in the pop-up').toBe(true);
    doneButton().click();
    expect(popover()).toBeNull();
    expect(document.activeElement).toBe(document.getElementById('mob-add'));
  });

  it('asks the child to close the box when the dialog is already open', () => {
    // Built and on screen: its own opener refuses a second one, so "try again"
    // would send the child round the same loop, and a reload would lose their
    // page for nothing (review round 3, fix 3).
    openShapeDialog.mockImplementation(() => false);
    shapeDialogAlreadyOpen.mockImplementation(() => true);
    shapeTile('wide').click();
    expect(said).toEqual([ALREADY_OPEN]);
    expect(popover()).not.toBeNull();
    expect(document.activeElement).toBe(shapeTile('wide'));
  });

  it('names the row with words a screen reader does not read twice', () => {
    // The group is named by its own visible words; if those words were also
    // part of the group's content, a screen reader would say "Page shape" and
    // then start the row over with them. Out of the content, still the name
    // `aria-labelledby` resolves (review round 2, fix 2).
    const row = popover().querySelector('.panels-shapes');
    const name = document.getElementById(row.getAttribute('aria-labelledby'));
    expect(name).not.toBeNull();
    expect(name.textContent).toBe('Page shape');
    expect(name.getAttribute('aria-hidden')).toBe('true');
    expect(row.getAttribute('aria-label')).toBeNull();
  });

  it('says the box did not start, not that it is still loading, once start-up is over', () => {
    // Before start-up ends, "still loading" is true and worth waiting for. After
    // it, an empty dialog slot stays empty: asking the child to try again can
    // never work, so the words say a reload is what is needed (review round 2,
    // fix 7). (The real difference - what the slot's own module reports after
    // the app's start-up - is tested in panels-along.test.js.)
    openShapeDialog.mockImplementation(() => false);
    shapeDialogDidNotStart.mockImplementation(() => true);
    shapeTile('wide').click();
    expect(said).toEqual(['The page shape box did not start. Reload the page.']);
    expect(popover()).not.toBeNull();
  });

  it('keeps the little shape boxes away from a screen reader', () => {
    // The box is decoration: "▭ Wide" is read as "Wide", not "box wide".
    const icons = [...popover().querySelectorAll('.panels-shapes button[data-shape] > span')];
    expect(icons.map((icon) => icon.textContent)).toEqual(['▯', '▭', '◻']);
    expect(icons.map((icon) => icon.getAttribute('aria-hidden'))).toEqual(['true', 'true', 'true']);
    // The button's own words are unchanged, exactly as the rail writes them.
    expect(shapeTile('wide').textContent).toBe('▭ Wide');
  });

  it('says that only the shapes which open something are dialog buttons', () => {
    // Tall is the page's shape: pressing it does nothing, so it is not offered
    // to a screen reader as a button that opens a dialog.
    expect(shapeTile('tall').getAttribute('aria-haspopup')).toBeNull();
    expect(shapeTile('wide').getAttribute('aria-haspopup')).toBe('dialog');
    expect(shapeTile('square').getAttribute('aria-haspopup')).toBe('dialog');
  });

  it('puts the focus on the page\'s own shape when it opens', () => {
    expect(document.activeElement).toBe(shapeTile('tall'));
  });
});
