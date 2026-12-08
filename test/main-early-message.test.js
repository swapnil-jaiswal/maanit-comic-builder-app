// @vitest-environment jsdom
/**
 * The first two things the save code says must reach the screen (src/main.js).
 *
 * A child can press Save, or pick a file to open, on the first second of the
 * page — before `loadPackages` and `setupSaving` have finished. A press made
 * then is not dropped: the save code answers it on the app's `app-message`
 * channel with "Getting your comic ready…", and after 20 s with "Still
 * starting — try again in a moment." (src/save/ui.js, announce()).
 *
 * src/main.js turns that channel into the status line. It used to listen for it
 * only from inside main(), after both of those early messages had already been
 * sent, so a child who pressed Save on a cold page saw nothing at all. The
 * listener now lives at module level, so it is there before main() runs.
 *
 * src/main.js is imported for real, as in test/main-start-failure.test.js:
 * everything main() builds the editor from is stubbed, and the page's elements
 * are stand-ins kept per id. The start-up here never finishes, which is the
 * window the early messages are said in.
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

vi.mock('../src/core/assets.js', () => ({ AssetStore: { open: async () => ({ db: {} }) } }));

// The start-up that never finishes: this is the gap a press lands in.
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
    textContent: '',
    title: '',
    dataset: {},
    classList: { add() {}, remove() {}, toggle() {}, contains() { return false; } },
    querySelector: () => null,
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

/**
 * The line a message is written on. Every write is counted, so a message that
 * reached the screen twice (a second listener) can be told from one that
 * reached it once.
 */
function countingText() {
  const text = { writes: 0, _text: '' };
  Object.defineProperty(text, 'textContent', {
    get() { return this._text; },
    set(value) { this._text = value; this.writes += 1; },
  });
  return text;
}

/** The page, with one stand-in per id, so the test sees the line main() saw. */
const elements = new Map();
/** @param {string} id */
function elementFor(id) {
  if (!elements.has(id)) elements.set(id, fakeElement());
  return elements.get(id);
}

const statusText = countingText();
const statusClose = fakeElement();

describe('src/main.js and the messages said while it starts', () => {
  beforeAll(() => {
    elements.set('status', fakeElement({
      querySelector: (selector) => (selector === '[data-status-text]' ? statusText : statusClose),
    }));
    document.getElementById = (id) => elementFor(id);
  });

  it('shows "Getting your comic ready…" while the app is still starting', async () => {
    await import('../src/main.js');
    // main() runs as far as the start-up that never finishes.
    await new Promise((resolve) => { setTimeout(resolve, 0); });

    // What src/save/ui.js sends when Save is pressed on a cold page.
    document.dispatchEvent(new CustomEvent('app-message', { detail: { message: 'Getting your comic ready…' } }));

    expect(statusText.textContent).toBe('Getting your comic ready…');
    // Shown once, not twice: exactly one listener answers the message.
    expect(statusText.writes).toBe(1);
    expect(elementFor('status').hidden).toBe(false);
  });

  it('shows the 20 s answer on the same line, once per message', async () => {
    document.dispatchEvent(new CustomEvent('app-message', {
      detail: { message: 'Still starting — try again in a moment.' },
    }));

    expect(statusText.textContent).toBe('Still starting — try again in a moment.');
    // One more message, one more write: the listener is not doubled.
    expect(statusText.writes).toBe(2);
  });
});
