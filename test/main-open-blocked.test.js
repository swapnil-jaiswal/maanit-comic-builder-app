// @vitest-environment jsdom
/**
 * When another Comic Studio tab holds the database open, the upgrade this page
 * needs cannot run — and the child must be told to close it, not to stop using
 * private browsing.
 *
 * src/core/assets.js says which of the two happened ("Please close other Comic
 * Studio tabs and reload." for a blocked upgrade, a browser that keeps nothing
 * for the rest), and src/main.js used to answer every failure with the private
 * browsing advice. src/main.js is imported for real here, as in
 * test/main-start-failure.test.js: everything main() builds the editor from is
 * stubbed and the page's elements are do-nothing stand-ins kept per id.
 */
import { describe, it, expect, vi, beforeAll } from 'vitest';
import { OPEN_BLOCKED_MESSAGE } from '../src/core/assets.js';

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

// The one thing that goes wrong: another tab has the database open.
vi.mock('../src/core/assets.js', async () => {
  const actual = await vi.importActual('../src/core/assets.js');
  return {
    ...actual,
    AssetStore: { open: async () => { throw new Error(actual.OPEN_BLOCKED_MESSAGE); } },
  };
});

// The start-up carries on past the store, as it does for a page with no store.
vi.mock('../src/core/packages.js', () => ({ loadPackages: () => new Promise(() => {}) }));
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
function fakeElement(overrides = {}) {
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
    ...overrides,
  };
  return new Proxy(target, {
    get: (obj, key) => (key in obj ? obj[key] : () => {}),
    set: (obj, key, value) => {
      obj[key] = value;
      return true;
    },
  });
}

/** The line a message is written on, counted so a second write can be seen. */
function countingText() {
  const text = { writes: 0, _text: '' };
  Object.defineProperty(text, 'textContent', {
    get() { return this._text; },
    set(value) { this._text = value; this.writes += 1; },
  });
  return text;
}

const elements = new Map();
/** @param {string} id */
function elementFor(id) {
  if (!elements.has(id)) elements.set(id, fakeElement());
  return elements.get(id);
}

const statusText = countingText();

describe('src/main.js when the database is held open by another tab', () => {
  beforeAll(() => {
    elements.set('status', fakeElement({
      querySelector: (selector) => (selector === '[data-status-text]' ? statusText : fakeElement()),
    }));
    document.getElementById = (id) => elementFor(id);
  });

  it('says to close the other tab, not that private browsing is on', async () => {
    await import('../src/main.js');
    // Let main() reach its catch and write the line.
    await new Promise((resolve) => { setTimeout(resolve, 0); });
    await new Promise((resolve) => { setTimeout(resolve, 0); });

    expect(statusText.textContent).toBe(OPEN_BLOCKED_MESSAGE);
    expect(statusText.textContent).not.toMatch(/private browsing/);
    // It stays there until the child closes it: a blocked store is not a
    // message that times out.
    expect(elementFor('status').hidden).toBe(false);
  });
});
