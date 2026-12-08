// @vitest-environment jsdom
/**
 * When the app cannot start, the two file buttons must stop working too.
 *
 * src/main.js says "Something went wrong while starting" and leaves the editor
 * un-started. The Save and Open buttons are plain HTML, on screen and enabled
 * from the first moment the page is parsed, so they would still be there
 * looking pressable — and a press would wait for a saver that is never coming
 * (or, before that wait existed, do nothing at all, so the child would press
 * again and again). The no-assets path already disables both; the failed-start
 * path did not.
 *
 * src/main.js is imported for real here, as in test/main-frame-guard.test.js:
 * everything main() builds the editor from is stubbed, and the page's elements
 * are do-nothing stand-ins kept per id, so the test can look at the very
 * buttons main() touched.
 */
import { describe, it, expect, vi, beforeAll } from 'vitest';

let packagesAsked = false;

vi.mock('../src/core/editor.js', () => ({
  Editor: class {
    constructor() {
      this.stack = {
        undo() {}, redo() {}, execute() {}, transaction(label, run) { run(); },
        canUndo: false, canRedo: false, undoLabel: '', redoLabel: '',
      };
      this.selection = [];
      this.currentPageId = 'page-1';
    }
    on() {}
    select() {}
  },
}));

// A store that opens: the no-assets path must NOT be the reason the buttons
// are disabled, so the failure below is the only thing that can explain it.
vi.mock('../src/core/assets.js', () => ({ AssetStore: { open: async () => ({ db: {} }) } }));

// The one thing that goes wrong while starting.
vi.mock('../src/core/packages.js', () => ({
  loadPackages: async () => {
    packagesAsked = true;
    throw new Error('boom');
  },
}));

vi.mock('../src/canvas/view.js', () => ({
  ZOOM_LEVELS: [1, 1.5],
  CanvasView: class {
    constructor() {
      this.zoomLevel = 1;
      this.canvas = { on() {} };
    }
    zoomStep() {}
  },
}));
vi.mock('../src/canvas/pageStrip.js', () => ({ PageStrip: class {} }));
vi.mock('../src/ui/editWords.js', () => ({ setupEditWords: () => ({ open() {} }) }));
vi.mock('../src/save/projects.js', () => ({ ComicStore: class {} }));
vi.mock('../src/save/ui.js', () => ({ setupSaving: async () => {} }));
vi.mock('../src/save/aiKey.js', () => ({ keepOnlyPinHash() {} }));

/** Any element main() asks the page for: it exists and does nothing. */
function fakeElement() {
  const target = {
    hidden: false,
    disabled: false,
    classList: { add() {}, remove() {}, toggle() {}, contains() { return false; } },
    textContent: '',
    title: '',
    dataset: {},
    setAttribute() {},
    addEventListener() {},
    append() {},
    onclick: null,
  };
  return new Proxy(target, {
    get: (obj, key) => (key in obj ? obj[key] : () => {}),
    set: (obj, key, value) => {
      obj[key] = value;
      return true;
    },
  });
}

/** The page, with one stand-in per id, so the test sees the buttons main() saw. */
const elements = new Map();
/** @param {string} id */
function elementFor(id) {
  if (!elements.has(id)) elements.set(id, fakeElement());
  return elements.get(id);
}

describe('src/main.js when starting fails', () => {
  beforeAll(() => {
    document.getElementById = (id) => elementFor(id);
  });

  it('turns off the Save and Open buttons', async () => {
    await import('../src/main.js');
    // Let main() run to its catch.
    await new Promise((resolve) => { setTimeout(resolve, 0); });
    await new Promise((resolve) => { setTimeout(resolve, 0); });

    expect(packagesAsked).toBe(true);
    expect(elementFor('save-file').disabled).toBe(true);
    expect(elementFor('open-file').disabled).toBe(true);
  });
});
