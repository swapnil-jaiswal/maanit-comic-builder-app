// @vitest-environment jsdom
/**
 * The 🧺 My cast bin is counted at the SAME moments as the comics bin — app
 * start-up and 📚 My comics opening — not only when the My cast bin tab is drawn
 * (review round 2 of PR 51: an item whose time was up sat in a page that never
 * opened My cast, with its record and its pictures, for ever).
 *
 * The page, the store and setupSaving are the real ones (test/save/delete-fixes
 * runs the same way); the only stand-ins are the ones jsdom cannot give — <dialog>
 * methods — and the Drive block, which My comics draws through.
 */
import 'fake-indexeddb/auto';
import { describe, it, expect, vi, beforeAll, beforeEach } from 'vitest';
import { openDatabase } from '../../src/core/assets.js';
import { CastStore } from '../../src/core/castStore.js';
import { ComicStore, BIN_MS } from '../../src/save/projects.js';
import { createComic } from '../../src/format/comic.js';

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
 * Start the app on a new comic, answer the welcome box, and open 📚 My comics.
 * @returns {Promise<{ store: ComicStore, castStore: CastStore, editor: object }>}
 */
async function openMyComics() {
  const db = await openDatabase();
  const store = new ComicStore(db, { requests: null });
  await store.save(createComic('Not yet opened'));
  const castStore = new CastStore(db);
  const editor = fakeEditor(createComic('Not yet opened'));
  const { setupSaving } = await import('../../src/save/ui.js');
  const starting = setupSaving(editor, store, { say: () => true });
  await vi.waitFor(() => expect(recoverDialog().open).toBe(true));
  recoverDialog().returnValue = 'open';
  recoverDialog().dispatchEvent(new Event('close'));
  await starting;
  await sleep(5);
  /** @type {HTMLButtonElement} */ (document.getElementById('my-comics')).click();
  await vi.waitFor(() => expect(comicsDialog().open).toBe(true));
  return { store, castStore, editor };
}

/** One binned cast item whose 30 days have been counted, in the app's own store. */
async function binnedPastDue(castId = 'zap') {
  const db = await openDatabase();
  const castStore = new CastStore(db);
  const hash = 'b'.repeat(64);
  await castStore.put({
    castId,
    kind: 'object',
    name: 'Zap',
    hash,
    assets: { [hash]: { mime: 'image/png', width: 10, height: 10 } },
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  }, { bytes: 10 });
  // Binned forty days ago, and every check it lived through counted its time.
  const binnedAt = Date.now() - 40 * DAY;
  await castStore.bin(castId, { now: binnedAt });
  await castStore.change(castId, (row) => { row.binSeenMs = BIN_MS; });
  return { castStore, hash };
}

describe('the My cast bin, at the moments My comics opens', () => {
  it('lets go of an item whose time in the bin is up, without My cast ever being drawn', async () => {
    const { castStore } = await binnedPastDue('zap');
    expect(await castStore.get('zap')).not.toBeNull();

    await openMyComics();

    // My cast was never opened, and the item is gone all the same.
    await vi.waitFor(async () => expect(await castStore.get('zap')).toBeNull());
  });

  it('keeps an item whose days are not up, and counts one that is fresh', async () => {
    const db = await openDatabase();
    const castStore = new CastStore(db);
    const hash = 'c'.repeat(64);
    await castStore.put({
      castId: 'fresh',
      kind: 'object',
      name: 'Fresh',
      hash,
      assets: { [hash]: { mime: 'image/png', width: 10, height: 10 } },
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    }, { bytes: 10 });
    await castStore.bin('fresh', { now: Date.now() - DAY });

    await openMyComics();

    const row = await castStore.get('fresh');
    expect(row).not.toBeNull();
    // One day since it went in, and one day counted: not a leap, nothing lost.
    expect(row.binSeenMs).toBeGreaterThanOrEqual(DAY);
    expect(row.binSeenMs).toBeLessThan(2 * DAY);
  });
});
