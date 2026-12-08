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
 */
import { CAST_STORE, openDatabase } from './assets.js';
import { MAX_POSES } from '../format/comic.js';
import { binDaysLeft, binExpired } from '../save/projects.js';

export { CAST_STORE };

/** The three kinds of thing My cast keeps. */
export const CAST_KINDS = ['character', 'object', 'background'];

/** What My cast may hold: items of each kind, poses of a character, and bytes. */
export const CAST_LIMITS = { perKind: 50, maxPoses: MAX_POSES, maxBytes: 50 * 1024 * 1024 };

/** What a child is told when there is no room left. */
export const CAST_FULL_MESSAGE = 'My cast is full. Put something in the bin to make room.';

/** Saving would pass a limit: the item was not saved at all. */
export class CastFullError extends Error {
  constructor() {
    super(CAST_FULL_MESSAGE);
    this.name = 'CastFullError';
  }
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
 * The row to write for an item, with the size of its pictures. An item that is
 * not one of the three kinds, or a character with too many poses, is refused
 * before anything is written.
 * @param {object} item
 * @param {number} bytes
 * @returns {object}
 */
function castRow(item, bytes) {
  const kind = item && item.kind;
  if (!CAST_KINDS.includes(kind)) {
    throw new Error(`My cast keeps characters, objects and backgrounds, not "${kind}".`);
  }
  if (kind === 'character' && Array.isArray(item.poses) && item.poses.length > CAST_LIMITS.maxPoses) {
    throw new Error(`A character can have at most ${CAST_LIMITS.maxPoses} poses.`);
  }
  const size = Number(bytes);
  return { ...item, bytes: Number.isFinite(size) && size > 0 ? size : 0 };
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
  const taken = rows.filter((other) => other.kind === row.kind && !other.binnedAt && (!before || other.castId !== before.castId));
  if (taken.length >= CAST_LIMITS.perKind) throw new CastFullError();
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

export class CastStore {
  /** @param {IDBDatabase} db */
  constructor(db) {
    this.db = db;
  }

  /**
   * Open My cast in the shared app database.
   * @param {IDBFactory} [idb]
   * @returns {Promise<CastStore>}
   */
  static async open(idb) {
    return new CastStore(await openDatabase(idb));
  }

  /**
   * Save an item. Saving an item that is already here (the same castId) is an
   * update: it keeps its place and takes its new size, so a rename or a new pose
   * is never "one more".
   *
   * @param {object} item the cast item (src/format/cast.js)
   * @param {{ bytes?: number }} [options] `bytes` is the size of the item's
   *   pictures, counted towards the 50 MB budget
   * @returns {Promise<object>} the row that was written
   * @throws {CastFullError} when the kind is full, or the bytes budget would be passed
   * @throws {Error} when the kind is not one of CAST_KINDS, or a character has too many poses
   */
  async put(item, { bytes = 0 } = {}) {
    const row = castRow(item, bytes);
    await new Promise((resolve, reject) => {
      const t = this.db.transaction(CAST_STORE, 'readwrite');
      const store = t.objectStore(CAST_STORE);
      const rows = store.getAll();
      let refused = null;
      rows.onsuccess = () => {
        const before = rows.result.find((other) => other.castId === row.castId) || null;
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
      };
      t.oncomplete = () => resolve(row);
      t.onerror = () => reject(t.error);
      t.onabort = () => reject(refused || t.error || new Error('Saving was interrupted.'));
    });
    return row;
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
   * @param {string} castId
   */
  async delete(castId) {
    await this.tx('readwrite', (store) => store.delete(castId));
  }

  /**
   * Put an item in the bin: it leaves My cast but stays in this browser, with
   * its record and its pictures, for BIN_DAYS days.
   * @param {string} castId
   * @param {{ now?: number }} [options]
   * @returns {Promise<string | null>} the `binnedAt` stamp, or null when there
   *   is no such item
   */
  async bin(castId, { now = Date.now() } = {}) {
    return this.change(castId, (row) => {
      // Already binned: keeping the first stamp keeps its 30 days honest.
      if (!row.binnedAt || !Number.isFinite(Date.parse(row.binnedAt))) {
        row.binnedAt = new Date(now).toISOString();
      }
      return row.binnedAt;
    });
  }

  /**
   * Take an item back out of the bin, exactly as it went in. An item a Drive
   * sync marked removed is in the bin too, and taking it back makes it part of
   * My cast again, so the `removedAt` stamp goes with the `binnedAt` one.
   * @param {string} castId
   */
  async restore(castId) {
    await this.change(castId, (row) => {
      delete row.binnedAt;
      delete row.removedAt;
    });
  }

  /**
   * The items in the bin, most recently binned first, with the whole days each
   * one has left.
   * @param {{ now?: number }} [options]
   * @returns {Promise<{ castId: string, kind: string, name: string,
   *   binnedAt: string, daysLeft: number, waiting: boolean }[]>}
   */
  async binList({ now = Date.now() } = {}) {
    const rows = await this.tx('readonly', (store) => store.getAll());
    return rows
      .filter((row) => Boolean(row.binnedAt))
      .map((row) => {
        const daysLeft = binDaysLeft(row.binnedAt, now);
        return { ...row, daysLeft, waiting: daysLeft === 0 };
      })
      .sort((a, b) => (a.binnedAt < b.binnedAt ? 1 : -1));
  }

  /**
   * Throw away the records of the items that have been in the bin for BIN_DAYS
   * days. A stamp this app wrote is always ISO, and a damaged or future stamp
   * is never a reason to delete: deleting cannot be undone.
   * @param {number} [now]
   * @returns {Promise<string[]>} the castIds that were deleted (their pictures
   *   are swept by the caller, once it knows nothing else uses them)
   */
  async purgeBin(now = Date.now()) {
    return new Promise((resolve, reject) => {
      const t = this.db.transaction(CAST_STORE, 'readwrite');
      const gone = [];
      const rows = t.objectStore(CAST_STORE).openCursor();
      rows.onsuccess = () => {
        const cursor = rows.result;
        if (!cursor) return;
        if (binExpired(cursor.value.binnedAt, now)) {
          cursor.delete();
          gone.push(cursor.value.castId);
        }
        cursor.continue();
      };
      t.oncomplete = () => resolve(gone);
      t.onerror = () => reject(t.error);
      t.onabort = () => reject(t.error || new Error('Cleaning up was interrupted.'));
    });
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
   * goes to the bin here too, so it can still be taken back on this one.
   * @param {string} castId
   * @param {{ at?: string }} [options]
   */
  async markRemoved(castId, { at = new Date().toISOString() } = {}) {
    await this.change(castId, (row) => {
      row.removedAt = at;
      if (!row.binnedAt || !Number.isFinite(Date.parse(row.binnedAt))) {
        row.binnedAt = new Date().toISOString();
      }
    });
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
      t.onerror = () => reject(t.error);
      t.onabort = () => reject(t.error || new Error('Saving was interrupted.'));
    });
  }

  /**
   * @param {IDBTransactionMode} mode
   * @param {(store: IDBObjectStore) => IDBRequest} fn
   */
  tx(mode, fn) {
    return new Promise((resolve, reject) => {
      const t = this.db.transaction(CAST_STORE, mode);
      const req = fn(t.objectStore(CAST_STORE));
      t.oncomplete = () => resolve(req.result);
      t.onerror = () => reject(t.error);
      t.onabort = () => reject(t.error || new Error('Saving was interrupted.'));
    });
  }
}
