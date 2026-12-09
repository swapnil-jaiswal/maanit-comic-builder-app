// @vitest-environment jsdom
/**
 * The join of the two "Delete comics" pieces, at the seam they meet on: the
 * bin question in src/save/ui.js asking the REAL Drive block (src/save/drive/
 * ui.js, not a mock of it) for the comic's Drive copy.
 *
 * del-local wrote the question to call `drive.copyOf(id)` / `drive.trashCopy(id)`
 * only when the Drive block has them; del-drive now does. This test holds the
 * two together with the real setupDrive() in between, so the parts that meet —
 * `connected()`, `copyOf()`, `trashCopy()` — are exercised as the app wires
 * them:
 *
 * 1. Drive not connected: the real block's own stand-ins answer (no box in the
 *    question, and nothing is asked of Drive at all).
 * 2. Connected, with a copy: the question gets the UNTICKED box, and the Drive
 *    copy is moved to the Drive Trash only when that box is ticked.
 *
 * Only the three modules inside the Drive block (auth, api, sync) are stubs:
 * the browser has no Google account here, and the network is not the subject.
 */
import 'fake-indexeddb/auto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { ComicStore } from '../../src/save/projects.js';
import { createComic } from '../../src/format/comic.js';

/**
 * What the stubs under src/save/drive/ui.js share with this test: a grown-up
 * who is (or is not) signed in to Drive, the copy Drive knows of, and the
 * files the block actually asked Drive to trash.
 */
const drive = vi.hoisted(() => ({
  connected: false,
  copy: /** @type {null | { id: string, name: string }} */ (null),
  findCopyCalls: /** @type {string[]} */ ([]),
  trashCalls: /** @type {string[]} */ ([]),
}));

vi.mock('../../src/save/drive/auth.js', () => ({
  createAuth: () => ({
    available: () => true,
    ready: () => true,
    connected: () => drive.connected,
    token: () => (drive.connected ? 'tok' : null),
    beforeAction: async () => drive.connected,
    loadGis: async () => {},
    forget() {},
    connect: async () => ({ ok: true, message: '' }),
    disconnect: async () => ({ ok: true, message: '' }),
  }),
}));

vi.mock('../../src/save/drive/api.js', () => ({
  createDriveApi: () => ({
    trash: async (fileId) => { drive.trashCalls.push(fileId); return true; },
    getMeta: async () => null,
    findByComicId: async () => null,
    findFolder: async () => null,
    ensureFolder: async () => ({ id: 'fold', name: 'Comic Studio' }),
    list: async () => [],
    download: async () => null,
    upload: async () => ({ id: 'f1' }),
  }),
}));

vi.mock('../../src/save/drive/sync.js', () => ({
  createSync: () => ({
    findCopy: async (comicId) => { drive.findCopyCalls.push(comicId); return drive.copy; },
    checkOnOpen: async () => 'none',
    saveComic: async () => ({ status: 'saved' }),
    listRemote: async () => [],
    openRemote: async () => null,
    resolve: async () => ({}),
    forget: async () => {},
    pending: async () => [],
  }),
}));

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
    const req = indexedDB.open(`delete-drive-test-${dbCount}`, 1);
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
const listButton = (words) => [...comicsDialog().querySelectorAll('.comic-row button')].find((b) => b.textContent.trim() === words) || null;

/** Save these titles oldest first, start on the newest, answer the welcome box. */
async function start(titles) {
  const store = await openStore();
  const comics = [];
  for (const title of titles) {
    const comic = createComic(title);
    await store.save(comic);
    comics.push(comic);
    await sleep(3);
  }
  const editor = fakeEditor(createComic('Not yet opened'));
  const say = vi.fn(() => true);
  const { setupSaving } = await import('../../src/save/ui.js');
  const starting = setupSaving(editor, store, { say });
  await vi.waitFor(() => expect(recoverDialog().open).toBe(true));
  recoverDialog().returnValue = 'open';
  recoverDialog().dispatchEvent(new Event('close'));
  await starting;
  return { store, editor, say, comics, newest: comics[comics.length - 1] };
}

async function openMyComics() {
  /** @type {HTMLButtonElement} */ (document.getElementById('my-comics')).click();
  await vi.waitFor(() => expect(comicsDialog().open).toBe(true));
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

/** The tick box, found by its words. */
function tickBox(dialog) {
  const label = [...dialog.querySelectorAll('label')].find((l) => l.textContent.includes(DRIVE_TOO));
  if (!label) return null;
  return /** @type {HTMLInputElement | null} */ (label.querySelector('input[type="checkbox"]'));
}

const binnedIds = async (store) => (await store.binList()).map((e) => e.id);

beforeEach(() => {
  vi.resetModules();
  stubDialogs();
  document.body.textContent = '';
  localStorage.clear();
  buildPage();
  drive.connected = false;
  drive.copy = null;
  drive.findCopyCalls.length = 0;
  drive.trashCalls.length = 0;
});

describe('the bin question and the real Drive block, joined', () => {
  it('has no tick box without Drive, then the unticked box with a copy, and trashes only when ticked', async () => {
    const { store, editor, comics, newest } = await start(['Old one', 'Space Cats']);
    await openMyComics();

    // 1. Not connected: the real setupDrive() answers with its own stand-ins,
    // so there is no box, and Drive is never asked for a copy.
    listButton('🗑️ Put this comic in the bin').click();
    let dialog = await question();
    await sleep(50);
    expect(tickBox(dialog)).toBeNull();
    expect(drive.findCopyCalls).toEqual([]);
    expect(drive.trashCalls).toEqual([]);
    dialog.close('cancel');
    await sleep(20);
    expect(await binnedIds(store)).toEqual([]);

    // 2. A grown-up connects and Drive knows a copy: the box is there,
    // unticked, its words fetched through the real copyOf() → findCopy() path.
    drive.connected = true;
    drive.copy = { id: 'f1', name: 'Space Cats.comic' };
    listButton('🗑️ Put this comic in the bin').click();
    dialog = await question();
    await vi.waitFor(() => expect(tickBox(dialog)).not.toBeNull());
    expect(tickBox(dialog).checked).toBe(false);
    expect(drive.findCopyCalls).toEqual([newest.id]);
    expect(drive.trashCalls).toEqual([]);

    // Answered without ticking: the comic still goes in the bin here, and the
    // Drive copy is left exactly where it was.
    dialog.close('delete');
    await vi.waitFor(async () => expect(await binnedIds(store)).toEqual([newest.id]));
    await sleep(50);
    expect(drive.trashCalls).toEqual([]);

    // 3. The other comic is open now; this time the box is ticked, so after it
    // is in the bin its Drive copy goes to the Drive Trash, once.
    await vi.waitFor(() => expect(editor.comic.id).toBe(comics[0].id));
    const openId = editor.comic.id;
    drive.copy = { id: 'f2', name: 'Old one.comic' };
    listButton('🗑️ Put this comic in the bin').click();
    dialog = await question();
    await vi.waitFor(() => expect(tickBox(dialog)).not.toBeNull());
    tickBox(dialog).checked = true;
    dialog.close('delete');

    await vi.waitFor(async () => expect(await binnedIds(store)).toContain(openId));
    await vi.waitFor(() => expect(drive.trashCalls).toEqual(['f2']));
    expect(drive.trashCalls).toEqual(['f2']);
  });
});
