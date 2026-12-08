// @vitest-environment jsdom
/* global document -- this test runs in the jsdom environment */
/**
 * The "Page shape" row at the top of the 🔲 Layout pop-up.
 *
 * The shape of a comic used to be chosen only by the 📐 tile. It is now part of
 * the Layout pop-up, because the shape decides which layouts a page is offered.
 * The row must not change anything itself: a tap on another shape closes the
 * pop-up and opens the Change shape dialog with that shape picked, so the child
 * still sees the preview, the warnings and "📄 Copy this page as a … comic".
 *
 * The shapes package is stubbed here (it owns the dialog, and its own file
 * tests the preselect); everything below the row - the layouts, the title bar -
 * must be exactly as it was.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Editor } from '../../src/core/editor.js';
import { registry } from '../../src/core/registry.js';
import { createComic } from '../../src/format/comic.js';
import { LAYOUTS_BY_SHAPE } from '../../src/packages/panels/layouts.js';
// Importing the package registers its "layout" tool, which is how a window
// opens the pop-up in the first place.
import '../../src/packages/panels/index.js';

const { openShapeDialog } = vi.hoisted(() => ({ openShapeDialog: vi.fn(() => true) }));
vi.mock('../../src/packages/shapes/index.js', () => ({ openShapeDialog }));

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

describe('the Page shape row in the Layout pop-up', () => {
  /** @type {Editor} */
  let editor = null;
  /** @type {() => void} */
  let close = null;

  beforeEach(() => {
    while (document.body.firstChild) document.body.removeChild(document.body.firstChild);
    openShapeDialog.mockClear();
    editor = makeEditor();
    registry.get('layout').activate(editor);
    close = () => registry.get('layout').deactivate();
  });

  afterEach(() => {
    close();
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
    // It is labelled for a screen reader, and it is a row (not a list of tools).
    expect(popover().querySelector('.panels-shapes').getAttribute('aria-label')).toBe('Page shape');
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

  it('follows the comic when the shape changes under it', () => {
    editor.comic.page.width = 1760;
    editor.comic.page.height = 990;
    editor.emit('change', 'shape');
    expect(shapeTile('wide').getAttribute('aria-pressed')).toBe('true');
    expect(shapeTile('tall').getAttribute('aria-pressed')).toBe('false');
  });
});
