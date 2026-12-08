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
 */
import { assetInUse } from './assetEdits.js';

/** @type {{ usedHashes(): Promise<Set<string>> } | null} */
let source = null;

/**
 * Point the guard at My cast's store, or at nothing.
 * @param {{ usedHashes(): Promise<Set<string>> } | null} next
 */
export function setCastSource(next) {
  source = next || null;
}

/**
 * Every picture hash 🧺 My cast holds.
 * @returns {Promise<Set<string> | null>} the hashes (empty when no cast is
 *   open), or null when the cast cannot be read — unknown, never "nothing"
 */
export async function castHashes() {
  if (!source) return new Set();
  try {
    const held = await source.usedHashes();
    return held instanceof Set ? held : new Set(held || []);
  } catch {
    return null;
  }
}

/**
 * May this picture's bytes be taken away?
 *
 * Yes only when nothing wants it: none of the given comics shows it, My cast
 * does not hold it, and My cast could be read at all. An unreadable cast might
 * hold any picture, so the answer is no and the bytes stay: an extra picture
 * costs a little room, a lost one cannot be got back.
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
  return !held.has(hash);
}
