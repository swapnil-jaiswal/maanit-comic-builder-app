/**
 * Running a My cast sync against Google Drive (plan B7, wave 2).
 *
 * The rules live in castPlan.js; this file does the work those rules describe
 * and nothing else: it makes the folders, lists the `.cast` files Drive holds,
 * asks the plan, then sends, receives and marks one item at a time, saying
 * where it has got to. One item that fails is counted and skipped, never
 * allowed to stop the rest: a child who lost the internet for a moment still
 * gets the other items up.
 *
 * Where it remembers things: localStorage under CAST_SYNC_KEY — which laptop
 * this is, whether the very first upload has happened (so "Rebuild my cast from
 * my comics" is offered once, not every time), and what the last sync on THIS
 * laptop saw of each item. Nothing about a picture ever goes in there.
 *
 * What it never does: delete a file on Drive, download a file Drive marked
 * removed, or send a picture that still carries the place it was taken.
 */
import { newId } from '../../format/comic.js';
import { MAX_NAME, cleanLabel } from '../../packages/mychars/poses.js';
import { keepBothCopy } from '../../format/cast.js';
import { MAX_CAST_FILE_BYTES, castFileName, discardCastPicturesWrittenBy, readCastFile, releaseCastPictures, writeCastFile } from '../castFile.js';
import { hasLocation, stripLocationFromBlob } from '../../core/stripLocation.js';
import { CAST_APP, castFileProps, planCastSync } from './castPlan.js';
import { ensureCastFolders, folderForKind } from './castFolders.js';

/** Where this laptop's sync state lives: one small JSON object. */
export const CAST_SYNC_KEY = 'comic-studio:cast-sync';

/** The name of the browser-wide lock one sync holds while it runs. */
export const SYNC_LOCK_NAME = 'cast-sync';

/** This tab's syncs, when the browser has no Web Locks: one after another. */
let syncChain = Promise.resolve();

/** The question a grown-up answers once, before the first upload from a laptop. */
export const REBUILD_QUESTION = 'Add the characters, objects and backgrounds from your comics to My cast before sending?';
/** The same question with a count, when the caller can say what it will add. */
export const rebuildQuestion = (count) => (typeof count === 'number'
  ? `Add ${count} character${count === 1 ? '' : 's'}, objects and backgrounds from your comics to My cast before sending?`
  : REBUILD_QUESTION);
/** The two answers, worded so a child can pick. */
export const REBUILD_YES = 'Yes, add them';
export const REBUILD_NO = 'No, just send My cast';

/** Said when a picture had to lose the place it was taken before it went up. */
export const CLEANED_PICTURE = 'A picture had the place it was taken taken out of it before it went to Drive.';

/** A store for when the browser has none (a private window, or a unit test). */
const fallback = new Map();
const fallbackStorage = {
  getItem: (name) => (fallback.has(name) ? fallback.get(name) : null),
  setItem: (name, value) => { fallback.set(name, String(value)); },
  removeItem: (name) => { fallback.delete(name); },
};

/**
 * The storage to keep this laptop's state in. Reading `localStorage` can throw
 * outright in a private window, so that is treated as "no storage" rather than
 * failing the sync.
 * @param {Storage} [given]
 * @returns {{ getItem: Function, setItem: Function, removeItem: Function }}
 */
function storageOf(given) {
  if (given && typeof given.getItem === 'function') return given;
  try {
    if (globalThis.localStorage) return globalThis.localStorage;
  } catch {
    /* a private window says no: the fallback keeps this visit's state */
  }
  return fallbackStorage;
}

/**
 * What the last sync on this laptop saw. A damaged or half-written value is
 * treated as a first sync here: it never deletes anything, it only means the
 * two sides are compared by their own timestamps.
 * @param {Storage} [storage]
 * @returns {{ deviceId: string, firstUploadDone: boolean, last: Record<string, { updatedAt: string, fileId: string, removed?: boolean }> }}
 */
export function readCastSyncState(storage) {
  const store = storageOf(storage);
  let parsed;
  try {
    const text = store.getItem(CAST_SYNC_KEY);
    parsed = text ? JSON.parse(text) : null;
  } catch {
    // A damaged value is no value: the two sides are compared by their times.
    parsed = null;
  }
  const state = parsed && typeof parsed === 'object' ? parsed : {};
  const last = state.last && typeof state.last === 'object' ? state.last : {};
  return {
    deviceId: typeof state.deviceId === 'string' && state.deviceId ? state.deviceId : '',
    firstUploadDone: Boolean(state.firstUploadDone),
    last: { ...last },
  };
}

/**
 * Keep this laptop's state. A browser that refuses to write (full, or private)
 * must not fail a sync that has already sent the child's items.
 * @param {{ deviceId: string, firstUploadDone: boolean, last: object }} state
 * @param {Storage} [storage]
 */
export function writeCastSyncState(state, storage) {
  try {
    storageOf(storage).setItem(CAST_SYNC_KEY, JSON.stringify(state));
  } catch {
    /* nothing to do: the next sync compares timestamps instead */
  }
}

/** Every row in the store, binned ones included: what the plan must see. */
async function allRows(castStore) {
  const live = await castStore.list();
  const binned = await castStore.binList();
  const rows = new Map();
  for (const row of live) rows.set(row.castId, row);
  for (const row of binned) {
    if (rows.has(row.castId)) continue;
    // binList() adds the days left, which is not part of the item.
    const rest = { ...row };
    delete rest.daysLeft;
    delete rest.waiting;
    rows.set(row.castId, rest);
  }
  return [...rows.values()];
}

/** The size of an item's pictures, for the store's 50 MB budget. */
async function itemBytes(item, assets) {
  let total = 0;
  for (const hash of Object.keys((item && item.assets) || {})) {
    const blob = await assets.get(hash);
    if (blob) total += blob.size;
  }
  return total;
}

/**
 * The item as it may go to Drive, with any picture's location data taken out
 * first. A picture that had to be cleaned is stored again under its new hash
 * (the bytes are what the hash names), and the item points at it.
 *
 * An item whose pictures are all clean comes back as it went in.
 * @param {object} item
 * @param {object} assets the picture store
 * @returns {Promise<{ item: object, cleaned: boolean }>}
 */
async function withoutPlace(item, assets) {
  /** @type {Map<string, string>} old hash to new hash */
  const swaps = new Map();
  for (const [hash, entry] of Object.entries((item && item.assets) || {})) {
    const blob = await assets.get(hash);
    if (!blob) throw new Error('A picture in this item is missing, so it cannot be sent.');
    const bytes = new Uint8Array(await blob.arrayBuffer());
    if (!hasLocation(bytes, blob.type || (entry && entry.mime))) continue;
    const clean = await stripLocationFromBlob(blob);
    const stored = await assets.put(clean, { width: entry.width, height: entry.height });
    if (stored.hash !== hash) swaps.set(hash, stored.hash);
  }
  if (!swaps.size) return { item, cleaned: false };
  const copy = {
    ...item,
    assets: {},
  };
  for (const [hash, entry] of Object.entries(item.assets)) {
    copy.assets[swaps.get(hash) || hash] = { ...entry };
  }
  if (typeof item.hash === 'string') copy.hash = swaps.get(item.hash) || item.hash;
  if (Array.isArray(item.poses)) copy.poses = item.poses.map((pose) => ({ ...pose, hash: swaps.get(pose.hash) || pose.hash }));
  return { item: copy, cleaned: true };
}

/**
 * A name with the reason it is this laptop's copy on the end, kept inside the
 * 40 letters a cast name may have.
 * @param {string} name
 * @param {string} tail
 * @returns {string}
 */
function withTail(name, tail) {
  const base = cleanLabel(name) || 'My cast item';
  const room = Math.max(1, MAX_NAME - (tail.length + 3));
  const cut = base.slice(0, room).trim() || 'My cast item';
  return `${cut} (${tail})`;
}

/**
 * Run one sync.
 *
 * @param {object} options
 * @param {object} options.api a Drive client (src/save/drive/api.js) or the fake
 * @param {object} options.castStore the My cast store (src/core/castStore.js)
 * @param {object} options.assets the picture store (src/core/assets.js)
 * @param {Function} [options.rebuild] "Add them from my comics": the caller's
 *   rebuildCastFromComics, run once before this laptop's very first upload
 * @param {object} [options.comicsStore] My comics (saved ones and the bin), so a
 *   `.cast` file read here never takes a picture a comic still uses
 * @param {object | null} [options.comic] the comic that is open, if any
 * @param {(step: { done: number, total: number, label: string }) => void} [options.onProgress]
 * @param {(question: { count: number | null }) => Promise<boolean> | boolean} [options.ask]
 *   asks a grown-up whether to run `rebuild`; with no asker nothing is added
 *   silently, so `rebuild` is not run at all
 * @param {Storage} [options.storage] where this laptop's state lives (tests)
 * @param {number} [options.now] the clock (tests)
 * @returns {Promise<{ sent: number, received: number, keptBoth: number, removed: number, failed: number }>}
 */
export async function runCastSync(options = {}) {
  // Two syncs must never run over the same items at once: a tab's own button,
  // a sync on connect and a second tab all meet here. The browser's own lock
  // covers every tab of this site; where there is none (an old browser, a
  // unit test) a promise chain keeps this tab's syncs one after another.
  return withSyncLock(() => runSync(options));
}

/**
 * Run `run` without any other sync running: inside the browser-wide lock named
 * `cast-sync` when the browser has one, otherwise behind this tab's last sync.
 * The sync state is read INSIDE the lock, so the second of two waiting syncs
 * sees what the first wrote and finds nothing left to send.
 * @template T
 * @param {() => Promise<T>} run
 * @returns {Promise<T>}
 */
function withSyncLock(run) {
  /** @type {{ request: Function } | null} */
  let locks = null;
  try {
    locks = globalThis.navigator && globalThis.navigator.locks ? globalThis.navigator.locks : null;
  } catch {
    // A browser that hides navigator: the chain below is the fallback.
  }
  if (locks && typeof locks.request === 'function') return locks.request(SYNC_LOCK_NAME, () => run());
  const next = syncChain.then(() => run());
  // The chain must survive a sync that rejects, or every later sync would too.
  syncChain = next.then(() => {}, () => {});
  return next;
}

/**
 * Run one sync, with the lock already held.
 * @param {object} options the options runCastSync() was given
 */
async function runSync({
  api, castStore, assets, comicsStore = null, comic = null, rebuild, onProgress, ask, storage, now = Date.now(),
} = {}) {
  if (!api) throw new Error('A My cast sync needs a Drive client.');
  if (!castStore) throw new Error('A My cast sync needs the My cast store.');
  const store = storageOf(storage);
  const before = readCastSyncState(store);
  const deviceId = before.deviceId || newId('laptop');

  const folders = await ensureCastFolders(api);
  /** @type {object[]} */
  let local = await allRows(castStore);
  // Items the bin has let go of for good: their row is not in the store, so
  // the plan cannot see the delete without this list.
  const goneRows = typeof castStore.gone === 'function' ? await castStore.gone() : [];
  let remote = (await api.listByApp(CAST_APP)).map((meta) => ({ fileId: meta.id, appProperties: meta.appProperties, name: meta.name }));
  let plan = planCastSync({ local, remote, last: before.last, gone: goneRows });

  // Before this laptop's very first upload: offer to take what the comics
  // already hold. The grown-up's answer is asked for, never assumed, and the
  // plan is worked out again afterwards so what was added goes up as well.
  let asked = false;
  if (!before.firstUploadDone && plan.some((action) => action.type === 'upload') && typeof rebuild === 'function') {
    asked = true;
    const yes = typeof ask === 'function' ? await ask({ count: null }) : false;
    if (yes) {
      try {
        await rebuild();
      } catch {
        // A rebuild that cannot finish must not stop the items that are here.
      }
      local = await allRows(castStore);
      plan = planCastSync({ local, remote, last: before.last, gone: goneRows });
    }
  }

  const last = { ...before.last };
  const counts = { sent: 0, received: 0, keptBoth: 0, removed: 0, failed: 0 };
  // Every item this run put in the store: a copy made here is not in the lists
  // read at the start, and its record must not be pruned at the end.
  const written = new Set();
  // The names this run has read from Drive, so a failure line can name the item
  // even when the row never landed.
  const labels = new Map();
  const total = plan.length;
  let done = 0;
  const step = (label) => {
    done += 1;
    if (typeof onProgress === 'function') onProgress({ done: Math.min(done, total), total, label });
  };
  const nameOf = (item) => String((item && item.name) || 'an item');
  /** What to call the item of an action: its own name if this run has read it,
   *  the row's name, or the file's own name. */
  const nameIn = (action) => String(
    labels.get(action.castId)
    || (action.item && action.item.name)
    || (action.remote && action.remote.name ? String(action.remote.name).replace(/\.cast$/i, '') : '')
    || 'an item',
  );

  /** Send one item's `.cast` file, cleaning a picture that still has a place in it. */
  const sendItem = async (item, fileId, clearsRemoved) => {
    const ready = await withoutPlace(item, assets);
    if (ready.cleaned) {
      // The device holds the clean pictures too, so the place never waits for
      // the next sync to go. A store that refuses (full) is not fatal: the file
      // that goes up is clean either way.
      try {
        await castStore.put(ready.item, { bytes: await itemBytes(ready.item, assets) });
      } catch {
        /* the upload still carries the clean pictures */
      }
    }
    const blob = await writeCastFile(ready.item, assets);
    const meta = await api.upload({
      fileId,
      folderId: folderForKind(folders, ready.item.kind),
      name: castFileName(ready.item),
      blob,
      appProperties: castFileProps(ready.item, deviceId),
    });
    if (clearsRemoved) {
      // Taken back out of the bin here: the mark the other laptop sees goes.
      await api.patchMeta(meta.id, { appProperties: { removedAt: null } });
    }
    return meta;
  };

  /**
   * Read one `.cast` file into the picture store, saving no row: the caller
   * decides what to do with it. The read holds a claim on the pictures it
   * writes (wave 1), so every caller owes either `releaseCastPictures` or a
   * sweep with `discardCastPicturesWrittenBy`.
   */
  const readItem = async (fileId) => {
    const blob = await api.download(fileId, { maxBytes: MAX_CAST_FILE_BYTES });
    const item = await readCastFile(blob, assets, { store: comicsStore, comic });
    // Its own name, so a failure before the row lands can still name it.
    labels.set(item.castId, item.name);
    return item;
  };

  /**
   * Put an item that was read from Drive into My cast.
   *
   * The read holds the pictures until someone says the item is kept (wave 1's
   * claim): the claim is let go once the row is in, and a row the store refuses
   * (full, or a picture another tab swept) takes the pictures this read wrote
   * back out with it, so a refused download leaves no bytes behind.
   * `comicsStore` and `comic` are what the sweep asks before it deletes
   * anything.
   */
  const saveRead = async (item) => {
    try {
      await castStore.put(item, { bytes: await itemBytes(item, assets) });
    } catch (e) {
      try {
        await discardCastPicturesWrittenBy(assets, comicsStore, item, comic);
      } catch {
        // The sweep could not answer, and it is not the reason the item failed.
      }
      throw e;
    }
    releaseCastPictures(item);
    written.add(item.castId);
    return item;
  };

  /**
   * Both laptops changed one item while this one was away: nothing is thrown
   * away.
   *
   * Order matters. The Drive copy is read but NOT written under the item's own
   * id first: that would put the other laptop's version over the edit made
   * here, and if the next save is refused (a full My cast) the edit would be
   * gone. So the copy is saved under its own new id, and only then is the item
   * here renamed as copy 2 and both sent up. A save the store refuses takes the
   * pictures just read back out with it and leaves what is here untouched.
   * @param {object} theirs the item read from the Drive file (its claim is held)
   * @param {object} mine the item as this laptop holds it now
   * @param {string} fileId the Drive file that holds the other version
   */
  const keepBothRead = async (theirs, mine, fileId) => {
    const copy = keepBothCopy(theirs, 'from Drive', now);
    try {
      await castStore.put(copy, { bytes: await itemBytes(copy, assets) });
    } catch (e) {
      try {
        await discardCastPicturesWrittenBy(assets, comicsStore, theirs, comic);
      } catch {
        // The sweep could not answer, and it is not why the copy failed.
      }
      throw e;
    }
    releaseCastPictures(theirs);
    written.add(copy.castId);
    const renamed = { ...mine, name: withTail(mine.name, 'copy 2') };
    await castStore.put(renamed, { bytes: await itemBytes(renamed, assets) });
    written.add(renamed.castId);
    const back = await sendItem(renamed, fileId);
    const made = await sendItem(copy, undefined);
    last[mine.castId] = { updatedAt: String(renamed.updatedAt || ''), fileId: back.id };
    last[copy.castId] = { updatedAt: String(copy.updatedAt || ''), fileId: made.id };
    counts.keptBoth += 1;
    counts.sent += 2;
    counts.received += 1;
    step(`Both copies of ${nameOf(mine)} are kept`);
  };

  for (const action of plan) {
    try {
      if (action.type === 'upload') {
        const meta = await sendItem(action.item, action.fileId, action.clearsRemoved);
        last[action.castId] = { updatedAt: String(action.item.updatedAt || ''), fileId: meta.id };
        counts.sent += 1;
        step(`Sending ${nameOf(action.item)}`);
      } else if (action.type === 'download') {
        // The plan was worked out a moment ago and the download takes a while.
        // Before the file is written, the row is read again: if it changed here
        // since the plan (a save from the editor, another tab), writing the
        // Drive copy under it would lose that edit, so the two are kept side by
        // side instead.
        const theirs = await readItem(action.fileId);
        const here = typeof castStore.get === 'function' ? await castStore.get(action.castId) : null;
        const planned = String((action.item && action.item.updatedAt) || '');
        if (here && String(here.updatedAt || '') !== planned) {
          await keepBothRead(theirs, here, action.fileId);
        } else {
          const item = await saveRead(theirs);
          last[action.castId] = { updatedAt: String(item.updatedAt || ''), fileId: action.fileId };
          counts.received += 1;
          step(`Getting ${nameOf(item)}`);
        }
      } else if (action.type === 'binLocal') {
        // The other laptop deleted it: it goes to this laptop's bin, so the
        // child can still take it back for 30 days.
        await castStore.markRemoved(action.castId, { at: new Date(now).toISOString() });
        last[action.castId] = { updatedAt: String((action.item && action.item.updatedAt) || ''), fileId: action.fileId, removed: true };
        counts.removed += 1;
        step(`Putting ${nameOf(action.item)} in the bin`);
      } else if (action.type === 'markRemoved') {
        // Deleted here: the file keeps its bytes and gains a mark.
        await api.patchMeta(action.fileId, { appProperties: { removedAt: new Date(now).toISOString() } });
        // Drive has the mark now, so the store no longer has to remember the
        // delete. A store that will not forget only means the record outlives
        // the mark, which costs nothing: no file is fetched back for it.
        if (typeof castStore.forgetGone === 'function') {
          try {
            await castStore.forgetGone(action.castId);
          } catch {
            /* the mark is up; the record is only a reminder */
          }
        }
        last[action.castId] = { updatedAt: String((action.item && action.item.updatedAt) || ''), fileId: action.fileId, removed: true };
        counts.removed += 1;
        step(`Putting ${nameIn(action)} in the bin`);
      } else if (action.type === 'restoreLocal') {
        // Taken back out of the bin on the other laptop: it comes back out
        // here too, and both sides agree again.
        await castStore.restore(action.castId);
        last[action.castId] = { updatedAt: String((action.item && action.item.updatedAt) || ''), fileId: action.fileId };
        step(`Taking ${nameOf(action.item)} out of the bin`);
      } else if (action.type === 'keepBoth') {
        // Both laptops changed it while this one was away. Nothing is thrown
        // away: the Drive version arrives as its own item, and the one here is
        // named as copy 2, then both go up.
        const theirs = await readItem(action.fileId);
        const mine = (typeof castStore.get === 'function' ? await castStore.get(action.castId) : null) || action.item;
        await keepBothRead(theirs, mine, action.fileId);
      }
    } catch {
      // One item that will not go does not hold the others back. It is not
      // remembered as synced, so the next sync tries it again.
      counts.failed += 1;
      done += 1;
      if (typeof onProgress === 'function') {
        const verb = action.type === 'download' || action.type === 'binLocal' ? 'fetch' : 'send';
        onProgress({ done: Math.min(done, total), total, label: `Could not ${verb} ${nameIn(action)}` });
      }
    }
  }

  // Remember only what still exists here or on Drive, so the record cannot grow
  // with the names of items long gone. Every item written during this run
  // counts, not only the ones the lists at the start knew about: a copy made
  // here would otherwise lose its record the moment it was made.
  const alive = new Set([...local.map((row) => row.castId), ...remote.map((file) => file.appProperties.castId), ...written]);
  for (const castId of Object.keys(last)) if (!alive.has(castId)) delete last[castId];

  writeCastSyncState({
    deviceId,
    firstUploadDone: before.firstUploadDone || counts.sent > 0 || asked,
    last,
  }, store);
  return counts;
}

/**
 * How many items are waiting to go up, from what is on this device alone: what
 * changed here since the last sync, what is new, and the deletes the other
 * laptop has not been told about. No network, so a badge can say it on the way
 * into My cast.
 * @param {{ castStore: object, storage?: Storage }} options
 * @returns {Promise<number>}
 */
export async function castToSend({ castStore, storage } = {}) {
  if (!castStore) return 0;
  const { last } = readCastSyncState(storageOf(storage));
  let count = 0;
  for (const row of await allRows(castStore)) {
    const seen = row && row.castId ? last[row.castId] : null;
    if (!row || !row.castId) continue;
    if (row.binnedAt || row.removedAt) {
      // A delete is something to send, once, and only if Drive knows the item.
      if (seen && !seen.removed) count += 1;
      continue;
    }
    if (!seen || String(seen.updatedAt || '') !== String(row.updatedAt || '')) count += 1;
  }
  return count;
}
