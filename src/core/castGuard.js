/**
 * One question, asked by every path that is about to take picture bytes out
 * of the store: "does anything still want this picture?"
 *
 * Bytes are stored once per hash and shared, so a hash may be wanted by a page
 * object, a character pose, a shelved picture (src/core/assetEdits.js), or by
 * an item in 🧺 My cast, which lives outside every comic. My cast is opened by
 * the mychars store (src/packages/mychars/), so this module only knows the one
 * method it needs and the store registers itself (see setCastSource). Until it
 * does, My cast holds nothing.
 *
 * Asking and deleting are two moments, and a save of a cast item can start
 * between them: it writes its row and refers to picture bytes that were read as
 * unwanted a moment earlier. Two things keep those bytes:
 *
 * - a save CLAIMS its hashes first, synchronously, before it opens any
 *   transaction; every delete asks the claims once more in the same tick as the
 *   delete itself, where no save in this tab can slip in.
 * - every delete run and every cast save take ONE browser-wide lock
 *   (withPicturesLock), so a second tab — which has none of this tab's claims —
 *   cannot be reading My cast while this one writes it, or the other way round.
 */
import { assetInUse } from './assetEdits.js';

/** @type {{ usedHashes(): Promise<Set<string>> } | null} */
let source = null;

/**
 * How long a claim outlives its save by, in milliseconds. A read of My cast
 * that was already on its way when the row went in answers from the store as
 * it was before it, so the claim is kept a moment longer than the save: an
 * extra picture costs a little room, a lost one cannot be got back.
 */
export const CLAIM_GRACE_MS = 1000;

/**
 * The name of the lock every picture clean-up and every cast save takes. A
 * browser gives one lock name to one tab at a time, across every tab of the
 * site, which is exactly the reach the claims do not have.
 */
export const PICTURES_LOCK = 'comic-studio-pictures';

/** Hashes a save holds but has not written yet, and how many saves hold each. */
/** @type {Map<string, number>} */
const claims = new Map();

/**
 * The one retry a hash is owed, and who waits on it: the drops that must hear
 * what it takes, and — one per sweep that skipped the hash — that sweep's own
 * question, asked again when the retry is about to delete.
 *
 * A record is made ONLY for a hash skipped because a CLAIM holds it while a
 * retry is still owed: a hash a comic or My cast owns has nothing to retry, so
 * it makes no record and wakes nothing. A check is a function, never an answer
 * (it asks that sweep's CURRENT used() and holds()), and nothing here outlives
 * the retry that made it.
 *
 * `busy` counts the retries in flight: a later sweep can arm another retry for
 * the same hash while an earlier one is still running, and the record is only
 * done once the last of them has finished.
 * @type {Map<string, {
 *   run: (() => Promise<string[]>) | null,
 *   busy: number,
 *   drops: Set<(hash: string) => void>,
 *   checks: Set<(read: (ask?: () => unknown) => Promise<any>) => boolean | Promise<boolean>>,
 * }>}
 */
const waiters = new Map();

/** The record for one hash, made on first use. @param {string} hash */
function recordFor(hash) {
  let waiting = waiters.get(hash);
  if (!waiting) {
    waiting = { run: null, busy: 0, drops: new Set(), checks: new Set() };
    waiters.set(hash, waiting);
  }
  return waiting;
}

/**
 * Does any sweep that skipped this hash say — as it is NOW — that the picture
 * is in use? A check is given the reading sweep's `read`, so the questions this
 * run asks of one sweep's `used()` are answered once for the run, not once per
 * hash. A check that cannot answer counts as "in use": an extra picture costs
 * a little room, a lost one cannot be got back.
 * @param {Iterable<(read: (ask?: () => unknown) => Promise<any>) => boolean | Promise<boolean>>} checks
 * @param {(ask?: () => unknown) => Promise<any>} read
 * @returns {Promise<boolean>}
 */
async function wantedAnywhere(checks, read) {
  for (const check of checks) {
    try {
      if (await check(read)) return true;
    } catch {
      return true;
    }
  }
  return false;
}

/**
 * Let the one retry this hash is owed run, as a task of its own: it runs after
 * the delete that skipped it has left the lock, never inside it. A record with
 * nothing armed to retry has no one left to serve, so the wake drops it rather
 * than leave a frozen check for ever — but only once that retry is really over.
 * While retries are running (`busy` counts them), a save letting go of the
 * hash must not drop the record: they still answer to it, and the checks every
 * sweep left on it are the veto that keeps an open comic's picture. The run is
 * taken only when it really starts: a newer sweep that arms its own retry
 * meanwhile is the one that runs, and the drops go with whichever retry takes
 * the bytes.
 * @param {string} hash
 */
function wake(hash) {
  const waiting = waiters.get(hash);
  if (!waiting) return;
  /** Nothing is left to serve, and this is still the record for the hash. */
  const settled = () => !waiting.run && waiting.busy === 0 && waiters.get(hash) === waiting;
  if (!waiting.run) {
    if (settled()) waiters.delete(hash);
    return;
  }
  const run = waiting.run;
  /** The record is done once this retry is over — unless a newer one holds it. */
  const done = () => {
    if (settled()) waiters.delete(hash);
  };
  setTimeout(() => {
    Promise.resolve()
      .then(async () => {
        if (waiting.run !== run) return;
        waiting.run = null;
        waiting.busy += 1;
        let gone;
        try {
          gone = await run();
        } finally {
          waiting.busy -= 1;
        }
        const took = Array.isArray(gone) && gone.includes(hash);
        // Every caller that skipped the hash hears about the bytes it really
        // took, so no one is left believing it still owns them. One drop that
        // throws must not rob the others of the word.
        if (took) {
          for (const drop of waiting.drops) {
            try {
              drop(hash);
            } catch {
              // The sweeps after it still hear.
            }
          }
        }
        // Not taken: a save holds the bytes again, or an open comic shows them.
        if (took || !claims.has(hash)) done();
      })
      .catch(done);
  }, 0);
}

/**
 * @param {Iterable<string>} list
 * @returns {number} the claims that were dropped
 */
function dropClaims(list) {
  let dropped = 0;
  for (const hash of list) {
    const held = (claims.get(hash) || 0) - 1;
    if (held > 0) {
      claims.set(hash, held);
      continue;
    }
    claims.delete(hash);
    dropped += 1;
    wake(hash);
  }
  return dropped;
}

/**
 * Take the given hashes for a save that is about to start, so nothing sweeps
 * their bytes while the save is in flight.
 *
 * This is synchronous on purpose: it runs before the caller's first `await`,
 * so a delete that already answered "nothing wants this" and is one tick away
 * from calling assets.delete() still sees the claim.
 * @param {Iterable<string>} hashes
 * @returns {(options?: { graceMs?: number }) => void} call it once, when the
 *   save has settled; a grace period is only worth having after a success
 */
export function claimHashes(hashes) {
  const list = [...hashes].filter((hash) => typeof hash === 'string' && hash);
  for (const hash of list) claims.set(hash, (claims.get(hash) || 0) + 1);
  let released = false;
  return function release({ graceMs = 0 } = {}) {
    if (released) return;
    released = true;
    if (graceMs > 0) setTimeout(() => dropClaims(list), graceMs);
    else dropClaims(list);
  };
}

/**
 * Is a save holding these bytes right now?
 * @param {string} hash
 * @returns {boolean}
 */
export function isClaimed(hash) {
  return claims.has(hash);
}

/** @returns {Set<string>} every hash a save is holding right now */
function claimedHashes() {
  return new Set(claims.keys());
}

/**
 * Point the guard at My cast's store, or at nothing.
 * @param {{ usedHashes(): Promise<Set<string>> } | null} next
 */
export function setCastSource(next) {
  source = next || null;
}

/**
 * Every picture hash 🧺 My cast holds, and every hash a cast save is holding.
 * @returns {Promise<Set<string> | null>} the hashes (empty when no cast is
 *   open), or null when the cast cannot be read — unknown, never "nothing"
 */
export async function castHashes() {
  if (!source) return claimedHashes();
  try {
    const held = await source.usedHashes();
    const set = held instanceof Set ? new Set(held) : new Set(held || []);
    for (const hash of claimedHashes()) set.add(hash);
    return set;
  } catch {
    return null;
  }
}

/**
 * Run `fn` with the pictures lock held, so no other tab is reading My cast or
 * taking picture bytes at the same time.
 *
 * A tab that has no Web Locks API (nothing we support) runs `fn` straight
 * away, exactly as the app did before the lock was there: the in-tab claims
 * still cover everything one tab can do to itself. A browser that refuses the
 * request (a `SecurityError` in a private window, say) is treated the same
 * way, and so is any other failure that came BEFORE `fn` started. A failure
 * from inside `fn` is `fn`'s own and is given back: `fn` never runs twice.
 *
 * The lock is not re-entrant: never call this from inside a callback it gave
 * you.
 * @template T
 * @param {() => T | Promise<T>} fn
 * @returns {Promise<T>}
 */
export async function withPicturesLock(fn) {
  const locks = globalThis.navigator && globalThis.navigator.locks;
  if (!locks || typeof locks.request !== 'function') return fn();
  let started = false;
  const locked = () => {
    started = true;
    return fn();
  };
  try {
    return await locks.request(PICTURES_LOCK, { mode: 'exclusive' }, locked);
  } catch (e) {
    // Only a lock that was never taken falls back: one that was taken and then
    // lost has already run `fn`, and running it again would write twice.
    if (started) throw e;
    return fn();
  }
}

/**
 * Take away the bytes of every hash that nothing wants, in one run.
 *
 * The whole run is under the pictures lock, and My cast is read ONCE for it
 * (a sweep of twenty pictures used to read the store twenty times). A hash
 * that is skipped only because a save is holding it is retried once, when that
 * save has let go: a picture that arrives and a sweep that leaves must not race
 * over the same bytes.
 * @param {{ has?: Function, delete: Function } | null} assets
 * @param {Iterable<string>} hashes
 * @param {{ used?: () => (Set<string> | Promise<Set<string>>),
 *   holds?: (hash: string) => boolean, onDeleted?: (hash: string) => void,
 *   onSkipped?: (hash: string) => void, retry?: number }} [options]
 *   `used` reads the comics this run must respect — once under the lock, and
 *   again by any retry it arms; `holds` answers for a comic the caller already
 *   has; `onSkipped` hears only about a hash a save is holding; `retry` counts
 *   the sweeps a hash may still have: a run starts with two, so a claim may be
 *   tried once more and that try put off one last time
 * @returns {Promise<string[]>} the hashes whose bytes were taken away
 */
export async function discardHashes(assets, hashes, {
  used = () => new Set(),
  holds = null,
  onDeleted = null,
  onSkipped = null,
  retry = 2,
} = {}) {
  const list = [...new Set(hashes)].filter((hash) => typeof hash === 'string' && hash);
  if (!assets || typeof assets.delete !== 'function' || !list.length) return [];
  /**
   * One answer per `used` for this run: a sweep of twenty pictures that all ask
   * the same question reads the comics once, not twenty times. A retry is a run
   * of its own, so it reads again.
   */
  const answered = new Map();
  const readUsed = (ask = used) => {
    if (!answered.has(ask)) answered.set(ask, Promise.resolve().then(ask));
    return answered.get(ask);
  };
  const gone = [];
  await withPicturesLock(async () => {
    // The comics first, then My cast — the freshest answer is the one that
    // counts, and both are read once for the whole run.
    const wanted = await readUsed();
    const held = await castHashes();
    // An unreadable cast might hold any picture: nothing goes.
    if (held === null) return;
    /** Hashes already reported skipped, so one skip is told once. */
    const reported = new Set();
    const inUse = (hash) => wanted.has(hash) || Boolean(holds && holds(hash));
    /** This sweep's answer for the retry it is owed: asked again, not kept. */
    const liveInUse = async (hash, read) => (await read(used)).has(hash) || Boolean(holds && holds(hash));
    /**
     * Note that this run skipped one hash. onSkipped hears ONLY about a hash a
     * save is holding: the bytes are kept for a moment, and saying so is a
     * promise the retry keeps. A hash a comic or My cast owns is left alone for
     * good, so it is not reported and no record is made for it.
     *
     * A record exists only for a hash a CLAIM holds while a retry is owed; a
     * sweep that skipped such a hash joins the one retry with its own live
     * answer and its drop, so none is lost and none outlives the retry.
     * @param {string} hash
     * @param {boolean} claim true when a save is holding the bytes right now
     */
    const noteSkip = (hash, claim) => {
      if (claim && !reported.has(hash)) {
        reported.add(hash);
        if (onSkipped) onSkipped(hash);
      }
      const waiting = waiters.get(hash) || (claim && retry > 0 ? recordFor(hash) : null);
      if (!waiting) return;
      waiting.checks.add((read) => liveInUse(hash, read));
      if (onDeleted) waiting.drops.add(onDeleted);
      if (claim && retry > 0 && !waiting.run) {
        waiting.run = () => discardHashes(assets, [hash], { used, holds, retry: retry - 1 });
      }
    };
    for (const hash of list) {
      // A comic (or the caller's open one) shows it: this run leaves it be.
      if (inUse(hash)) {
        noteSkip(hash, false);
        continue;
      }
      // Asked before My cast's own answer: castHashes() includes the claims, and
      // only a hash a SAVE holds is worth a retry, not one My cast holds for good.
      if (isClaimed(hash)) {
        noteSkip(hash, true);
        continue;
      }
      if (held.has(hash)) continue;
      try {
        // Bytes that are not there are not this run's business, and saying they
        // were deleted would let a caller drop the only record of them.
        const present = typeof assets.has === 'function' ? await assets.has(hash) : true;
        if (!present) continue;
        // Every sweep that skipped this hash has its say NOW, from the live
        // question it left, however long ago that sweep was.
        const waiting = waiters.get(hash);
        if (waiting && await wantedAnywhere(waiting.checks, readUsed)) continue;
        // One last look in the same tick as the delete: a save that claimed the
        // hash while the store was being asked keeps its bytes, and is owed the
        // same retry the first check asks for.
        if (isClaimed(hash)) {
          noteSkip(hash, true);
          continue;
        }
        // No await between the checks above and this call.
        await assets.delete(hash);
        gone.push(hash);
        if (onDeleted) onDeleted(hash);
      } catch {
        // A store that cannot answer leaves the bytes where they are: an extra
        // picture is harmless. The run goes on with the rest.
      }
    }
  });
  return gone;
}

/**
 * May this picture's bytes be taken away?
 *
 * Yes only when nothing wants it: none of the given comics shows it, My cast
 * does not hold it, no cast save is holding it, and My cast could be read at
 * all. An unreadable cast might hold any picture, so the answer is no and the
 * bytes stay: an extra picture costs a little room, a lost one cannot be got back.
 * @param {string} hash
 * @param {...(object | null)} comics the comics to look in; nulls are skipped
 * @returns {Promise<boolean>}
 */
export async function safeToDelete(hash, ...comics) {
  for (const comic of comics) {
    if (!comic) continue;
    if (assetInUse(comic, hash)) return false;
  }
  const held = await castHashes();
  if (held === null) return false;
  if (held.has(hash)) return false;
  return !isClaimed(hash);
}

/**
 * The delete itself, for every path that took these bytes out of the store on
 * purpose: take the lock, ask the comics, then ask My cast, then call
 * assets.delete() in the SAME tick as the last claim check — a save in this tab
 * can only claim these hashes before that check or after the delete, and either
 * way the bytes are safe.
 * @param {{ has?: Function, delete: Function } | null} assets
 * @param {string} hash
 * @param {...(object | null)} comics the comics to look in; nulls are skipped
 * @returns {Promise<boolean>} true when the bytes were taken away
 */
export async function discardIfUnused(assets, hash, ...comics) {
  const gone = await discardHashes(assets, [hash], {
    holds: (other) => comics.some((comic) => Boolean(comic) && assetInUse(comic, other)),
  });
  return gone.length > 0;
}
