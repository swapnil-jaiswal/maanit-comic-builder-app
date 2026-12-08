// @vitest-environment jsdom
/* global document -- this test runs in the jsdom environment */
/**
 * The panels package on its own (review fix 4).
 *
 * The 🔲 Layout pop-up's "Page shape" row needs the Change shape dialog, and
 * used to say so by importing the shapes package's index.js - the file that
 * registers the 📐 tile and imports its stylesheet. A package that only wants
 * to *ask* for the dialog then brings the whole tool with it. The opener lives
 * in shapes/api.js instead, a module with no tool and no CSS, which
 * shapes/index.js fills in from setup().
 *
 * The whole point is what an import does *not* do, so every test here loads the
 * modules again from scratch (vi.resetModules) and asks the fresh registry.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/** The words a window that has no dialog yet gets (review fix 2). */
const STILL_LOADING = 'The page shape box is still loading. Try again.';

/** The words it gets once start-up is over and no dialog ever came. */
const DID_NOT_START = 'The page shape box did not start. Reload the page.';

/** The words it gets when the box is built but already on screen. */
const ALREADY_OPEN = 'Close the Change shape box first.';

/** Every module again from scratch, as a window that has just loaded them. */
async function freshWindow() {
  vi.resetModules();
  const { registry } = await import('../../src/core/registry.js');
  return registry;
}

/** What the page said on the app's message line, in order. */
function listen() {
  const said = [];
  document.addEventListener('app-message', (event) => {
    const detail = /** @type {CustomEvent} */ (event).detail;
    said.push(detail && typeof detail === 'object' ? detail.message : detail);
  });
  return said;
}

describe('the panels package on its own', () => {
  beforeEach(() => {
    while (document.body.firstChild) document.body.removeChild(document.body.firstChild);
    delete document.documentElement.dataset.phone;
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('does not put the 📐 tile on the rail just by being imported', async () => {
    const registry = await freshWindow();
    expect(registry.get('change-shape')).toBeNull();
    await import('../../src/packages/panels/index.js');
    // The package registered its own tool...
    expect(registry.get('layout')).not.toBeNull();
    // ...and nothing else: no 📐 tile, and no shapes.css with it.
    expect(registry.get('change-shape')).toBeNull();
  });

  it('keeps the pop-up and says so when no dialog was ever set up', async () => {
    const registry = await freshWindow();
    const { Editor } = await import('../../src/core/editor.js');
    const { createComic } = await import('../../src/format/comic.js');
    await import('../../src/packages/panels/index.js');
    const said = listen();
    const editor = new Editor({ comic: createComic('Alone') });
    registry.get('layout').activate(editor);

    const tile = document.querySelector('.panels-shapes button[data-shape="wide"]');
    expect(tile).not.toBeNull();
    tile.click();

    // A window with no shapes package has nothing to open, and says so instead
    // of closing on a child who now has no pop-up and no dialog.
    expect(document.querySelector('.panels-popover')).not.toBeNull();
    expect(said).toEqual([STILL_LOADING]);
    registry.get('layout').deactivate();
  });

  it('says the box did not start once the app says start-up is over', async () => {
    // A slot that is empty during start-up may still be filled by the shapes
    // package, which sets up in its turn; the app marks the end of that with
    // shapeDialogStartupDone() (src/main.js). An empty slot after it means the
    // package failed, so "try again" would be a lie: the words say a reload is
    // what is needed (review round 2, fix 7).
    const registry = await freshWindow();
    const api = await import('../../src/packages/shapes/api.js');
    const { Editor } = await import('../../src/core/editor.js');
    const { createComic } = await import('../../src/format/comic.js');
    await import('../../src/packages/panels/index.js');
    const said = listen();
    const editor = new Editor({ comic: createComic('Failed') });
    registry.get('layout').activate(editor);

    expect(api.shapeDialogDidNotStart(), 'during start-up it may still arrive').toBe(false);
    api.shapeDialogStartupDone();
    expect(api.shapeDialogDidNotStart(), 'and after it, it never will').toBe(true);

    document.querySelector('.panels-shapes button[data-shape="wide"]').click();
    expect(document.querySelector('.panels-popover')).not.toBeNull();
    expect(said).toEqual([DID_NOT_START]);
    registry.get('layout').deactivate();
  });

  it('says the box is already open when the built opener refuses it', async () => {
    // The third reason a tap opens nothing: the slot is filled (the dialog is
    // built) and the start-up is over, so `openShapeDialog` returning false
    // means the dialog refused - it is on screen already, busy or holding a
    // copy. "Still loading" would be untrue and a reload would cost the child
    // their page (review round 3, fix 3).
    const registry = await freshWindow();
    const api = await import('../../src/packages/shapes/api.js');
    const { Editor } = await import('../../src/core/editor.js');
    const { createComic } = await import('../../src/format/comic.js');
    await import('../../src/packages/panels/index.js');
    const said = listen();
    api.setShapeDialogOpener(() => false);
    api.shapeDialogStartupDone();
    expect(api.shapeDialogDidNotStart(), 'the dialog is built').toBe(false);
    expect(api.shapeDialogAlreadyOpen(), 'built and start-up over').toBe(true);

    const editor = new Editor({ comic: createComic('Twice') });
    registry.get('layout').activate(editor);
    document.querySelector('.panels-shapes button[data-shape="wide"]').click();

    expect(document.querySelector('.panels-popover')).not.toBeNull();
    expect(said).toEqual([ALREADY_OPEN]);
    registry.get('layout').deactivate();
  });

  it('opens the dialog once the shapes package has filled the slot', async () => {
    const registry = await freshWindow();
    const { Editor } = await import('../../src/core/editor.js');
    const { createComic } = await import('../../src/format/comic.js');
    await import('../../src/packages/panels/index.js');
    const shapes = await import('../../src/packages/shapes/index.js');
    const editor = new Editor({ comic: createComic('Together') });
    const cleanUp = shapes.setup(editor);
    registry.get('layout').activate(editor);

    document.querySelector('.panels-shapes button[data-shape="wide"]').click();
    // The real dialog, with the real tool it registers, and the pop-up gone.
    expect(document.querySelector('.panels-popover')).toBeNull();
    const dialog = document.querySelector('dialog.shapes-dialog');
    expect(dialog).not.toBeNull();
    expect(dialog.querySelector('.shape-card[data-shape="wide"]').getAttribute('aria-pressed')).toBe('true');
    // Only now is the 📐 tile on the rail, and it is the shapes package that put
    // it there - not the panels package that imported it.
    expect(registry.get('change-shape')).not.toBeNull();

    registry.get('layout').deactivate();
    cleanUp();
  });
});
