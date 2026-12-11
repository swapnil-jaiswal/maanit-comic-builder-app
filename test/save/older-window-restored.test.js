// @vitest-environment jsdom
/**
 * A window that comes back, and two checks that take turns (PR 60 review).
 *
 * 1. A page put away for the back/forward cache is not a page that closed. The
 *    pagehide handler in src/save/ui.js called openComics.stop() for both, which
 *    takes the channel away AND the pageshow listener that would have announced
 *    the comic again - so a restored window answered nothing, and another
 *    window's bin deleted the comic it had open (Opus).
 * 2. 📚 My comics and the bin check at start-up used to be guarded one way: the
 *    press waited for a start-up check already running, but the start-up check
 *    never waited for a press, so the two purged (and redrew the list) at the
 *    same moment (Sol).
 * 3. refreshLists cleared the rows and only then read the store, so the list was
 *    empty for a whole IndexedDB round trip and a press made in that window
 *    found no row at all - the reported flake (DeepSeek).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createOpenComics } from '../../src/save/openComics.js';

/** A stand-in for BroadcastChannel: async delivery, never to itself. */
class FakeChannel {
  static all = [];
  constructor(name) {
    this.name = name;
    this.listeners = new Set();
    this.closed = false;
    FakeChannel.all.push(this);
  }
  addEventListener(type, fn) { if (type === 'message') this.listeners.add(fn); }
  removeEventListener(type, fn) { if (type === 'message') this.listeners.delete(fn); }
  postMessage(data) {
    if (this.closed) return;
    for (const other of FakeChannel.all) {
      if (other === this || other.closed || other.name !== this.name) continue;
      setTimeout(() => { for (const fn of [...other.listeners]) fn({ data: JSON.parse(JSON.stringify(data)) }); }, 0);
    }
  }
  close() { this.closed = true; }
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const PAGE = `
  <button type="button" id="save-file">💾 Save a copy</button>
  <button type="button" id="open-file">📂 Open</button>
  <span class="saved" id="saved"></span>
  <div class="status" id="status" role="status" hidden>
    <span class="status-text" data-status-text></span>
    <button type="button" class="status-close" data-status-close hidden></button>
  </div>
  <dialog id="recover-dialog" class="words-dialog"><form method="dialog">
    <p>Keep working on <strong data-title></strong>?</p>
    <div class="recent-list" data-list hidden><p>Or open another one:</p></div>
    <div class="dialog-buttons">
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

const recoverDialog = () => /** @type {HTMLDialogElement} */ (document.getElementById('recover-dialog'));
const comicsDialog = () => /** @type {HTMLDialogElement} */ (document.getElementById('comics-dialog'));
const rows = () => comicsDialog().querySelectorAll('.comic-row');

/** Answer the welcome box the way a press on one of its buttons does. */
function answer(value) {
  const dialog = recoverDialog();
  dialog.returnValue = value;
  dialog.dispatchEvent(new Event('close'));
}

/** The two page events this file is about, as a browser sends them. */
function pageEvent(type, { persisted }) {
  const event = new window.Event(type);
  Object.defineProperty(event, 'persisted', { value: persisted });
  window.dispatchEvent(event);
  return event;
}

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
 * A store holding these comics. `purge` and `list` are the store's own methods,
 * wrapped so a test can see how many purges run at once, or hold a read open.
 */
function fakeStore(comics) {
  const byId = new Map(comics.map((comic) => [comic.id, comic]));
  const store = {
    purgeBin: async () => [],
    list: async () => comics.map((comic) => ({ ...comic })),
    binList: async () => [],
    binUsage: async () => ({ count: 0, bytes: 0 }),
    save: async () => 'saved',
    load: async (id) => byId.get(id) || null,
    delete: async (id) => { byId.delete(id); },
  };
  return store;
}

/**
 * Start the app on `comics` (newest first), answer the welcome box with
 * "Yes, open it", and hand back the pieces.
 * @param {object[]} comics
 */
async function startApp(comics) {
  document.body.innerHTML = PAGE;
  const store = fakeStore(comics);
  const editor = fakeEditor(comics[0]);
  globalThis.BroadcastChannel = FakeChannel;
  const ui = await import('../../src/save/ui.js');
  const starting = ui.setupSaving(editor, store, { say: () => true });
  await vi.waitFor(() => expect(recoverDialog().open).toBe(true));
  answer('open');
  await starting;
  return { ui, store, editor };
}

const realChannel = globalThis.BroadcastChannel;

/** The app's own channel: the one src/save/ui.js made when it started. */
function appChannel() {
  return FakeChannel.all.find((channel) => !channel.closed) || null;
}

/** The page is frozen for the cache: it hears nothing and answers nothing. */
function freezeAppChannel() {
  const channel = appChannel();
  if (channel) channel.listeners.clear();
}

beforeEach(() => {
  // A fresh src/save/ui.js for every test: its "the start-up check runs once"
  // flag belongs to one page, and each test is a page of its own.
  vi.resetModules();
  FakeChannel.all = [];
  stubDialogs();
  document.body.textContent = '';
  localStorage.clear();
  delete document.documentElement.dataset.phone;
});

afterEach(() => {
  globalThis.BroadcastChannel = realChannel;
});

describe('a window put away for the back/forward cache (PR 60 review)', () => {
  it('still answers "who has it" after the page is restored', async () => {
    const comics = [{ id: 'comic-a', title: 'Space Cats' }];
    await startApp(comics);
    // A second window of the app, with no comic of its own.
    const other = createOpenComics(() => null, { Channel: FakeChannel, timeoutMs: 60 });
    other.start();
    await sleep(5);
    expect(await other.ask('comic-a')).toBe(true);

    // The page is frozen for the cache, and comes back as it was.
    pageEvent('pagehide', { persisted: true });
    pageEvent('pageshow', { persisted: true });
    await sleep(10);

    // The restored window is the window that has this comic: the bin of the
    // other one must keep it.
    expect(await other.ask('comic-a')).toBe(true);
    other.stop();
  });

  it('is not forgotten while it is in the cache: a frozen window still has its comic', async () => {
    const comics = [{ id: 'comic-a', title: 'Space Cats' }];
    await startApp(comics);
    const other = createOpenComics(() => null, { Channel: FakeChannel, timeoutMs: 60 });
    other.start();
    await sleep(5);
    expect(await other.ask('comic-a')).toBe(true);

    pageEvent('pagehide', { persisted: true });
    // The page is frozen: it cannot answer anything at all now.
    freezeAppChannel();
    // It still says it has this comic, so the bin of the other window keeps it
    // ("maybe open"). Saying "nothing open" on the way into the cache - which is
    // what the closed channel did - would have let that bin delete it.
    expect(await other.ask('comic-a')).toBe(true);
    other.stop();
  });

  it('a window that really closes says nothing any more', async () => {
    const comics = [{ id: 'comic-a', title: 'Space Cats' }];
    await startApp(comics);
    const other = createOpenComics(() => null, { Channel: FakeChannel, timeoutMs: 60 });
    other.start();
    await sleep(5);

    pageEvent('pagehide', { persisted: false });
    expect(await other.ask('comic-a')).toBe(false);
    other.stop();
  });
});

describe('the bin check takes its turn (PR 60 review)', () => {
  it('never purges twice at once, whichever one started first', async () => {
    const comics = [{ id: 'comic-a', title: 'Space Cats' }];
    let inside = 0;
    let most = 0;
    let purges = 0;
    const { ui, store } = await startApp(comics);
    store.purgeBin = async () => {
      inside += 1;
      purges += 1;
      most = Math.max(most, inside);
      await sleep(20);
      inside -= 1;
      return [];
    };
    // The press lands before the start-up check has had its idle turn.
    /** @type {HTMLButtonElement} */ (document.getElementById('my-comics')).click();
    await ui.startupBinCheckDone();

    expect(most).toBe(1);
    expect(purges).toBe(2);
  });

  it('draws the list a press made, and the start-up check leaves it alone', async () => {
    const comics = [
      { id: 'comic-b', title: 'Space Cats' },
      { id: 'comic-a', title: 'Old one' },
    ];
    const { ui } = await startApp(comics);
    /** @type {HTMLButtonElement} */ (document.getElementById('my-comics')).click();
    await vi.waitFor(() => expect(rows().length).toBe(2));
    const drawn = [...rows()];
    await ui.startupBinCheckDone();
    // The rows the press drew are still the rows on the page: the start-up
    // check has nothing to redraw after a press has drawn them.
    expect([...rows()]).toEqual(drawn);
  });
});

describe('the list is never empty while it is read (PR 60 review)', () => {
  it('keeps the rows that are on the page until the new ones are ready', async () => {
    const comics = [
      { id: 'comic-b', title: 'Space Cats' },
      { id: 'comic-a', title: 'Old one' },
    ];
    const { store } = await startApp(comics);
    /** @type {HTMLButtonElement} */ (document.getElementById('my-comics')).click();
    await vi.waitFor(() => expect(rows().length).toBe(2));

    // The store stops answering for a moment, as IndexedDB can: the rows a
    // child can press must still be on the page.
    let release = () => {};
    store.list = () => new Promise((resolve) => {
      release = () => resolve(comics.map((comic) => ({ ...comic })));
    });
    /** @type {HTMLButtonElement} */ (document.getElementById('my-comics')).click();
    await sleep(20);
    expect(rows().length).toBe(2);

    release();
    await vi.waitFor(() => expect(rows().length).toBe(2));
  });
});
