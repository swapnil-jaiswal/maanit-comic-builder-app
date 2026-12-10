// @vitest-environment jsdom
/**
 * A start-up that fails around saving must leave Save and Open alone when saving
 * really works, and must turn them off when it does not (src/main.js).
 *
 * The failed-start catch at the bottom of main() turns the two file buttons off,
 * because a press would wait for a saver that is never coming. But start-up can
 * also fail later: the saver is made and announced, and what throws afterwards
 * (My comics, the canvas, the page strip) has nothing to do with saving. A press
 * then still makes a file - turning Save off takes away the one part of the app
 * that works, and the child's way out of a half-built page.
 *
 * So the flag the catch reads is set when setupSaving announces the saver, not
 * when its promise returns: a throw from inside setupSaving just after that
 * announcement must not switch a working Save off either.
 *
 * src/main.js is imported for real, as in test/main-start-failure.test.js: the
 * editor's pieces are stubbed, the page's elements are stand-ins kept per id,
 * and setupSaving does whatever the case here needs.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

/** What the stubbed setupSaving does in this test. */
let mode = '';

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

// The saver is announced, then the start-up fails:
//   'after-savers'  the throw comes from setupSaving itself, after the announcer
//   'before-savers' setupSaving fails without a saver, so nothing can be saved
vi.mock('../src/save/ui.js', () => ({
  setupSaving: async (editor, store, options) => {
    if (mode === 'before-savers') throw new Error('the comic store did not open');
    if (options && typeof options.onSavers === 'function') options.onSavers();
    if (mode === 'after-savers') throw new Error('My comics did not start');
  },
}));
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

/** Import main() for real and let it run to its catch. */
async function startMain() {
  vi.resetModules();
  await import('../src/main.js');
  await new Promise((resolve) => { setTimeout(resolve, 0); });
  await new Promise((resolve) => { setTimeout(resolve, 0); });
}

beforeEach(() => {
  elements.clear();
  document.getElementById = (id) => elementFor(id);
});

describe('src/main.js when starting fails after saving was set up', () => {
  it('leaves the Save and Open buttons working when the throw comes after the saver is announced', async () => {
    mode = 'after-savers';
    await startMain();

    expect(elementFor('save-file').disabled).toBe(false);
    expect(elementFor('open-file').disabled).toBe(false);
  });

  it('turns them off when the throw comes before any saver', async () => {
    mode = 'before-savers';
    await startMain();

    // Nothing can make a file, so the buttons must not look pressable.
    expect(elementFor('save-file').disabled).toBe(true);
    expect(elementFor('open-file').disabled).toBe(true);
  });
});
