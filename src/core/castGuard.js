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
 * unwanted a moment earlier. So a save CLAIMS its hashes first, synchronously,
 * before it opens any transaction; every delete asks the claims once more in
 * the same tick as the delete itself, where no save can slip in.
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

/** Hashes a save holds but has not written yet, and how many saves hold each. */
/** @type {Map<string, number>} */
const claims = new Map();

/**
 * @param {Iterable<string>} list
 * @returns {number} the claims that were dropped
 */
function dropClaims(list) {
  let dropped = 0;
  for (const hash of list) {
    const held = (claims.get(hash) || 0) - 1;
    if (held > 0) claims.set(hash, held);
    else {
      claims.delete(hash);
      dropped += 1;
    }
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
 * purpose: ask the comics, then ask My cast (read AFTER the comics, so the
 * answer is the freshest there is), then call assets.delete() in the SAME tick
 * as the last check — a save can only claim these hashes before that check or
 * after the delete, and either way the bytes are safe.
 * @param {{ delete: Function } | null} assets
 * @param {string} hash
 * @param {...(object | null)} comics the comics to look in; nulls are skipped
 * @returns {Promise<boolean>} true when the bytes were taken away
 */
export async function discardIfUnused(assets, hash, ...comics) {
  if (!assets || typeof assets.delete !== 'function') return false;
  for (const comic of comics) {
    if (!comic) continue;
    if (assetInUse(comic, hash)) return false;
  }
  const held = await castHashes();
  if (held === null) return false;
  if (held.has(hash)) return false;
  if (isClaimed(hash)) return false;
  try {
    // No await between the checks above and this call: delete() opens its
    // transaction in this same tick.
    await assets.delete(hash);
    return true;
  } catch {
    // A store that cannot delete leaves the bytes where they are: an extra
    // picture is harmless.
    return false;
  }
}
