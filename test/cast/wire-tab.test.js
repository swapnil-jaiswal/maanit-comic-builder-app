// @vitest-environment jsdom
/* global document -- this test runs in the jsdom environment */
/**
 * The tools at the foot of the 🎭 My cast tab, and the keyboard of its tablist.
 *
 * Wave 2 built the bin, "Rebuild my cast from my comics", the PIN-gated backup
 * buttons and "☁️ Sync My cast", but nothing mounted them. This asks the tab
 * itself: the dialog is opened through its own tool, on the real cast store
 * (fake-indexeddb) and a real ComicStore over the same database, and every one
 * of the four has to be reachable from the slot the tab leaves for them — and
 * has to work when it is pressed.
 */
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { CastStore } from '../../src/core/castStore.js';
import { Editor } from '../../src/core/editor.js';
import { createComic } from '../../src/format/comic.js';
import { createCastItem } from '../../src/format/cast.js';
import { ComicStore } from '../../src/save/projects.js';
import { registry } from '../../src/core/registry.js';
import { shareCastDrive } from '../../src/save/drive/castSyncUi.js';
import { memoryAssets, png } from './helpers.js';
import '../../src/packages/mychars/index.js';

/** The cast store of this file, opened once: the dialog keeps its own. */
let castStore;
/** The picture store: the in-memory one from ./helpers.js (jsdom has no canvas). */
let assets;
let assetRows;

async function clear(db, store) {
  await new Promise((resolve, reject) => {
    const t = db.transaction(store, 'readwrite');
    t.objectStore(store).clear();
    t.oncomplete = () => resolve();
    t.onerror = () => reject(t.error);
  });
}

beforeAll(async () => {
  globalThis.indexedDB = new IDBFactory();
  const rows = memoryAssets();
  assetRows = rows;
  assets = {
    get: (hash) => rows.get(hash),
    has: (hash) => rows.has(hash),
    put: (blob, size) => rows.put(blob, size),
    delete: (hash) => rows.delete(hash),
    keys: () => rows.keys(),
    url: vi.fn(async (hash) => `blob:cast/${hash}`),
    release: vi.fn((hash) => hash),
  };
  castStore = await CastStore.open();
});

beforeEach(async () => {
  await clear(castStore.db, 'cast');
  assetRows.rows.clear();
  assets.url.mockClear();
  assets.release.mockClear();
  shareCastDrive(null);
  globalThis.fetch = vi.fn(async () => ({ ok: false, status: 404 }));
});

afterEach(() => {
  while (document.body.firstChild) document.body.removeChild(document.body.firstChild);
  while (document.head.firstChild) document.head.removeChild(document.head.firstChild);
});

const panel = () => document.querySelector('#mychars-panel');
const message = () => document.querySelector('.mychars-message');
const tabs = () => [...document.querySelectorAll('dialog.mychars-dialog .mychars-tab')];
const tab = (words) => tabs().find((b) => b.textContent.includes(words));
const slot = () => panel().querySelector('[data-cast-slot="tools"]');
const toolButtons = () => [...slot().querySelectorAll('button')];
const toolButton = (words) => toolButtons().find((b) => b.textContent.includes(words));

/** Open 🧺 My stuff on a fresh comic, on the 🎭 My cast tab. */
function openCast() {
  const comic = createComic('test');
  const editor = new Editor({ comic, assets });
  registry.get('mychars').activate(editor);
  tab('🎭 My cast').click();
  return editor;
}

/** A saved item in My cast, with its picture really in the store. */
async function saved({ kind = 'character', name = 'Zap' } = {}) {
  // The row names a picture that is really there: the store refuses a row whose
  // pictures have gone (that is what makes a restore safe), so a test item has
  // to have its bytes too.
  const entry = await assets.put(new Blob([png({ note: name })], { type: 'image/png' }), { width: 2, height: 3 });
  const hash = entry.hash;
  const assetsMap = { [hash]: { mime: 'image/png', width: 2, height: 3 } };
  const item = createCastItem({
    kind,
    name,
    poses: kind === 'character' ? [{ name: 'standing', hash }] : undefined,
    hash: kind === 'character' ? undefined : hash,
    assets: assetsMap,
  });
  await castStore.put(item);
  return item;
}

describe('the tools of the 🎭 My cast tab', () => {
  it('mounts the bin, the rebuild, the backup buttons and the sync button', async () => {
    await saved({ kind: 'object', name: 'red ball' });
    openCast();
    await vi.waitFor(() => expect(slot()).not.toBe(null));

    // The words under the cards no longer say "browser": the same My cast is on
    // a phone and a laptop, and it is the device that keeps it.
    expect(panel().textContent).toContain('Saved here, on this device');
    expect(panel().textContent).not.toContain('Saved in this browser');

    // The bin is a section of its own, and it is mounted.
    await vi.waitFor(() => expect(slot().querySelector('.mychars-cast-bin')).not.toBe(null));
    expect(slot().textContent).toContain('The bin is empty.');

    // 🔁 Rebuild, and the two PIN-gated backup buttons.
    expect(toolButton('Rebuild my cast from my comics')).toBeTruthy();
    expect(toolButton('Save My cast to a file')).toBeTruthy();
    expect(toolButton('Restore My cast from a file')).toBeTruthy();

    // ☁️ Sync is there with its approved words, and it is not shown while no
    // grown-up has connected Drive.
    const sync = slot().querySelector('[data-cast-sync-run]');
    expect(sync).not.toBe(null);
    expect(sync.textContent).toBe('☁️ Sync My cast');
    expect(sync.hidden).toBe(true);

    // Once Drive is connected the very same button is shown: the tab is opened
    // again, which is how a child gets back to it after connecting Drive.
    const shut = [...document.querySelectorAll('dialog.mychars-dialog button')]
      .find((b) => b.textContent === '✖️ Close');
    shut.click();
    expect(document.querySelector('dialog.mychars-dialog')).toBe(null);
    shareCastDrive(() => ({ listByApp: async () => [] }));
    openCast();
    await vi.waitFor(() => expect(slot().querySelector('[data-cast-sync-run]')).not.toBe(null));
    await vi.waitFor(() => expect(slot().querySelector('[data-cast-sync-run]').hidden).toBe(false));
  });

  it('keeps the slot the last thing in the tab, so nothing is left below the tools', async () => {
    await saved({ name: 'Zap' });
    openCast();
    await vi.waitFor(() => expect(slot().querySelector('.mychars-cast-bin')).not.toBe(null));
    expect(panel().lastElementChild).toBe(slot());
  });

  it('shows a binned item with ↩️ Put back, and puts it back into My cast', async () => {
    const item = await saved({ name: 'Zap' });
    await castStore.bin(item.castId);
    openCast();
    await vi.waitFor(() => expect(slot().querySelector('.mychars-cast-bin')).not.toBe(null));
    await vi.waitFor(() => expect(toolButton('Put back')).toBeTruthy());
    expect(slot().textContent).toContain('Zap');

    toolButton('Put back').click();
    await vi.waitFor(() => expect(message().textContent).toContain('is back in My cast'));
    // The card is back in the list above the tools, and the bin is empty again.
    await vi.waitFor(() => expect(panel().querySelectorAll('.mychars-card')).toHaveLength(1));
    expect(panel().querySelector('.mychars-card').textContent).toContain('Zap');
    await vi.waitFor(() => expect(slot().textContent).toContain('The bin is empty.'));
  });

  it('fills My cast from the saved comics when 🔁 is pressed, then draws them', async () => {
    const entry = await assets.put(new Blob([png({ note: 'zap' })], { type: 'image/png' }), { width: 2, height: 3 });
    const comic = createComic('mine');
    comic.assets[entry.hash] = { ...entry };
    comic.characters.push({
      id: 'ch1', name: 'Zap', style: 'picture', parts: {}, colors: {}, poses: [{ name: 'standing', hash: entry.hash }],
    });
    await new ComicStore(castStore.db).save(comic);

    openCast();
    await vi.waitFor(() => expect(toolButton('Rebuild my cast from my comics')).toBeTruthy());
    expect(panel().querySelectorAll('.mychars-card')).toHaveLength(0);

    toolButton('Rebuild my cast from my comics').click();
    await vi.waitFor(() => expect(message().textContent).toContain('1 new thing'));
    // The tab was drawn again: the rebuilt character is on it.
    await vi.waitFor(() => expect(panel().querySelectorAll('.mychars-card')).toHaveLength(1));
    expect(panel().querySelector('.mychars-card').textContent).toContain('Zap');
  });
});

describe('the keyboard of the tablist', () => {
  const selected = () => tabs().filter((b) => b.getAttribute('aria-selected') === 'true').map((b) => b.id);

  it('moves the focus with the arrows, and keeps Home and End at the ends', () => {
    openCast();
    const press = (key) => {
      document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
    };

    document.querySelector('#mychars-tab-cast').focus();
    press('ArrowRight');
    expect(selected()).toEqual(['mychars-tab-characters']);
    expect(document.activeElement.id).toBe('mychars-tab-characters');

    press('ArrowRight');
    expect(document.activeElement.id).toBe('mychars-tab-object');
    press('ArrowRight');
    expect(document.activeElement.id).toBe('mychars-tab-background');
    press('ArrowRight');
    expect(document.activeElement.id).toBe('mychars-tab-cast');

    press('End');
    expect(selected()).toEqual(['mychars-tab-background']);
    expect(document.activeElement.id).toBe('mychars-tab-background');
    press('Home');
    expect(selected()).toEqual(['mychars-tab-cast']);
    expect(document.activeElement.id).toBe('mychars-tab-cast');

    press('ArrowLeft');
    expect(selected()).toEqual(['mychars-tab-background']);
    expect(document.activeElement.id).toBe('mychars-tab-background');
  });

  it('starts from the tab the dialog opens on even when the strip does not know it yet', () => {
    // ⭐ Starter joins late: while it is not in the strip the walk has no index
    // for it, and a -1 would make the first press do nothing at all.
    openCast();
    const dialog = document.querySelector('dialog.mychars-dialog');
    document.querySelector('#mychars-tab-characters').focus();
    dialog.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    expect(selected()).toEqual(['mychars-tab-object']);
    expect(document.activeElement.id).toBe('mychars-tab-object');
  });
});
