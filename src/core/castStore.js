/**
 * My cast: the characters, objects and backgrounds a child saves, kept in the
 * shared "comic-studio" database next to the pictures and the comics.
 *
 * A cast item is a small record — its name, its poses or its one picture, and
 * the hashes of the bytes it uses. The bytes themselves are stored once per
 * hash in the asset store (src/core/assets.js), so a picture that two items or
 * a comic share is on the device only once, and using an item in a comic copies
 * it (the copy carries the castId; see src/format/cast.js).
 *
 * A deleted item goes to the bin for BIN_DAYS days, exactly like a comic
 * (src/save/projects.js): the record stays where it is and gains a stamp, so
 * taking it back is only removing the stamp. The pictures of a binned item are
 * still in use, so nothing sweeps them until the bin really lets the item go.
 *
 * Every path that changes a row — a save, a bin, a restore, a delete, the bin's
 * own sweep — takes the browser-wide pictures lock (src/core/castGuard.js), so
 * no sweep in any tab can read My cast between the read and the write of one of
 * them. The checks that need the picture store only work when the store is
 * given one: callers must pass `{ assets }` to CastStore (and `{ store, comic }`
 * to readCastFile() in src/save/castFile.js) for the protections they are
 * described as having; wave 2 wires them up in the app.
 */
import { CAST_GONE_STORE, CAST_STORE, openDatabase, transactionError } from './assets.js';
import { claimHashes, CLAIM_GRACE_MS, withPicturesLock } from './castGuard.js';
import { MAX_POSES } from '../format/comic.js';
import { binAboutToGo, binCountFor, binDaysInLeft, binSeenMsOf } from '../save/projects.js';

export { CAST_STORE };

/**
 * The four kinds of thing My cast keeps. A sticker is one picture, like an
 * object or a background, with a place of its own in CAST_LIMITS.perKind.
 */
export const CAST_KINDS = ['character', 'object', 'background', 'sticker'];

/** What My cast may hold: items of each kind, poses of a character, and bytes. */
export const CAST_LIMITS = { perKind: 50, maxPoses: MAX_POSES, maxBytes: 50 * 1024 * 1024 };

/** What a child is told when there is no room left. */
export const CAST_FULL_MESSAGE = 'My cast is full. Put something in the bin to make room.';

/** What a child is told when a picture an item names is not on the device any more. */
export const CAST_PICTURE_GONE_MESSAGE = 'That picture is gone. Please pick it again.';

/**
 * The code on the error a restore throws when the row it read went before it
 * could write it back: nothing was written, and a restore that wrote nothing
 * must never report success.
 */
export const CAST_ROW_GONE = 'CAST_ROW_GONE';

/** Saving would pass a limit: the item was not saved at all. */
export class CastFullError extends Error {
  constructor() {
    super(CAST_FULL_MESSAGE);
    this.name = 'CastFullError';
  }
}

/**
 * A row names a picture the picture store does not have any more — another tab
 * swept it between this save reading My cast and writing it. The row is not
 * written: an item that points at bytes that are gone can never be shown.
 */
export class CastPictureGoneError extends Error {
  /**
   * @param {string} [hash] the picture that is missing
   * @param {unknown} [cause] what the picture store answered instead of yes or
   *   no, when it could not be asked at all: the reason is kept, never hidden
   */
  constructor(hash = '', cause = undefined) {
    super(CAST_PICTURE_GONE_MESSAGE);
    this.name = 'CastPictureGoneError';
    /** A code, so a caller can tell this apart without matching the words. */
    this.code = 'CAST_PICTURE_GONE';
    if (hash) this.hash = hash;
    if (cause !== undefined) this.cause = cause;
  }
}

/**
 * What a restore throws when the row it read has gone before it could write it
 * back: another tab purged the item, or the child deleted it, while this
 * restore was waiting.
 * @returns {Error & { code: string }}
 */
function rowGone() {
  const error = new Error('That item is gone, so it could not be taken back out of the bin.');
  error.name = 'CastRowGoneError';
  error.code = CAST_ROW_GONE;
  return error;
}

/**
 * The bytes a row counts towards the budget. A row written by an older version
 * (or a damaged one) has no size, and counting it as 0 keeps its pictures
 * usable instead of failing every save.
 * @param {any} row
 * @returns {number}
 */
function rowBytes(row) {
  const size = Number(row && row.bytes);
  return Number.isFinite(size) && size > 0 ? size : 0;
}

/**
 * The row a cast item may be written as: it must be one of the four kinds, and
 * a character must not have too many poses. The size of its pictures is added
 * by the writer, which knows the row it replaces.
 * @param {object} item
 * @returns {object}
 */
function castRow(item) {
  const kind = item && item.kind;
  if (!CAST_KINDS.includes(kind)) {
    throw new Error(`My cast keeps characters, objects, backgrounds and stickers, not "${kind}".`);
  }
  if (kind === 'character' && Array.isArray(item.poses) && item.poses.length > CAST_LIMITS.maxPoses) {
    throw new Error(`A character can have at most ${CAST_LIMITS.maxPoses} poses.`);
  }
  return { ...item };
}

/**
 * The size of an item's pictures, as it may be written. A save that does not
 * know the size (`null` or `undefined`) keeps the one already charged for the
 * item; anything else must be a whole count of bytes, because a size that is
 * not one is a bug in the caller and storing it as 0 would give the budget away.
 * @param {unknown} bytes
 * @returns {number}
 */
function checkedBytes(bytes) {
  if (typeof bytes !== 'number' || !Number.isSafeInteger(bytes) || bytes < 0) {
    throw new TypeError('The size of a cast item\'s pictures must be a whole number of bytes, zero or more.');
  }
  return bytes;
}

/**
 * Is there room for this row? Both limits are checked against the rows as they
 * are inside the same transaction that writes it, so two saves cannot both see
 * the last free place.
 *
 * An item that is already here is an update, not one more: it does not count
 * against its kind, and the bytes budget counts its new size instead of its old
 * one. A binned item does not hold a place of its kind either — that is what
 * "put something in the bin to make room" means — but its bytes are still on
 * the device, so they stay in the budget until the bin lets it go.
 * @param {any[]} rows every row in the store
 * @param {any | null} before the row this save replaces, if there is one
 * @param {any} row the row being written
 */
function checkRoom(rows, before, row) {
  // An item in the bin takes no place in its kind, so a row that is being
  // written WITH its stamp (a stale copy of a binned item, kept as binned) is
  // not one more: only its bytes count, below.
  if (!row.binnedAt) {
    const taken = rows.filter((other) => other.kind === row.kind && !other.binnedAt && (!before || other.castId !== before.castId));
    if (taken.length >= CAST_LIMITS.perKind) throw new CastFullError();
  }
  const total = rows.reduce((sum, other) => sum + rowBytes(other), 0) - (before ? rowBytes(before) : 0) + rowBytes(row);
  if (total > CAST_LIMITS.maxBytes) throw new CastFullError();
}

/** The hashes a row uses: its one picture, its poses, and the pictures in its assets. */
function hashesOf(row, used) {
  if (typeof row.hash === 'string') used.add(row.hash);
  for (const pose of Array.isArray(row.poses) ? row.poses : []) {
    if (pose && typeof pose.hash === 'string') used.add(pose.hash);
  }
  for (const hash of Object.keys(row.assets || {})) used.add(hash);
  return used;
}

/**
 * Say that an item is gone for good, in the transaction that takes its row
 * away. The record is only written when the database has the store for it (a
 * database made before version 4 has not), so an older database keeps working
 * exactly as it did.
 * @param {IDBTransaction} t
 * @param {string} castId
 * @param {string} at an ISO stamp
 */
function putGone(t, castId, at) {
  if (!t.db.objectStoreNames.contains(CAST_GONE_STORE)) return;
  t.objectStore(CAST_GONE_STORE).put({ castId, at });
}

export class CastStore {
  /**
   * @param {IDBDatabase} db
   * @param {{ assets?: { has?: (hash: string) => Promise<boolean> } | null }} [options]
   *   `assets` is the picture store, so a save can ask whether the pictures its
   *   row names are really there before it writes the row. Without it (the
   *   default) nothing is asked and a row is written exactly as it was before
   *   this check existed: a caller that has no picture store to give cannot be
   *   held to a question it cannot answer.
   */
  constructor(db, { assets = null } = {}) {
    this.db = db;
    this.assets = assets && typeof assets.has === 'function' ? assets : null;
  }

  /**
   * The object stores one change to My cast writes: its own row, and — in a
   * database made by version 4 or later — the record that an item is gone for
   * good. A database made before that store existed is written exactly as it
   * used to be, so an older page and this one can still share it.
   * @returns {string[]}
   */
  #stores() {
    return this.db.objectStoreNames.contains(CAST_GONE_STORE) ? [CAST_STORE, CAST_GONE_STORE] : [CAST_STORE];
  }

  /**
   * Open My cast in the shared app database.
   * @param {IDBFactory} [idb]
   * @param {{ assets?: { has?: (hash: string) => Promise<boolean> } | null }} [options] see CastStore
   * @returns {Promise<CastStore>}
   */
  static async open(idb, options) {
    return new CastStore(await openDatabase(idb), options);
  }

  /**
   * Is every picture this row names still in the store?
   *
   * Asked INSIDE the pictures lock and before the row is written: another tab
   * (whose claims this one cannot see) may have swept a picture this one is
   * about to point at, and a row that names bytes that are gone would be an
   * item the child can never see. A store opened without a picture store does
   * not ask — see the constructor.
   *
   * Every hash is asked at once, so a row of ten pictures costs one round of
   * questions rather than ten. A store that cannot answer is no better than one
   * that says no: the row is not written either way, and the reason it gave is
   * kept on the error's `cause`. The failure is marked with `storeFailed` so a
   * caller — and the complaint below — can tell a stumble (which may pass on
   * the next try) from a plain "not there" (which never will) without reading
   * a `cause` that a rejection with no reason never sets. When some pictures
   * are missing and the store also stumbled over another, the stumble is
   * reported ahead of the plain "not there".
   * @param {object} row
   * @throws {CastPictureGoneError} when one of the row's pictures is not there,
   *   or the store could not be asked about it (its `storeFailed` is true)
   */
  async requirePictures(row) {
    if (!this.assets) return;
    const answers = await Promise.allSettled([...hashesOf(row, new Set())].map(async (hash) => {
      let present;
      try {
        present = await this.assets.has(hash);
      } catch (cause) {
        const error = new CastPictureGoneError(hash, cause);
        // A rejection with no reason is still a failed question, never a
        // picture that is plainly gone.
        error.storeFailed = true;
        throw error;
      }
      if (!present) throw new CastPictureGoneError(hash);
    }));
    const failed = answers.filter((answer) => answer.status === 'rejected').map((answer) => answer.reason);
    if (!failed.length) return;
    throw failed.find((error) => error && error.storeFailed === true) || failed[0];
  }

  /**
   * Save an item. Saving an item that is already here (the same castId) is an
   * update: it keeps its place and takes its new size, so a rename or a new pose
   * is never "one more".
   *
   * The bin is the store's own business, not the item's: a saved copy of an
   * item that another window binned must not un-bin it, and a copy taken while
   * the item was in the bin must not put a restored one back there. Only bin(),
   * restore(), markRemoved() and the options below change those stamps.
   *
   * @param {object} item the cast item (src/format/cast.js)
   * @param {{ bytes?: number, takeOutOfBin?: boolean, clearRemoved?: boolean,
   *   onlyIfAbsent?: boolean, expectUpdatedAt?: string }} [options]
   *   `bytes` is the size of the item's pictures, counted towards the 50 MB
   *   budget; leaving it out keeps the size already charged for the item.
   *   `onlyIfAbsent` writes the row only when My cast does not have it yet: it
   *   is the rebuild's way of never writing over an item another window added
   *   while the rebuild was reading the comics.
   *   `expectUpdatedAt` writes the row only while the row that is here still
   *   has this `updatedAt`, checked INSIDE the write transaction: a save from
   *   another window that landed since this row was read (a Drive sync re-reads
   *   its row before writing, but the save may come after that re-read) is not
   *   written over. A refusal writes nothing and returns null, so the caller can
   *   keep both versions instead.
   * @returns {Promise<object | null>} the row that was written, or null when
   *   `onlyIfAbsent` found the item already here, or `expectUpdatedAt` found a
   *   newer row (nothing was written either way)
   * @throws {CastFullError} when the kind is full, or the bytes budget would be passed
   * @throws {CastPictureGoneError} when a picture the row names is not in the store
   * @throws {TypeError} when `bytes` is not a count of bytes
   * @throws {Error} when the kind is not one of CAST_KINDS, or a character has too many poses
   */
  async put(item, { bytes, takeOutOfBin = false, clearRemoved = false, onlyIfAbsent = false, expectUpdatedAt } = {}) {
    const row = castRow(item);
    // `null` means the same as leaving the size out: keep the charge it has.
    if (bytes !== undefined && bytes !== null) checkedBytes(bytes);
    // The pictures are taken before anything is read or written: a sweep that
    // answered "nothing wants these" a moment ago must not delete them while
    // this row, which refers to them, goes in.
    const release = claimHashes(hashesOf(row, new Set()));
    let saved = null;
    try {
      // The write holds the browser-wide pictures lock from before its
      // transaction until it completes, so another tab's sweep reads a store
      // that either has this row or does not — never a state in between. Asked
      // inside the lock, before the write: a picture another tab swept while
      // this save was waiting for the lock must not be named by the row it
      // writes.
      saved = await withPicturesLock(async () => {
        await this.requirePictures(row);
        return this.#write(row, { bytes, takeOutOfBin, clearRemoved, onlyIfAbsent, expectUpdatedAt });
      });
      return saved;
    } finally {
      // After a success a read of My cast sees the row, so the claim only has
      // to outlive a read that was already on its way (CLAIM_GRACE_MS).
      release({ graceMs: saved ? CLAIM_GRACE_MS : 0 });
    }
  }

  /**
   * Write one row, in one transaction that first reads the row it replaces.
   *
   * PRIVATE: only put() may call this, and only from inside the pictures lock
   * it takes — the pictures must have been asked about (requirePictures) in the
   * same locked turn, or a sweep in another tab could take a picture this row
   * is about to name. `#write` is a real private method: no caller outside this
   * class can reach it, not even through the instance.
   * @param {object} item a checked cast item
   * @param {{ bytes?: number, takeOutOfBin: boolean, clearRemoved: boolean, onlyIfAbsent: boolean }} options
   * @returns {Promise<object | null>} the row that was written, or null when
   *   `onlyIfAbsent` found the item already here
   */
  async #write(item, { bytes, takeOutOfBin, clearRemoved, onlyIfAbsent, expectUpdatedAt }) {
    let written = null;
    /** The store said no and nothing was written — and that is no error. */
    let absent = false;
    await new Promise((resolve, reject) => {
      const t = this.db.transaction(this.#stores(), 'readwrite');
      const store = t.objectStore(CAST_STORE);
      const rows = store.getAll();
      let refused = null;
      rows.onsuccess = () => {
        const before = rows.result.find((other) => other.castId === item.castId) || null;
        // A caller that read this row and is writing it back (a Drive sync)
        // says which version it read. The compare happens HERE, inside the
        // write transaction: a save from another window that landed between
        // the caller's re-read and this write would otherwise be overwritten.
        if (expectUpdatedAt !== undefined && expectUpdatedAt !== null
          && String((before && before.updatedAt) || '') !== String(expectUpdatedAt)) {
          absent = true;
          t.abort();
          return;
        }
        // A rebuild asks for the row only when it is not here yet. Another
        // window may have added it while the rebuild was reading the comics,
        // and a row written over it would take that child's item away, so the
        // whole write goes (the transaction is aborted: nothing is written).
        if (onlyIfAbsent && before) {
          absent = true;
          t.abort();
          return;
        }
        const row = { ...item, bytes: bytes === undefined || bytes === null ? rowBytes(before) : checkedBytes(bytes) };
        // A stale copy of the item carries stamps the store no longer has (or
        // not the ones it has): the row that is really here wins.
        const keep = (key, cleared) => {
          const value = cleared ? undefined : (before ? before[key] : item[key]);
          if (value === undefined || value === null) delete row[key];
          else row[key] = value;
        };
        keep('binnedAt', takeOutOfBin);
        // The time it has counted in the bin belongs to the bin: a stale copy
        // written from memory must not restart its 30 days, and a copy taken
        // out of the bin (an explicit open) starts them again from nothing. The
        // mark it was counted up to goes with the count, or the same stretch of
        // time would be counted twice.
        //
        // Neither stamp is ever taken from the item itself when this is a row
        // the store did not have: an item that arrives from a file, a backup or
        // another device never brings a count with it — its time in the bin
        // starts here, from nothing.
        keep('binSeenMs', takeOutOfBin || !before);
        keep('binCountedAt', takeOutOfBin || !before);
        keep('removedAt', clearRemoved);
        try {
          checkRoom(rows.result, before, row);
        } catch (e) {
          // Nothing may be written: the whole transaction goes, so the limit can
          // never be passed by a save that was refused.
          refused = e;
          t.abort();
          return;
        }
        store.put(row);
        // The item is here again, so nothing about it is gone any more: a
        // stale record would tell a Drive sync to delete the file for an item
        // this child has just saved.
        if (t.db.objectStoreNames.contains(CAST_GONE_STORE)) t.objectStore(CAST_GONE_STORE).delete(item.castId);
        written = row;
      };
      t.oncomplete = () => resolve();
      t.onerror = (event) => reject(transactionError(t, rows, event));
      t.onabort = (event) => (absent ? resolve() : reject(refused || transactionError(t, rows, event)));
    });
    return written;
  }

  /**
   * An item, binned or not.
   * @param {string} castId
   * @returns {Promise<object | null>}
   */
  async get(castId) {
    const row = await this.tx('readonly', (store) => store.get(castId));
    return row || null;
  }

  /**
   * The items My cast shows: everything that is not in the bin, newest first.
   * @param {{ kind?: string }} [options] one kind only, or every kind
   * @returns {Promise<object[]>}
   */
  async list({ kind = null } = {}) {
    const rows = await this.tx('readonly', (store) => store.getAll());
    return rows
      .filter((row) => !row.binnedAt && (!kind || row.kind === kind))
      .sort((a, b) => (String(a.updatedAt) < String(b.updatedAt) ? 1 : -1));
  }

  /**
   * Forget an item's record. Its pictures are NOT deleted here: the same bytes
   * may be used by a comic or by another item, so the caller sweeps the ones
   * nothing else uses (src/core/castGuard.js).
   *
   * The row goes under the pictures lock, like every other change to My cast: a
   * sweep in another tab cannot be reading My cast while its last reference to
   * a picture is removed, and this holds nothing the lock's owner would take.
   *
   * A delete for good is recorded as gone in the SAME transaction (see gone()),
   * so a Drive sync still hears about an item whose row has gone: reading the
   * ids and deleting them in two steps could lose the record of the delete, and
   * the next sync would bring the file back.
   * @param {string} castId
   */
  async delete(castId) {
    const at = new Date().toISOString();
    await withPicturesLock(() => new Promise((resolve, reject) => {
      const t = this.db.transaction(this.#stores(), 'readwrite');
      const store = t.objectStore(CAST_STORE);
      const req = store.get(castId);
      req.onsuccess = () => {
        // Nothing is here, so nothing is gone either: a record for an item
        // this device never had would ask a sync to delete a file it cannot
        // know about.
        if (!req.result) return;
        store.delete(castId);
        putGone(t, castId, at);
      };
      t.oncomplete = () => resolve();
      t.onerror = (event) => reject(transactionError(t, req, event));
      t.onabort = (event) => reject(transactionError(t, req, event));
    }));
  }

  /**
   * Put an item in the bin: it leaves My cast but stays in this browser, with
   * its record and its pictures, for BIN_DAYS days.
   *
   * The stamp goes on under the pictures lock, like every other change to a
   * row: a sweep in another tab cannot read My cast between this row's read and
   * its write.
   * @param {string} castId
   * @param {{ now?: number }} [options]
   * @returns {Promise<string | null>} the `binnedAt` stamp, or null when there
   *   is no such item
   */
  async bin(castId, { now = Date.now() } = {}) {
    return withPicturesLock(() => this.change(castId, (row) => {
      // Already binned: keeping the first stamp keeps its 30 days honest.
      if (!row.binnedAt || !Number.isFinite(Date.parse(row.binnedAt))) {
        row.binnedAt = new Date(now).toISOString();
        // It has just gone in, so it has counted no time in the bin yet, and its
        // time is counted from the moment it went in.
        delete row.binSeenMs;
        row.binCountedAt = row.binnedAt;
      }
      return row.binnedAt;
    }));
  }

  /**
   * Take an item back out of the bin, exactly as it went in. An item a Drive
   * sync marked removed is in the bin too, and taking it back makes it part of
   * My cast again, so the `removedAt` stamp goes with the `binnedAt` one.
   *
   * Taking it back takes a place in its kind again, so the room is checked in
   * the same transaction that clears the stamp: an item that cannot come back
   * stays in the bin, where the child can still see it and let it go.
   *
   * The row is read and written inside one turn of the pictures lock, so the
   * window in which another tab could take it away is only that of its own read
   * and write. A row that has gone by the time the write runs — purged by the
   * bin's own sweep, or deleted — is never reported as brought back: the
   * promise rejects with an error whose `code` is 'CAST_ROW_GONE'. An item that
   * is not there when it is read is nothing to do, and returns quietly.
   * @param {string} castId
   * @returns {Promise<void>}
   * @throws {CastFullError} when its kind is full, or the bytes budget would be passed
   * @throws {CastPictureGoneError} when a picture the item names is not in the store
   * @throws {Error} with code 'CAST_ROW_GONE' when the item went while it was
   *   being taken back: nothing was written
   */
  async restore(castId) {
    /** @type {((options?: { graceMs?: number }) => void) | null} */
    let release = null;
    let landed = false;
    try {
      // Taking an item back puts its pictures in use again, so this write holds
      // the browser-wide pictures lock from before its transaction until it
      // completes, exactly as put() does.
      await withPicturesLock(async () => {
        // The row is read first, inside the lock, so its pictures can be asked
        // about before anything is written: a readwrite transaction cannot wait
        // for the picture store without committing, so the read and the write
        // are two steps of one locked turn and nothing else in any tab can land
        // between them.
        const before = await this.get(castId);
        if (!before) return;
        // The pictures are held for as long as this write is in flight, the
        // same way put() holds them: a sweep that answered "nothing wants
        // this" a moment ago cannot take them while the stamp is cleared.
        release = claimHashes(hashesOf(before, new Set()));
        // A picture another tab swept while this restore waited for the lock
        // must not be brought back: the item would have nothing to show.
        await this.requirePictures(before);
        // The row was here a moment ago; if the write cannot find it, it went
        // in between, and saying it is back would be a lie the child acts on.
        landed = await this._unbin(castId);
        if (!landed) throw rowGone();
      });
    } finally {
      if (release) release({ graceMs: landed ? CLAIM_GRACE_MS : 0 });
    }
  }

  /**
   * Clear one row's bin stamps, in ONE readwrite transaction that reads the
   * rows again and checks the room against them, so nothing another window does
   * can land in between the check and the write.
   *
   * PRIVATE, and private for a reason: only a caller that is already HOLDING
   * the pictures lock may use it (restore() is the only one). Called from
   * outside a locked turn, a sweep in another tab could read My cast between
   * this row's read and its write — the very gap the lock exists to close. It
   * is deliberately not part of the store's public API.
   * @param {string} castId
   * @returns {Promise<boolean>} true when a row was written, false when there
   *   was no such row any more (purged or deleted while the lock was held)
   * @throws {CastFullError} when its kind is full, or the bytes budget would be passed
   */
  async _unbin(castId) {
    let refused = null;
    let wrote = false;
    await new Promise((resolve, reject) => {
      const t = this.db.transaction(CAST_STORE, 'readwrite');
      const store = t.objectStore(CAST_STORE);
      const rows = store.getAll();
      rows.onsuccess = () => {
        const before = rows.result.find((other) => other.castId === castId);
        if (!before) return;
        // A stamp this app cannot read is no reason to keep an item out of My
        // cast: taking it back only removes the stamps.
        const back = { ...before };
        delete back.binnedAt;
        delete back.removedAt;
        // Out of the bin, so the time it counted there goes too: put it in
        // again tomorrow and it has its whole 30 days, not what was left.
        delete back.binSeenMs;
        delete back.binCountedAt;
        try {
          checkRoom(rows.result, before, back);
        } catch (e) {
          refused = e;
          t.abort();
          return;
        }
        store.put(back);
        wrote = true;
      };
      t.oncomplete = () => resolve();
      t.onerror = (event) => reject(transactionError(t, rows, event));
      t.onabort = (event) => reject(refused || transactionError(t, rows, event));
    });
    return wrote;
  }

  /**
   * The items in the bin, most recently binned first, with the whole days each
   * one has left — from the time it has really counted in the bin (`binSeenMs`),
   * not from its stamp: a leapt clock must not make an item look older than the
   * checks it was there for. `clockWrong` is what this check made of the
   * laptop's clock and is carried on every entry; it no longer hides the days,
   * because a leapt clock can only ever miss time.
   * @param {{ clockWrong?: boolean }} [options]
   * @returns {Promise<{ castId: string, kind: string, name: string,
   *   binnedAt: string, binSeenMs: number, daysLeft: number, waiting: boolean,
   *   clockWrong: boolean }[]>}
   */
  async binList({ clockWrong = false } = {}) {
    const rows = await this.tx('readonly', (store) => store.getAll());
    return rows
      .filter((row) => Boolean(row.binnedAt))
      .map((row) => {
        const binSeenMs = binSeenMsOf(row);
        const daysLeft = binDaysInLeft(binSeenMs);
        return {
          ...row,
          binSeenMs,
          daysLeft,
          // Its days are up and it is still here: it can still be taken back.
          waiting: daysLeft === 0,
          // Its stamp says its time is up while its own count says it is not:
          // the clock cannot account for that row, the same rule My comics
          // keeps (projects.js binList).
          clockWrong: Boolean(clockWrong) && daysLeft > 0,
        };
      })
      .sort((a, b) => (a.binnedAt < b.binnedAt ? 1 : -1));
  }

  /**
   * Count this check against every item in the bin, and throw away the records
   * of the ones whose time in it is really up (see ComicStore.purgeBin, the same
   * rule): each row's own `binSeenMs` and the mark it was counted up to
   * (`binCountedAt`), never a stamp this device keeps in localStorage. A stamp
   * this app wrote is always ISO, and a damaged or future stamp is never a reason
   * to delete: deleting cannot be undone.
   *
   * The add is worked out ONCE from the rows this check read and that same answer
   * decides the delete; a row that changed between the read and the write was not
   * counted by this check, so it is counted again inside the transaction and
   * kept. A row is only written back when its count actually changed.
   *
   * The sweep runs under the pictures lock: a restore that is reading its row
   * right now finishes first, so an item is never purged in the moment it is
   * being taken back (the restore then finds no row and says so, rather than
   * reporting an item that is gone).
   * @param {number} [now]
   * @returns {Promise<string[]>} the castIds that were deleted (their pictures
   *   are swept by the caller, once it knows nothing else uses them)
   */
  async purgeBin(now = Date.now()) {
    return withPicturesLock(() => new Promise((resolve, reject) => {
      const t = this.db.transaction(this.#stores(), 'readwrite');
      const at = new Date(now).toISOString();
      const gone = [];
      const store = t.objectStore(CAST_STORE);
      const rows = store.getAll();
      rows.onsuccess = () => {
        for (const row of rows.result) {
          if (!row || !row.binnedAt) continue;
          const count = binCountFor(row, now);
          if (binAboutToGo(row, count.binSeenMs, now)) {
            store.delete(row.castId);
            putGone(t, row.castId, at);
            gone.push(row.castId);
          } else if (count.changed) {
            // Every binned item counts this check: the time went by for it too,
            // and taking it back clears the count along with the stamps.
            store.put({
              ...row,
              binSeenMs: count.binSeenMs,
              binCountedAt: new Date(count.binCountedAt).toISOString(),
              // Only when a clock that was ahead put the item's own stamp in
              // the future: it went in now, and counts from here.
              ...(count.binnedAt ? { binnedAt: count.binnedAt } : {}),
            });
          }
        }
      };
      t.oncomplete = () => resolve(gone);
      t.onerror = (event) => reject(transactionError(t, rows, event));
      t.onabort = (event) => reject(transactionError(t, rows, event));
    }));
  }

  /**
   * Empty the bin: throw away every binned item, whether or not its 30 days
   * are up. The child is asked first, and passes the rows they agreed to
   * (`confirmed`): each one is deleted only while it is still binned with the
   * SAME `binnedAt` stamp, checked again in ONE readwrite transaction under the
   * pictures lock.
   *
   * That single transaction is the whole point. Reading the rows here and
   * deleting them one call at a time left a window in another window's hands: a
   * child who put an item back in that window, or binned it again, was deleted
   * anyway by this one, and the "Put back" that had just said it worked was a
   * lie.
   *
   * @param {{ castId: string, binnedAt: string }[] | null} [confirmed] the rows
   *   the child said yes to, as they were counted; `null` means every binned item
   * @param {{ now?: number }} [options]
   * @returns {Promise<string[]>} the castIds that were deleted for good (their
   *   pictures are swept by the caller, once it knows nothing else uses them)
   */
  async emptyBin(confirmed = null, { now = Date.now() } = {}) {
    const wanted = confirmed
      ? new Map(confirmed.filter((entry) => entry && entry.castId).map((entry) => [entry.castId, entry.binnedAt]))
      : null;
    const doomed = (row) => Boolean(row.binnedAt) && (wanted ? wanted.get(row.castId) === row.binnedAt : true);
    const at = new Date(now).toISOString();
    return withPicturesLock(() => new Promise((resolve, reject) => {
      const t = this.db.transaction(this.#stores(), 'readwrite');
      const gone = [];
      const rows = t.objectStore(CAST_STORE).openCursor();
      rows.onsuccess = () => {
        const cursor = rows.result;
        if (!cursor) return;
        if (doomed(cursor.value)) {
          gone.push(cursor.value.castId);
          cursor.delete();
          putGone(t, cursor.value.castId, at);
        }
        cursor.continue();
      };
      t.oncomplete = () => resolve(gone);
      t.onerror = (event) => reject(transactionError(t, rows, event));
      t.onabort = (event) => reject(transactionError(t, rows, event));
    }));
  }

  /**
   * The items this device deleted for good, oldest first: one `{ castId, at }`
   * record per delete, written in the transaction that took the row away.
   *
   * A Google Drive sync reads these to send its own copy of the delete: without
   * them, emptying the bin (or the 30 days passing) would leave the file on
   * Drive, and the next sync would bring the item back. `forgetGone()` is the
   * caller saying the delete has been told.
   * @returns {Promise<{ castId: string, at: string }[]>}
   */
  async gone() {
    if (!this.db.objectStoreNames.contains(CAST_GONE_STORE)) return [];
    const rows = await this.tx('readonly', (store) => store.getAll(), CAST_GONE_STORE);
    return rows
      .map(({ castId, at }) => ({ castId, at }))
      .sort((a, b) => (String(a.at) < String(b.at) ? -1 : 1));
  }

  /**
   * Stop carrying the record of one item's delete: it has been told to Drive.
   * @param {string} castId
   * @returns {Promise<void>}
   */
  async forgetGone(castId) {
    if (!this.db.objectStoreNames.contains(CAST_GONE_STORE)) return;
    await this.tx('readwrite', (store) => store.delete(castId), CAST_GONE_STORE);
  }

  /**
   * How many bytes My cast takes on this device: every row, binned ones too,
   * because their pictures are still stored.
   * @returns {Promise<number>}
   */
  async usage() {
    const rows = await this.tx('readonly', (store) => store.getAll());
    return rows.reduce((total, row) => total + rowBytes(row), 0);
  }

  /**
   * Every picture hash any item uses, binned ones included. A picture in this
   * set must not be deleted, whatever a comic keeps: an item that is still in
   * My cast (or in its bin) would come back without pictures.
   * @returns {Promise<Set<string>>}
   */
  async usedHashes() {
    const rows = await this.tx('readonly', (store) => store.getAll());
    const used = new Set();
    for (const row of rows) hashesOf(row, used);
    return used;
  }

  /**
   * Note that an item was removed on another device (Google Drive sync): it
   * goes to the bin here too, so it can still be taken back on this one. The
   * stamps go on under the pictures lock, as every other change to a row does.
   * @param {string} castId
   * @param {{ at?: string }} [options]
   */
  async markRemoved(castId, { at = new Date().toISOString() } = {}) {
    await withPicturesLock(() => this.change(castId, (row) => {
      row.removedAt = at;
      if (!row.binnedAt || !Number.isFinite(Date.parse(row.binnedAt))) {
        row.binnedAt = new Date().toISOString();
        // It has just gone in: its time in the bin starts from nothing here, and
        // is counted from the moment it went in.
        delete row.binSeenMs;
        row.binCountedAt = row.binnedAt;
      }
    }));
  }

  /**
   * Read a row and, when it is here, write it back changed — in ONE readwrite
   * transaction, so nothing another window does can land in between.
   * @param {string} castId
   * @param {(row: any) => any} amend
   * @returns {Promise<any>} what `amend` returned, or null when there is no such item
   */
  change(castId, amend) {
    return new Promise((resolve, reject) => {
      const t = this.db.transaction(CAST_STORE, 'readwrite');
      const store = t.objectStore(CAST_STORE);
      const req = store.get(castId);
      let answer = null;
      req.onsuccess = () => {
        const row = req.result;
        if (!row) return;
        answer = amend(row);
        store.put(row);
      };
      t.oncomplete = () => resolve(answer);
      t.onerror = (event) => reject(transactionError(t, req, event));
      t.onabort = (event) => reject(transactionError(t, req, event));
    });
  }

  /**
   * @param {IDBTransactionMode} mode
   * @param {(store: IDBObjectStore) => IDBRequest} fn
   * @param {string} [storeName] the store to read or write: My cast's own, unless
   *   the caller names the record of the items that are gone
   */
  tx(mode, fn, storeName = CAST_STORE) {
    return new Promise((resolve, reject) => {
      const t = this.db.transaction(storeName, mode);
      const req = fn(t.objectStore(storeName));
      t.oncomplete = () => resolve(req.result);
      t.onerror = (event) => reject(transactionError(t, req, event));
      t.onabort = (event) => reject(transactionError(t, req, event));
    });
  }
}
