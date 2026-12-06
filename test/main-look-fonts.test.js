// @vitest-environment jsdom
/**
 * The five look fonts must be in the font registry before the first word is
 * drawn (review finding: src/core/textLook.js defined registerLookFonts, but
 * nothing called it, so a "core/hand" or "core/blocky" caption validated and
 * saved, then drew in the default font).
 *
 * src/main.js is the page entry, so the test imports it for real: the call sits
 * at module load, before main() touches the page. Everything main() builds the
 * editor from (canvas, packages, saving) is stubbed, and any element it asks
 * the page for is a do-nothing stand-in, so the one thing this test is about -
 * the font registry - is the real module.
 */
import { describe, it, expect, vi, beforeAll } from 'vitest';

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
vi.mock('../src/core/assets.js', () => ({ AssetStore: { open: async () => null } }));
vi.mock('../src/core/packages.js', () => ({ loadPackages: async () => ({ failed: [] }) }));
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

describe('src/main.js', () => {
  beforeAll(() => {
    document.getElementById = () => fakeElement();
  });

  it('registers the five look fonts with the font registry, once, before the page draws', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { FONT_CHOICES } = await import('../src/core/textLook.js');
    const { fontFamily } = await import('../src/core/fonts.js');
    // Before the entry module runs, the registry knows only the default font.
    expect(FONT_CHOICES.some((c) => fontFamily(c.ref) === c.stack && c.ref !== 'core/comic-body')).toBe(false);

    await import('../src/main.js');
    await new Promise((resolve) => { setTimeout(resolve, 0); });

    for (const choice of FONT_CHOICES) {
      expect({ ref: choice.ref, family: fontFamily(choice.ref) })
        .toEqual({ ref: choice.ref, family: choice.stack });
    }
    errors.mockRestore();
  });
});
