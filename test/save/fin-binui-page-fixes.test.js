// @vitest-environment jsdom
/**
 * Two fixes from the final review that need the page, the store and the real
 * status line (so this file borrows the harness of delete-fixes.test.js):
 *
 * 2. A throw once the comic is in the bin, where asking for the lists again
 *    throws again: the rejection used to escape the catch, and the focus move
 *    with it, leaving the child on the page itself (src/save/ui.js).
 * 4. A control the page made invisible is not shown, on a window with no
 *    checkVisibility: `visibility: hidden` keeps the control's box, and the box
 *    was the only question an older window asked (src/save/ui.js, isShown).
 *
 * The store is the real ComicStore on fake-indexeddb and say() is the app's own,
 * as in delete-fixes.test.js.
 */
import 'fake-indexeddb/auto';


import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest';
import { ComicStore } from '../../src/save/projects.js';
import { createComic } from '../../src/format/comic.js';

/** The Drive block as piece del-drive hands it to src/save/ui.js. */
const driveStub = vi.hoisted(() => ({
  refresh() {},
  connected: () => false,
  copyOf: async () => null,
  trashCopy: async () => ({ ok: true, message: '' }),
}));
vi.mock('../../src/save/drive/ui.js', () => ({ setupDrive: () => driveStub }));

vi.mock('../../src/core/editor.js', () => ({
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

vi.mock('../../src/core/assets.js', () => ({
  AssetStore: { open: async () => ({ db: {} }) },
  COMICS_STORE: 'comics',
}));

// The start-up that never finishes: the app is parked before it builds a saver.
vi.mock('../../src/core/packages.js', () => ({ loadPackages: () => new Promise(() => {}) }));

vi.mock('../../src/canvas/view.js', () => ({
  ZOOM_LEVELS: [1, 1.5],
  CanvasView: class {
    constructor() {
      this.zoomLevel = 1;
      this.canvas = { on() {} };
    }
    zoomStep() {}
  },
}));
vi.mock('../../src/canvas/pageStrip.js', () => ({ PageStrip: class {} }));
vi.mock('../../src/ui/editWords.js', () => ({ setupEditWords: () => ({ open() {} }) }));

/**
 * The page the app needs for "📚 My comics", with the phone's ⋯ More and ➕ Add
 * buttons on it (a test may mark the page a phone; the real shell does that).
 */
const PAGE = `
  <button type="button" id="save-file">💾 Save a copy</button>
  <button type="button" id="open-file">📂 Open</button>
  <span class="saved" id="saved"></span>
  <button type="button" id="mob-more">⋯ More</button>
  <button type="button" id="mob-add">➕ Add</button>
  <dialog id="recover-dialog" class="words-dialog"><form method="dialog">
    <p>Keep working on <strong data-title></strong>?</p>
    <div class="recent-list" data-list hidden><p>Or open another one:</p></div>
    <div class="dialog-buttons">
      <button value="tidy">🗑️ Tidy up my comics…</button>
      <button value="new">Start a new comic</button>
      <button value="open" class="primary">Yes, open it</button>
    </div>
  </form></dialog>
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
 * The status line the app builds for itself (src/main.js): the words, the ✖ and
 * the one button a line may carry. It is in the page, so the code that moves
 * the focus onto that button finds it exactly where the real one is.
 */
const statusText = document.createElement('span');
const statusClose = document.createElement('button');
statusClose.hidden = true;
const statusBox = document.createElement('div');
statusBox.id = 'status';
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

/** @type {(msg: string, options?: object) => boolean} */
let realSay;

beforeAll(async () => {
  document.body.textContent = '';
  document.body.innerHTML = PAGE;
  document.body.append(statusBox);
  document.getElementById = getById;
  // Imported here, and not at the top, because main.js binds the status line as
  // it loads and the page must be in place first.
  realSay = (await import('../../src/main.js')).say;
  // Let main() run as far as the start-up that never finishes, and stay there.
  await new Promise((resolve) => { setTimeout(resolve, 0); });
});

/**
 * A say that records every call — the words and the options, so a test can take
 * the Undo button off it — and still says the line for real, because some tests
 * read the status line the app builds.
 */
function recordingSay() {
  const calls = [];
  const say = (text, options) => {
    calls.push([text, options]);
    return realSay(text, options);
  };
  return { say, calls };
}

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

let dbCount = 0;
/** The real store, on a database of its own, so one test cannot see another's. */
async function openStore() {
  dbCount += 1;
  const db = await new Promise((resolve, reject) => {
    const req = indexedDB.open(`delete-fixes-test-${dbCount}`, 1);
    req.onupgradeneeded = () => req.result.createObjectStore('comics', { keyPath: 'id' });
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return new ComicStore(/** @type {IDBDatabase} */ (db), { requests: null });
}

/** An editor that remembers the comic it was given. */
function fakeEditor(comic) {
  return {
    comic,
    assets: {},
    stack: { canUndo: false },
    on: () => () => {},
    /** @param {object} next */
    loadComic(next) { this.comic = next; },
  };
}

/**
 * The window's channel, with one other window (or none) holding a comic open.
 * src/save/ui.js's createOpenComics asks on this channel and waits ASK_MS for an
 * answer; here the answer comes on the next turn, exactly as a window's would.
 * @param {string | null} openId the comic the other window has open
 */
function channelHolding(openId = null) {
  return class FakeChannel {
    constructor() { this.listeners = new Set(); }
    addEventListener(type, fn) { this.listeners.add(fn); }
    removeEventListener(type, fn) { this.listeners.delete(fn); }
    close() {}
    postMessage(data) {
      if (!openId || !data || data.type !== 'who-has' || data.id !== openId) return;
      const event = { data: { type: 'it-is-here', token: data.token } };
      setTimeout(() => this.listeners.forEach((fn) => fn(event)), 0);
    }
  };
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const recoverDialog = () => /** @type {HTMLDialogElement} */ (document.getElementById('recover-dialog'));
const comicsDialog = () => /** @type {HTMLDialogElement} */ (document.getElementById('comics-dialog'));

/** Answer the welcome box the way a press on one of its buttons does. */
function answer(value) {
  const dialog = recoverDialog();
  dialog.returnValue = value;
  dialog.dispatchEvent(new Event('close'));
}


/**
 * Save these titles oldest first (the last is the newest), start the app on the
 * newest, and answer the welcome box.
 *
 * `otherWindow` names a comic another window of the app has open: the window's
 * channel answers for that one from then on, and for nothing else.
 * `channel` is a channel class of the test's own, for an answer that changes
 * while the question is up (the second ask, right before the bin).
 * @param {string[]} titles
 * @param {{ reply?: string, say?: (text: string, opts?: object) => boolean | void, otherWindow?: string, channel?: typeof BroadcastChannel | null }} [options]
 */
async function start(titles, { reply = 'open', say = realSay, otherWindow = null, channel = null } = {}) {
  const store = await openStore();
  const comics = [];
  for (const title of titles) {
    const comic = createComic(title);
    await store.save(comic);
    comics.push(comic);
    await sleep(3);
  }
  // Before the app's save code runs, because that is when the window's channel
  // is made (createOpenComics), and the channel it is given is the one it keeps.
  const held = otherWindow ? comics.find((comic) => comic.title === otherWindow) : null;
  globalThis.BroadcastChannel = channel || channelHolding(held ? held.id : null);
  const editor = fakeEditor(createComic('Not yet opened'));
  const { setupSaving } = await import('../../src/save/ui.js');
  const starting = setupSaving(editor, store, { say });
  await vi.waitFor(() => expect(recoverDialog().open).toBe(true));
  answer(reply);
  await starting;
  return { store, editor, comics, newest: comics[comics.length - 1] };
}

async function openMyComics() {
  /** @type {HTMLButtonElement} */ (document.getElementById('my-comics')).click();
  await vi.waitFor(() => expect(comicsDialog().open).toBe(true));
}

/** The button with exactly these words in My comics' list. */
function listButton(words) {
  return [...comicsDialog().querySelectorAll('.comic-row button')].find((b) => b.textContent.trim() === words) || null;
}

/** The open delete question, once it is up. */
async function question() {
  let found = null;
  await vi.waitFor(() => {
    found = [...document.querySelectorAll('dialog')].find((d) => d.open && d.id === 'delete-dialog') || null;
    expect(found).not.toBeNull();
  });
  return /** @type {HTMLDialogElement} */ (found);
}

/** The real window's own channel, put back after each test. */
const realChannel = globalThis.BroadcastChannel;

beforeEach(() => {
  vi.resetModules();
  stubDialogs();
  // A fresh page for every test: each setupSaving binds its own buttons, and a
  // button left on the page by the last test would answer with the last test's
  // app, lists and all.
  document.body.textContent = '';
  document.body.innerHTML = PAGE;
  document.body.append(statusBox);
  localStorage.clear();
  // Whatever was on the line (a sticky problem caught late), off it again.
  statusClose.click();
  // A test that marks the page a phone must not mark it for the next one.
  delete document.documentElement.dataset.phone;
  globalThis.BroadcastChannel = channelHolding(null);
  driveStub.connected = () => false;
  driveStub.copyOf = async () => null;
  driveStub.trashCopy = async () => ({ ok: true, message: '' });
});

afterEach(() => {
  globalThis.BroadcastChannel = realChannel;
});

describe('a throw once the comic is in the bin, and the lists refuse again (finding 2)', () => {
  it('still says where the comic is, and puts the focus on a control on the page', async () => {
    const { say, calls } = recordingSay();
    const { store, newest } = await start(['Space Cats'], { say });
    await openMyComics();
    listButton('🗑️ Put this comic in the bin').click();
    const dialog = await question();

    // From here the row the list is built from is damaged, so building the list
    // throws — the throw the catch is for — and building it is exactly what the
    // catch asks for once more.
    const logged = [];
    const realError = console.error;
    console.error = (...args) => logged.push(args);
    const realList = store.list.bind(store);
    const realBinList = store.binList.bind(store);
    const realBin = store.bin.bind(store);
    let damaged = false;
    store.list = async () => {
      if (!damaged) return realList();
      return [{ get id() { throw new Error('the row is damaged'); } }];
    };
    // The damage starts the moment the comic is really in the bin, which is the
    // moment the list is built again.
    store.bin = async (...args) => {
      const at = await realBin(...args);
      damaged = true;
      return at;
    };
    try {
      dialog.close('delete');

      // The comic IS in the bin, and the child is told where to take it back from.
      await vi.waitFor(() => expect(calls.map(([text]) => text))
        .toContain('It is in the bin. You can take it back from the bin in 📚 My comics.'));

      // The focus still moves, and never falls to the page: a second refusal in
      // the catch used to leave an unhandled rejection and the focus where it was.
      await vi.waitFor(() => expect(document.activeElement).toBe(document.getElementById('my-comics')));
      expect(document.activeElement).not.toBe(document.body);

      // The comic really is in the bin, and the second refusal was reported.
      expect((await realBinList()).map((entry) => entry.id)).toEqual([newest.id]);
      expect(logged.some((args) => args.some((arg) => String(arg && arg.message) === 'the row is damaged'))).toBe(true);
    } finally {
      store.list = realList;
      store.binList = realBinList;
      store.bin = realBin;
      console.error = realError;
    }
  });
});

describe('isShown on a window with no checkVisibility (finding 4)', () => {
  it('is not shown for a control the page made invisible, even when it has a box', async () => {
    const { isShown } = await import('../../src/save/ui.js');
    // jsdom has no checkVisibility, so this is the older-window path, and it has
    // no layout either: the test gives the page the one thing that path asks —
    // a box — the way a real window has one for `visibility: hidden`.
    const body = document.body;
    const realBodyRects = body.getClientRects;
    body.getClientRects = () => [{ width: 100, height: 100 }];
    const holder = document.createElement('div');
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = '📚 My comics';
    holder.append(button);
    body.append(holder);
    const realRects = button.getClientRects;
    button.getClientRects = () => [{ width: 40, height: 20 }];

    try {
      // A control with a box and no rule against it is shown, as it always was.
      expect(isShown(button)).toBe(true);

      // A control the page made invisible keeps its box, and takes no focus.
      button.style.visibility = 'hidden';
      expect(isShown(button)).toBe(false);

      // Hidden is not the only answer: the same control, visible, is shown.
      button.style.visibility = 'visible';
      expect(isShown(button)).toBe(true);
    } finally {
      button.style.visibility = '';
      button.getClientRects = realRects;
      body.getClientRects = realBodyRects;
      holder.remove();
    }
  });
});
