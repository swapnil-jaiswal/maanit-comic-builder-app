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

/** Hashes a retry is waiting for, one callback each: it may only run once. */
/** @type {Map<string, () => void>} */
const waiters = new Map();

/**
 * Let the one retry waiting for this hash go, as a task of its own: it runs
 * after the delete that skipped it has left the lock, never inside it.
 * @param {string} hash
 */
function wake(hash) {
  const fn = waiters.get(hash);
  if (!fn) return;
  waiters.delete(hash);
  setTimeout(fn, 0);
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
 * Run `fn` once, as a task of its own, when nothing holds this hash any more.
 * Used for the one retry a delete that was skipped for a claim is owed.
 * @param {string} hash
 * @param {() => void} fn
 */
function onceUnclaimed(hash, fn) {
  if (!claims.has(hash)) {
    setTimeout(fn, 0);
    return;
  }
  // One retry per hash, however many sweeps skip it meanwhile.
  if (!waiters.has(hash)) waiters.set(hash, fn);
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
 * still cover everything one tab can do to itself.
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
  return locks.request(PICTURES_LOCK, { mode: 'exclusive' }, fn);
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
 *   onSkipped?: (hash: string) => void, retry?: boolean }} [options]
 *   `used` reads the comics this run must respect — called once, under the
 *   lock; `holds` answers the same question for a comic the caller already has;
 *   `retry` is false for the retry itself, so a hash is retried exactly once
 * @returns {Promise<string[]>} the hashes whose bytes were taken away
 */
export async function discardHashes(assets, hashes, {
  used = () => new Set(),
  holds = null,
  onDeleted = null,
  onSkipped = null,
  retry = true,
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
    for (const hash of list) {
      if (wanted.has(hash) || (holds && holds(hash))) continue;
      // Asked before My cast's own answer: castHashes() includes the claims, and
      // a hash that is only held by a save must be told apart from one My cast
      // holds for good — only the first is worth a retry.
      if (isClaimed(hash)) {
        if (onSkipped) onSkipped(hash);
        if (retry) {
          onceUnclaimed(hash, () => {
            discardHashes(assets, [hash], { used, holds, onDeleted, retry: false }).catch(() => []);
          });
        }
        continue;
      }
      if (held.has(hash)) continue;
      // Bytes that are not there are not this run's business (and reporting
      // them as deleted would let a caller drop the only record of them).
      const present = typeof assets.has === 'function' ? await assets.has(hash) : true;
      if (!present) continue;
      // One last look, in the same tick as the delete: a save that claimed the
      // hash while the store was being asked keeps its bytes, and the run it
      // scheduled when it claimed them comes back for them.
      if (isClaimed(hash)) continue;
      try {
        // No await between the checks above and this call: delete() opens its
        // transaction in this same tick.
        await assets.delete(hash);
        gone.push(hash);
        if (onDeleted) onDeleted(hash);
      } catch {
        // A store that cannot delete leaves the bytes where they are: an extra
        // picture is harmless.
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
