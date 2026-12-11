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
 * my comics" is offered once, not every time), what the last sync on THIS
 * laptop saw of each item, and any keep-both it started but could not finish
 * (so the next sync finishes that pair instead of making another copy).
 * Nothing about a picture ever goes in there.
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

/**
 * Said when a sync stopped instead of asking its first-upload question with the
 * lock held. The question belongs outside the lock, so the run ends and the
 * next sync asks it — once, in front of the grown-up.
 */
export const ASK_AGAIN = 'Press ☁️ Sync My cast once more, so it can ask about your comics first.';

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
 *
 * `pending` is the one thing a sync leaves behind on purpose: a keep-both it
 * started (the other version is already saved as "(from Drive)") and did not
 * finish sending. It names that copy and the Drive file, so the next sync
 * finishes the job instead of reading the file again and making a second copy.
 * It also remembers the `version` and `modifiedTime` the Drive file had when it
 * was recorded: another device can write that file while this laptop is away,
 * and the run that finishes the pair must not write over that newer version.
 * @param {Storage} [storage]
 * @returns {{ deviceId: string, firstUploadDone: boolean,
 *   last: Record<string, { updatedAt: string, fileId: string, removed?: boolean }>,
 *   pending: Record<string, { copyId: string, fileId: string, startedAt?: string,
 *     remoteVersion?: number, remoteModifiedAt?: string }> }}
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
  const pending = state.pending && typeof state.pending === 'object' ? state.pending : {};
  return {
    deviceId: typeof state.deviceId === 'string' && state.deviceId ? state.deviceId : '',
    firstUploadDone: Boolean(state.firstUploadDone),
    last: { ...last },
    pending: { ...pending },
  };
}

/**
 * Keep this laptop's state. A browser that refuses to write (full, or private)
 * must not fail a sync that has already sent the child's items.
 * @param {{ deviceId: string, firstUploadDone: boolean, last: object, pending?: object }} state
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
    // binList() adds the days left and what the check made of the laptop's
    // clock, neither of which is part of the item (and neither of which may be
    // written into a .cast file).
    const rest = { ...row };
    delete rest.daysLeft;
    delete rest.waiting;
    delete rest.clockWrong;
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
 * This laptop's version, named as copy 2 — and never named twice: a keep-both
 * that was paused after the renaming must not come back as
 * "Zap (copy 2) (copy 2)".
 * @param {object} row
 * @returns {object}
 */
function copyTwoName(row) {
  return / \(copy 2\)$/.test(String(row.name || '')) ? { ...row } : { ...row, name: withTail(row.name, 'copy 2') };
}

/**
 * Is this listing the whole of Drive? Every file it answered must be one this
 * sync can read: a file with no `castId` in its `appProperties` means some
 * item's file was not seen, so nothing may be forgotten (a delete record, or a
 * row's record of being synced) on the strength of this list.
 * @param {{ appProperties?: object }[]} remote the files Drive listed
 * @returns {boolean}
 */
function listingComplete(remote) {
  return Array.isArray(remote) && remote.every((file) => Boolean(
    file && file.appProperties && typeof file.appProperties.castId === 'string' && file.appProperties.castId,
  ));
}

/**
 * The part of a Drive file's meta a sync works from: which item it is (in
 * `appProperties`), its name, and the `version` and `modifiedTime` that say
 * whether it has been written since — which is what a paused keep-both records
 * so a later run can tell that another device has written the file.
 * @param {object} meta a file meta from the Drive client
 * @returns {{ fileId: string, appProperties: object, name: string,
 *   version?: number, modifiedTime?: string }}
 */
function driveFile(meta) {
  return {
    fileId: meta.id,
    appProperties: meta.appProperties,
    name: meta.name,
    version: meta.version,
    modifiedTime: meta.modifiedTime,
  };
}

/**
 * What a recorded keep-both remembers of the Drive file it was reading: the
 * file's version, and its time for a client that gives no version. A meta
 * without either records nothing, and the run that resumes the pair then has
 * nothing to compare — which is the behaviour such a record was written under.
 * @param {object | null} remote the file's meta, as listed or as asked for
 * @returns {{ remoteVersion?: number, remoteModifiedAt?: string }}
 */
function remoteStamp(remote) {
  const stamp = {};
  const version = Number(remote && remote.version);
  if (remote && remote.version !== undefined && remote.version !== null && Number.isFinite(version)) stamp.remoteVersion = version;
  const modifiedAt = remote && typeof remote.modifiedTime === 'string' ? remote.modifiedTime : '';
  if (modifiedAt) stamp.remoteModifiedAt = modifiedAt;
  return stamp;
}

/**
 * Has the Drive file been written since the keep-both was recorded?
 *
 * Drive gives a file a new, higher `version` with every write, so comparing it
 * is enough; `modifiedTime` is compared when a record holds only that (written
 * by a run that could not see a version). A record with neither — one written
 * before versions were kept — CANNOT tell, so it counts as changed: the file is
 * read again and its newest version kept, which is the safe direction.
 * @param {{ remoteVersion?: number, remoteModifiedAt?: string }} record
 * @param {object | null} meta the file's meta as Drive has it now
 * @returns {boolean}
 */
function movedSince(record, meta) {
  if (!meta) return false;
  const version = Number(meta.version);
  if (typeof record.remoteVersion === 'number' && Number.isFinite(version)) return version > record.remoteVersion;
  if (record.remoteModifiedAt && typeof meta.modifiedTime === 'string') return meta.modifiedTime > record.remoteModifiedAt;
  return true;
}

/**
 * Do two answers about one Drive file describe the same version of it?
 *
 * Drive gives a file a new, higher `version` with every write, so that is the
 * answer whenever both answers carry one. A client that gives no version (an
 * old client, or an answer cut short) is compared by `modifiedTime` instead.
 * Two missing versions are NOT two different versions: `NaN !== NaN` is true,
 * and a check written that way refuses for ever on every run of a pair — which
 * is the failure these checks were added to stop, so the tie is "unchanged".
 * @param {object | null | undefined} one
 * @param {object | null | undefined} other
 * @returns {boolean}
 */
function sameRevision(one, other) {
  const a = Number(one && one.version);
  const b = Number(other && other.version);
  if (Number.isFinite(a) && Number.isFinite(b)) return a === b;
  return String((one && one.modifiedTime) || '') === String((other && other.modifiedTime) || '');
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
  // The grown-up's first-upload question is asked BEFORE the lock: it can wait
  // a long time for an answer, and a second tab's sync must not sit behind a
  // question that is only ever answered once. The rebuild it agrees to runs
  // INSIDE the lock (runSync), so two tabs that both ask cannot both rebuild.
  // Planning and every write happen inside the lock, which is all the lock has
  // to cover.
  const { asked, yes, cancelled } = await askFirst(options);
  // Two syncs must never run over the same items at once: a tab's own button,
  // a sync on connect and a second tab all meet here. The browser's own lock
  // covers every tab of this site; where there is none (an old browser, a
  // unit test) a promise chain keeps this tab's syncs one after another.
  return withSyncLock(() => runSync({ ...options, preasked: asked, wantsRebuild: yes, questionCancelled: cancelled }));
}

/**
 * Ask the first-upload question without holding the sync lock. The question
 * itself is worked out from a read of both sides that is thrown away: the plan
 * that is acted on is made again inside the lock, from fresh lists — and the
 * rebuild the answer asks for runs there too, after `firstUploadDone` has been
 * read again, so a second tab that asked at the same time does not run it as
 * well.
 *
 * An answer of `null` is a question the tab CANCELLED as it went away: nothing
 * is recorded for it, so the offer comes back on the next sync.
 * @param {object} options the options runCastSync() was given
 * @returns {Promise<{ asked: boolean, yes: boolean, cancelled: boolean }>}
 *   whether an answer was given, what it was, and whether the question went
 *   away unanswered
 */
async function askFirst({ api, castStore, rebuild, ask, storage } = {}) {
  /** The same answer as "the question was not asked, and nothing was added". */
  const notAsked = { asked: false, yes: false, cancelled: false };
  if (!api || !castStore || typeof rebuild !== 'function' || typeof ask !== 'function') return notAsked;
  try {
    const before = readCastSyncState(storageOf(storage));
    if (before.firstUploadDone) return notAsked;
    const local = await allRows(castStore);
    const remote = (await api.listByApp(CAST_APP)).map(driveFile);
    const plan = planCastSync({ local, remote, last: before.last });
    if (!plan.some((action) => action.type === 'upload')) return notAsked;
    const yes = await ask({ count: null });
    // Cancelled with the tab: no answer was given, so none is recorded — and
    // the offer comes back next time, even if this run sends what is here.
    if (yes === null || yes === undefined) return { asked: false, yes: false, cancelled: true };
    return { asked: true, yes: Boolean(yes), cancelled: false };
  } catch {
    // A question that cannot be worked out is not asked here: the sync inside
    // the lock does its own reading and asks nothing, exactly as before.
    return notAsked;
  }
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
 *
 * A human answer is never waited for here: `preasked` and `wantsRebuild` come
 * from the question askFirst() put in front of the grown-up BEFORE the lock,
 * and a run that finds the question was needed but not asked ends instead of
 * asking it inside the lock.
 * @param {object} options the options runCastSync() was given
 * @returns {Promise<{ sent: number, received: number, keptBoth: number,
 *   removed: number, failed: number, needsQuestion?: boolean }>} `needsQuestion`
 *   says the run ended so the next sync can ask, and nothing was sent
 */
async function runSync({
  api, castStore, assets, comicsStore = null, comic = null, rebuild, onProgress, ask, storage, now = Date.now(), preasked = false, wantsRebuild = false, questionCancelled = false,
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
  let remote = (await api.listByApp(CAST_APP)).map(driveFile);
  // Was this the whole of Drive? A file the answer could not name may be any
  // item's file, so nothing is forgotten (a delete record, a row's record of
  // being synced) on the strength of a listing that was cut short.
  const listed = listingComplete(remote);
  let plan = planCastSync({ local, remote, last: before.last, gone: goneRows });

  // Before this laptop's very first upload: offer to take what the comics
  // already hold. The grown-up's answer is asked for, never assumed, and the
  // plan is worked out again afterwards so what was added goes up as well.
  //
  // The question is asked by askFirst(), OUTSIDE the lock: a person can take a
  // long time to answer, and nothing may wait for one while the lock is held.
  const asked = Boolean(preasked);
  if (!preasked && !before.firstUploadDone && typeof rebuild === 'function'
    && plan.some((action) => action.type === 'upload')) {
    if (typeof ask === 'function') {
      // askFirst() asks this very question outside the lock. Reaching here
      // means it did not: its own listing failed, or the plan it read had
      // nothing to send and this one has. Never wait for a person here, and
      // never record an answer that was not given: this run ends, and the next
      // sync asks outside the lock.
      if (typeof onProgress === 'function') {
        onProgress({ done: 0, total: plan.length, label: ASK_AGAIN });
      }
      return { sent: 0, received: 0, keptBoth: 0, removed: 0, failed: 0, needsQuestion: true };
    }
  }
  // The grown-up said yes before the lock was taken. `firstUploadDone` is read
  // again HERE, inside the lock: a second tab's sync that asked at the same
  // moment has run the rebuild and said so already.
  if (wantsRebuild && !before.firstUploadDone && typeof rebuild === 'function') {
    try {
      await rebuild();
    } catch {
      // A rebuild that cannot finish must not stop the items that are here.
    }
    local = await allRows(castStore);
    plan = planCastSync({ local, remote, last: before.last, gone: goneRows });
  }

  const last = { ...before.last };
  // Keep-boths this laptop started and did not finish: finished below from the
  // record, never by reading the Drive file again.
  const pending = { ...before.pending };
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

  /**
   * Keep this laptop's state now, not only at the end of the run: a run that
   * leaves a keep-both half done must have its record on disk before the next
   * thing it does, or a tab closed in between comes back with no record and
   * makes a second "(from Drive)" copy of the same version.
   */
  const remember = () => writeCastSyncState({
    deviceId,
    firstUploadDone: before.firstUploadDone || (!questionCancelled && counts.sent > 0) || asked,
    last,
    pending,
  }, store);

  /**
   * The meta Drive gives a file now. The client is asked when it can be (a
   * fresh answer, which is what a write must be decided on); the listing this
   * run already has is the answer when it cannot.
   * @param {string} fileId
   * @param {object | null} [fallback]
   * @returns {Promise<object | null>}
   */
  const remoteMetaOf = async (fileId, fallback = null) => (
    typeof api.getMeta === 'function' ? (await api.getMeta(fileId)) || null : fallback
  );

  /**
   * Has the "(from Drive)" copy of a paused pair been edited here since the run
   * that made it? The stamp the pair's own run recorded for that row is in
   * `last`; a row whose time differs was changed after the copy was saved, so
   * the change is the child's and is never written over by the version from
   * Drive.
   *
   * A row with no stamp at all is one saved before this laptop recorded stamps —
   * a pair paused across an upgrade. The only time there is to compare with then
   * is the record's own start (`startedAt`, written with the pair): a row saved
   * after that is the child's edit, and one that has not moved since is not. So
   * the first sync after an upgrade finishes the pair it found instead of
   * laying down a second "(from Drive)" copy of the same version, and an edit
   * made during the pause is still kept rather than quietly written over.
   * @param {string} castId
   * @param {object} row the row as it is here now
   * @param {{ startedAt?: string } | null} [record] the pair's record
   * @returns {boolean}
   */
  const editedSince = (castId, row, record = null) => {
    if (!row) return false;
    const seen = castId ? last[castId] : null;
    if (seen && seen.updatedAt) return String(seen.updatedAt) !== String(row.updatedAt || '');
    const started = record && record.startedAt ? Date.parse(record.startedAt) : NaN;
    const written = Date.parse(String(row.updatedAt || ''));
    if (!Number.isFinite(started) || !Number.isFinite(written)) return false;
    return written > started;
  };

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
   *
   * `castId` is the identity the file is listed under. A file a keep-both
   * relabelled keeps the bytes it was read with, so the name inside it can be
   * the old item's: the listed identity wins, or a device that never had the
   * copy would save it over the item it was split from.
   * @param {string} fileId
   * @param {string} [castId]
   */
  const readItem = async (fileId, castId = '') => {
    const blob = await api.download(fileId, { maxBytes: MAX_CAST_FILE_BYTES });
    const item = await readCastFile(blob, assets, { store: comicsStore, comic });
    if (castId && item.castId !== castId) item.castId = castId;
    // Its own name, so a failure before the row lands can still name it.
    labels.set(item.castId, item.name);
    return item;
  };

  /**
   * Read one `.cast` file, and the meta of the version whose bytes came back.
   *
   * The download and the meta are two answers about a file another device may
   * be writing at the same moment, and the listing's meta can be older than
   * the bytes (or, as here, newer): a meta taken after a download can describe
   * a write the bytes never saw. So the file's meta is taken on BOTH sides of
   * the read, and the read only counts when the two agree — a second device
   * that wrote in between makes the bytes a version that is no longer there,
   * and they are thrown away (their pictures with them) and read again.
   *
   * The meta returned is the one of the bytes handed back: a caller that
   * records "this is the version I read" (a paused pair) is then recording the
   * truth rather than whatever Drive happens to say a moment later.
   *
   * A client with no `getMeta` cannot be asked twice, so it gets the read it
   * always got and no meta (`null`), and the caller falls back as it did.
   * @param {string} fileId
   * @param {string} [castId] the identity the file is listed under
   * @returns {Promise<{ item: object, meta: object | null }>}
   */
  const readItemAt = async (fileId, castId = '') => {
    if (typeof api.getMeta !== 'function') return { item: await readItem(fileId, castId), meta: null };
    for (let tries = 0; tries < 3; tries += 1) {
      const before = await remoteMetaOf(fileId, null);
      if (!before) throw new Error('The file is no longer on Drive, so it cannot be read.');
      const item = await readItem(fileId, castId);
      // The read above holds a claim on the pictures it wrote. It is only let go
      // by whoever keeps the item; a version that is thrown away, and a meta
      // read that FAILS after the download (a client that stops answering), take
      // the claim and the bytes back here — otherwise a downloaded version
      // nobody kept would hold its pictures for ever.
      let kept = false;
      try {
        const after = await remoteMetaOf(fileId, null);
        if (after && sameRevision(before, after)) {
          kept = true;
          return { item, meta: after };
        }
      } finally {
        if (!kept) {
          // The bytes are a version the file no longer holds: they are not kept.
          try {
            await discardCastPicturesWrittenBy(assets, comicsStore, item, comic);
          } catch {
            // The sweep could not answer, and it is not why this read is retried.
          }
        }
      }
    }
    throw new Error('The Drive copy changed again while it was being read.');
  };

  /**
   * The file this laptop made for an item on an earlier run of a paused pair,
   * when it still holds what this laptop last sent.
   *
   * Reusing it keeps one file per item instead of a new one every retry, but
   * writing into it is only safe while it is still this laptop's own: another
   * device that synced the same row wrote ITS version into that file, and a
   * grown-up can replace the file in Drive. The file's own `appProperties` say
   * which item version and which device were written last, so an answer that
   * does not match is never written over — this laptop sends its copy as a new
   * file instead, and the other version stays exactly where it is.
   * @param {string} castId
   * @param {{ fileId?: string } | null} record the pair's record: its file is
   *   the other half's and is never this laptop's own
   * @returns {Promise<string | undefined>} the file to write into, or
   *   `undefined` for a new file
   */
  const ownFileFor = async (castId, record) => {
    const seen = castId ? last[castId] : null;
    const fileId = seen && seen.fileId;
    if (!fileId || (record && fileId === record.fileId)) return undefined;
    const meta = await remoteMetaOf(fileId, null);
    if (!meta || meta.trashed) return undefined;
    const props = meta.appProperties || {};
    const ours = String(props.updatedAt || '') === String(seen.updatedAt || '')
      && (!props.deviceId || String(props.deviceId) === String(deviceId));
    return ours ? fileId : undefined;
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
  const saveRead = async (item, expectUpdatedAt) => {
    let saved;
    try {
      saved = await castStore.put(item, { bytes: await itemBytes(item, assets), expectUpdatedAt });
    } catch (e) {
      try {
        await discardCastPicturesWrittenBy(assets, comicsStore, item, comic);
      } catch {
        // The sweep could not answer, and it is not the reason the item failed.
      }
      throw e;
    }
    // A store that found a newer row writes nothing: the caller keeps both
    // versions, so this item's pictures stay claimed until it does.
    if (!saved) return null;
    releaseCastPictures(item);
    written.add(item.castId);
    return item;
  };

  /**
   * Name this laptop's version "copy 2", writing only over the row that was
   * read.
   *
   * The store checks the stamp INSIDE its write, and the item's pictures are
   * counted first: an edit that lands while they are being counted is not
   * written over — the write is refused, the newer row is read again, and the
   * renaming is tried once more with THAT row's stamp. A second refusal means
   * the row is still moving (a child typing, another tab): nothing more is
   * written here, and the newer row is kept exactly as it is.
   * @param {string} castId
   * @param {object | null} [fallback] the row the plan read, for a store
   *   without get()
   * @returns {Promise<object | null>} the row that was written, or null
   */
  const renameLocal = async (castId, fallback = null) => {
    let current = (typeof castStore.get === 'function' ? await castStore.get(castId) : null) || fallback;
    if (!current) return null;
    for (let tries = 0; tries < 2; tries += 1) {
      const row = copyTwoName(current);
      // The size is counted before the write is asked for, so the store's own
      // turn is the only thing between the read above and the row it writes.
      const saved = await castStore.put(row, { bytes: await itemBytes(row, assets), expectUpdatedAt: current.updatedAt });
      if (saved) return saved;
      const newer = typeof castStore.get === 'function' ? await castStore.get(castId) : null;
      if (!newer) return null;
      current = newer;
    }
    return null;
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
   *
   * The pair is remembered as `pending` before the renaming is asked for: a
   * rename the store refuses, and a run that ends before both copies are up,
   * leave the copy here with no Drive file of its own. Without that record the
   * next sync reads the other version as an item Drive has never seen and
   * makes a second "(from Drive)" copy of it. The record carries the Drive
   * file's version too, so a run that resumes the pair can tell whether another
   * device has written that file in between — and never overwrite that.
   * @param {object} theirs the item read from the Drive file (its claim is held)
   * @param {object} mine the item as this laptop holds it now
   * @param {string} fileId the Drive file that holds the other version
   * @param {object | null} [readAt] that file's meta for the version read: its
   *   version is part of the record
   */
  const keepBothRead = async (theirs, mine, fileId, readAt = null) => {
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
    // The version recorded is the one of the bytes this run READ: the caller
    // hands in the meta of the read it made, and readItemAt() brackets the
    // download with two meta reads so that meta IS the version of those bytes.
    // A meta asked for here could describe a write the bytes never saw — the
    // bytes of one version recorded as another — and a record too old lets a
    // later run think the file has moved when it has not (or, worse, the other
    // way round). Only a client with no meta to give falls back to asking now.
    pending[mine.castId] = {
      copyId: copy.castId,
      fileId,
      // When the pair was made here: the only time there is to compare a copy
      // row's stamp with if a later build has to finish a pair this one recorded
      // without one (see editedSince).
      startedAt: new Date(now).toISOString(),
      ...remoteStamp(readAt || await remoteMetaOf(fileId, null)),
    };
    last[copy.castId] = { updatedAt: String(copy.updatedAt || ''), fileId: '' };
    // On disk before the renaming is asked for: a tab closed from here on comes
    // back with the pair recorded, not with a copy Drive never made.
    remember();
    const renamed = await renameLocal(mine.castId, mine);
    if (!renamed) {
      // A newer edit is still landing: it stays exactly as it is (nothing is
      // written over), the copy from Drive is beside it, and the record kept
      // above lets the next sync finish naming it. The pair is not finished, so
      // it is not counted as kept, and the child is not told it was: that
      // sentence belongs to the run that clears the record.
      counts.received += 1;
      step(`Getting ${nameOf(mine)} from Drive`);
      return;
    }
    written.add(renamed.castId);
    const back = await sendItem(renamed, fileId);
    const made = await sendItem(copy, undefined);
    last[mine.castId] = { updatedAt: String(renamed.updatedAt || ''), fileId: back.id };
    last[copy.castId] = { updatedAt: String(copy.updatedAt || ''), fileId: made.id };
    delete pending[mine.castId];
    remember();
    counts.keptBoth += 1;
    counts.sent += 2;
    counts.received += 1;
    step(`Both copies of ${nameOf(mine)} are kept`);
  };

  /**
   * Finish a keep-both whose Drive file was written by another device after the
   * pair was recorded.
   *
   * The newest version there is NOT written over. It is read again and takes
   * the copy-from-Drive row's place (that row is this sync's own, so putting the
   * newest version in it throws nothing away), this laptop's version goes up as
   * a file of its own, and the Drive file keeps its bytes: only its
   * `appProperties` and name are changed, so it stands for the copy it now
   * holds. Drive's client offers no conditional write (`ifVersion`), so every
   * step that depends on the file not having moved is decided on a meta read
   * taken immediately before it; a file that moves again in that gap leaves the
   * pair recorded and nothing of the newest version tagged as something it is
   * not.
   * @param {object} action the plan's action for this item
   * @param {{ copyId: string, fileId: string }} record what the earlier run kept
   * @param {object} mine the item as this laptop holds it now
   * @param {object} copy the row holding the last version read from Drive
   * @param {object} meta the file's meta as Drive has it now
   * @returns {Promise<boolean>} whether the record was dealt with here
   */
  const keepNewestRemote = async (action, record, mine, copy, meta) => {
    // The read is bracketed by two meta reads, so the bytes handed back are the
    // version that is recorded and relabelled — never a newer one.
    const read = await readItemAt(record.fileId);
    const theirs = read.item;
    const readAt = read.meta || meta;
    // The newest version takes the copy's place. `expectUpdatedAt` keeps a copy
    // the child edits while this runs: that write is refused, and the edit is
    // kept as the child's own work instead (keepEditedCopy).
    const fresh = { ...keepBothCopy(theirs, 'from Drive', now), castId: record.copyId };
    let saved;
    try {
      saved = await castStore.put(fresh, { bytes: await itemBytes(fresh, assets), expectUpdatedAt: copy.updatedAt });
    } catch (e) {
      try {
        await discardCastPicturesWrittenBy(assets, comicsStore, theirs, comic);
      } catch {
        // The sweep could not answer, and it is not why the copy failed.
      }
      throw e;
    }
    if (!saved) {
      // The copy was edited here while this run was under way: the version just
      // read is kept beside the edit instead of over it.
      return keepEditedCopy(action, record, mine, copy, readAt, theirs);
    }
    releaseCastPictures(theirs);
    written.add(saved.castId);
    // The copy row was just written with a new time, and its stamp goes down
    // with it: a run that stops before the file is relabelled (the row here
    // still moving, the late version check throwing) must not leave this run's
    // own write looking like an edit the child made — the next sync would read
    // it as one, keep a second "(from Drive)" copy, and upload again.
    last[saved.castId] = { updatedAt: String(saved.updatedAt || ''), fileId: '' };
    remember();
    const renamed = await renameLocal(action.castId, mine);
    if (!renamed) {
      // The row here is still moving: both versions are here and the pair stays
      // recorded, so the next sync finishes it and says so.
      return true;
    }
    written.add(renamed.castId);
    // Mine goes up as a file of its own — never over the one that holds the
    // newest version — reusing the file an earlier try already made for it when
    // that file is still this laptop's own (ownFileFor).
    const mineFile = await sendItem(renamed, await ownFileFor(action.castId, record));
    last[action.castId] = { updatedAt: String(renamed.updatedAt || ''), fileId: mineFile.id };
    remember();
    const late = await remoteMetaOf(record.fileId, null);
    if (!late || late.trashed || !sameRevision(late, readAt)) {
      // Written again since it was read, or gone: it is left exactly as the
      // other device left it, and the pair stays recorded for the next sync.
      throw new Error('The Drive copy changed again while the pair was being finished.');
    }
    const tagged = await api.patchMeta(record.fileId, {
      appProperties: castFileProps(saved, deviceId),
      name: castFileName(saved),
    });
    last[saved.castId] = { updatedAt: String(saved.updatedAt || ''), fileId: tagged.id };
    delete pending[action.castId];
    remember();
    counts.keptBoth += 1;
    counts.sent += 1;
    counts.received += 1;
    step(`Both copies of ${nameOf(mine)} are kept`);
    return true;
  };

  /**
   * Keep the newest version from Drive beside a "(from Drive)" copy the child
   * edited while the pair was paused.
   *
   * The edit is the child's own work, so that row is left exactly as it is and
   * goes up as a file of its own — never written over by the version from Drive.
   * The newest version comes down in a copy with an id of its own (the recorded
   * id holds the edit), this laptop's version goes up as its own file, the file
   * read is relabelled to stand for the new copy, and the record is closed. A
   * write refused here used to leave the pair failing on every sync for ever;
   * now nothing is overwritten and nothing is lost.
   * @param {object} action the plan's action for this item
   * @param {{ copyId: string, fileId: string }} record what the earlier run kept
   * @param {object} mine the item as this laptop holds it now
   * @param {object} copy the copy-from-Drive row as the record was read
   * @param {object} meta the file's meta as this run read it
   * @param {object} [alreadyRead] the file's item, when the caller has read it
   * @returns {Promise<boolean>} whether the record was dealt with here
   */
  const keepEditedCopy = async (action, record, mine, copy, meta, alreadyRead) => {
    let theirs = alreadyRead;
    let readAt = meta;
    if (!theirs) {
      // Read under the identity the file is listed with, as every read here is:
      // the item inside can still carry the id of the item it was split from,
      // and a row saved under that id would stand in for another item. The read
      // is bound to its version, so what is relabelled below is the bytes read.
      const read = await readItemAt(record.fileId, record.copyId);
      theirs = read.item;
      readAt = read.meta || meta;
    }
    const kept = await saveRead(keepBothCopy(theirs, 'from Drive', now));
    if (!kept) throw new Error('The newest copy from Drive could not be saved.');
    // The row just saved is this run's own, and its stamp goes down with it. A
    // run that ends before the pair is finished (the upload of the edit failing,
    // a tab closed) would otherwise leave the row stamped nowhere, and the next
    // sync would read this run's own copy as an edit: another "(from Drive)"
    // copy of the same version, and another upload, on every sync after it.
    last[kept.castId] = { updatedAt: String(kept.updatedAt || ''), fileId: '' };
    remember();
    // A version came down and stayed, as its own row: it is counted like every
    // other received item, or the "…sent, …received" line is short by one.
    counts.received += 1;
    // The edit goes up as a file of its own, as the row is here now.
    const edit = (typeof castStore.get === 'function' ? await castStore.get(copy.castId) : null) || copy;
    const made = await sendItem(edit, await ownFileFor(copy.castId, record));
    last[copy.castId] = { updatedAt: String(edit.updatedAt || ''), fileId: made.id };
    written.add(copy.castId);
    counts.sent += 1;
    // The record names the new copy from here on, so a run that ends before the
    // pair is finished cannot put the newest version over the edit. Its start is
    // this run's: the copy it names was saved now, not when the pair was made.
    const record2 = { ...record, copyId: kept.castId, startedAt: new Date(now).toISOString() };
    pending[action.castId] = record2;
    remember();
    return finishPair(action, record2, mine, kept, readAt);
  };

  /**
   * Finish a paused pair from its record, without ever writing this laptop's
   * bytes into the file the other half came from.
   *
   * This laptop's version goes up as a file of its own. The Drive file keeps
   * its bytes either way: when it is still the version the pair was paused on,
   * only its `appProperties` and name are changed, so it stands for the copy it
   * holds (`relabel`); when it is gone from Drive, the copy goes up as a new
   * file of its own instead (`relabel` is null).
   *
   * Uploading first and relabelling second is what closes the gap between the
   * version check and the write: a file another device wrote in that gap is
   * never written over, only (at worst) relabelled, and the relabelling is
   * decided on a meta read taken immediately before it.
   * @param {object} action the plan's action for this item
   * @param {{ copyId: string, fileId: string }} record what the earlier run kept
   * @param {object} mine the item as this laptop holds it now
   * @param {object} copy the row holding the last version read from Drive
   * @param {object | null} relabel the file's meta when it may be relabelled,
   *   null when it is gone from Drive and the copy needs a file of its own
   * @returns {Promise<boolean>} whether the record was dealt with here
   */
  const finishPair = async (action, record, mine, copy, relabel) => {
    const renamed = await renameLocal(action.castId, mine);
    written.add(copy.castId);
    if (!renamed) {
      // The row is still moving, so the pair is not finished and is not claimed
      // as kept: the copy is here, the record stays, the next sync tries again.
      remember();
      return true;
    }
    written.add(renamed.castId);
    const mineFile = await sendItem(renamed, await ownFileFor(action.castId, record));
    last[action.castId] = { updatedAt: String(renamed.updatedAt || ''), fileId: mineFile.id };
    // On disk before the relabelling: a run that ends here leaves the record,
    // and the next sync finishes the pair rather than making another copy.
    remember();
    if (relabel) {
      const late = await remoteMetaOf(record.fileId, null);
      if (!late || late.trashed || !sameRevision(late, relabel)) {
        // Written (or trashed) again since it was read: it is left exactly as
        // the other device left it, and the pair stays recorded.
        throw new Error('The Drive copy changed again while the pair was being finished.');
      }
      const tagged = await api.patchMeta(record.fileId, {
        appProperties: castFileProps(copy, deviceId),
        name: castFileName(copy),
      });
      last[copy.castId] = { updatedAt: String(copy.updatedAt || ''), fileId: tagged.id };
    } else {
      const made = await sendItem(copy, await ownFileFor(copy.castId, record));
      last[copy.castId] = { updatedAt: String(copy.updatedAt || ''), fileId: made.id };
    }
    delete pending[action.castId];
    remember();
    counts.keptBoth += 1;
    counts.sent += relabel ? 1 : 2;
    step(`Both copies of ${nameOf(mine)} are kept`);
    return true;
  };

  /**
   * Finish a keep-both an earlier run left half done, from the record it kept.
   *
   * The copy from Drive is already in My cast and the file it came from is
   * known, so nothing is read from Drive again: the item here is named as copy
   * 2 (once, whatever the earlier run managed) and both copies go up. A record
   * whose rows have gone since is dropped, and the caller carries on with the
   * plan's own action.
   *
   * The file that was read is never written with this laptop's bytes: it is
   * only relabelled to stand for the copy it holds. A file another device has
   * written since the record was made — or a record too old to say — is handed
   * to keepNewestRemote(), and a file that has gone from Drive (trashed, say)
   * gets no write at all: both copies go up as files of their own.
   * @param {object} action the plan's action for this item
   * @param {{ copyId: string, fileId: string, remoteVersion?: number,
   *   remoteModifiedAt?: string }} record what the earlier run kept
   * @returns {Promise<boolean>} whether the record was dealt with here
   */
  const resumeKeepBoth = async (action, record) => {
    const canRead = typeof castStore.get === 'function';
    const mine = canRead ? await castStore.get(action.castId) : null;
    const copy = canRead && record.copyId ? await castStore.get(record.copyId) : null;
    if (!mine || !copy) {
      delete pending[action.castId];
      remember();
      return false;
    }
    const meta = await remoteMetaOf(record.fileId, action.remote || null);
    // Gone from Drive, or in its bin: never a write, and the pair is finished
    // with both copies as files of their own.
    if (!meta || meta.trashed) return finishPair(action, record, mine, copy, null);
    // The copy was edited here since the record was made: the edit is the
    // child's own work and is never written over.
    if (editedSince(record.copyId, copy, record)) return keepEditedCopy(action, record, mine, copy, meta);
    if (movedSince(record, meta)) return keepNewestRemote(action, record, mine, copy, meta);
    return finishPair(action, record, mine, copy, meta);
  };

  // The keep-boths this run can finish, and the copies their records name:
  // those copies go up with the pair, so the plan's own upload of one is not
  // sent as well. A record whose item the plan has no pair instruction for
  // (the item went to the bin, say) is left for a later sync.
  const resumable = new Set(plan
    .filter((action) => action.castId && pending[action.castId]
      && action.type !== 'upload' && action.type !== 'markRemoved' && action.type !== 'binLocal')
    .map((action) => action.castId));
  const queuedCopies = new Set([...resumable].map((castId) => pending[castId].copyId).filter(Boolean));

  for (const action of plan) {
    try {
      if (action.type === 'upload' && action.castId && queuedCopies.has(action.castId)) continue;
      if (action.castId && resumable.has(action.castId)) {
        // A keep-both an earlier run started and did not finish: it is
        // finished from its record, not read from Drive again (which would make
        // a second "(from Drive)" copy of the same version).
        if (await resumeKeepBoth(action, pending[action.castId])) continue;
      }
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
        //
        // The read is bound to its version (readItemAt), so a keep-both records
        // the version of the bytes that really arrived.
        const read = await readItemAt(action.fileId, action.castId);
        const theirs = read.item;
        const readAt = read.meta || action.remote;
        const here = typeof castStore.get === 'function' ? await castStore.get(action.castId) : null;
        const planned = String((action.item && action.item.updatedAt) || '');
        if (here && String(here.updatedAt || '') !== planned) {
          await keepBothRead(theirs, here, action.fileId, readAt);
        } else {
          // The re-read above is only a moment in time: another tab's save (or
          // the editor's) can land between it and the write. The store checks
          // the row's `updatedAt` again inside the write transaction, and a
          // refusal is read back here so the two versions are kept side by
          // side instead of the newer one being written over.
          let item = await saveRead(theirs, planned);
          if (!item) {
            const newer = typeof castStore.get === 'function' ? await castStore.get(action.castId) : null;
            if (newer) {
              await keepBothRead(theirs, newer, action.fileId, readAt);
            } else {
              // The row went while the file was read: the Drive copy is saved
              // as a new row, and only while no row is there. Another tab may
              // have made one since the read above (a create race), and a row
              // it made is not written over: that would lose its edit.
              item = await saveRead(theirs, '');
              if (!item) {
                const raced = typeof castStore.get === 'function' ? await castStore.get(action.castId) : null;
                if (!raced) throw new Error('The item could not be saved.');
                await keepBothRead(theirs, raced, action.fileId, readAt);
              } else {
                last[action.castId] = { updatedAt: String(item.updatedAt || ''), fileId: action.fileId };
                counts.received += 1;
                step(`Getting ${nameOf(item)}`);
              }
            }
            continue;
          }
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
        const read = await readItemAt(action.fileId, action.castId);
        const mine = (typeof castStore.get === 'function' ? await castStore.get(action.castId) : null) || action.item;
        await keepBothRead(read.item, mine, action.fileId, read.meta || action.remote);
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

  // A delete record that produced no action is settled: the item was never
  // uploaded (nothing on Drive to mark), or its file was already marked
  // removed. Keeping the record would make every later sync look at it again
  // for nothing, so it is forgotten here — but only when the listing above was
  // the whole of Drive: a file the answer could not name may be this item's,
  // and a record forgotten then would leave that file unmarked for ever.
  const touched = new Set(plan.map((action) => action.castId));
  if (listed) {
    for (const record of goneRows) {
      const castId = record && typeof record === 'object' ? String(record.castId || '') : String(record || '');
      if (!castId || touched.has(castId)) continue;
      if (typeof castStore.forgetGone !== 'function') continue;
      try {
        await castStore.forgetGone(castId);
      } catch {
        /* the record is only a reminder: a store that will not forget is fine */
      }
    }
  }

  // Remember only what still exists here or on Drive, so the record cannot grow
  // with the names of items long gone. Every item written during this run
  // counts, not only the ones the lists at the start knew about: a copy made
  // here would otherwise lose its record the moment it was made. A listing that
  // was cut short proves nothing about an item's absence, so it prunes nothing.
  const alive = new Set([...local.map((row) => row.castId), ...remote.map((file) => file.appProperties && file.appProperties.castId), ...written]);
  if (listed) {
    for (const castId of Object.keys(last)) if (!alive.has(castId)) delete last[castId];
    for (const castId of Object.keys(pending)) if (!alive.has(castId)) delete pending[castId];
    // A pair whose Drive file is not in the listing has nothing left to
    // finish — but only when that is really so. A listing that was cut short
    // (or one that simply left the file out) says nothing about the file, so
    // the record may only go when Drive itself answers that the file is gone (a
    // trashed file answers null), and when BOTH rows of the pair were handled by
    // this run: a pair whose copies never went up still has work to finish, and
    // dropping it would leave the copy here with no file of its own and the
    // record unable to close.
    const filesOnDrive = new Set(remote.map((file) => file.fileId));
    for (const castId of Object.keys(pending)) {
      const record = pending[castId];
      if (!record || !record.fileId || filesOnDrive.has(record.fileId)) continue;
      const mineFile = last[castId] && last[castId].fileId;
      const copyFile = last[record.copyId] && last[record.copyId].fileId;
      if (!mineFile || !copyFile) continue;
      let gone = false;
      try {
        gone = typeof api.getMeta === 'function' && (await api.getMeta(record.fileId)) === null;
      } catch {
        // The question could not be asked, so the answer is not known: keep it.
      }
      if (gone) delete pending[castId];
    }
  }

  // A question the grown-up never saw the end of does not count as asked, and a
  // run it cancelled does not spend the offer either: firstUploadDone stays as
  // it was, so the question comes back (see remember(), which writes it the
  // same way mid-run).
  remember();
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
