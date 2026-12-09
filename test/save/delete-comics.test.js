// @vitest-environment jsdom
/**
 * Deleting comics in "📚 My comics" (piece del-local, src/save/ui.js and
 * index.html).
 *
 * 1. The comic that is OPEN gets "🗑️ Put this comic in the bin": the editor
 *    first moves to the newest other saved comic (or a new blank "My comic"),
 *    then the old one goes in the bin, and the line says "Moved to the bin.
 *    Undo?" with an Undo that takes it out of the bin and opens it again. The
 *    editor never shows a binned comic.
 * 2. The welcome box has "🗑️ Tidy up my comics…": it opens the last comic, as
 *    "Yes, open it" does, and then opens My comics. The welcome rows get no bin
 *    buttons.
 * 3. Every bin press asks first, in a small <dialog> (#delete-dialog, the
 *    app's words-dialog class): "Delete “<title>”? You can get it back from the
 *    bin for 30 days." with Delete / Cancel. It closes with returnValue
 *    'delete' for Delete.
 * 5. When Drive is connected and knows a copy of that comic, the question has
 *    an UNTICKED box "Also move the Drive copy to Drive's Trash"; ticked, the
 *    Drive copy is trashed after the comic is binned. The Drive side
 *    (setupDrive's `connected`, `copyOf`, `trashCopy`) belongs to piece
 *    del-drive and is a stub here.
 *
 * The store is the real ComicStore on fake-indexeddb, so "in the bin" and
 * "back out of the bin" are what the app's own store says.
 */
import 'fake-indexeddb/auto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, it, expect, vi, beforeEach } from 'vitest';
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

const ASK_TAIL = 'You can get it back from the bin for 30 days.';
const DRIVE_TOO = "Also move the Drive copy to Drive's Trash";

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

/** The page's real body from index.html, without its script. */
function buildPage() {
  const html = readFileSync(resolve(process.cwd(), 'index.html'), 'utf8');
  const doc = new DOMParser().parseFromString(html, 'text/html');
  doc.querySelectorAll('script').forEach((s) => s.remove());
  document.body.innerHTML = doc.body.innerHTML;
}

let dbCount = 0;
async function openStore() {
  dbCount += 1;
  const db = await new Promise((resolve, reject) => {
    const req = indexedDB.open(`delete-comics-test-${dbCount}`, 1);
    req.onupgradeneeded = () => req.result.createObjectStore('comics', { keyPath: 'id' });
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return new ComicStore(/** @type {IDBDatabase} */ (db), { requests: null });
}

/** An editor that remembers the comic it was given. */
function fakeEditor(comic) {
  const editor = {
    comic,
    assets: {},
    stack: { canUndo: false },
    on: () => () => {},
    /** @param {object} next */
    loadComic(next) { editor.comic = next; },
  };
  return editor;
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
 * Save these titles oldest first (the last is the newest), start the app on
 * the newest, and answer the welcome box with `reply`.
 */
async function start(titles, { reply = 'open' } = {}) {
  const store = await openStore();
  const comics = [];
  for (const title of titles) {
    const comic = createComic(title);
    await store.save(comic);
    comics.push(comic);
    await sleep(3);
  }
  const newest = comics[comics.length - 1];
  const editor = fakeEditor(createComic('Not yet opened'));
  const say = vi.fn(() => true);
  const { setupSaving } = await import('../../src/save/ui.js');
  const starting = setupSaving(editor, store, { say });
  await vi.waitFor(() => expect(recoverDialog().open).toBe(true));
  answer(reply);
  await starting;
  return { store, editor, say, comics, newest };
}

async function openMyComics() {
  /** @type {HTMLButtonElement} */ (document.getElementById('my-comics')).click();
  await vi.waitFor(() => expect(comicsDialog().open).toBe(true));
}

/** The button with exactly these words in My comics' list. */
function listButton(words) {
  return [...comicsDialog().querySelectorAll('.comic-row button')].find((b) => b.textContent.trim() === words) || null;
}

/** The row whose name contains `title`. */
function rowOf(title) {
  return [...comicsDialog().querySelectorAll('.comic-row')].find((r) => r.textContent.includes(title)) || null;
}

/** The open delete question, once it is up. */
async function question() {
  let found = null;
  await vi.waitFor(() => {
    found = [...document.querySelectorAll('dialog')].find((d) => d.open && d.textContent.includes(ASK_TAIL)) || null;
    expect(found).not.toBeNull();
  });
  return /** @type {HTMLDialogElement} */ (found);
}

const binnedIds = async (store) => (await store.binList()).map((e) => e.id);
const listedIds = async (store) => (await store.list()).map((e) => e.id);

beforeEach(() => {
  vi.resetModules();
  stubDialogs();
  document.body.textContent = '';
  localStorage.clear();
  buildPage();
  driveStub.connected = vi.fn(() => false);
  driveStub.copyOf = vi.fn(async () => null);
  driveStub.trashCopy = vi.fn(async () => ({ ok: true, message: '' }));
});

describe('🗑️ for the comic that is open', () => {
  it('the open comic\'s row has "🗑️ Put this comic in the bin"', async () => {
    await start(['Old one', 'Space Cats']);
    await openMyComics();
    const row = rowOf('Space Cats');
    expect(row.textContent).toContain('open now');
    const button = [...row.querySelectorAll('button')].find((b) => b.textContent.trim() === '🗑️ Put this comic in the bin');
    expect(button).toBeTruthy();
  });

  it('asks first, in the app\'s own small box; Cancel changes nothing', async () => {
    const { store, editor, newest } = await start(['Old one', 'Space Cats']);
    await openMyComics();
    listButton('🗑️ Put this comic in the bin').click();
    const dialog = await question();

    expect(dialog.id).toBe('delete-dialog');
    expect(dialog.classList.contains('words-dialog')).toBe(true);
    expect(dialog.textContent.replace(/\s+/g, ' ')).toContain(`Delete “Space Cats”? ${ASK_TAIL}`);
    const words = [...dialog.querySelectorAll('button')].map((b) => b.textContent.trim());
    expect(words.some((w) => /^(🗑️ )?Delete$/.test(w))).toBe(true);
    expect(words.some((w) => /^(✖️ )?Cancel$/.test(w))).toBe(true);
    // Not connected to Drive: no tick box at all, and Drive is not asked.
    expect(dialog.querySelector('input[type="checkbox"]')).toBeNull();
    expect(driveStub.copyOf).not.toHaveBeenCalled();

    dialog.close('cancel');
    await sleep(20);
    expect(editor.comic.id).toBe(newest.id);
    expect(await binnedIds(store)).toEqual([]);
  });

  it('Delete: opens the newest other comic first, bins the old one, offers Undo', async () => {
    const { store, editor, say, comics, newest } = await start(['Oldest', 'Middle', 'Space Cats']);
    await openMyComics();
    listButton('🗑️ Put this comic in the bin').click();
    (await question()).close('delete');

    await vi.waitFor(async () => expect(await binnedIds(store)).toEqual([newest.id]));
    // The newest OTHER saved comic is on screen, and it is not in the bin.
    expect(editor.comic.id).toBe(comics[1].id);
    expect((await store.info(editor.comic.id)).binnedAt).toBeNull();
    expect(await listedIds(store)).not.toContain(newest.id);

    // The line comes after the lists are built again, so wait for it as for the bin.
    await vi.waitFor(() => expect(say.mock.calls.some(([text]) => text === 'Moved to the bin. Undo?')).toBe(true));
    const call = say.mock.calls.find(([text]) => text === 'Moved to the bin. Undo?');
    expect(call).toBeTruthy();
    const action = call[1] && call[1].action;
    expect(action).toBeTruthy();
    expect(action.label).toMatch(/Undo/);
    expect(typeof action.run).toBe('function');

    // Undo: out of the bin, and open again.
    await action.run();
    await vi.waitFor(() => expect(editor.comic.id).toBe(newest.id));
    expect(await binnedIds(store)).toEqual([]);
    expect(await listedIds(store)).toContain(newest.id);
    expect((await store.info(newest.id)).binnedAt).toBeNull();
  });

  it('the only comic: a new blank "My comic" opens, and the old one is binned', async () => {
    const { store, editor, newest } = await start(['Space Cats']);
    await openMyComics();
    listButton('🗑️ Put this comic in the bin').click();
    (await question()).close('delete');

    await vi.waitFor(async () => expect(await binnedIds(store)).toEqual([newest.id]));
    expect(editor.comic.id).not.toBe(newest.id);
    expect(editor.comic.title).toBe('My comic');
    expect(await listedIds(store)).toContain(editor.comic.id);
  });
});

describe('the bin buttons on the other rows ask first too', () => {
  it('Cancel keeps it; Delete puts it in the bin', async () => {
    const { store, comics } = await start(['Old one', 'Space Cats']);
    await openMyComics();
    const old = comics[0];
    /** @type {HTMLButtonElement} */ ([...rowOf('Old one').querySelectorAll('button')].find((b) => b.textContent.trim() === '🗑️ Put in the bin')).click();
    let dialog = await question();
    expect(dialog.textContent.replace(/\s+/g, ' ')).toContain(`Delete “Old one”? ${ASK_TAIL}`);
    dialog.close('cancel');
    await sleep(400);
    expect(await binnedIds(store)).toEqual([]);

    /** @type {HTMLButtonElement} */ ([...rowOf('Old one').querySelectorAll('button')].find((b) => b.textContent.trim() === '🗑️ Put in the bin')).click();
    dialog = await question();
    dialog.close('delete');
    await vi.waitFor(async () => expect(await binnedIds(store)).toEqual([old.id]), { timeout: 2000 });
  });
});

describe('the Drive copy tick box', () => {
  async function askAbout(connected, copy) {
    driveStub.connected = vi.fn(() => connected);
    driveStub.copyOf = vi.fn(async () => copy);
    const started = await start(['Old one', 'Space Cats']);
    await openMyComics();
    listButton('🗑️ Put this comic in the bin').click();
    const dialog = await question();
    return { ...started, dialog };
  }

  /** The tick box, found by its words. */
  function tickBox(dialog) {
    const label = [...dialog.querySelectorAll('label')].find((l) => l.textContent.includes(DRIVE_TOO));
    if (!label) return null;
    return /** @type {HTMLInputElement | null} */ (label.querySelector('input[type="checkbox"]')
      || (label.htmlFor ? document.getElementById(label.htmlFor) : null));
  }

  it('is there, unticked, when Drive is connected and has a copy', async () => {
    const { dialog, newest } = await askAbout(true, { fileId: 'f1', title: 'Space Cats' });
    await vi.waitFor(() => expect(tickBox(dialog)).not.toBeNull());
    const box = tickBox(dialog);
    expect(box.checked).toBe(false);
    expect(box.closest('[hidden]')).toBeNull();
    expect(driveStub.copyOf).toHaveBeenCalledWith(newest.id);
    dialog.close('cancel');
  });

  it('ticked: the Drive copy goes to the Trash after the comic is binned', async () => {
    // The two things that have to happen in order, recorded as each one really
    // finishes: the bin's own write committing, and the Drive block being
    // handed the comic. `toHaveBeenCalled` is true the moment the app calls the
    // mock, before its body's read of the store has answered, so asserting on a
    // value that body sets raced it — the check passed or failed on who came
    // first (CI, under load, this was the flake).
    const order = [];
    let foundInBin = false;
    const { dialog, store, newest } = await askAbout(true, { fileId: 'f1', title: 'Space Cats' });
    const realBin = store.bin.bind(store);
    store.bin = async (id, options) => {
      const stamp = await realBin(id, options);
      if (stamp) order.push('bin');
      return stamp;
    };
    driveStub.trashCopy = vi.fn(async (id) => {
      // Recorded BEFORE any await, and before this stub reads the store: an app
      // that starts the bin's write without waiting for it still reaches the
      // Drive block, and IndexedDB would queue this read behind that write — so
      // a read that finds the comic in the bin proves nothing about the order.
      // Only what has already finished counts.
      const binDone = order.includes('bin');
      order.push(binDone ? 'trash' : 'trash-before-bin');
      // A second check, not the ordering one: by now the comic really is in the
      // bin, as the app's own bin list will read it.
      foundInBin = (await binnedIds(store)).includes(id);
      return { ok: true, message: '' };
    });
    await vi.waitFor(() => expect(tickBox(dialog)).not.toBeNull());
    tickBox(dialog).checked = true;
    tickBox(dialog).dispatchEvent(new Event('change'));
    dialog.close('delete');

    // Both events, in that order — waited for, because each one lands a few
    // turns after the press.
    await vi.waitFor(() => expect(order).toEqual(['bin', 'trash']), { timeout: 2000 });
    await vi.waitFor(() => expect(foundInBin).toBe(true), { timeout: 2000 });
    expect(driveStub.trashCopy).toHaveBeenCalledWith(newest.id);
    // A few turns more, so a second call landing late is still seen.
    await new Promise((r) => setTimeout(r, 20));
    expect(driveStub.trashCopy).toHaveBeenCalledTimes(1);
    expect(order).toEqual(['bin', 'trash']);
  });

  it('left unticked: the Drive copy is not touched', async () => {
    const { dialog, store, newest } = await askAbout(true, { fileId: 'f1', title: 'Space Cats' });
    await vi.waitFor(() => expect(tickBox(dialog)).not.toBeNull());
    dialog.close('delete');
    await vi.waitFor(async () => expect(await binnedIds(store)).toEqual([newest.id]));
    await sleep(20);
    expect(driveStub.trashCopy).not.toHaveBeenCalled();
  });

  it('connected but no copy known: no tick box', async () => {
    const { dialog } = await askAbout(true, null);
    await sleep(50);
    expect(tickBox(dialog)).toBeNull();
    dialog.close('cancel');
  });

  it('not connected: no tick box, and Drive is never asked', async () => {
    const { dialog } = await askAbout(false, { fileId: 'f1', title: 'Space Cats' });
    await sleep(50);
    expect(tickBox(dialog)).toBeNull();
    expect(driveStub.copyOf).not.toHaveBeenCalled();
    dialog.close('cancel');
  });
});

describe('"🗑️ Tidy up my comics…" in the welcome box', () => {
  it('is a link-style button in index.html\'s welcome box, outside the list', () => {
    const tidy = [...recoverDialog().querySelectorAll('button')].find((b) => b.textContent.trim() === '🗑️ Tidy up my comics…');
    expect(tidy).toBeTruthy();
    expect(tidy.value).toBe('tidy');
    expect(tidy.closest('[data-list]')).toBeNull();
    // Link-style: not one of the big dialog buttons.
    expect(tidy.classList.contains('primary')).toBe(false);
  });

  it('the welcome rows have no bin buttons', async () => {
    const store = await openStore();
    for (const title of ['One', 'Two', 'Three']) {
      await store.save(createComic(title));
      await sleep(3);
    }
    const { setupSaving } = await import('../../src/save/ui.js');
    const starting = setupSaving(fakeEditor(createComic('x')), store, { say: () => true });
    await vi.waitFor(() => expect(recoverDialog().open).toBe(true));
    const rows = [...recoverDialog().querySelectorAll('[data-list] button')];
    expect(rows.length).toBe(2);
    for (const row of rows) expect(row.textContent).not.toContain('🗑️');
    expect(recoverDialog().textContent).not.toContain('Put in the bin');
    answer('open');
    await starting;
  });

  it('opens the last comic, as "keep working" does, then opens My comics', async () => {
    const { editor, newest } = await start(['Old one', 'Space Cats'], { reply: 'tidy' });
    expect(editor.comic.id).toBe(newest.id);
    await vi.waitFor(() => expect(comicsDialog().open).toBe(true));
    expect(recoverDialog().open).toBe(false);
    expect(rowOf('Old one')).not.toBeNull();
  });
});
