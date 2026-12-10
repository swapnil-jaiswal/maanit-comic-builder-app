// @vitest-environment jsdom
/**
 * Tidy-up, piece "fsync": the ☁️ button's first-upload question.
 *
 * - A tab that goes away BEFORE the question is put up made the question answer
 *   itself "No", which spent the one offer: the grown-up was never asked, and
 *   "add them from my comics" was never offered again. That is a cancelled
 *   question now (`null`), and the offer comes back.
 * - While a question is open, every ☁️ button on the page is off: a second
 *   button (a tab drawn again, a dialog opened twice) could otherwise start its
 *   own sync and ask the same question a second time, spending an answer the
 *   grown-up has not given yet.
 */
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CastStore } from '../../src/core/castStore.js';
import { createCastItem } from '../../src/format/cast.js';
import { createFakeDrive } from '../../src/save/drive/fakeDrive.js';
import { readCastSyncState } from '../../src/save/drive/castSync.js';
import { renderCastSyncButton } from '../../src/save/drive/castSyncUi.js';
import { memoryAssets, png } from '../cast/helpers.js';

/** One laptop, with no items yet. */
async function laptop() {
  const store = await CastStore.open(new IDBFactory());
  return { store, assets: memoryAssets() };
}

/** Put one item waiting to go up into that laptop. */
async function addItem(where, name) {
  const pic = await where.assets.put(new Blob([png({ note: name })], { type: 'image/png' }), { width: 1, height: 1 });
  const item = createCastItem({
    kind: 'character',
    name,
    poses: [{ name: 'standing', hash: pic.hash }],
    assets: { [pic.hash]: { mime: 'image/png', width: 1, height: 1 } },
  });
  await where.store.put(item, { bytes: 64 });
  return item;
}

const box = () => {
  const node = document.createElement('div');
  document.body.append(node);
  return node;
};
const asked = (node) => node.querySelector('[data-cast-sync-ask]').hidden === false;
const runBtn = (node) => /** @type {HTMLButtonElement} */ (node.querySelector('[data-cast-sync-run]'));

beforeEach(() => { localStorage.clear(); });

afterEach(() => {
  vi.unstubAllGlobals();
  document.body.textContent = '';
});

describe('a tab that goes away before the first-upload question', () => {
  it('does not spend the offer: the question comes back next time', async () => {
    const here = await laptop();
    await addItem(here, 'Zap');
    const drive = createFakeDrive();
    const first = box();
    let rebuilt = 0;
    const ui = renderCastSyncButton(first, {
      getApi: () => drive,
      castStore: here.store,
      assets: here.assets,
      rebuild: async () => { rebuilt += 1; return { added: 0 }; },
    });

    runBtn(first).click();
    // The tab goes at once: before the question can be put up.
    ui.destroy();
    await vi.waitFor(() => expect(ui.running()).toBe(false));

    expect(rebuilt).toBe(0);
    expect(readCastSyncState().firstUploadDone).toBe(false);

    // So the next sync still asks — a new item is here to ask about.
    await addItem(here, 'Zip');
    const second = box();
    const again = renderCastSyncButton(second, {
      getApi: () => drive,
      castStore: here.store,
      assets: here.assets,
      rebuild: async () => { rebuilt += 1; return { added: 0 }; },
    });
    runBtn(second).click();
    await vi.waitFor(() => expect(asked(second)).toBe(true));
    expect(readCastSyncState().firstUploadDone).toBe(false);
    again.destroy();
    await vi.waitFor(() => expect(again.running()).toBe(false));
  });
});

describe('two ☁️ buttons on one page', () => {
  it('keeps the second one off while the first has its question open', async () => {
    const here = await laptop();
    await addItem(here, 'Zap');
    const drive = createFakeDrive();
    const firstBox = box();
    const secondBox = box();
    const first = renderCastSyncButton(firstBox, {
      getApi: () => drive,
      castStore: here.store,
      assets: here.assets,
      rebuild: async () => ({ added: 0 }),
    });
    const second = renderCastSyncButton(secondBox, {
      getApi: () => drive,
      castStore: here.store,
      assets: here.assets,
      rebuild: async () => ({ added: 0 }),
    });
    expect(runBtn(secondBox).disabled).toBe(false);

    runBtn(firstBox).click();
    await vi.waitFor(() => expect(asked(firstBox)).toBe(true));

    // The question is open: neither button may start another sync.
    expect(runBtn(firstBox).disabled).toBe(true);
    expect(runBtn(secondBox).disabled).toBe(true);

    // The grown-up answers, and the page is free again.
    firstBox.querySelector('[data-cast-sync-no]').click();
    await vi.waitFor(() => expect(first.running()).toBe(false));
    expect(runBtn(secondBox).disabled).toBe(false);
    second.destroy();
    first.destroy();
  });
});
