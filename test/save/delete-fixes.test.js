// @vitest-environment jsdom
/**
 * The bin's first review round (PR 40, from DeepSeek, Sol and Opus), the fixes
 * that need the page, the store and — for the line the child reads — the real
 * status line:
 *
 * 1. A comic open in another window is refused BEFORE the child is asked
 *    (src/save/ui.js, binSaved), and before the editor moves away from the open
 *    one, and is asked again right before the bin (binOpenSaved).
 * 2. A Drive copy that could not be moved is said in the SAME line as the Undo
 *    offer, so it can never take the Undo button off the screen.
 * 3. Undo that cannot open the comic says so, and shows the list as it is.
 * 4. A second press of a bin button, while the first is on its way, does
 *    nothing: one question, one bin.
 * 5. The focus never falls to the page: the next row's bin button, then the
 *    bin's line, then 📚 My comics; the Undo button while it shows; and after
 *    Undo, 📚 My comics on a laptop or the phone's ⋯ More.
 * 8. Undo after binning the ONLY comic takes away the blank "My comic" made for
 *    the switch, when it was never worked on.
 *
 * src/main.js is imported for real, as in test/main-status-line.test.js: the
 * start-up that builds the editor is stubbed and parked (loadPackages never
 * answers), so the say() here is the very one the app uses — with its ✖ and its
 * one button — and not a stand-in. The store is the real ComicStore on
 * fake-indexeddb, and the Drive block is a stub, as in delete-comics.test.js.
 */
import 'fake-indexeddb/auto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest';
import { ComicStore } from '../../src/save/projects.js';
import { createComic, createObject } from '../../src/format/comic.js';

/** The phone shell's own rules, so a test can hide a button the way the app does. */
const SHELL_CSS = readFileSync(join(process.cwd(), 'src/ui/mobile-shell.css'), 'utf8');

/**
 * The shell's own rule that folds ONE of its two ⋯ More buttons away in
 * portrait, taken out of src/ui/mobile-shell.css. The whole file sits inside the
 * phone media query and jsdom has no matchMedia to judge one by, so the test puts
 * the rule in the page without that guard — the selector and the declaration are
 * the stylesheet's own, and a file that stopped saying this fails here.
 */
const HIDE_MOB_MORE = (() => {
  const rule = /html\[data-phone='portrait'\][^{]*#mob-more\s*\{([^}]*)\}/.exec(SHELL_CSS);
  if (!rule) throw new Error('mobile-shell.css no longer hides #mob-more on a portrait phone');
  if (!/display\s*:\s*none/.test(rule[1])) throw new Error('the shell no longer hides #mob-more with display: none');
  return `html[data-phone='portrait'] #mob-more {${rule[1]}}`;
})();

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

/**
 * The window's channel, answering only the who-has calls `shouldAnswer` says
 * yes to. Counted from the moment the channel is made, so a test can answer a
 * later ask differently: the second one, right before the bin, or the one the
 * blank is asked about (review round 2, fix 3).
 * @param {(id: string) => boolean} shouldAnswer
 */
function channelAnswering(shouldAnswer) {
  return class FakeChannel {
    constructor() { this.listeners = new Set(); }
    addEventListener(type, fn) { this.listeners.add(fn); }
    removeEventListener(type, fn) { this.listeners.delete(fn); }
    close() {}
    postMessage(data) {
      if (!data || data.type !== 'who-has' || !shouldAnswer(data.id)) return;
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

/** The row's 🗑️ button with these words ("Put in the bin", or the open one's). */
function binButtonOf(row, words = '🗑️ Put in the bin') {
  return /** @type {HTMLButtonElement | null} */ (
    [...row.querySelectorAll('button')].find((b) => b.textContent.trim() === words) || null
  );
}

/** The row whose text contains `title`. */
function rowOf(title) {
  return [...comicsDialog().querySelectorAll('.comic-row')].find((r) => r.textContent.includes(title)) || null;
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

/** The delete question, if it is up at this moment. */
const questionOpen = () => Boolean([...document.querySelectorAll('dialog')].find((d) => d.open && d.id === 'delete-dialog'));

/** The status line's own button (the bin's Undo), as main.js builds it. */
function statusAction() {
  return [...statusBox.children].find((el) => el.classList && el.classList.contains('status-action')) || null;
}

/** The tick box in the delete question, by its words. */
function tickBox(dialog) {
  const label = [...dialog.querySelectorAll('label')].find((l) => l.textContent.includes('Also move the Drive copy'));
  return label ? /** @type {HTMLInputElement | null} */ (label.querySelector('input[type="checkbox"]')) : null;
}

const binnedIds = async (store) => (await store.binList()).map((e) => e.id);
const listedIds = async (store) => (await store.list()).map((e) => e.id);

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

describe('a comic open in another window (fix 1)', () => {
  it('is refused before the child is asked, so the question never comes up', async () => {
    const say = vi.fn(() => true);
    const { store } = await start(['Old one', 'Space Cats'], { say, otherWindow: 'Old one' });
    await openMyComics();

    /** @type {HTMLButtonElement} */ ([...rowOf('Old one').querySelectorAll('button')]
      .find((b) => b.textContent.trim() === '🗑️ Put in the bin')).click();

    await vi.waitFor(() => expect(say).toHaveBeenCalledWith('That comic is open in another window.'));
    // Not asked and then refused: there is no question at all, and the row stays.
    await sleep(20);
    expect(questionOpen()).toBe(false);
    expect(rowOf('Old one')).not.toBeNull();
    expect(await binnedIds(store)).toEqual([]);
  });

  it('is refused before the child is asked, so the question never comes up', async () => {
    const say = vi.fn(() => true);
    const { store, editor, newest } = await start(['Old one', 'Space Cats'], { say, otherWindow: 'Space Cats' });
    await openMyComics();

    listButton('🗑️ Put this comic in the bin').click();

    await vi.waitFor(() => expect(say).toHaveBeenCalledWith('That comic is open in another window.'));
    await sleep(20);
    // Asked and then refused spent a press on a question whose answer could
    // not have changed anything (round 2, fix 3): there is no question at all.
    expect(questionOpen()).toBe(false);
    // The child's comic is still theirs: not binned, still on screen.
    expect(await binnedIds(store)).toEqual([]);
    expect(editor.comic.id).toBe(newest.id);
    expect(rowOf('Space Cats')).not.toBeNull();
    // And no Undo offer, because nothing happened.
    expect(say.mock.calls.some(([text]) => String(text).includes('Undo?'))).toBe(false);
  });
});

describe("the Undo line (fix 2)", () => {
  it('carries a Drive failure in its own words, so the Undo button still shows', async () => {
    driveStub.connected = () => true;
    driveStub.copyOf = async () => ({ fileId: 'f1', title: 'Space Cats' });
    driveStub.trashCopy = async () => ({ ok: false, message: 'Ask a grown-up to connect Drive again.' });
    const { store, newest } = await start(['Space Cats']);

    await openMyComics();
    listButton('🗑️ Put this comic in the bin').click();
    const dialog = await question();
    await vi.waitFor(() => expect(tickBox(dialog)).not.toBeNull());
    tickBox(dialog).checked = true;
    dialog.close('delete');

    // The real say() builds one line with the good news, the problem and Undo.
    await vi.waitFor(() => {
      expect(statusText.textContent).toBe('Moved to the bin. The Drive copy could not be moved. Undo?');
    });
    expect(await binnedIds(store)).toEqual([newest.id]);
    // The problem did not become a sticky line of its own, so Undo is on screen.
    const undo = statusAction();
    expect(undo).not.toBeNull();
    expect(undo.hidden).toBe(false);
    expect(undo.textContent).toMatch(/Undo/);
    expect(statusBox.hidden).toBe(false);
    expect(statusClose.hidden).toBe(false);

    // And the button still works.
    undo.click();
    await vi.waitFor(async () => expect(await binnedIds(store)).toEqual([]));
  });

  it('says the good news in the same line when the Drive copy did move', async () => {
    driveStub.connected = () => true;
    driveStub.copyOf = async () => ({ fileId: 'f1', title: 'Space Cats' });
    driveStub.trashCopy = async () => ({ ok: true, message: '' });
    await start(['Space Cats']);

    await openMyComics();
    listButton('🗑️ Put this comic in the bin').click();
    const dialog = await question();
    await vi.waitFor(() => expect(tickBox(dialog)).not.toBeNull());
    tickBox(dialog).checked = true;
    dialog.close('delete');

    await vi.waitFor(() => {
      expect(statusText.textContent).toBe("Moved to the bin, and the Drive copy to Drive's Trash. Undo?");
    });
    expect(statusAction().hidden).toBe(false);
  });
});

describe('Undo that cannot open the comic (fix 3)', () => {
  it('says so, and shows the list as it really is', async () => {
    const say = vi.fn(() => true);
    const { store, newest } = await start(['Space Cats'], { say });
    await openMyComics();
    listButton('🗑️ Put this comic in the bin').click();
    (await question()).close('delete');

    let undone = null;
    await vi.waitFor(async () => {
      expect(await binnedIds(store)).toEqual([newest.id]);
      undone = say.mock.calls.find(([text]) => text === 'Moved to the bin. Undo?');
      expect(undone).toBeTruthy();
    });
    // The comic comes back out of the bin, but cannot be read: the child is
    // told, instead of Undo doing nothing at all.
    const realLoad = store.load.bind(store);
    store.load = async (id) => (id === newest.id ? null : realLoad(id));
    await undone[1].action.run();

    expect(say).toHaveBeenCalledWith('That comic could not be opened.', { sticky: true });
    // The lists were built again: it is out of the bin and back in My comics.
    expect(await binnedIds(store)).toEqual([]);
    expect(rowOf('Space Cats')).not.toBeNull();
    expect(comicsDialog().querySelector('.bin-row')).toBeNull();
  });
});

describe('a second press while the first is on its way (fix 4)', () => {
  it('asks once and bins once', async () => {
    const say = vi.fn(() => true);
    const { store } = await start(['Old one', 'Space Cats'], { say });
    await openMyComics();

    const calls = [];
    const realBin = store.bin.bind(store);
    store.bin = async (id, options) => {
      calls.push(id);
      return realBin(id, options);
    };

    const button = /** @type {HTMLButtonElement} */ ([...rowOf('Old one').querySelectorAll('button')]
      .find((b) => b.textContent.trim() === '🗑️ Put in the bin'));
    // A double tap: both presses land before the question has been answered.
    button.click();
    button.click();

    await question();
    // One question, not two: the second press did nothing at all.
    expect([...document.querySelectorAll('dialog')].filter((d) => d.open && d.id === 'delete-dialog').length).toBe(1);
    [...document.querySelectorAll('dialog')].find((d) => d.open && d.id === 'delete-dialog').close('delete');

    await vi.waitFor(() => expect(calls.length).toBeGreaterThan(0));
    await sleep(50);
    expect(calls.length).toBe(1);
    expect((await binnedIds(store)).length).toBe(1);
  });
});

describe('the focus never falls to the page (fix 5)', () => {
  it('goes to the next row after a comic is put in the bin', async () => {
    await start(['Oldest', 'Middle', 'Space Cats']);
    await openMyComics();

    /** @type {HTMLButtonElement} */ ([...rowOf('Oldest').querySelectorAll('button')]
      .find((b) => b.textContent.trim() === '🗑️ Put in the bin')).click();
    (await question()).close('delete');

    // The row's own button has the focus (its 📖 name or its 🗑️ bin): waited
    // for, because the focus is moved once the new rows are built.
    await vi.waitFor(() => {
      const now = /** @type {HTMLElement} */ (document.activeElement);
      expect(now.classList.contains('comic-open') || now.classList.contains('comic-bin')).toBe(true);
    });
    const focused = /** @type {HTMLElement} */ (document.activeElement);
    expect(focused).not.toBe(document.body);
    // The row that took the deleted one's place.
    expect(focused.closest('.comic-row').textContent).toContain('Middle');
  });

  it('goes to the Undo button when the open comic is put in the bin', async () => {
    await start(['Old one', 'Space Cats']);
    await openMyComics();
    listButton('🗑️ Put this comic in the bin').click();
    (await question()).close('delete');
    await vi.waitFor(() => expect(statusAction().hidden).toBe(false));

    const focused = /** @type {HTMLElement} */ (document.activeElement);
    expect(focused).toBe(statusAction());
    expect(document.body).not.toBe(focused);
  });

  it('on a phone, after Undo, goes to the ⋯ More button', async () => {
    document.documentElement.dataset.phone = 'yes';
    const { store, editor, newest } = await start(['Space Cats']);
    await openMyComics();
    listButton('🗑️ Put this comic in the bin').click();
    (await question()).close('delete');
    await vi.waitFor(async () => expect(await binnedIds(store)).toEqual([newest.id]));
    await vi.waitFor(() => expect(statusAction().hidden).toBe(false));

    statusAction().click();
    await vi.waitFor(() => expect(editor.comic.id).toBe(newest.id));
    await vi.waitFor(() => expect(document.activeElement).toBe(document.getElementById('mob-more')));
    expect(document.activeElement).not.toBe(document.body);
  });

  it('on a laptop, after Undo, goes to 📚 My comics', async () => {
    const { store, editor, newest } = await start(['Space Cats']);
    await openMyComics();
    listButton('🗑️ Put this comic in the bin').click();
    (await question()).close('delete');
    await vi.waitFor(async () => expect(await binnedIds(store)).toEqual([newest.id]));
    await vi.waitFor(() => expect(statusAction().hidden).toBe(false));

    statusAction().click();
    await vi.waitFor(() => expect(editor.comic.id).toBe(newest.id));
    await vi.waitFor(() => expect(document.activeElement).toBe(document.getElementById('my-comics')));
  });
});

describe('the blank "My comic" made for the switch (fix 8)', () => {
  it('is taken away again when Undo brings the only comic back', async () => {
    const say = vi.fn(() => true);
    const { store, editor, newest } = await start(['Space Cats'], { say });
    await openMyComics();
    listButton('🗑️ Put this comic in the bin').click();
    (await question()).close('delete');

    let undone = null;
    await vi.waitFor(async () => {
      expect(await binnedIds(store)).toEqual([newest.id]);
      undone = say.mock.calls.find(([text]) => text === 'Moved to the bin. Undo?');
      expect(undone).toBeTruthy();
    });
    // The editor is on a blank "My comic" that was never drawn on.
    expect(editor.comic.title).toBe('My comic');
    expect((await listedIds(store)).length).toBe(1);
    const blankId = editor.comic.id;

    await undone[1].action.run();
    await vi.waitFor(() => expect(editor.comic.id).toBe(newest.id));
    // Back to one comic: the child's own, and nothing they did not make. The
    // blank went to the BIN rather than out of the browser, so a guess that was
    // wrong costs a look in the bin, not the comic (round 2, fix 1).
    expect(await listedIds(store)).toEqual([newest.id]);
    expect(await binnedIds(store)).toEqual([blankId]);
  });

  it('is kept when the child has drawn on it', async () => {
    const say = vi.fn(() => true);
    const { store, editor, newest } = await start(['Space Cats'], { say });
    await openMyComics();
    listButton('🗑️ Put this comic in the bin').click();
    (await question()).close('delete');

    let undone = null;
    await vi.waitFor(async () => {
      expect(await binnedIds(store)).toEqual([newest.id]);
      undone = say.mock.calls.find(([text]) => text === 'Moved to the bin. Undo?');
      expect(undone).toBeTruthy();
    });
    // The blank is worked on: a row the child has touched is theirs to keep.
    const blankId = editor.comic.id;
    editor.comic.pages[0].objects.push(createObject('caption', { text: 'My own words' }));
    await store.save(editor.comic);

    await undone[1].action.run();
    await vi.waitFor(() => expect(editor.comic.id).toBe(newest.id));
    expect(await listedIds(store)).toContain(blankId);
  });
});

describe('a blank drawn on while the bin is still at work (round 2, fix 1)', () => {
  it('is NOT taken for the blank, so Undo keeps the drawing', async () => {
    const say = vi.fn(() => true);
    const { store, editor, newest } = await start(['Space Cats'], { say });
    await openMyComics();
    // The child draws on the blank and their stroke is saved, while the list,
    // the bin and Drive are still on their way: the old code read the blank
    // back AFTER all that, so it took the drawing for the blank itself and Undo
    // binned it.
    const realBin = store.bin.bind(store);
    store.bin = async (id, options) => {
      const answer = await realBin(id, options);
      if (id === newest.id && answer) {
        editor.comic.pages[0].objects.push(createObject('caption', { text: 'My own words' }));
        await store.save(editor.comic);
      }
      return answer;
    };

    listButton('🗑️ Put this comic in the bin').click();
    (await question()).close('delete');

    let undone = null;
    await vi.waitFor(async () => {
      expect(await binnedIds(store)).toEqual([newest.id]);
      undone = say.mock.calls.find(([text]) => text === 'Moved to the bin. Undo?');
      expect(undone).toBeTruthy();
    });
    const drawnId = editor.comic.id;
    expect((await store.load(drawnId)).pages[0].objects).toHaveLength(1);

    await undone[1].action.run();
    await vi.waitFor(() => expect(editor.comic.id).toBe(newest.id));
    // The drawn comic still exists, in My comics, and is not in the bin.
    expect(await listedIds(store)).toContain(drawnId);
    expect(await binnedIds(store)).not.toContain(drawnId);
    expect((await store.load(drawnId)).pages[0].objects).toHaveLength(1);
  });

  it('is left alone when another window has it open', async () => {
    // The bin asks after the child's comic (twice) and then about the blank:
    // only the last answer is "yes", so the blank is not the editor's to take.
    let asks = 0;
    const channel = channelAnswering(() => { asks += 1; return asks === 3; });
    const say = vi.fn(() => true);
    const { store, editor, newest } = await start(['Space Cats'], { say, channel });
    await openMyComics();
    listButton('🗑️ Put this comic in the bin').click();
    (await question()).close('delete');

    let undone = null;
    await vi.waitFor(async () => {
      expect(await binnedIds(store)).toEqual([newest.id]);
      undone = say.mock.calls.find(([text]) => text === 'Moved to the bin. Undo?');
      expect(undone).toBeTruthy();
    });
    const blankId = editor.comic.id;

    await undone[1].action.run();
    await vi.waitFor(() => expect(editor.comic.id).toBe(newest.id));
    // Still there, and still in My comics: another window may be working on it.
    expect(await listedIds(store)).toContain(blankId);
    expect(await binnedIds(store)).not.toContain(blankId);
  });
});

describe('a row that is not open, with Drive failing (round 2, fix 2)', () => {
  it('says the bin news and the problem in ONE sticky line', async () => {
    driveStub.connected = () => true;
    driveStub.copyOf = async () => ({ fileId: 'f1', title: 'Old one' });
    driveStub.trashCopy = async () => ({ ok: false, message: 'Ask a grown-up to connect Drive again.' });
    const { store, comics } = await start(['Old one', 'Space Cats']);

    await openMyComics();
    binButtonOf(rowOf('Old one')).click();
    const dialog = await question();
    await vi.waitFor(() => expect(tickBox(dialog)).not.toBeNull());
    tickBox(dialog).checked = true;
    dialog.close('delete');

    // The real say() rules: a sticky line cannot stand over another, and two
    // lines in the same tick are one line. Both facts must be in it.
    await vi.waitFor(() => expect(statusText.textContent).toContain('is in the bin'));
    expect(statusText.textContent).toBe(
      '"Old one" is in the bin, so you can take it back for 30 days. The Drive copy could not be moved.',
    );
    // Sticky (the ✖ is up), and it is not just the failure on its own.
    expect(statusClose.hidden).toBe(false);
    expect(await binnedIds(store)).toEqual([comics[0].id]);
  });
});

describe('the refused bin, once the editor has moved (round 2, fix 3)', () => {
  it('puts the child back on their own comic when the second ask refuses', async () => {
    // The first ask (before the question) says no; the second, right before the
    // bin, says yes: another window opened it while the question was up.
    let asks = 0;
    const channel = channelAnswering(() => { asks += 1; return asks === 2; });
    const say = vi.fn(() => true);
    const { store, editor, newest } = await start(['Space Cats'], { say, channel });
    await openMyComics();
    listButton('🗑️ Put this comic in the bin').click();
    (await question()).close('delete');

    await vi.waitFor(() => expect(say).toHaveBeenCalledWith('That comic is open in another window.', { sticky: true }));
    // Their own comic is on screen again, and the blank made for the move is
    // taken away again (into the bin), not left as a stray "My comic".
    expect(editor.comic.id).toBe(newest.id);
    expect(await listedIds(store)).toEqual([newest.id]);
    expect(await binnedIds(store)).not.toContain(newest.id);
    expect(rowOf('My comic')).toBeNull();
    expect(rowOf('Space Cats')).not.toBeNull();
  });

  it('puts the child back on their own comic when the store bins nothing', async () => {
    const say = vi.fn(() => true);
    const { store, editor, newest } = await start(['Space Cats'], { say });
    await openMyComics();
    // The row is gone from the store by the time the bin is asked (deleted in
    // another window): nothing is binned, and the child must not be left on a
    // blank while their own comic is still listed.
    const realBin = store.bin.bind(store);
    store.bin = async (id, options) => (id === newest.id ? null : realBin(id, options));

    listButton('🗑️ Put this comic in the bin').click();
    (await question()).close('delete');

    await vi.waitFor(() => expect(say).toHaveBeenCalledWith(
      'That comic could not be put in the bin. Please try again.', { sticky: true },
    ));
    expect(editor.comic.id).toBe(newest.id);
    expect(await listedIds(store)).toEqual([newest.id]);
    expect(rowOf('My comic')).toBeNull();
  });
});

describe('the focus after Undo, on every way out (round 2, fix 4)', () => {
  it('goes to the ⋯ More button the phone is actually showing', async () => {
    document.documentElement.dataset.phone = 'yes';
    // The phone shell's two bars: one ⋯ More is on the page, the other is not.
    const topMore = document.createElement('button');
    topMore.type = 'button';
    topMore.id = 'top-more';
    topMore.textContent = '⋯ More';
    document.body.append(topMore);
    /** @type {HTMLElement} */ (document.getElementById('mob-more')).hidden = true;

    const { store, editor, newest } = await start(['Space Cats']);
    await openMyComics();
    listButton('🗑️ Put this comic in the bin').click();
    (await question()).close('delete');
    await vi.waitFor(async () => expect(await binnedIds(store)).toEqual([newest.id]));
    await vi.waitFor(() => expect(statusAction().hidden).toBe(false));

    statusAction().click();
    await vi.waitFor(() => expect(editor.comic.id).toBe(newest.id));
    await vi.waitFor(() => expect(document.activeElement).toBe(topMore));
    expect(document.activeElement).not.toBe(document.body);
  });

  it('builds the list again and moves the focus when the store refuses to read the comic', async () => {
    const say = vi.fn(() => true);
    const { store, editor, newest } = await start(['Space Cats'], { say });
    await openMyComics();
    listButton('🗑️ Put this comic in the bin').click();
    (await question()).close('delete');

    let undone = null;
    await vi.waitFor(async () => {
      expect(await binnedIds(store)).toEqual([newest.id]);
      undone = say.mock.calls.find(([text]) => text === 'Moved to the bin. Undo?');
      expect(undone).toBeTruthy();
    });
    // Undo comes out of the bin, then the store refuses to read it back.
    const realLoad = store.load.bind(store);
    store.load = async (id) => {
      if (id === newest.id) throw new Error('the store said no');
      return realLoad(id);
    };

    await undone[1].action.run();
    await vi.waitFor(() => expect(say).toHaveBeenCalledWith(
      'That comic could not come back. Please try again.', { sticky: true },
    ));
    // It is out of the bin and back in the list, and the focus is on a control.
    expect(await binnedIds(store)).toEqual([]);
    expect(rowOf('Space Cats')).not.toBeNull();
    expect(document.activeElement).not.toBe(document.body);
    expect(editor.comic.id).not.toBe(newest.id);
  });
});

describe('the nits of round 2 (fix 5)', () => {
  it('puts the focus on the next row\'s 🗑️ bin button, as its words say', async () => {
    await start(['Oldest', 'Middle', 'Space Cats']);
    await openMyComics();
    binButtonOf(rowOf('Oldest')).click();
    (await question()).close('delete');

    await vi.waitFor(() => {
      const now = /** @type {HTMLElement} */ (document.activeElement);
      expect(now.classList.contains('comic-bin')).toBe(true);
    });
    const focused = /** @type {HTMLElement} */ (document.activeElement);
    expect(focused.closest('.comic-row').textContent).toContain('Middle');
  });

  it('answers "no" when the question is taken off the page, so the next press still asks', async () => {
    await start(['Old one', 'Middle', 'Space Cats']);
    await openMyComics();

    binButtonOf(rowOf('Old one')).click();
    const dialog = await question();
    // Taken off the page without a close event at all: the question is gone,
    // and the press that asked it must not leave the list's `binning` flag up
    // for the rest of the session.
    dialog.remove();
    await sleep(30);

    binButtonOf(rowOf('Middle')).click();
    const again = await question();
    expect(again).not.toBeNull();
    expect(questionOpen()).toBe(true);
    again.close('cancel');
  });
});

describe('the ⋯ More the shell is really showing (round 3, fix 1)', () => {
  it('goes to the one the phone shows, when the other is hidden only by CSS', async () => {
    document.documentElement.dataset.phone = 'portrait';
    // The shell's OWN rule, in the page: in portrait it folds the bottom bar's
    // ⋯ More away with `display: none`, not with the `hidden` attribute
    // (src/ui/mobile-shell.css), so the attribute says nothing about which
    // button the child can press.
    const style = document.createElement('style');
    style.textContent = HIDE_MOB_MORE;
    document.head.append(style);
    const topMore = document.createElement('button');
    topMore.type = 'button';
    topMore.id = 'top-more';
    topMore.textContent = '⋯ More';
    document.body.append(topMore);
    const mobMore = document.getElementById('mob-more');
    expect(mobMore.hidden).toBe(false);
    expect(getComputedStyle(mobMore).display).toBe('none');

    const { store, editor, newest } = await start(['Space Cats']);
    await openMyComics();
    listButton('🗑️ Put this comic in the bin').click();
    (await question()).close('delete');
    await vi.waitFor(async () => expect(await binnedIds(store)).toEqual([newest.id]));
    await vi.waitFor(() => expect(statusAction().hidden).toBe(false));

    statusAction().click();
    await vi.waitFor(() => expect(editor.comic.id).toBe(newest.id));
    // The one the shell is showing, not the one CSS folded away — and not the
    // ➕ Add button that stood in for it.
    await vi.waitFor(() => expect(document.activeElement).toBe(topMore));
    expect(document.activeElement).not.toBe(document.body);
  });
});

describe('the way back to the child\'s own comic that fails (round 3, fix 2)', () => {
  it('says the comic could not be opened, in ONE sticky line, when the store throws', async () => {
    const started = await start(['Space Cats']);
    const { store, editor, newest } = started;
    await openMyComics();
    // The bin takes nothing, so the editor has to go back; on the way back the
    // store refuses to read the child's comic at all.
    const realLoad = store.load.bind(store);
    store.load = async (id) => {
      if (id === newest.id) throw new Error('the store said no');
      return realLoad(id);
    };
    store.bin = async () => null;

    listButton('🗑️ Put this comic in the bin').click();
    (await question()).close('delete');

    await vi.waitFor(() => expect(statusText.textContent).toBe(
      'That comic could not be opened. It is still in My comics.',
    ));
    // Sticky, and it is the reason: the bin's own line is not said over it.
    expect(statusClose.hidden).toBe(false);
    expect(statusText.textContent).not.toContain('could not be put in the bin');
    // Left on the blank the move made — it was never the child's, but it is all
    // there is — and it was NOT taken away, because there was nothing to take
    // them back to.
    expect(editor.comic.id).not.toBe(newest.id);
    expect(await listedIds(store)).toContain(editor.comic.id);
    expect(await listedIds(store)).toContain(newest.id);
    expect(await binnedIds(store)).not.toContain(newest.id);
  });

  it('says the comic is not here any more when it cannot be read back', async () => {
    const { store, editor, newest } = await start(['Space Cats']);
    await openMyComics();
    const realLoad = store.load.bind(store);
    store.load = async (id) => (id === newest.id ? null : realLoad(id));
    store.bin = async () => null;

    listButton('🗑️ Put this comic in the bin').click();
    (await question()).close('delete');

    await vi.waitFor(() => expect(statusText.textContent).toBe('That comic is not here any more.'));
    expect(statusClose.hidden).toBe(false);
    expect(editor.comic.id).not.toBe(newest.id);
    expect(await binnedIds(store)).not.toContain(newest.id);
  });

  it('says the comic could not be opened when the switch back is refused', async () => {
    const { store, editor, newest } = await start(['Space Cats']);
    await openMyComics();
    // The store takes nothing in the bin, and then refuses the save that would
    // put the editor back on the child's comic (switchTo's way of moving).
    const realSave = store.save.bind(store);
    const realBin = store.bin.bind(store);
    let refuse = false;
    store.save = async (comic, options) => {
      if (refuse && comic.id === newest.id) throw new Error('the store said no');
      return realSave(comic, options);
    };
    store.bin = async (id, options) => {
      if (id !== newest.id) return realBin(id, options);
      refuse = true;
      return null;
    };

    listButton('🗑️ Put this comic in the bin').click();
    (await question()).close('delete');

    await vi.waitFor(() => expect(statusText.textContent).toBe(
      'That comic could not be opened. It is still in My comics.',
    ));
    expect(statusClose.hidden).toBe(false);
    // The editor stayed where it was, and the comic is still in My comics to be
    // opened again — never in the bin.
    expect(editor.comic.id).not.toBe(newest.id);
    expect(await listedIds(store)).toContain(newest.id);
    expect(await listedIds(store)).toContain(editor.comic.id);
    expect(await binnedIds(store)).not.toContain(newest.id);
  });
});

describe('a store that throws while the editor is away (round 3, fix 3)', () => {
  it('puts the child back on their own comic instead of leaving them on a blank', async () => {
    const { store, editor, newest } = await start(['Space Cats']);
    await openMyComics();
    const realBin = store.bin.bind(store);
    store.bin = async (id, options) => {
      if (id === newest.id) throw new Error('the store said no');
      return realBin(id, options);
    };

    listButton('🗑️ Put this comic in the bin').click();
    (await question()).close('delete');

    // Back on the comic they came for, and it is not in the bin.
    await vi.waitFor(() => expect(editor.comic.id).toBe(newest.id));
    expect(await binnedIds(store)).not.toContain(newest.id);
    // The blank made for the move went with the return, so one comic is listed.
    expect(await listedIds(store)).toEqual([newest.id]);
    await vi.waitFor(() => expect(statusText.textContent).toBe(
      'That comic could not be put in the bin. Please try again.',
    ));
    expect(statusClose.hidden).toBe(false);
    // The lists were built again, and the focus did not fall to the page.
    expect(rowOf('Space Cats')).not.toBeNull();
    expect(document.activeElement).not.toBe(document.body);
  });
});
