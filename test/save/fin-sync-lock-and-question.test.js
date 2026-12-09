// @vitest-environment jsdom
/**
 * Final review, piece "sync": who may wait inside the sync lock, and who may not.
 *
 * - The first-upload question could still be waited on with the lock held, when
 *   the listing the question needs had failed before it; every other sync in
 *   the browser then queued behind a person. It is never asked there now: the
 *   run ends and says so, and the next sync asks in the open.
 * - A sync that reached the question after its tab had been destroyed waited
 *   for a button that was not on the page. It is answered "no" at once.
 * - The tab's destroy() answered the open question "no", which spent the offer
 *   for ever. It is CANCELLED now: no answer is recorded, so the offer returns.
 * - Two tabs could both ask and both run the rebuild. The rebuild runs inside
 *   the lock, after `firstUploadDone` is read again there.
 */
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CastStore } from '../../src/core/castStore.js';
import { createCastItem } from '../../src/format/cast.js';
import { createFakeDrive } from '../../src/save/drive/fakeDrive.js';
import { CAST_APP } from '../../src/save/drive/castPlan.js';
import { readCastSyncState, runCastSync } from '../../src/save/drive/castSync.js';
import { renderCastSyncButton } from '../../src/save/drive/castSyncUi.js';
import { memoryAssets, png } from '../cast/helpers.js';

/** One laptop with one item waiting to go up. */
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
  await store.put(item, { bytes: 64 });
  const cells = new Map();
  const storage = {
    getItem: (name) => (cells.has(name) ? cells.get(name) : null),
    setItem: (name, value) => { cells.set(name, String(value)); },
    removeItem: (name) => { cells.delete(name); },
  };
  return { store, assets, storage };
}

/** Is the question on the page? */
const questionShown = (box) => box.querySelector('[data-cast-sync-ask]').hidden === false;

/** A fake `navigator.locks` that runs its callbacks one at a time, in order. */
function fakeLocks() {
  let chain = Promise.resolve();
  return {
    request(name, fn) {
      const run = chain.then(() => fn());
      chain = run.then(() => {}, () => {});
      return run;
    },
  };
}

let restoreNavigator = null;
beforeEach(() => { localStorage.clear(); });
afterEach(() => {
  if (restoreNavigator) restoreNavigator();
  restoreNavigator = null;
  vi.unstubAllGlobals();
  document.body.textContent = '';
});

/** Put `locks` on `navigator` for one test; the returned function puts it back. */
function withLocks(locks) {
  const saved = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  const base = globalThis.navigator || {};
  Object.defineProperty(globalThis, 'navigator', {
    value: Object.assign(Object.create(base), { locks }),
    configurable: true,
    writable: true,
  });
  const restore = () => {
    if (saved) Object.defineProperty(globalThis, 'navigator', saved);
    else delete globalThis.navigator;
  };
  restoreNavigator = restore;
  return restore;
}

/** One sync button on a box of its own. */
function buttonBox(here, drive) {
  const box = document.createElement('div');
  document.body.append(box);
  const ui = renderCastSyncButton(box, {
    getApi: () => drive,
    castStore: here.store,
    assets: here.assets,
    rebuild: async () => ({ added: 0 }),
  });
  return { box, ui };
}

describe('a question reached after the tab has gone', () => {
  it('is answered "no" at once, so nothing waits for a button that is not there', async () => {
    const here = await laptopWithOneItem();
    const drive = createFakeDrive();
    const { box, ui } = buttonBox(here, drive);

    // The listing the question is worked out from is slow: the tab goes while
    // the sync is still reading, before the grown-up is ever asked.
    const realList = drive.listByApp.bind(drive);
    let release = () => {};
    const gate = new Promise((resolve) => { release = resolve; });
    let calls = 0;
    drive.listByApp = async (tag) => {
      calls += 1;
      if (calls === 1) await gate;
      return realList(tag);
    };

    box.querySelector('[data-cast-sync-run]').click();
    await vi.waitFor(() => expect(calls).toBe(1));
    ui.destroy();
    release();

    // The sync finishes instead of showing a question nobody can answer.
    await vi.waitFor(() => expect(ui.running()).toBe(false), { timeout: 3000 });
    expect(questionShown(box)).toBe(false);
  });
});

describe('the tab going away while the question is open', () => {
  it('cancels it, and the offer comes back on the next sync', async () => {
    const here = await laptopWithOneItem();
    const drive = createFakeDrive();
    const { box, ui } = buttonBox(here, drive);

    box.querySelector('[data-cast-sync-run]').click();
    await vi.waitFor(() => expect(questionShown(box)).toBe(true));

    // Nothing can go up, so this run cannot spend the offer by sending.
    drive.upload = async () => { throw new Error('no'); };
    ui.destroy();
    await vi.waitFor(() => expect(ui.running()).toBe(false), { timeout: 3000 });
    // No answer was given, so none was recorded.
    expect(readCastSyncState(here.storage).firstUploadDone).toBe(false);

    // And the next sync asks the grown-up again, rather than never asking.
    const second = buttonBox(here, createFakeDrive());
    second.box.querySelector('[data-cast-sync-run]').click();
    await vi.waitFor(() => expect(questionShown(second.box)).toBe(true));
    second.ui.destroy();
    await vi.waitFor(() => expect(second.ui.running()).toBe(false), { timeout: 3000 });
  });
});

describe('a sync that needs the question it could not ask', () => {
  it('ends instead of waiting for a person with the lock held', async () => {
    const here = await laptopWithOneItem();
    const drive = createFakeDrive();
    // The listing the question is worked out from fails; the sync's own works.
    const realList = drive.listByApp.bind(drive);
    let calls = 0;
    drive.listByApp = async (tag) => {
      calls += 1;
      if (calls === 1) throw new Error('the listing did not come back');
      return realList(tag);
    };
    let asked = 0;
    let rebuilt = 0;
    const options = () => ({
      api: drive,
      castStore: here.store,
      assets: here.assets,
      storage: here.storage,
      rebuild: async () => { rebuilt += 1; },
      ask: async () => { asked += 1; return true; },
    });

    const counts = await runCastSync(options());
    // It said so, asked nobody, added nothing, and sent nothing.
    expect(counts).toMatchObject({ needsQuestion: true, sent: 0, failed: 0 });
    expect(asked).toBe(0);
    expect(rebuilt).toBe(0);
    expect(await drive.listByApp(CAST_APP)).toHaveLength(0);

    // The next sync asks outside the lock, then sends.
    const again = await runCastSync(options());
    expect(asked).toBe(1);
    expect(rebuilt).toBe(1);
    expect(again.sent).toBe(1);
    expect(await drive.listByApp(CAST_APP)).toHaveLength(1);
  });
});

describe('two tabs that ask at the same moment', () => {
  it('run the rebuild once, not twice', async () => {
    const here = await laptopWithOneItem();
    const drive = createFakeDrive();
    withLocks(fakeLocks());
    let rebuilt = 0;
    const options = () => ({
      api: drive,
      castStore: here.store,
      assets: here.assets,
      storage: here.storage,
      rebuild: async () => { rebuilt += 1; },
      ask: async () => true,
    });

    await Promise.all([runCastSync(options()), runCastSync(options())]);

    expect(rebuilt).toBe(1);
    expect(await drive.listByApp(CAST_APP)).toHaveLength(1);
  });
});
