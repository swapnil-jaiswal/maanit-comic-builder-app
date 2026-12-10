// @vitest-environment jsdom
/**
 * The two stamps 📚 My comics writes, and when (review round 3 of PR 51).
 *
 * The comics bin's stamp is what the clock message is measured against, so it
 * only vouches for a check that really happened: a purge that threw must leave
 * the old stamp alone, or the next open compares against a time nothing was
 * counted at and the gap that mattered is hidden.
 *
 * And the 🧺 My cast bin is checked at the same moments as the comics bin, so it
 * records its own stamp then too — opening the My cast bin later must not be
 * told the clock looks wrong for a gap My comics already counted.
 *
 * The page, the store and setupSaving are the real ones (test/ui/
 * fu-bincount-cast-open runs the same way); only <dialog> methods and the Drive
 * block are stand-ins.
 */
import 'fake-indexeddb/auto';
import { describe, it, expect, vi, beforeAll, beforeEach } from 'vitest';
import { openDatabase } from '../../src/core/assets.js';
import { CastStore } from '../../src/core/castStore.js';
import { ComicStore } from '../../src/save/projects.js';
import { createComic } from '../../src/format/comic.js';
import { readBinCheck, markBinCheck } from '../../src/save/ui.js';
import { readBinCheck as readCastBinCheck, markBinCheck as markCastBinCheck } from '../../src/packages/mychars/castBin.js';

const DAY = 24 * 60 * 60 * 1000;

const driveStub = vi.hoisted(() => ({
  refresh() {},
  connected: () => false,
  copyOf: async () => null,
  trashCopy: async () => ({ ok: true, message: '' }),
}));
vi.mock('../../src/save/drive/ui.js', () => ({ setupDrive: () => driveStub }));

/** The page 📚 My comics needs, as test/save/delete-fixes.test.js has it. */
const PAGE = `
  <button type="button" id="save-file">💾 Save a copy</button>
  <button type="button" id="open-file">📂 Open</button>
  <span class="saved" id="saved"></span>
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
      <div class="recent-list" data-list><p>Open a comic saved in this browser:</p></div>
      <div class="dialog-buttons"><button value="close">Close</button></div>
    </form>
  </dialog>
`;

/** Any element the app asks the page for: it exists and does nothing. */
function fakeElement() {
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
  };
  return new Proxy(target, {
    get: (obj, key) => (key in obj ? obj[key] : () => {}),
    set: (obj, key, value) => {
      obj[key] = value;
      return true;
    },
  });
}

const elements = new Map();
const realGetById = document.getElementById.bind(document);
/** @param {string} id */
function getById(id) {
  if (!elements.has(id)) elements.set(id, fakeElement());
  return realGetById(id) || elements.get(id);
}

/** jsdom has no <dialog> methods: stand in for the browser's own. */
function stubDialogs() {
  const proto = document.createElement('dialog').constructor.prototype;
  if (!proto.showModal) {
    proto.showModal = function showModal() { this.open = true; };
    proto.close = function close(value) {
      if (value !== undefined) this.returnValue = value;
      this.open = false;
      this.dispatchEvent(new Event('close'));
    };
  }
}

/** The window's channel: no other window has anything open. */
class QuietChannel {
  constructor() { this.listeners = new Set(); }
  addEventListener(type, fn) { this.listeners.add(fn); }
  removeEventListener(type, fn) { this.listeners.delete(fn); }
  close() {}
  postMessage() {}
}

/** An editor that remembers the comic it was given. */
function fakeEditor(comic) {
  return {
    comic,
    assets: { has: async () => false, get: async () => null, delete: async () => {}, url: async () => null },
    stack: { canUndo: false },
    on: () => () => {},
    loadComic(next) { this.comic = next; },
  };
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const recoverDialog = () => document.getElementById('recover-dialog');
const comicsDialog = () => document.getElementById('comics-dialog');

beforeAll(() => {
  stubDialogs();
  document.body.innerHTML = PAGE;
  document.getElementById = getById;
});

beforeEach(async () => {
  document.body.textContent = '';
  document.body.innerHTML = PAGE;
  localStorage.clear();
  globalThis.BroadcastChannel = QuietChannel;
  // The cast store the app will open, emptied: each test starts from nothing.
  const db = await openDatabase();
  const store = new CastStore(db);
  for (const row of await store.tx('readonly', (s) => s.getAll())) {
    await new Promise((resolve, reject) => {
      const tx = db.transaction('cast', 'readwrite');
      tx.objectStore('cast').delete(row.castId);
      tx.oncomplete = resolve;
      tx.onerror = () => reject(tx.error);
    });
  }
});

/**
 * Start the app on a new comic and answer the welcome box, without opening
 * 📚 My comics yet. `failing` makes the comics bin's check throw.
 * @param {{ failing?: boolean }} [options]
 */
async function startApp({ failing = false } = {}) {
  const db = await openDatabase();
  const store = new ComicStore(db, { requests: null });
  await store.save(createComic('Not yet opened'));
  if (failing) {
    store.purgeBin = async () => { throw new Error('the store would not open'); };
  }
  const editor = fakeEditor(createComic('Not yet opened'));
  const { setupSaving } = await import('../../src/save/ui.js');
  const starting = setupSaving(editor, store, { say: () => true });
  await vi.waitFor(() => expect(recoverDialog().open).toBe(true));
  recoverDialog().returnValue = 'open';
  recoverDialog().dispatchEvent(new Event('close'));
  await starting;
  await sleep(5);
  return { store, editor };
}

/** Open 📚 My comics and wait for it. */
async function openMyComics() {
  /** @type {HTMLButtonElement} */ (document.getElementById('my-comics')).click();
  await vi.waitFor(() => expect(comicsDialog().open).toBe(true));
}

describe('the comics bin stamp', () => {
  it('is not written by a check that threw', async () => {
    await startApp({ failing: true });
    const old = Date.now() - 5 * DAY;
    markBinCheck(old);

    await openMyComics();

    // Nothing was counted, so nothing is vouched for: the next open still sees
    // the gap it was owed.
    expect(readBinCheck().at).toBe(old);
  });

  it('is written once the check resolves', async () => {
    await startApp();
    const old = Date.now() - 5 * DAY;
    markBinCheck(old);

    await openMyComics();

    expect(readBinCheck().at).toBeGreaterThan(old + DAY);
  });
});

describe('the My cast bin stamp', () => {
  it('is written when My comics opens and checks the cast bin', async () => {
    // The start-up check has already run; a stamp left back at an old time is
    // the state a page reaches on an older build, and this open must clear it.
    await startApp();
    const old = Date.now() - 5 * DAY;
    markCastBinCheck(old);
    expect(readCastBinCheck().at).toBe(old);

    await openMyComics();

    // Otherwise opening the My cast bin would say the clock looks wrong for a
    // gap this check already counted.
    expect(readCastBinCheck().at).toBeGreaterThan(old + DAY);
  });
});
