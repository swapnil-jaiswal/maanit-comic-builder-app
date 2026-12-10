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
        if (before && before.binnedAt && !takeOutOfBin) {
          row.binnedAt = before.binnedAt;
          // The time it has already counted in the bin belongs to the bin, not
          // to this save: a copy written from memory must not reset it, or the
          // 30 days would start again at every auto-save. The mark it has been
          // counted up to goes with it, or the same stretch of time would be
          // counted a second time at the next check.
          if (before.binSeenMs !== undefined) row.binSeenMs = before.binSeenMs;
          if (before.binCountedAt !== undefined) row.binCountedAt = before.binCountedAt;
        }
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
        // A comic that has just gone in has counted no time in the bin yet, and
        // its time is counted from the moment it went in: the mark is the stamp
        // itself, so the first check adds only what came after it.
        delete row.binSeenMs;
        row.binCountedAt = row.binnedAt;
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
      // Out of the bin, so the time it counted there goes with the stamp: put
      // it in again tomorrow and it has its whole 30 days, not what is left.
      // The mark it was counted up to goes too — it belongs to that spell in the
      // bin, and a new spell counts from its own stamp.
      delete row.binSeenMs;
      delete row.binCountedAt;
      return { id: row.id, title: row.title, updatedAt: row.updatedAt, savedAt: row.savedAt };
    });
  }

  /**
   * The comics in the bin, most recently binned first, with the whole days
   * each one has left.
   *
   * The days come from the time the comic has really counted in the bin
   * (`binSeenMs`), not from its stamp: a comic whose stamp says forty days but
   * which was only seen for two of them is not nearly out of time, and saying
   * so would be the lie the clock guard exists to prevent. A comic binned
   * before this was counted has no `binSeenMs` and starts at its whole 30 days.
   *
   * `waiting` is for a comic whose days are up but which the bin could not
   * delete — a window has it open: it is listed rather than hidden, because a
   * comic that is stored but shown nowhere can be neither seen nor taken back.
   *
   * `clockWrong` is what the check that made this list saw in the laptop's clock
   * (`binCheckStep`), carried on every entry that still has days to run: it is
   * only ever true for a row whose days are not up, so the one line that
   * explains a clock this laptop cannot be trusted with is said over a bin the
   * child can still take things back from. The days themselves are always the
   * count's: a leapt clock can only ever miss time, so it is never a reason to
   * hide them.
   * @param {{ clockWrong?: boolean, now?: number }} [options] `clockWrong` is
   *   what the check this list follows made of the laptop's clock
   * @returns {Promise<BinEntry[]>}
   */
  async binList({ clockWrong = false } = {}) {
    const rows = await this.tx('readonly', (store) => store.getAll());
    return rows
      .filter((row) => Boolean(row.binnedAt))
      .map((row) => {
        const binSeenMs = binSeenMsOf(row);
        const daysLeft = binDaysInLeft(binSeenMs);
        const { id, title, updatedAt, savedAt, binnedAt } = row;
        return {
          id,
          title,
          updatedAt,
          savedAt,
          binnedAt,
          binSeenMs,
          daysLeft,
          // Its days are up and it is still here: a window has it open, and it
          // can still be taken back.
          waiting: daysLeft === 0,
          // The stamp says this comic's time is up; the row's own count says it
          // has days left. Nothing can be promised about a row the laptop's
          // clock cannot account for, so it is shown as waiting too.
          clockWrong: Boolean(clockWrong) && daysLeft > 0,
        };
      })
      .sort((a, b) => (a.binnedAt < b.binnedAt ? 1 : -1));
  }

  /**
   * Count this check against every comic in the bin, and throw away the ones
   * whose time in it is really up. Called every time My comics opens, so a comic
   * leaves for good even if the bin is never opened.
   *
   * Time in the bin is COUNTED per row, never read off a stamp in localStorage
   * (review fix: the stamp could be blocked, full, fail to write, or disagree
   * with a second window, and every one of those could count the same time
   * twice). Each binned row carries two things of its own:
   *
   * - `binSeenMs`, the time it has counted in the bin;
   * - `binCountedAt`, the furthest clock time it has been counted up to. It is
   *   the row's `binnedAt` when it goes in, and a row binned before this rule
   *   starts with `binCountedAt` = now and `binSeenMs` 0 at its first check.
   *
   * At a check at `now`, a row's add is `min(now - binCountedAt,
   * BIN_CLOCK_SLACK_MS)`, and its mark moves to `now`. When the clock has gone
   * back (`now <= binCountedAt`) nothing is added and the mark is NOT moved
   * back — it only delays counting, the safe direction — so a clock bouncing
   * forward, back and forward again counts each stretch of time once: every
   * forward leg only counts past the row's own high-water mark.
   *
   * A comic goes only when BOTH are true: its counted time is a whole BIN_MS,
   * and its stamp is a whole BIN_MS behind this clock. Each open counts at most
   * two days, so a child who opens the app weekly waits about fifteen weeks, and
   * one who opens it daily about thirty days.
   *
   * The add is worked out ONCE, from the rows this check read, and that same
   * answer both picks the comics the other windows are asked about and decides
   * what the one delete transaction writes. A row that changed between that read
   * and the write — taken back and binned again, or binned by another window —
   * was not one the other windows were asked about, so it is counted again
   * inside the transaction and kept this time. Every row is read and written in
   * ONE readwrite transaction that checks its stamp again before deleting it
   * (review fix 1): reading the ids first and deleting them one call at a time
   * lost that race.
   *
   * A row is only written back when its count actually changed, so an open
   * writes nothing when the clock has not moved on. Two comics are never thrown
   * away at all (finding 1): the one this window has open (`openId`) — deleting
   * it would take the comic out from under the child and take every edit with it
   * — and any comic another window says it has open, asked over the app's own
   * channel before anything is deleted (`isOpenElsewhere`).
   *
   * @param {number} [now]
   * @param {{ openId?: string | null,
   *   isOpenElsewhere?: ((id: string) => boolean | Promise<boolean>) | null }} [options]
   *   `openId` is the comic this window has open; `isOpenElsewhere` asks the
   *   other windows about one comic
   * @returns {Promise<string[]>} the ids that were deleted
   */
  async purgeBin(now = Date.now(), { openId = null, isOpenElsewhere = null } = {}) {
    // Every binned row's add, from the rows as they are read now: one answer,
    // used for the question to the other windows AND for the delete.
    const rows = await this.tx('readonly', (store) => store.getAll());
    const counts = new Map();
    const read = new Map();
    for (const row of rows) {
      if (!row || !row.binnedAt) continue;
      read.set(row.id, row);
      counts.set(row.id, binCountFor(row, now));
    }
    const keep = await comicsAnotherWindowHas(this, (row) => {
      const count = counts.get(row.id);
      return Boolean(count) && binAboutToGo(row, count.binSeenMs, now);
    }, { openId, isOpenElsewhere });
    const gone = await writeInOneTransaction(this.db, (store, done) => {
      const ids = [];
      const all = store.getAll();
      all.onsuccess = () => {
        for (const row of all.result) {
          if (!row || !row.binnedAt) continue;
          const seen = read.get(row.id);
          const unchanged = Boolean(seen)
            && seen.binnedAt === row.binnedAt
            && seen.binCountedAt === row.binCountedAt
            && binSeenMsOf(seen) === binSeenMsOf(row);
          // A row that changed since the read was not asked about: it is counted
          // from what it is now, and kept this time.
          const count = unchanged ? counts.get(row.id) : binCountFor(row, now);
          if (unchanged && binAboutToGo(row, count.binSeenMs, now) && !keep.has(row.id)) {
            store.delete(row.id);
            ids.push(row.id);
          } else if (count.changed) {
            // Every binned comic counts this check, kept or not: the time went
            // by for it too, and a row the child takes back has its stamps
            // cleared (restore()) so the count goes with it.
            store.put({
              ...row,
              binSeenMs: count.binSeenMs,
              binCountedAt: new Date(count.binCountedAt).toISOString(),
              // Set only when a clock that was ahead put the stamp itself in
              // the future: the comic went in now, as far as a real calendar
              // goes, and counts its 30 days from here.
              ...(count.binnedAt ? { binnedAt: count.binnedAt } : {}),
            });
          }
        }
        done(ids);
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
 *
 * The row also carries `binSeenMs`: the time it has really spent in the bin,
 * added up one check at a time (finding 1, owner's OK 2026-12-10). The stamp
 * alone cannot be trusted with a laptop clock that leapt, and the count cannot
 * run ahead of it either, so a comic goes only when both agree it is old.
 * ------------------------------------------------------------------ */

/** How long a comic stays in the bin: after this it is deleted for good. */
export const BIN_DAYS = 30;

const DAY_MS = 24 * 60 * 60 * 1000;
/** How long a comic stays in the bin, in milliseconds. */
export const BIN_MS = BIN_DAYS * DAY_MS;

/**
 * The most time one check may count towards the bin, and how far the clock may
 * move between two checks before the child is told it looks wrong
 * (`binCheckStep`). A laptop clock put back — a flat battery, a wrong time zone
 * — leaves every mark in the future, where nothing expires, and a clock set
 * forward would make a comic binned this morning look thirty days old. Counting
 * at most two days per check makes both harmless: a leapt clock can only ever
 * MISS time. Two days is more than a weekend without opening the app, so a child
 * who opens it every few days still counts every day they were away.
 */
export const BIN_CLOCK_SLACK_MS = 2 * DAY_MS;

/**
 * The furthest moment a binned row's time in the bin has been counted up to
 * (`binCountedAt`), in milliseconds, or null for a row nothing has counted yet
 * (binned by a version before this rule, or a damaged one).
 * @param {any} row
 * @returns {number | null}
 */
export function binCountedAtOf(row) {
  const stamp = row && row.binCountedAt;
  const at = typeof stamp === 'string' ? Date.parse(stamp) : NaN;
  return Number.isFinite(at) ? at : null;
}

/**
 * Is a row's own stamp more than BIN_CLOCK_SLACK_MS ahead of this clock? A
 * comic binned while the clock was a year ahead carries a `binnedAt` no calendar
 * can explain, and `binExpired` would otherwise keep it in the bin for that
 * year after the clock was put right.
 * @param {any} row
 * @param {number} now
 * @returns {boolean}
 */
function binStampAhead(row, now) {
  const stamp = row && row.binnedAt;
  const at = typeof stamp === 'string' ? Date.parse(stamp) : NaN;
  return Number.isFinite(at) && Number.isFinite(now) && at - now > BIN_CLOCK_SLACK_MS;
}

/**
 * What one check at `now` adds to one binned row, and what the row keeps.
 *
 * The add comes from the row's OWN mark, never from anything this device wrote
 * down separately: `now - binCountedAt`, cut to BIN_CLOCK_SLACK_MS and never
 * negative. A clock that went back adds nothing and does not move the mark back
 * — that only delays counting, the safe direction — so the same stretch of time
 * can never be counted twice: a blocked or full storage, a stamp that failed to
 * write, many quick opens, two windows, or a clock bouncing forward, back and
 * forward again all count each stretch once, because every forward leg only
 * counts past the row's own high-water mark.
 *
 * A row with no mark starts here, with nothing counted: `binCountedAt` = now and
 * `binSeenMs` 0, which gives it its whole time in the bin again rather than
 * deleting it on a guess.
 *
 * A mark MORE THAN BIN_CLOCK_SLACK_MS ahead of this clock is the other half of
 * the same rule: that check was taken by a clock that was wrong, and nothing it
 * counted can be trusted. The row starts again from nothing — `binSeenMs` 0 and
 * `binCountedAt` = now — and, when its `binnedAt` is that far ahead too (it went
 * in while the clock was wrong), the stamp moves to now as well. A clock put
 * back therefore restarts the count instead of freezing it, and no sequence of
 * clock changes can reach thirty counted days without thirty real days: every
 * backwards step wipes what the forward steps earned, at most two days a check.
 * @param {any} row
 * @param {number} [now] milliseconds since 1970
 * @returns {{ add: number, binSeenMs: number, binCountedAt: number,
 *   binnedAt?: string, changed: boolean }} `changed` is true when the row has to
 *   be written back, and `binnedAt` is set only when the row's stamp has to move
 *   to now (a clock that was ahead when it went in)
 */
export function binCountFor(row, now = Date.now()) {
  const seen = binSeenMsOf(row);
  const countedAt = binCountedAtOf(row);
  if (countedAt === null) {
    return { add: 0, binSeenMs: 0, binCountedAt: now, changed: true };
  }
  if (Number.isFinite(now) && countedAt - now > BIN_CLOCK_SLACK_MS) {
    const reset = { add: 0, binSeenMs: 0, binCountedAt: now, changed: true };
    if (binStampAhead(row, now)) reset.binnedAt = new Date(now).toISOString();
    return reset;
  }
  if (!(Number.isFinite(now) && now > countedAt)) {
    return { add: 0, binSeenMs: seen, binCountedAt: countedAt, changed: false };
  }
  const add = Math.min(now - countedAt, BIN_CLOCK_SLACK_MS);
  return { add, binSeenMs: seen + add, binCountedAt: now, changed: true };
}

/**
 * The time a row has really counted in the bin: its own `binSeenMs`, or 0 for a
 * row binned before this was recorded (or a damaged one). Only a finite number
 * is a count: a string (`"4e9"`, a stamp written into the wrong field), NaN and
 * negatives are all 0 — zero is the safe direction, it gives the comic its whole
 * time in the bin again rather than deleting it on a guess.
 * @param {any} row
 * @returns {number}
 */
export function binSeenMsOf(row) {
  const seen = row && row.binSeenMs;
  return typeof seen === 'number' && Number.isFinite(seen) && seen > 0 ? seen : 0;
}

/**
 * The whole days a binned row still has, from the time it has counted in the
 * bin: 30 for one that has just gone in, 1 for one with hours to go, and 0 once
 * its time there is up. Never below 0 and never above BIN_DAYS.
 * @param {unknown} seenMs
 * @returns {number}
 */
export function binDaysInLeft(seenMs) {
  const seen = Number(seenMs);
  const left = BIN_MS - (Number.isFinite(seen) && seen > 0 ? seen : 0);
  if (left <= 0) return 0;
  return Math.min(BIN_DAYS, Math.ceil(left / DAY_MS));
}

/**
 * May this binned row be deleted for good at this check? Only when BOTH are
 * true (owner's OK 2026-12-10):
 *
 * - it has counted a whole BIN_MS of time in the bin across the checks it was
 *   there for, so a leapt clock (which can add at most two days a check) can
 *   never delete it early; and
 * - its own stamp is a whole BIN_MS behind this clock, so a clock put back — and
 *   a row whose count ran high across a leap — is not thrown away either.
 *
 * `seenMs` is the row's count AFTER this check (`binCountFor(...).binSeenMs`),
 * never the stored count plus the add: a check that reset a row to nothing
 * because its mark was in the future must not delete it on the count the bad
 * clock left behind. A damaged or future stamp is never a reason to throw a
 * comic away: deleting cannot be undone.
 * @param {any} row
 * @param {number} [seenMs] the row's counted time in the bin after this check
 * @param {number} [now]
 * @returns {boolean}
 */
export function binAboutToGo(row, seenMs = 0, now = Date.now()) {
  if (!row || !row.binnedAt) return false;
  const seen = Number.isFinite(seenMs) && seenMs > 0 ? seenMs : 0;
  if (seen < BIN_MS) return false;
  return binExpired(row.binnedAt, now);
}

/**
 * What one check of the bin may trust about the clock: the one rule both bins
 * keep (My comics, src/save/ui.js, and My cast, src/packages/mychars/castBin.js),
 * so the two bins on one laptop can never disagree about it.
 *
 * A move of more than BIN_CLOCK_SLACK_MS in either direction is reported as
 * `jumped`: the child is told the time on this laptop looks wrong, because a
 * bin that did not empty when it should have is only understandable with that
 * fact. The protected e2e/comics.spec.js clock-guard test pins the message
 * (ten days since the last open).
 *
 * It no longer refuses anything. Each row carries the time it has really counted
 * in the bin, so a leapt clock can only ever miss time — the check adds its
 * capped step and each row's own count decides. The global hold this function
 * used to hand out is gone with it: it froze the bin for ever for a child who
 * opens the app every few days, and the per-row count makes it unnecessary.
 * @param {number | null} lastOpenedAt the baseline before this check
 * @param {number} now
 * @returns {{ jumped: boolean, at: number }} `at` is the baseline to keep
 */
export function binCheckStep(lastOpenedAt, now) {
  const known = typeof lastOpenedAt === 'number' && Number.isFinite(lastOpenedAt);
  const moved = known ? now - lastOpenedAt : 0;
  return { jumped: moved > BIN_CLOCK_SLACK_MS || moved < -BIN_CLOCK_SLACK_MS, at: now };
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
 * The whole days the wall clock alone gives a binned comic: 30 for one that has
 * just gone in, and 0 once its stamp is a whole period behind us. It is only
 * half of the purge rule (`binAboutToGo` also wants the time the comic has
 * really counted in the bin); `binDaysInLeft` is the number the bin shows.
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
 *   binnedAt: string, binSeenMs: number, daysLeft: number, waiting: boolean,
 *   clockWrong: boolean }} BinEntry
 *   `binSeenMs` is the time the comic has counted in the bin; `waiting` is true
 *   for a comic the last check could not judge (a clock that looked wrong) or
 *   whose days ran out while a window still had it open — it is listed rather
 *   than hidden, because a comic that is stored but shown nowhere can be
 *   neither seen nor taken back; `clockWrong` is what the check that made the
 *   list saw in the laptop's clock, and is only set on a row with days left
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
