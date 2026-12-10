/**
 * Auto-save comics to IndexedDB (plan B3 and B5).
 * The comic JSON is stored as a string; its images are in the asset store.
 */
import { COMICS_STORE, transactionError } from '../core/assets.js';
import { newId } from '../format/comic.js';
import { chargeGrowth, guardGrowth, patchDelta, utf8Length } from '../core/sizeBudget.js';
import { clearHistory } from '../packages/aipicture/history.js';

/**
 * The browser's localStorage, where the AI request history lives, or null when
 * there is none (a node test, or a browser that blocks storage).
 * @returns {import('../packages/aipicture/history.js').HistoryStorage | null}
 */
function defaultRequestStorage() {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    // Touching localStorage throws when the browser blocks it.
    return null;
  }
}

/**
 * Forget a deleted comic's AI request history. The comic is already gone by the
 * time this runs, so a blocked or full storage must not make the delete look
 * failed: the history part is best effort.
 * @param {import('../packages/aipicture/history.js').HistoryStorage | null} requests
 * @param {string} id
 */
function forgetRequests(requests, id) {
  try {
    clearHistory(requests, id);
  } catch {
    // Nothing to forget.
  }
}

/**
 * The last `savedAt` this tab wrote, in milliseconds since 1970. Two saves can
 * land in the same millisecond (a fast disk, a coarse clock), and "newest
 * first" is what the recovery dialog and My comics are built on: the comic the
 * child just changed must never tie with the copy the change kept (review fix
 * 3). Every save is stamped strictly later than the one before it.
 */
let lastSavedAt = 0;

/**
 * A `savedAt` stamp that is always later than the last one written.
 * @returns {string}
 */
function nextSavedAt() {
  const now = Date.now();
  lastSavedAt = now > lastSavedAt ? now : lastSavedAt + 1;
  return new Date(lastSavedAt).toISOString();
}

export class ComicStore {
  /**
   * @param {IDBDatabase} db
   * @param {{ requests?: import('../packages/aipicture/history.js').HistoryStorage | null }} [options]
   *   `requests` is where the AI request history lives (localStorage in the
   *   browser). It is forgotten with the comic, so a deleted comic leaves no
   *   list behind.
   */
  constructor(db, { requests = defaultRequestStorage() } = {}) {
    this.db = db;
    this.requests = requests;
  }

  /**
   * Save the comic. An ordinary save never takes a comic out of the bin: only
   * `restore`, or an explicit open, does that. Another tab's auto-save, or a
   * drive write-back, must not silently put a binned comic in My comics again
   * (review fix 3), so the stamp is read and carried forward in the SAME
   * transaction that writes the row — not from a read that a bin could have
   * happened after.
   *
   * `takeOutOfBin` is for the one other case: the child has just opened this
   * comic on purpose, from a `.comic` file or from Google Drive (finding 1).
   * Leaving the stamp on then is how a comic came to be open AND in the bin, so
   * its new edits were still queued for deletion and "Empty the bin" (or the 30
   * days running out) took the comic out from under the child. An explicit open
   * clears the stamp on the way in, exactly as taking it back does.
   *
   * @param {object} comic
   * @param {{ takeOutOfBin?: boolean }} [options] true only for an explicit
   *   open: the comic is no longer in the bin once this save has committed
   */
  async save(comic, { takeOutOfBin = false } = {}) {
    const row = {
      id: comic.id,
      title: comic.title,
      updatedAt: comic.updatedAt,
      savedAt: nextSavedAt(),
      json: JSON.stringify(comic),
    };
    await writeInOneTransaction(this.db, (store, done) => {
      const get = store.get(row.id);
      get.onsuccess = () => {
        const before = get.result;
        if (before && before.binnedAt && !takeOutOfBin) row.binnedAt = before.binnedAt;
        store.put(row);
        done(row.savedAt);
      };
    });
    return row.savedAt;
  }

  /** @param {string} id @returns {Promise<object | null>} */
  async load(id) {
    const row = await this.tx('readonly', (store) => store.get(id));
    return row ? JSON.parse(row.json) : null;
  }

  /** @returns {Promise<{ id: string, title: string, updatedAt: string, savedAt: string }[]>} newest first */
  async list() {
    const rows = await this.tx('readonly', (store) => store.getAll());
    return rows
      // A binned comic is out of My comics but still in the browser: it is
      // listed by binList instead, and nothing is deleted until it expires.
      .filter((row) => !row.binnedAt)
      .map(({ id, title, updatedAt, savedAt }) => ({ id, title, updatedAt, savedAt }))
      .sort((a, b) => (a.savedAt < b.savedAt ? 1 : -1));
  }

  /**
   * @param {string} id
   * @returns {Promise<{ id: string, updatedAt: string, binnedAt: string | null } | null>}
   *   `binnedAt` is set for a comic that is in the bin, so a caller can say
   *   where the comic is instead of calling it "here"
   */
  async info(id) {
    const row = await this.tx('readonly', (store) => store.get(id));
    return row ? { id: row.id, updatedAt: row.updatedAt, binnedAt: row.binnedAt || null } : null;
  }

  /**
   * Delete a comic from My comics. Its AI request history goes with it: the
   * comic is gone, so the last 20 requests of it are forgotten too.
   * @param {string} id
   */
  async delete(id) {
    await this.tx('readwrite', (store) => store.delete(id));
    forgetRequests(this.requests, id);
  }

  /**
   * Put a saved comic in the bin: it leaves My comics but stays in this
   * browser, with all of its bytes, for BIN_DAYS days.
   *
   * The comic that is open right now is never binned (pass its id as
   * `openId`): its auto-save would write it straight back and the child would
   * see it reappear. The check is here as well as in the button, so no other
   * caller can do it either.
   *
   * @param {string} id
   * @param {{ openId?: string | null, now?: number }} [options]
   * @returns {Promise<string | null>} the `binnedAt` stamp, or null when there
   *   was nothing to bin (the comic is open now, or it is not in this browser)
   */
  async bin(id, { openId = null, now = Date.now() } = {}) {
    if (openId && id === openId) return null;
    return readModifyWrite(this.db, id, (row) => {
      // Already binned: keeping the first stamp keeps its 30 days honest.
      if (!row.binnedAt || !Number.isFinite(Date.parse(row.binnedAt))) {
        row.binnedAt = new Date(now).toISOString();
      }
      return row.binnedAt;
    });
  }

  /**
   * Take a comic back out of the bin, exactly as it went in: the row (its id,
   * title, pages, `updatedAt` and `savedAt`) is the one that was there all
   * along, so it is simply listed again, and the Drive record keyed by its id
   * still names the same file.
   * @param {string} id
   * @returns {Promise<{ id: string, title: string, updatedAt: string, savedAt: string } | null>}
   *   the comic that came back, or null when it is no longer here
   */
  async restore(id) {
    return readModifyWrite(this.db, id, (row) => {
      if (!row.binnedAt) return null;
      delete row.binnedAt;
      return { id: row.id, title: row.title, updatedAt: row.updatedAt, savedAt: row.savedAt };
    });
  }

  /**
   * The comics in the bin, most recently binned first, with the whole days
   * each one has left. A comic whose 30 days are up is still in the bin while
   * `purgeBin` has not deleted it — which is what happens when the clock
   * looked wrong and the guard kept everything (finding 2). It is listed
   * (`waiting: true`) rather than hidden: a comic that is stored but shown
   * nowhere can be neither seen nor taken back, and the child is told their
   * work is gone while the bytes are still there.
   * @param {{ now?: number }} [options]
   * @returns {Promise<BinEntry[]>}
   */
  async binList({ now = Date.now() } = {}) {
    const rows = await this.tx('readonly', (store) => store.getAll());
    return rows
      .filter((row) => Boolean(row.binnedAt))
      .map(({ id, title, updatedAt, savedAt, binnedAt }) => {
        const daysLeft = binDaysLeft(binnedAt, now);
        return { id, title, updatedAt, savedAt, binnedAt, daysLeft, waiting: daysLeft === 0 };
      })
      .sort((a, b) => (a.binnedAt < b.binnedAt ? 1 : -1));
  }

  /**
   * Throw away the comics that have been in the bin for BIN_DAYS days. Called
   * every time My comics opens, so a comic leaves for good even if the bin is
   * never opened. A comic that is still within its 30 days is never touched.
   *
   * Every row is read and deleted inside ONE readwrite transaction that checks
   * its stamp again before deleting it (review fix 1). Reading the ids first
   * and deleting them one call at a time lost that race: a comic taken back in
   * another window between the read and the delete was deleted anyway, so the
   * restore had said it worked and the comic was gone.
   *
   * A comic is only thrown away when the clock can be trusted (review fix 5):
   * if the clock has jumped more than BIN_CLOCK_SLACK_MS past the last time My
   * comics was opened, nothing goes, and the next open — with a fresh stamp —
   * does the work.
   *
   * Two comics are never thrown away at all (finding 1): the one this window
   * has open (`openId`) — deleting it would take the comic out from under the
   * child and take every edit with it — and any comic another window says it
   * has open, asked over the app's own channel before anything is deleted
   * (`isOpenElsewhere`). The asking is asynchronous, so it happens first; the
   * one delete transaction then checks each row's stamp again, so a comic taken
   * back in another window is still safe.
   *
   * @param {number} [now]
   * @param {{ lastOpenedAt?: number | null, openId?: string | null,
   *   isOpenElsewhere?: ((id: string) => boolean | Promise<boolean>) | null }} [options]
   *   `lastOpenedAt` is when My comics was last opened, in milliseconds since
   *   1970 (`null` for no history: the first time on this laptop, or a browser
   *   that keeps no storage); `openId` is the comic this window has open;
   *   `isOpenElsewhere` asks the other windows about one comic
   * @returns {Promise<string[]>} the ids that were deleted
   */
  async purgeBin(now = Date.now(), { lastOpenedAt = null, openId = null, isOpenElsewhere = null } = {}) {
    if (binClockJumped(lastOpenedAt, now)) return [];
    const keep = await comicsAnotherWindowHas(this, (row) => binExpired(row.binnedAt, now), { openId, isOpenElsewhere });
    const gone = await writeInOneTransaction(this.db, (store, done) => {
      const ids = [];
      const rows = store.openCursor();
      rows.onsuccess = () => {
        const cursor = rows.result;
        if (!cursor) return done(ids);
        const row = cursor.value;
        if (binExpired(row.binnedAt, now) && !keep.has(row.id)) {
          cursor.delete();
          ids.push(row.id);
        }
        cursor.continue();
      };
    });
    for (const id of gone) forgetRequests(this.requests, id);
    return gone;
  }

  /**
   * Empty the bin: throw away every comic in it, whether or not its 30 days
   * are up. The child is asked first (My comics asks with the number, then
   * passes the rows it counted); this is the part that cannot be undone.
   *
   * Only a row that still matches what the child agreed to goes: the same id
   * with the same `binnedAt` stamp, checked and deleted in ONE readwrite
   * transaction (review fixes 1 and 2). A comic taken back in another window
   * while the question was on screen is not in the bin any more, so it stays.
   *
   * A comic that is open — here (`openId`) or in another window, asked first
   * (`isOpenElsewhere`) — is kept, for the same reason `purgeBin` keeps it
   * (finding 1): the child is working on it, and its edits would go with it.
   *
   * @param {{ id: string, binnedAt: string }[] | null} [confirmed] the rows the
   *   child said yes to, as they were counted; `null` means every binned comic
   * @param {{ openId?: string | null, isOpenElsewhere?: ((id: string) => boolean | Promise<boolean>) | null }} [options]
   * @returns {Promise<string[]>} the ids that were deleted
   */
  async emptyBin(confirmed = null, { openId = null, isOpenElsewhere = null } = {}) {
    const wanted = confirmed
      ? new Map(confirmed.filter((entry) => entry && entry.id).map((entry) => [entry.id, entry.binnedAt]))
      : null;
    const doomed = (row) => Boolean(row.binnedAt) && (wanted ? wanted.get(row.id) === row.binnedAt : true);
    const keep = await comicsAnotherWindowHas(this, doomed, { openId, isOpenElsewhere });
    const gone = await writeInOneTransaction(this.db, (store, done) => {
      const ids = [];
      const rows = store.openCursor();
      rows.onsuccess = () => {
        const cursor = rows.result;
        if (!cursor) return done(ids);
        const row = cursor.value;
        if (doomed(row) && !keep.has(row.id)) {
          cursor.delete();
          ids.push(row.id);
        }
        cursor.continue();
      };
    });
    for (const id of gone) forgetRequests(this.requests, id);
    return gone;
  }

  /**
   * What the bin is holding, so the storage it takes can be counted: the
   * number of comics and the compact bytes of their one saved copy each.
   * Binning never copies a comic, so these bytes are the same bytes My comics
   * was already counting.
   * @returns {Promise<{ count: number, bytes: number }>}
   */
  async binUsage() {
    const rows = await this.tx('readonly', (store) => store.getAll());
    const binned = rows.filter((row) => Boolean(row.binnedAt));
    return {
      count: binned.length,
      bytes: binned.reduce((total, row) => total + utf8Length(String(row.json)), 0),
    };
  }

  /**
   * @param {IDBTransactionMode} mode
   * @param {(store: IDBObjectStore) => IDBRequest} fn
   */
  tx(mode, fn) {
    return new Promise((resolve, reject) => {
      const t = this.db.transaction(COMICS_STORE, mode);
      const req = fn(t.objectStore(COMICS_STORE));
      t.oncomplete = () => resolve(req.result);
      t.onerror = (event) => reject(transactionError(t, req, event));
      t.onabort = (event) => reject(transactionError(t, req, event));
    });
  }
}

/**
 * Save the editor's comic a short time after each change.
 * @param {import('../core/editor.js').Editor} editor
 * @param {ComicStore} store
 * @param {{ delayMs?: number, onSaved?: (at: string) => void, onError?: (e: Error) => void }} [options]
 * @returns {{ flush: () => Promise<void> }}
 */
export function autoSave(editor, store, { delayMs = 1000, onSaved = () => {}, onError = () => {} } = {}) {
  let timer = 0;
  /** The comic that has unsaved changes, kept even after another is opened. */
  let dirty = null;
  let saving = Promise.resolve();
  const run = () => {
    clearTimeout(timer);
    if (!dirty) return saving;
    const comic = dirty;
    dirty = null;
    saving = saving
      .then(() => store.save(comic))
      .then(onSaved)
      .catch((e) => onError(e));
    return saving;
  };
  const schedule = () => {
    dirty = editor.comic;
    clearTimeout(timer);
    timer = setTimeout(run, delayMs);
  };
  // Clearing the undo history is not an edit (and happens while a new comic loads).
  editor.on('change', (change) => { if (!change || change.type !== 'clear') schedule(); });
  editor.on('comic', () => {
    // A different comic was opened: save the last edits of the old one now.
    if (dirty && dirty !== editor.comic) run();
    schedule();
  });
  return { flush: run };
}

/** The longest comic name, in characters (the same rule the name box applies). */
export const MAX_TITLE_CHARS = 80;

/* ------------------------------------------------------------------ *
 * The bin (design review 8: a comic can be thrown away, but a ten-year-
 * old must be able to get it back).
 *
 * A binned comic is NOT copied: its one saved row keeps all of its bytes
 * and gains a single `binnedAt` stamp, so the bin can never double what a
 * comic takes in storage. My comics lists only the rows without the stamp,
 * and taking a comic back removes the stamp again — same id, same title,
 * same pages, same `updatedAt`, so the Google Drive record (which is keyed
 * by the comic id) still points at the same file.
 * ------------------------------------------------------------------ */

/** How long a comic stays in the bin: after this it is deleted for good. */
export const BIN_DAYS = 30;

const DAY_MS = 24 * 60 * 60 * 1000;
/** How long a comic stays in the bin, in milliseconds. */
export const BIN_MS = BIN_DAYS * DAY_MS;

/**
 * How far past the last time My comics was opened the clock may move BACK before
 * the bin stops deleting anything (review fix 5), and how far forward it may
 * move before the bin waits a period (`binCheckStep`). A laptop clock put back — a flat battery, a
 * wrong time zone — leaves every stamp in the future, where nothing expires, so
 * one check is refused and the rest sorts itself out. Two days is more than a
 * weekend without opening the app.
 */
export const BIN_CLOCK_SLACK_MS = 2 * DAY_MS;

/**
 * What one check of the bin may do, and what to keep for the next check: the
 * one rule both bins are emptied by (My comics, src/save/ui.js, and My cast,
 * src/packages/mychars/castBin.js), so the two bins on one laptop can never
 * disagree about the clock.
 *
 * A move forward of more than BIN_CLOCK_SLACK_MS is treated as a clock that
 * may have leapt (the protected e2e/comics.spec.js clock-guard test pins this:
 * ten days since the last open refuses to delete): no comic binned before it can
 * be told from one binned 30 days ago on a leapt clock, so nothing is purged
 * until a hold of BIN_MS has run out. This is the safe direction; a child who
 * opens only every few days can see the bin wait longer (a per-item count of
 * time in the bin is the planned follow-up, owner's OK 2026-12-10).
 *
 * A jump BACK never makes anything look 30 days old (a stamp in the future is
 * never expired), but it must never shorten a hold either: a hold that is
 * cleared by a clock put back would let the very next check delete a comic
 * binned yesterday on the leapt clock. So a backward move blocks this check and
 * keeps the hold, rebasing it to at least `now + BIN_MS`; with no hold to keep
 * it starts none, so a clock put back does not freeze the bin for a month. A
 * hold that has already run out is not renewed by an ordinary gap: `now >= hold`
 * is what lets the bin work again.
 * @param {number | null} lastOpenedAt the baseline before this check
 * @param {number} now
 * @param {number} [holdUntil] the hold the last check left, in milliseconds
 * @returns {{ mayPurge: boolean, jumped: boolean, at: number, hold: number }}
 */
export function binCheckStep(lastOpenedAt, now, holdUntil = 0) {
  const known = typeof lastOpenedAt === 'number' && Number.isFinite(lastOpenedAt);
  const moved = known ? now - lastOpenedAt : 0;
  const forward = moved > BIN_CLOCK_SLACK_MS;
  const backward = moved < -BIN_CLOCK_SLACK_MS;
  // A hold still to run, never more than one period ahead: a clock set years
  // ahead and then put right must not leave a hold years away (no real hold is
  // ever more than BIN_MS ahead, so the time really left to wait never shrinks).
  // A hold that has run out is no hold at all.
  const valid = typeof holdUntil === 'number' && Number.isFinite(holdUntil) && holdUntil > now;
  const kept = valid ? Math.min(holdUntil, now + BIN_MS) : 0;
  const rebased = Math.max(kept, now + BIN_MS);
  const hold = forward ? rebased : backward && kept ? rebased : kept;
  return { mayPurge: !forward && !backward && now >= hold, jumped: forward || backward, at: now, hold };
}

/**
 * Has the clock moved further than a laptop plausibly can since My comics was
 * last opened? With no history (the first open, or storage blocked) nothing is
 * assumed, so the bin behaves as it always did.
 *
 * The same rule as `binCheckStep`, so a purge the store is asked for by hand
 * refuses exactly what the check refused: a leap forward, and a clock put back.
 * @param {number | null | undefined} lastOpenedAt milliseconds since 1970
 * @param {number} now milliseconds since 1970
 * @returns {boolean}
 */
export function binClockJumped(lastOpenedAt, now) {
  if (typeof lastOpenedAt !== 'number' || !Number.isFinite(lastOpenedAt)) return false;
  return binCheckStep(lastOpenedAt, now).jumped;
}

/**
 * When a binned comic is deleted for good, in milliseconds since 1970.
 * A stamp this app wrote is always ISO, so anything else means the row was
 * damaged: the comic is then treated as having just gone in the bin rather
 * than being thrown away on a guess (deleting cannot be undone).
 * @param {unknown} binnedAt
 * @returns {number}
 */
export function binExpiresAt(binnedAt) {
  const at = typeof binnedAt === 'string' ? Date.parse(binnedAt) : NaN;
  return (Number.isFinite(at) ? at : Date.now()) + BIN_MS;
}

/**
 * The whole days a binned comic still has in the bin: 30 for one that has
 * just gone in, 1 for one with hours to go, and 0 once it may be thrown
 * away. Never below 0 and never above BIN_DAYS.
 * @param {unknown} binnedAt
 * @param {number} [now]
 * @returns {number}
 */
export function binDaysLeft(binnedAt, now = Date.now()) {
  const left = binExpiresAt(binnedAt) - now;
  if (left <= 0) return 0;
  return Math.min(BIN_DAYS, Math.ceil(left / DAY_MS));
}

/**
 * May this binned comic be deleted for good? Only when its stamp is a real
 * moment that is already behind us and its 30 days are up. A stamp in the
 * future is a clock fault, and a damaged stamp is not a reason to throw a
 * comic away on a guess — deleting cannot be undone (review fix 5).
 * @param {unknown} binnedAt
 * @param {number} [now]
 * @returns {boolean}
 */
export function binExpired(binnedAt, now = Date.now()) {
  const at = typeof binnedAt === 'string' ? Date.parse(binnedAt) : NaN;
  if (!Number.isFinite(at) || at > now) return false;
  return binDaysLeft(binnedAt, now) === 0;
}

/**
 * @typedef {{ id: string, title: string, updatedAt: string, savedAt: string,
 *   binnedAt: string, daysLeft: number, waiting: boolean }} BinEntry
 *   `waiting` is true for a comic whose 30 days are up but which is still
 *   stored, because the bin could not delete it (a clock that looked wrong)
 */

/**
 * Which of the comics a delete would take away must be left alone because a
 * window has them open: the one this window has open (`openId`), and every one
 * another window answers yes about (finding 1). Deleting a comic that is open
 * takes it, and every new edit, out from under the child.
 *
 * The asking is asynchronous (a BroadcastChannel answer, or a silent window
 * that has to time out), so it happens before the one delete transaction. That
 * transaction still checks each row again, so a comic taken back in the
 * meantime is not deleted on the strength of this list alone.
 *
 * @param {ComicStore | { tx: ComicStore['tx'] }} store
 * @param {(row: any) => boolean} doomed which rows this call would delete
 * @param {{ openId?: string | null, isOpenElsewhere?: ((id: string) => boolean | Promise<boolean>) | null }} [options]
 * @returns {Promise<Set<string>>}
 */
async function comicsAnotherWindowHas(store, doomed, { openId = null, isOpenElsewhere = null } = {}) {
  const keep = new Set();
  if (openId) keep.add(openId);
  if (typeof isOpenElsewhere !== 'function') return keep;
  const rows = await store.tx('readonly', (s) => s.getAll());
  const asking = rows
    .filter((row) => !keep.has(row.id) && doomed(row))
    .map((row) => row.id);
  const answers = await Promise.all(asking.map((id) => {
    // A window that cannot answer is not a reason to keep a comic for ever.
    return Promise.resolve()
      .then(() => isOpenElsewhere(id))
      .then((answer) => Boolean(answer), () => false);
  }));
  asking.forEach((id, i) => { if (answers[i]) keep.add(id); });
  return keep;
}

/** One transaction whose work reads a row and, if there is one, writes it back. */
async function readModifyWrite(db, id, change) {
  const t = db.transaction(COMICS_STORE, 'readwrite');
  const store = t.objectStore(COMICS_STORE);
  const get = store.get(id);
  let answer = null;
  get.onsuccess = () => {
    const row = get.result;
    if (!row) return;
    answer = change(row);
    store.put(row);
  };
  await new Promise((resolve, reject) => {
    t.oncomplete = () => resolve(undefined);
    t.onerror = (event) => reject(transactionError(t, get, event));
    t.onabort = (event) => reject(transactionError(t, get, event));
  });
  return answer;
}

/**
 * Do all of one job's reading and writing in ONE readwrite transaction.
 *
 * IndexedDB runs transactions of this store one at a time, so nothing another
 * window does can land between the read and the write: the decision is made on
 * the rows as they are when the transaction commits (review fix 1). A read in
 * one transaction and a delete in the next lets a comic taken back in another
 * window be deleted after the restore already said it had worked.
 *
 * @param {IDBDatabase} db
 * @param {(store: IDBObjectStore, done: (value: any) => void) => void} work
 *   must call `done` with the answer; the promise resolves when the
 *   transaction has committed, so a caller only hears about a delete that is
 *   really saved
 * @returns {Promise<any>}
 */
function writeInOneTransaction(db, work) {
  return new Promise((resolve, reject) => {
    const t = db.transaction(COMICS_STORE, 'readwrite');
    const store = t.objectStore(COMICS_STORE);
    let answer = null;
    t.oncomplete = () => resolve(answer);
    t.onerror = (event) => reject(transactionError(t, null, event));
    t.onabort = (event) => reject(transactionError(t, null, event));
    work(store, (value) => { answer = value; });
  });
}

/**
 * The `updatedAt` stamp for a rename. As with `nextSavedAt`, two renames in the
 * same millisecond must not tie: "newer" is what every save path compares.
 */
let lastTouchedAt = 0;
function nextUpdatedAt() {
  const now = Date.now();
  lastTouchedAt = now > lastTouchedAt ? now : lastTouchedAt + 1;
  return new Date(lastTouchedAt).toISOString();
}

/**
 * Give a saved comic a new name, and save it.
 *
 * The title is the only field that changes, but the comic counts as a new edit:
 * `updatedAt` moves on and the comic is written through the store again. That
 * is what carries the new name to Google Drive — nothing here renames a Drive
 * file. The next ordinary "☁️ Save to Drive" uploads the comic, and the file
 * takes its name from the title (drive/sync.js `driveFileName`), so the sync
 * rules still decide whether Drive may be written.
 *
 * The whole comic is written again, so the name is part of its size too: the
 * bytes it adds are counted with the shared size-budget helpers, and a name
 * that would take a nearly full comic over the cap is refused before anything
 * is changed (review fix 1). A save that fails puts the old name and stamp
 * back, so the comic on screen never shows a name the store does not have —
 * and asking for that name again is a real change, not a no-op (review fix 2).
 *
 * @param {ComicStore} store
 * @param {object} comic the comic as it is now (changed in place)
 * @param {string} title the words the child typed
 * @returns {Promise<string | null>} the name the comic now has, or null when
 *   nothing was saved (a blank name, or the one it already had)
 */
export async function renameComic(store, comic, title) {
  const name = String(title === undefined || title === null ? '' : title)
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_TITLE_CHARS)
    .trim();
  if (!name || name === comic.title) return null;
  const previousTitle = comic.title;
  const previousUpdatedAt = comic.updatedAt;
  const updatedAt = nextUpdatedAt();
  // Counted on the comic as it stands, so nothing has to be put back to work
  // out what the change costs. A field the comic does not write counts as
  // absent, which is exactly how compact JSON counts it.
  const delta = patchDelta(comic, { title: name, updatedAt });
  guardGrowth(comic, delta);
  comic.title = name;
  comic.updatedAt = updatedAt;
  try {
    await store.save(comic);
  } catch (e) {
    comic.title = previousTitle;
    comic.updatedAt = previousUpdatedAt;
    throw e;
  }
  chargeGrowth(comic, delta);
  return name;
}

/** The words a copy of an opened file gets, when the file is older than the comic here. */
export const IMPORT_OLDER_SUFFIX = ' (older copy)';
/** The words a copy of an opened file gets, when it is a different edit of the comic here. */
export const IMPORT_COPY_SUFFIX = ' (copy)';
/** The words the comic that was here gets when a file replaces it (finding 4). */
export const IMPORT_REPLACE_BACKUP_SUFFIX = ' (before replace)';

/**
 * A copy of a comic under a new id, so both versions can be kept.
 * @param {object} comic
 * @param {string} suffix the words added to the title, such as " (copy)"
 * @returns {object}
 */
export function copyOfComic(comic, suffix) {
  return { ...comic, id: newId('comic'), title: `${comic.title}${suffix}`.slice(0, 120) };
}

/**
 * The same fields with the same values, in any key order (a .comic's
 * comic.json may list its keys in another order than the stored copy).
 * @param {unknown} value
 * @returns {string}
 */
function stableJson(value) {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${stableJson(value[key])}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

/**
 * Do these two comics hold the same thing? Images are named by their own hash,
 * so an unchanged picture has the same key on both sides.
 * @param {unknown} a
 * @param {unknown} b
 * @returns {boolean}
 */
export function sameComicContents(a, b) {
  return stableJson(a) === stableJson(b);
}

/**
 * Decide how to store a comic opened from a file.
 *
 * Opening a file must never quietly replace the comic saved here (finding 3):
 * a file with the same id but different contents is a question — "open this as
 * a copy, or replace yours?" — and `ask` is that question. The answer is
 * 'copy' (the default and the safest), 'replace', or 'cancel' (do nothing).
 * A file with the same id and the same contents simply opens: there is nothing
 * to ask and nothing to lose.
 *
 * With no `ask` at all (a caller that cannot ask) a changed file is opened as
 * a copy, so a comic is never overwritten on a guess.
 *
 * @param {object} comic from readComicFile
 * @param {ComicStore} store
 * @param {{ ask?: ((existing: object, file: object) => 'copy' | 'replace' | 'cancel' | Promise<'copy' | 'replace' | 'cancel'>) | null }} [options]
 * @returns {Promise<{ comic: object, copied: boolean, cancelled?: boolean }>}
 *   `cancelled` means the child said "not now": nothing may be saved or opened
 */
export async function prepareImport(comic, store, { ask = null } = {}) {
  const existing = await savedCopyOf(store, comic.id);
  if (!existing || sameComicContents(existing, comic)) return { comic, copied: false };
  const choice = typeof ask === 'function' ? await ask(existing, comic) : 'copy';
  if (choice === 'cancel') return { comic, copied: false, cancelled: true };
  if (choice === 'replace') {
    // A file dated earlier than the comic saved here is the older of the two:
    // replacing with it would throw away newer work, so that work is kept as a
    // copy first (finding 4). Both are then here, and nothing is lost.
    const kept = String(existing.updatedAt || '') > String(comic.updatedAt || '') ? await keepBeforeReplace(existing, store) : '';
    return { comic, copied: false, replaced: true, kept };
  }
  const older = String(existing.updatedAt || '') > String(comic.updatedAt || '');
  return { comic: copyOfComic(comic, older ? IMPORT_OLDER_SUFFIX : IMPORT_COPY_SUFFIX), copied: true };
}

/**
 * Keep the comic that was here under a new id before a file replaces it, so a
 * newer comic is never lost to an older file. Only the row is written; the
 * pictures are the same bytes, stored once per hash, and stay where they are.
 * @param {object} existing
 * @param {{ save?: (comic: object) => Promise<unknown> }} store
 * @returns {Promise<string>} the new title, or '' when nothing could be kept
 */
async function keepBeforeReplace(existing, store) {
  if (!store || typeof store.save !== 'function') return '';
  if (typeof existing.title !== 'string' || !existing.pages) return '';
  const kept = copyOfComic(existing, IMPORT_REPLACE_BACKUP_SUFFIX);
  await store.save(kept);
  return kept.title;
}

/**
 * The comic saved here under that id, contents and all. A store that keeps no
 * contents (a small stand-in) cannot prove the file holds the same comic, so
 * the answer is the row alone: the file counts as a different comic, which
 * makes it a copy, never a replacement.
 * @param {{ load?: (id: string) => Promise<object | null>, info?: (id: string) => Promise<object | null> }} store
 * @param {string} id
 * @returns {Promise<object | null>}
 */
async function savedCopyOf(store, id) {
  if (typeof store.load === 'function') return store.load(id);
  if (typeof store.info === 'function') return (await store.info(id)) ? { id } : null;
  return null;
}
