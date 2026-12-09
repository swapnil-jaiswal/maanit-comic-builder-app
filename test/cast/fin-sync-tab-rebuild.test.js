// @vitest-environment jsdom
/**
 * Final review, piece "sync", finding 1: the 🎭 My cast tab's own
 * "🔁 Rebuild my cast from my comics" button did not hand the rebuild the comic
 * that is open, so the rebuild's sweep deleted a picture the open comic still
 * draws as if it were an item's leftover. The second way in — the rebuild the
 * ☁️ Sync button offers before the first upload — had the same gap.
 *
 * Both are pressed here the way a child presses them (the button in the tab),
 * and both are asked to keep a picture the open comic shows.
 */
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CastStore } from '../../src/core/castStore.js';
import { setCastSource } from '../../src/core/castGuard.js';
import { createCastItem } from '../../src/format/cast.js';
import { renderCastTab } from '../../src/packages/mychars/castTab.js';
import { createFakeDrive } from '../../src/save/drive/fakeDrive.js';
import { CAST_APP } from '../../src/save/drive/castPlan.js';
import { shareCastDrive } from '../../src/save/drive/castSyncUi.js';
import { exifChunk, memoryAssets, png } from './helpers.js';

/** The words on the rebuild button (src/core/castRebuild.js's own). */
const REBUILD = '🔁 Rebuild my cast from my comics';

/**
 * The pictures the tab shows, with the two calls jsdom cannot make made up:
 * the tests only care that a picture is still in the store, never how it looks.
 */
function castAssets() {
  const assets = memoryAssets();
  assets.url = async (hash) => `blob:cast/${hash}`;
  assets.release = () => {};
  return assets;
}

/**
 * One saved comic that holds a photo still carrying the place it was taken.
 *
 * The rebuild strips that place before it stores the picture, so the clean
 * picture is a hash of its own — and, when the item is not kept, an orphan the
 * sweep is asked about.
 */
async function photoComic(assets) {
  const raw = png({ note: 'photo', before: [exifChunk()] });
  const stored = await assets.put(new Blob([raw], { type: 'image/png' }), { width: 1, height: 1 });
  const comic = {
    id: 'c1',
    characters: [{ style: 'picture', name: 'Zap', poses: [{ name: 'standing', hash: stored.hash }] }],
    assets: { [stored.hash]: { mime: 'image/png', width: 1, height: 1 } },
  };
  return { comic, raw: stored.hash, comicStore: { list: async () => [{ id: 'c1' }], binList: async () => [], load: async () => comic } };
}

/**
 * The editor of the test: the comic that is open shows whatever picture the
 * store holds when the sweep asks — the picture the rebuild has just stored
 * included, which is the one a missing getOpenComic would take away.
 */
function editorOf(assets) {
  return {
    assets,
    get comic() {
      return {
        id: 'live',
        assets: Object.fromEntries([...assets.rows.keys()].map((hash) => [hash, { mime: 'image/png', width: 1, height: 1 }])),
      };
    },
  };
}

/** One item of My cast, so a sync has something to send. */
async function hillItem(where) {
  const pic = await where.assets.put(new Blob([png({ note: 'hill' })], { type: 'image/png' }), { width: 1, height: 1 });
  const item = createCastItem({
    kind: 'object',
    name: 'Hill',
    hash: pic.hash,
    assets: { [pic.hash]: { mime: 'image/png', width: 1, height: 1 } },
  });
  await where.store.put(item, { bytes: 64 });
  return item;
}

/** The button in the tab whose words are exactly these. */
const button = (container, words) => [...container.querySelectorAll('button')].find((b) => b.textContent === words) || null;

let container;
beforeEach(() => {
  container = document.createElement('div');
  document.body.append(container);
});
afterEach(() => {
  container.remove();
  shareCastDrive(null);
  setCastSource(null);
  vi.unstubAllGlobals();
  document.body.textContent = '';
});

describe('the tab\'s own Rebuild button', () => {
  it('keeps a picture the comic that is open still draws', async () => {
    const store = await CastStore.open(new IDBFactory());
    const assets = castAssets();
    const { comicStore } = await photoComic(assets);
    // The store refuses the item, so the clean picture it stored is an orphan.
    store.put = async () => { throw new Error('the store said no'); };
    setCastSource(store);

    renderCastTab(container, { editor: editorOf(assets), castStore: store, comicStore, onUse: async () => {} });
    const pressed = button(container, REBUILD);
    expect(pressed).not.toBe(null);
    pressed.click();

    // The photo and its clean copy: the extra one is kept because the comic
    // that is open names it.
    await vi.waitFor(() => expect(assets.rows.size).toBe(2));
    expect(assets.rows.size).toBe(2);
  });
});

describe('the rebuild the ☁️ Sync button offers', () => {
  it('keeps a picture the comic that is open still draws', async () => {
    const store = await CastStore.open(new IDBFactory());
    const assets = castAssets();
    const { comicStore } = await photoComic(assets);
    const realPut = store.put.bind(store);
    // Only the rebuilt character is refused; the item waiting to go up is not.
    store.put = async (item, options) => {
      if (item && item.kind === 'character') throw new Error('the store said no');
      return realPut(item, options);
    };
    await hillItem({ store, assets });
    setCastSource(store);
    const drive = createFakeDrive();
    shareCastDrive(() => drive);

    renderCastTab(container, { editor: editorOf(assets), castStore: store, comicStore, onUse: async () => {} });
    const sync = button(container, '☁️ Sync My cast');
    expect(sync).not.toBe(null);
    sync.click();

    // The grown-up is asked once, before anything goes up.
    const yes = () => container.querySelector('[data-cast-sync-yes]');
    await vi.waitFor(() => expect(container.querySelector('[data-cast-sync-ask]').hidden).toBe(false));
    yes().click();

    // The rebuild ran, and its leftover picture was kept for the open comic.
    await vi.waitFor(() => expect((container.querySelector('[data-cast-sync-progress]') || {}).textContent).not.toBe('Syncing My cast…'));
    expect(assets.rows.size).toBe(3);
    expect(await drive.listByApp(CAST_APP)).toHaveLength(1);
  });
});
