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
 *
 * The claims are per tab and stay: they cost nothing and they cover the gap
 * between a save starting and the lock being taken.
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
 * The sweeps that skipped one hash: the retry a hash a save is holding is owed,
 * every drop that must hear about what that retry takes, and what EACH of those
 * sweeps knows about the picture. A picture any of them says is in use is not
 * taken — one sweep's retry must never take bytes another sweep's open comic is
 * showing, and that other sweep's answer is the one a retry cannot work out for
 * itself.
 * @type {Map<string, {
 *   run: (() => Promise<string[]>) | null,
 *   drops: Set<(hash: string) => void>,
 *   checks: Set<() => boolean>,
 * }>}
 */
const waiters = new Map();

/** @param {string} hash @returns {NonNullable<ReturnType<typeof waiters.get>>} */
function recordFor(hash) {
  let waiting = waiters.get(hash);
  if (!waiting) {
    waiting = { run: null, drops: new Set(), checks: new Set() };
    waiters.set(hash, waiting);
  }
  return waiting;
}

/**
 * Does any sweep that skipped this hash say the picture is in use? A check that
 * cannot answer counts as "in use": an extra picture costs a little room, a
 * lost one cannot be got back.
 * @param {{ checks: Set<() => boolean> }} waiting
 * @returns {boolean}
 */
function wantedAnywhere(waiting) {
  for (const check of waiting.checks) {
    try {
      if (check()) return true;
    } catch {
      return true;
    }
  }
  return false;
}

/**
 * Let the one retry waiting for this hash go, as a task of its own: it runs
 * after the delete that skipped it has left the lock, never inside it. Every
 * caller that skipped the hash hears about the bytes it really took, so no one
 * is left believing it still owns them.
 *
 * A retry that is skipped again has armed its own reschedule (see
 * discardHashes): the retry is used up here, so it can never be woken twice.
 * @param {string} hash
 */
function wake(hash) {
  const waiting = waiters.get(hash);
  if (!waiting || !waiting.run) return;
  const run = waiting.run;
  waiting.run = null;
  setTimeout(() => {
    Promise.resolve()
      .then(async () => {
        // Every sweep that skipped the hash has a say before the bytes go.
        if (wantedAnywhere(waiting)) {
          waiters.delete(hash);
          return;
        }
        const gone = await run();
        if (Array.isArray(gone) && gone.includes(hash)) {
          waiters.delete(hash);
          for (const drop of waiting.drops) drop(hash);
          return;
        }
        // Not taken: a save holds the bytes again, and the run has asked for
        // the one reschedule it was given; with no claim left nothing is owed.
        if (!waiters.has(hash)) return;
        if (!claims.has(hash)) waiters.delete(hash);
      })
      .catch(() => {
        waiters.delete(hash);
      });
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
 *   `used` reads the comics this run must respect — called once, under the
 *   lock; `holds` answers the same question for a comic the caller already has;
 *   `retry` counts the sweeps a hash may still have: a run starts with two, so
 *   a hash a save is holding is tried once more and that try may be put off one
 *   last time by a claim that lands just as it runs; every pass hands on one
 *   less, so a hash claimed again and again is never retried for ever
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
  const gone = [];
  await withPicturesLock(async () => {
    // The comics first, then My cast — the freshest answer is the one that
    // counts, and both are read once for the whole run.
    const wanted = await used();
    const held = await castHashes();
    // An unreadable cast might hold any picture: nothing goes.
    if (held === null) return;
    /** Hashes already reported skipped, so one skip is told once. */
    const reported = new Set();
    /** Does this run's own reading say the picture is in use? */
    const inUse = (hash) => wanted.has(hash) || Boolean(holds && holds(hash));
    /**
     * Note that this run skipped one hash. What this run knows stays next to
     * the drop it needs, so a retry another sweep asked for never takes bytes
     * this run can see a comic showing — the answer a retry cannot work out
     * for itself. A hash a save is holding is owed the one retry, and the retry
     * is handed one less than this run was, so it stops.
     * @param {string} hash
     * @param {boolean} claim true when a save is holding the bytes right now
     */
    const noteSkip = (hash, claim) => {
      if (!reported.has(hash)) {
        reported.add(hash);
        if (onSkipped) onSkipped(hash);
      }
      const waiting = recordFor(hash);
      waiting.checks.add(() => inUse(hash));
      if (onDeleted) waiting.drops.add(onDeleted);
      // Nothing is owed a retry, none is left, or one is already waiting: the
      // checks and the drop are kept for whoever wakes the hash.
      if (!claim || retry <= 0 || waiting.run) return;
      waiting.run = () => discardHashes(assets, [hash], { used, holds, retry: retry - 1 });
    };
    for (const hash of list) {
      // A comic shows it, or the caller's open comic does: this run has nothing
      // to do with it, but its own answer is kept for the retries others ask for.
      if (inUse(hash)) {
        noteSkip(hash, false);
        continue;
      }
      // Asked before My cast's own answer: castHashes() includes the claims, and
      // a hash that is only held by a save must be told apart from one My cast
      // holds for good — only the first is worth a retry.
      if (isClaimed(hash)) {
        noteSkip(hash, true);
        continue;
      }
      if (held.has(hash)) continue;
      try {
        // Bytes that are not there are not this run's business (and reporting
        // them as deleted would let a caller drop the only record of them).
        const present = typeof assets.has === 'function' ? await assets.has(hash) : true;
        if (!present) continue;
        // One last look, in the same tick as the delete: a save that claimed
        // the hash while the store was being asked keeps its bytes, and the
        // retry that claim is owed is asked for exactly as the first check
        // asked for it.
        if (isClaimed(hash)) {
          noteSkip(hash, true);
          continue;
        }
        // No await between the checks above and this call: delete() opens its
        // transaction in this same tick.
        await assets.delete(hash);
        gone.push(hash);
        if (onDeleted) onDeleted(hash);
      } catch {
        // A store that cannot say whether the bytes are there, or cannot take
        // them away, leaves them where they are: an extra picture is harmless.
        // A hash that cannot be asked about is not deleted, and the run goes on
        // with the rest.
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
