// @vitest-environment jsdom
/**
 * The two things the save code says must reach the screen (src/main.js).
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
 * are stand-ins kept per id.
 *
 * The last case is the one that matters for a listener added LATE: start-up is
 * held at `loadPackages` (a promise this test releases) and only then watched. A
 * second `app-message` listener added after packages load — the shape the bug
 * had — is registered by the time the gate is released, so the count below sees
 * it. With start-up stuck at the gate, a late listener is never reached and the
 * check could not fail.
 */
import { describe, it, expect, vi, beforeAll } from 'vitest';

/** The gate `loadPackages` waits on. The last case opens it. */
let releasePackages = () => {};
const packagesGate = new Promise((resolve) => {
  releasePackages = () => resolve({ failed: [] });
});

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

// Start-up waits here until a test releases it.
vi.mock('../src/core/packages.js', () => ({ loadPackages: () => packagesGate }));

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
/** The phone's bars, the notes and the rail: not what this test is about. */
vi.mock('../src/ui/mobileShell.js', () => ({ setupMobileShell: () => ({ stripReady() {} }) }));
vi.mock('../src/ui/installNote.js', () => ({ initInstallNote() {} }));
vi.mock('../src/ui/desktopSiteTip.js', () => ({ initDesktopSiteTip() {} }));
vi.mock('../src/ui/shellHint.js', () => ({ setupShellHint: () => ({ refresh() {} }) }));
vi.mock('../src/ui/dock.js', () => ({ setupDock() {} }));
vi.mock('../src/ui/toolRail.js', () => ({ renderToolRail() {}, watchRailScroll: () => ({ update() {} }) }));
vi.mock('../src/sw/register.js', () => ({ registerServiceWorker() {} }));
vi.mock('../src/packages/shapes/api.js', () => ({ shapeDialogStartupDone() {} }));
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

  /** Import main() for real and let it run as far as this moment's start-up. */
  async function startMain() {
    await import('../src/main.js');
    await new Promise((resolve) => { setTimeout(resolve, 0); });
  }

  /** Send a message down the channel, the way src/save/ui.js does. */
  function send(message) {
    document.dispatchEvent(new CustomEvent('app-message', { detail: { message } }));
  }

  it('shows "Getting your comic ready…" while the app is still starting', async () => {
    await startMain();

    // What src/save/ui.js sends when Save is pressed on a cold page.
    send('Getting your comic ready…');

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

    send('Still starting — try again in a moment.');

    expect(statusText.textContent).toBe('Still starting — try again in a moment.');
    // One more message, one more write: the listener is not doubled.
    expect(statusText.writes).toBe(before + 1);
  });

  it('hears the channel on one listener, which is still the only one once start-up is past the packages', async () => {
    await startMain();

    // The listener that answers the first second of the page is the only one:
    // main() must not add a second one later (a late one would double every
    // message after it, and could never hear the early ones).
    expect(messagesListened).toHaveLength(1);

    // Start-up is let past `loadPackages`, which is where the old listener sat:
    // whatever main() registers from here on is registered now.
    releasePackages();
    await new Promise((resolve) => { setTimeout(resolve, 0); });
    await new Promise((resolve) => { setTimeout(resolve, 0); });
    expect(messagesListened).toHaveLength(1);

    // And the line it writes to still answers exactly once per message.
    const before = statusText.writes;
    send('Hello');
    expect(statusText.textContent).toBe('Hello');
    expect(statusText.writes).toBe(before + 1);
  });
});
