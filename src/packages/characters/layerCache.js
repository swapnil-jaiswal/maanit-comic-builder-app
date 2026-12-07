/**
 * A small bounded cache for the parsed modern layers. Parsing an SVG costs
 * more than drawing it, and the same 13 refs are parsed again for every redraw
 * and every copy of a character, so the parse is kept per ref+colour+skin.
 * The cache is a plain Map with a hard limit: the oldest entry goes first.
 * Pure (no Fabric, no DOM), so the unit tests cover the limit.
 */

/** How many parsed layers are kept. */
export const LAYER_CACHE_LIMIT = 200;

/**
 * @param {number} [limit]
 */
export function makeLayerCache(limit = LAYER_CACHE_LIMIT) {
  /** @type {Map<string, object | null>} */
  const entries = new Map();
  return {
    /**
     * The cached value for key, built (once) if it is not there yet.
     * A null build result is cached too: an empty layer never parses again.
     * @param {string} key
     * @param {() => Promise<object | null>} build
     */
    async get(key, build) {
      if (entries.has(key)) {
        // Refresh the entry's place, so the limit drops the least recently used.
        const hit = entries.get(key);
        entries.delete(key);
        entries.set(key, hit);
        return hit;
      }
      const value = await build();
      entries.set(key, value);
      while (entries.size > limit) entries.delete(entries.keys().next().value);
      return value;
    },
    /** @param {string} key */
    clear() { entries.clear(); },
    /**
     * Drop one entry, so the next get() builds it again (a character's art
     * after the builder changes its look).
     * @param {string} key
     * @returns {boolean} true when there was something to drop
     */
    remove(key) {
      return entries.delete(key);
    },
    /** The keys in use, oldest first (a caller can drop one character's art). */
    keys() { return [...entries.keys()]; },
    get size() { return entries.size; },
  };
}
