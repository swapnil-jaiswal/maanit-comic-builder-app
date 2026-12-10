// @vitest-environment jsdom
/**
 * A start-up that fails AFTER saving was set up must leave Save and Open alone
 * (src/main.js).
 *
 * The failed-start catch at the bottom of main() turns the two file buttons off,
 * because a press would wait for a saver that is never coming. But start-up can
 * also fail later: setupSaving has already run (packages loaded, store opened,
 * recovery answered), and what throws is the canvas or the page strip after it.
 * The saver is there and a press still makes a file - turning Save off takes away
 * the one part of the app that works, and the child's way out of a half-built
 * page.
 *
 * src/main.js is imported for real, as in test/main-start-failure.test.js: the
 * editor's pieces are stubbed, the page's elements are stand-ins kept per id,
 * and the one failure is CanvasView (made after setupSaving).
 */
import { describe, it, expect, vi, beforeAll } from 'vitest';

let savedUp = false;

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

// A store that opens: the no-assets path must not be what disables the buttons.
vi.mock('../src/core/assets.js', () => ({ AssetStore: { open: async () => ({ db: {} }) } }));

vi.mock('../src/core/packages.js', () => ({ loadPackages: async () => ({ failed: [] }) }));

// The phone's bars are not what this test is about; a laptop stub keeps them out
// of the way so the failure below lands after saving was set up.
vi.mock('../src/ui/mobileShell.js', () => ({ setupMobileShell: () => ({ stripReady() {} }) }));

// The one thing that goes wrong, and it goes wrong after setupSaving ran.
vi.mock('../src/canvas/view.js', () => ({
  ZOOM_LEVELS: [1, 1.5],
  CanvasView: class {
    constructor() {
      throw new Error('the canvas did not start');
    }
  },
}));
vi.mock('../src/canvas/pageStrip.js', () => ({ PageStrip: class {} }));
vi.mock('../src/ui/editWords.js', () => ({ setupEditWords: () => ({ open() {} }) }));
vi.mock('../src/save/projects.js', () => ({ ComicStore: class {} }));
vi.mock('../src/save/ui.js', () => ({ setupSaving: async () => { savedUp = true; } }));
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
    querySelector: () => null,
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

describe('src/main.js when starting fails after saving was set up', () => {
  beforeAll(() => {
    document.getElementById = (id) => elementFor(id);
  });

  it('leaves the Save and Open buttons working', async () => {
    await import('../src/main.js');
    // Let main() run to its catch.
    await new Promise((resolve) => { setTimeout(resolve, 0); });
    await new Promise((resolve) => { setTimeout(resolve, 0); });

    // The failure really happened, and it happened after the saver was set up:
    // otherwise this test would pass for the wrong reason.
    expect(savedUp).toBe(true);
    expect(elementFor('save-file').disabled).toBe(false);
    expect(elementFor('open-file').disabled).toBe(false);
  });
});
