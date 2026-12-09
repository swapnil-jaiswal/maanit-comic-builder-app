// @vitest-environment jsdom
/**
 * PR 41 review round 2, item 2: a sync whose first-upload question is open when
 * 🎭 My cast goes away.
 *
 * Closing the tab (or the dialog) took the Yes/No buttons away without
 * answering the question, so that sync never ended and every later sync queued
 * behind it (src/save/drive/castSync.js's lock). The sync UI now has a
 * destroy() that answers "no", and the tab calls it from its own destroy().
 */
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CastStore } from '../../src/core/castStore.js';
import { createCastItem } from '../../src/format/cast.js';
import { createFakeDrive } from '../../src/save/drive/fakeDrive.js';
import { runCastSync } from '../../src/save/drive/castSync.js';
import { renderCastSyncButton } from '../../src/save/drive/castSyncUi.js';
import { memoryAssets, png } from './helpers.js';

/** One laptop: its own store, its own pictures. */
async function laptopWithOneItem() {
  const store = await CastStore.open(new IDBFactory());
  const assets = memoryAssets();
  const pic = await assets.put(new Blob([png({ note: 'Zap' })], { type: 'image/png' }), { width: 1, height: 1 });
  const item = createCastItem({
    kind: 'character',
    name: 'Zap',
    poses: [{ name: 'standing', hash: pic.hash }],
    assets: { [pic.hash]: { mime: 'image/png', width: 1, height: 1 } },
  });
  await store.put(item, { bytes: pic.hash.length });
  return { store, assets };
}

const asked = (box) => box.querySelector('[data-cast-sync-ask]').hidden === false;

beforeEach(() => { localStorage.clear(); });

afterEach(() => {
  vi.unstubAllGlobals();
  document.body.textContent = '';
});

describe('a sync asked its first-upload question when the tab closes', () => {
  it('answers "no", ends, and leaves the next sync free to run', async () => {
    const here = await laptopWithOneItem();
    const drive = createFakeDrive();
    const box = document.createElement('div');
    document.body.append(box);
    let rebuilt = 0;
    const ui = renderCastSyncButton(box, {
      getApi: () => drive,
      castStore: here.store,
      assets: here.assets,
      rebuild: async () => { rebuilt += 1; return { added: 0 }; },
    });

    box.querySelector('[data-cast-sync-run]').click();
    await vi.waitFor(() => expect(asked(box)).toBe(true));
    expect(ui.running()).toBe(true);

    // The tab goes away while the question is open.
    ui.destroy();

    // The sync ends instead of waiting for a button that no longer exists.
    await vi.waitFor(() => expect(ui.running()).toBe(false));
    expect(rebuilt).toBe(0);

    // And a later sync is not queued behind it for ever.
    const result = await Promise.race([
      runCastSync({ api: drive, castStore: here.store, assets: here.assets }).then(() => 'done'),
      new Promise((resolve) => setTimeout(() => resolve('still waiting'), 1500)),
    ]);
    expect(result).toBe('done');
  });
});
