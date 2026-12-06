/**
 * The one leftover of the removed AI service: the `comic-studio:ai` key.
 *
 * PR 14 deleted the online AI panel and its Worker, but an older browser may
 * still hold the address, the app token and the parent switch under
 * `comic-studio:ai`. Nothing reads them any more. One thing must stay: the
 * Drive PIN's hash, which the Drive work reads straight from this key.
 *
 * So at startup the key is rewritten to `{ "pinHash": "…" }`; when there is no
 * hash, the key goes. A blocked or full storage is ignored (private mode), like
 * every other storage use here.
 */

/** The key the old AI panel used; the Drive PIN still reads its pinHash. */
export const AI_KEY = 'comic-studio:ai';

/**
 * Drop everything the removed AI service kept, and keep only the PIN hash.
 * @param {{ getItem: (key: string) => string | null,
 *           setItem: (key: string, value: string) => void,
 *           removeItem: (key: string) => void } | null | undefined} [storage]
 * @returns {void}
 */
export function keepOnlyPinHash(storage = /** @type {any} */ (globalThis.localStorage)) {
  if (!storage || typeof storage.getItem !== 'function') return;
  try {
    const raw = storage.getItem(AI_KEY);
    if (raw === null) return;
    let data = null;
    try {
      data = JSON.parse(raw);
    } catch {
      // Hand-edited or half-written JSON: no hash worth keeping.
      data = null;
    }
    const pinHash = data && typeof data === 'object' && typeof data.pinHash === 'string' ? data.pinHash : '';
    if (!pinHash) {
      storage.removeItem(AI_KEY);
      return;
    }
    storage.setItem(AI_KEY, JSON.stringify({ pinHash }));
  } catch {
    // Private mode or a full disk: the app still starts.
  }
}
