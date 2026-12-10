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

/**
 * Every `app-message` listener the page registers, in order.
 *
 * The channel has exactly one listener, added at module level. A second one
 * added later inside main() would show every message twice - and would not show
 * the first second's messages at all, which is the bug the module-level one
 * fixes. Counting the registrations is what catches it, whether or not a message
 * happens to be sent after that line has run.
 */
const messagesListened = [];

describe('src/main.js and the messages said while it starts', () => {
  beforeAll(() => {
    elements.set('status', fakeElement({
      querySelector: (selector) => (selector === '[data-status-text]' ? statusText : statusClose),
    }));
    document.getElementById = (id) => elementFor(id);
    const addEventListener = document.addEventListener.bind(document);
    document.addEventListener = (type, listener, options) => {
      if (type === 'app-message') messagesListened.push(listener);
      return addEventListener(type, listener, options);
    };
  });

  /** Import main() for real and let it run as far as the start-up that hangs. */
  async function startMain() {
    await import('../src/main.js');
    await new Promise((resolve) => { setTimeout(resolve, 0); });
  }

  it('shows "Getting your comic ready…" while the app is still starting', async () => {
    await startMain();

    // What src/save/ui.js sends when Save is pressed on a cold page.
    document.dispatchEvent(new CustomEvent('app-message', { detail: { message: 'Getting your comic ready…' } }));

    expect(statusText.textContent).toBe('Getting your comic ready…');
    // Shown once, not twice: exactly one listener answers the message.
    expect(statusText.writes).toBe(1);
    expect(elementFor('status').hidden).toBe(false);
  });

  it('shows the 20 s answer on the same line, once per message', async () => {
    // This case stands on its own: it imports main() itself rather than leaning
    // on the case above having done it, and it counts from that moment, so the
    // number below is this message's write and nobody else's.
    await startMain();
    const before = statusText.writes;

    document.dispatchEvent(new CustomEvent('app-message', {
      detail: { message: 'Still starting — try again in a moment.' },
    }));

    expect(statusText.textContent).toBe('Still starting — try again in a moment.');
    // One more message, one more write: the listener is not doubled.
    expect(statusText.writes).toBe(before + 1);
  });

  it('hears the channel on one listener, added before main() and not again in it', async () => {
    await startMain();

    // The listener that answers the first second of the page is the only one:
    // main() must not add a second one later (a late one would double every
    // message after it, and could never hear the early ones).
    expect(messagesListened).toHaveLength(1);

    // And the line it writes to still answers exactly once per message.
    const before = statusText.writes;
    document.dispatchEvent(new CustomEvent('app-message', { detail: { message: 'Hello' } }));
    expect(statusText.textContent).toBe('Hello');
    expect(statusText.writes).toBe(before + 1);
  });
});
