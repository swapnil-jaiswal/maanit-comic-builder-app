// @vitest-environment jsdom
/**
 * Clickjacking (audit finding 5): a page can put Comic Studio in a frame and
 * cover it, so a click the child aims at the trick page lands on the app - on
 * 🗑️ Bin, say. A meta tag cannot carry frame-ancestors, so src/main.js checks
 * for itself at startup: inside someone else's page it shows a plain message
 * with a link to open the app in its own tab, and does not start the editor.
 *
 * src/main.js is imported for real, as in test/main-look-fonts.test.js: the
 * editor and everything main() builds it from are stubbed, and the page's
 * elements are do-nothing stand-ins.
 */
import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest';

/** Set to true if the editor is ever made while the app is framed. */
const started = { editor: false, packages: false };

vi.mock('../src/core/editor.js', () => ({
  Editor: class {
    constructor() {
      started.editor = true;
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
vi.mock('../src/core/assets.js', () => ({ AssetStore: { open: async () => null } }));
vi.mock('../src/core/packages.js', () => ({
  loadPackages: async () => {
    started.packages = true;
    return { failed: [] };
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

/** jsdom's window.top is not configurable in every build; own it for this test. */
const realTop = Object.getOwnPropertyDescriptor(window, 'top');

describe('src/main.js inside someone else\'s frame', () => {
  beforeAll(() => {
    document.getElementById = () => fakeElement();
    // A different window above this one: the app has been framed.
    Object.defineProperty(window, 'top', { configurable: true, get: () => ({ framed: true }) });
  });

  afterAll(() => {
    if (realTop) Object.defineProperty(window, 'top', realTop);
  });

  it('shows a way into its own tab instead of starting the editor', async () => {
    const pageUrl = window.location.href;
    await import('../src/main.js');
    await new Promise((resolve) => { setTimeout(resolve, 0); });

    // No editor, no packages, no canvas: the app did not start.
    expect(started).toEqual({ editor: false, packages: false });

    // A plain message a child can read, and a link that opens the app alone.
    const text = document.body.textContent || '';
    expect(text).toMatch(/own tab/i);
    const link = document.querySelector('a[href]');
    expect(link).not.toBeNull();
    expect(link.href).toBe(pageUrl);
    expect(link.target).toBe('_blank');
    expect(link.rel).toContain('noopener');
    expect(link.textContent).toMatch(/open comic studio/i);
  });
});
