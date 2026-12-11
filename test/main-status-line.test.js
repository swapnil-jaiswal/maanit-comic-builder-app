// @vitest-environment jsdom
/**
 * The status line, and the one line that must not wait behind it (src/main.js).
 *
 * The desktop-site tip is sticky — it waits for ✖ — so on a phone showing the
 * desktop site every routine line said while it was up was dropped without a
 * word: "Getting your comic ready…" when Save was pressed on a cold page,
 * "Your comic is ready. Tap “Share or save”." after every save. The tip has to
 * give way to those lines and come back after them (review 35).
 *
 * The same rule is what the one-time shape tip stands on: it remembers that it
 * has been shown, and it must only remember once the words really reached the
 * screen (src/save/ui.js, sayShapeTipOnce).
 *
 * src/main.js is imported for real here, as in test/main-early-message.test.js:
 * the start-up that builds the editor is stubbed and parked (loadPackages never
 * answers), so this test drives the very say() the app uses — over the
 * `app-message` channel and through the real ✖ button — rather than a stand-in.
 * The bug these tests cover hid behind a mocked say.
 */
import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DESKTOP_TIP_TEXT } from '../src/ui/desktopSiteTip.js';
import { SHAPE_TIP_KEY, SHAPE_TIP_TEXT, setupSaving } from '../src/save/ui.js';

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

// The start-up that never finishes: the app is parked before it builds a saver.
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

// The status line index.html has, as the real elements main.js binds to: the
// ✖ is a button, so a press on it is a real click that runs the app's handler.
const statusText = document.createElement('span');
const statusClose = document.createElement('button');
statusClose.hidden = true;
const statusBox = document.createElement('div');
statusBox.querySelector = (selector) => (selector === '[data-status-text]' ? statusText : statusClose);

const realGetById = document.getElementById.bind(document);
const elements = new Map();
/** @param {string} id */
function elementFor(id) {
  if (!elements.has(id)) elements.set(id, fakeElement());
  return elements.get(id);
}
/** The page, from main.js's side: the status line is real, the rest stands in. */
function getById(id) {
  if (id === 'status') return statusBox;
  return realGetById(id) || elementFor(id);
}

/** @type {(msg: string, options?: { sticky?: boolean, soft?: boolean }) => boolean} */
let say;

/** A routine line's time on screen: STATUS_MS in src/main.js, pinned here as a literal. */
const STATUS_TIME = 4000;

/** Say something the way a package does: on the app's own channel. */
function sayOnChannel(message, options = {}) {
  document.dispatchEvent(new CustomEvent('app-message', { detail: { message, ...options } }));
}

beforeAll(async () => {
  document.body.innerHTML = '';
  document.getElementById = getById;
  // Imported here, and not at the top, because main.js binds the status line
  // as it loads and the page must be in place first.
  say = (await import('../src/main.js')).say;
  // Let main() run as far as the start-up that never finishes, and stay there.
  await new Promise((resolve) => { setTimeout(resolve, 0); });
});

beforeEach(() => {
  // Whatever was on the line (a start-up failure caught late), off it again.
  statusClose.click();
});

describe('a soft line: the desktop tip', () => {
  // Only the line's own timer is faked, so its time can pass in a test.
  beforeEach(() => { vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] }); });
  afterEach(() => { vi.useRealTimers(); });

  it('may be stood over by a routine line, and comes back after it', () => {
    // What src/ui/desktopSiteTip.js says when the phone is on the desktop site.
    sayOnChannel(DESKTOP_TIP_TEXT, { sticky: true, soft: true });
    expect(statusText.textContent).toBe(DESKTOP_TIP_TEXT);
    expect(statusBox.hidden).toBe(false);
    expect(statusClose.hidden).toBe(false);

    // The lines that used to be dropped on the floor.
    sayOnChannel('Getting your comic ready…');
    expect(statusText.textContent).toBe('Getting your comic ready…');
    expect(statusClose.hidden).toBe(true);

    // Its time is up: the tip is back, ✖ and all.
    vi.advanceTimersByTime(STATUS_TIME);
    expect(statusText.textContent).toBe(DESKTOP_TIP_TEXT);
    expect(statusClose.hidden).toBe(false);
  });

  it('takes a routine line\u2019s place, then gives it back on the next one', () => {
    sayOnChannel(DESKTOP_TIP_TEXT, { sticky: true, soft: true });
    sayOnChannel('Your comic is ready. Tap “Share or save”.');
    expect(statusText.textContent).toBe('Your comic is ready. Tap “Share or save”.');

    vi.advanceTimersByTime(STATUS_TIME);
    expect(statusText.textContent).toBe(DESKTOP_TIP_TEXT);

    // Another routine line stands over it again; the tip still comes back.
    sayOnChannel('Nothing changed.');
    expect(statusText.textContent).toBe('Nothing changed.');
    vi.advanceTimersByTime(STATUS_TIME);
    expect(statusText.textContent).toBe(DESKTOP_TIP_TEXT);
  });

  it('is not ended by a routine say of empty words, which puts it back instead', () => {
    sayOnChannel(DESKTOP_TIP_TEXT, { sticky: true, soft: true });
    sayOnChannel('Getting your comic ready…');
    expect(statusText.textContent).toBe('Getting your comic ready…');

    // A save with no share offer says '' on this very line (src/save/ui.js),
    // and an empty routine say is a clear, not a ✖: the tip stays.
    expect(say('')).toBe(true);
    expect(statusText.textContent).toBe(DESKTOP_TIP_TEXT);
    expect(statusBox.hidden).toBe(false);
    expect(statusClose.hidden).toBe(false);
  });

  it('goes for good when ✖ is pressed on it', () => {
    sayOnChannel(DESKTOP_TIP_TEXT, { sticky: true, soft: true });
    statusClose.click();
    expect(statusBox.hidden).toBe(true);

    // The next routine line times out as any routine line does: no tip under it.
    sayOnChannel('Nothing changed.');
    expect(statusText.textContent).toBe('Nothing changed.');
    vi.advanceTimersByTime(STATUS_TIME);
    expect(statusBox.hidden).toBe(true);
    expect(statusText.textContent).not.toBe(DESKTOP_TIP_TEXT);
  });

  it('is replaced by an error, and the error is never replaced by a routine line', () => {
    const error = 'Pictures cannot be saved in this browser window. Check that private browsing is off.';
    sayOnChannel(DESKTOP_TIP_TEXT, { sticky: true, soft: true });

    sayOnChannel(error, { sticky: true });
    expect(statusText.textContent).toBe(error);
    expect(statusClose.hidden).toBe(false);

    sayOnChannel('Getting your comic ready…');
    expect(statusText.textContent).toBe(error);
    expect(statusClose.hidden).toBe(false);

    vi.advanceTimersByTime(STATUS_TIME);
    expect(statusText.textContent).toBe(error);
  });
});

describe('an empty say', () => {
  it('answers false, and hides the line, when there is no soft line to put back', () => {
    // An ordinary line is up (a save with no share offer says '' on this very
    // line, src/save/ui.js), and there is no tip under it.
    sayOnChannel('Your comic is ready. Tap “Share or save”.');
    expect(statusBox.hidden).toBe(false);

    expect(say('')).toBe(false);
    expect(statusBox.hidden).toBe(true);
    expect(statusText.textContent).toBe('');
    expect(statusClose.hidden).toBe(true);
  });

  it('says in its doc that an empty say is true only when it put a soft line back', () => {
    // The one promise every caller of say('') reads, pinned as the words it is
    // written in: the answer is not "the line is clear now" (it always is),
    // it is "a tip is back on the screen".
    const source = readFileSync(join(process.cwd(), 'src/main.js'), 'utf8');
    const at = source.indexOf('function say(');
    expect(at).toBeGreaterThan(0);
    const doc = source.slice(source.lastIndexOf('/**', at), at);
    // The comment's own markers and wrapping are not the point: the words are.
    const words = doc.replace(/^\s*\/?\*+\/?/gm, ' ').replace(/\s+/g, ' ');
    expect(words).toContain('@returns {boolean}');
    expect(words).toContain('An empty say answers true only when it put a soft line back; false otherwise.');
  });
});

describe("the one button a line may carry (the bin's Undo)", () => {
  /** The button main.js puts on the line, as it is at this moment. */
  function actionButton() {
    return [...statusBox.children].find((el) => el.classList.contains('status-action')) || null;
  }

  it('shows its label beside the words, with ✖, and waits for a press', () => {
    say('Moved to the bin. Undo?', { action: { label: '↩️ Undo', run() {} } });

    expect(statusText.textContent).toBe('Moved to the bin. Undo?');
    expect(statusBox.hidden).toBe(false);
    expect(statusClose.hidden).toBe(false);
    const undo = actionButton();
    expect(undo).not.toBeNull();
    expect(undo.hidden).toBe(false);
    expect(undo.textContent).toBe('↩️ Undo');
  });

  it('is taken away by the next message, with the line it belongs to', () => {
    say('Moved to the bin. Undo?', { action: { label: '↩️ Undo', run() {} } });
    expect(actionButton().hidden).toBe(false);

    say('Your comic is ready. Tap “Share or save”.');
    expect(statusText.textContent).toBe('Your comic is ready. Tap “Share or save”.');
    expect(actionButton().hidden).toBe(true);
    expect(actionButton().textContent).toBe('');
  });

  it('is taken away by ✖, which takes the whole line', () => {
    say('Moved to the bin. Undo?', { action: { label: '↩️ Undo', run() {} } });

    statusClose.click();
    expect(statusBox.hidden).toBe(true);
    expect(actionButton().hidden).toBe(true);
    expect(actionButton().textContent).toBe('');
  });

  it('hides the line first, so the words it puts up are never stood over', () => {
    /** What the line looked like at the moment the press was acted on. */
    let atPress = null;
    const run = vi.fn(() => {
      atPress = { hidden: statusBox.hidden, text: statusText.textContent };
    });
    say('Moved to the bin. Undo?', { action: { label: '↩️ Undo', run } });

    actionButton().click();
    expect(run).toHaveBeenCalledTimes(1);
    expect(atPress).toEqual({ hidden: true, text: '' });
  });
});

describe('a real sticky line: unchanged', () => {
  it('is not replaced by any routine line, and waits for ✖', () => {
    const error = 'That comic could not be opened.';
    sayOnChannel(error, { sticky: true });

    sayOnChannel('Your comic is ready. Tap “Share or save”.');
    sayOnChannel('Nothing changed.');
    expect(statusText.textContent).toBe(error);
    expect(statusClose.hidden).toBe(false);

    statusClose.click();
    expect(statusBox.hidden).toBe(true);
  });
});

describe('the shape tip is remembered only once it was seen', () => {
  /** jsdom has no <dialog> methods: stand in for the browser's own. */
  function stubDialogs() {
    const proto = document.createElement('dialog').constructor.prototype;
    if (!proto.showModal) {
      /** @this {HTMLElement} */
      proto.showModal = function showModal() { this.open = true; };
      /** @this {HTMLElement} */
      proto.close = function close(value) {
        if (value !== undefined) this.returnValue = value;
        this.open = false;
        this.dispatchEvent(new Event('close'));
      };
    }
  }

  /** The "📚 My comics" box, as much of it as starting a comic needs. */
  const MY_COMICS_MARKUP = `
    <button type="button" id="my-comics">📚 My comics</button>
    <dialog id="comics-dialog" class="words-dialog">
      <form method="dialog">
        <h2 class="comics-title">📚 My comics</h2>
        <label for="new-comic-name">New comic name</label>
        <input id="new-comic-name" class="comics-name" />
        <div class="dialog-buttons comics-start">
          <button type="button" data-new class="primary">✨ Start a new comic</button>
          <button type="button" data-episode>📺 Next episode (same characters)</button>
        </div>
        <div class="recent-list" data-list>
          <p>Open a comic saved in this browser:</p>
        </div>
        <div class="dialog-buttons"><button value="close">Close</button></div>
      </form>
    </dialog>
  `;

  /** The start box and the My comics box, as much as starting a comic needs. */
  function buildPage() {
    document.body.innerHTML = `
      <button type="button" id="save-file">💾 Save a copy</button>
      <span class="saved" id="saved"></span>
      <dialog id="recover-dialog" class="words-dialog"><form method="dialog">
        <p>Keep working on <strong data-title></strong>?</p>
        <div class="recent-list" data-list hidden><p>Or open another one:</p></div>
        <div class="dialog-buttons">
          <button value="new">Start a new comic</button>
          <button value="open" class="primary" autofocus>Yes, open it</button>
        </div>
      </form></dialog>
      ${MY_COMICS_MARKUP}
    `;
    return /** @type {HTMLDialogElement} */ (document.getElementById('recover-dialog'));
  }

  /** An editor that remembers the comic it was given. */
  function fakeEditor(comic) {
    const editor = {
      comic,
      assets: {},
      stack: { canUndo: false },
      on: () => {},
      loaded: null,
      loadComic(next) { editor.comic = next; editor.loaded = next; },
    };
    return editor;
  }

  /** A store holding these comics, newest first, as `store.list()` returns them. */
  function fakeStore(rows) {
    const byId = new Map(rows.map((row) => [row.id, row]));
    return {
      list: async () => rows.map((row) => ({ ...row })),
      save: async () => 'saved',
      load: async (id) => byId.get(id) || null,
      delete: async (id) => { byId.delete(id); },
    };
  }

  /** Answer the start box the way a press on one of its buttons does. */
  function answer(value) {
    const dialog = /** @type {HTMLDialogElement} */ (document.getElementById('recover-dialog'));
    dialog.returnValue = value;
    dialog.dispatchEvent(new Event('close'));
  }

  /** Start a new comic from the start box, on the app's own status line. */
  async function startNewComic(id, onSay = say) {
    const dialog = buildPage();
    const editor = fakeEditor({ id, title: 'My comic', page: { width: 1240, height: 1754 } });
    const starting = setupSaving(editor, fakeStore([{ id, title: 'My comic' }]), { say: onSay });
    await vi.waitFor(() => expect(dialog.open).toBe(true));
    answer('new');
    await starting;
    return editor;
  }

  beforeEach(() => {
    stubDialogs();
    localStorage.clear();
  });

  it('is held off the line by an error, and said on the next new comic', async () => {
    // A sticky error is up: nothing routine reaches the screen through it.
    say('Saving went wrong.', { sticky: true });

    const editor = await startNewComic('comic-1');
    expect(editor.loaded).not.toBeNull();
    expect(localStorage.getItem(SHAPE_TIP_KEY)).toBeNull();
    expect(statusText.textContent).toBe('Saving went wrong.');

    // ✖ the error; the next new comic says the tip, and only then is it kept.
    statusClose.click();
    await startNewComic('comic-2');
    expect(statusText.textContent).toBe(SHAPE_TIP_TEXT);
    expect(localStorage.getItem(SHAPE_TIP_KEY)).toBe('1');
  });

  it('is not said again once it has been seen', async () => {
    /** What the start box asked the line to say, beside the line itself. */
    const said = [];
    const recording = (message, options) => {
      said.push(message);
      return say(message, options);
    };

    await startNewComic('comic-1', recording);
    expect(said).toEqual([SHAPE_TIP_TEXT]);

    statusClose.click();
    said.length = 0;
    await startNewComic('comic-2', recording);
    expect(said).toEqual([]);
    expect(localStorage.getItem(SHAPE_TIP_KEY)).toBe('1');
  });
});
