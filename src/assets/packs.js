/**
 * Load art packs from public/packs/<id>/ (docs/FORMAT.md section 4).
 * Pack indexes and SVG text are cached; SVGs are sanitised once.
 */
import { validatePackIndex } from './packIndex.js';
import { sanitizeSvg } from './sanitizeSvg.js';

/** The colour that art uses for "the character's colour for this slot". */
export const RECOLOUR_KEY = '#ff00ff';

const packs = new Map();
const svgs = new Map();

function base() {
  return `${import.meta.env.BASE_URL}packs/`;
}

/**
 * @param {string} id
 * @returns {Promise<object>} the validated pack index
 */
export function loadPack(id) {
  if (!packs.has(id)) {
    const p = fetch(`${base()}${id}/pack.json`)
      .then((res) => {
        if (!res.ok) throw new Error(`Art pack "${id}" is missing.`);
        return res.json();
      })
      .then((pack) => {
        const result = validatePackIndex(pack);
        if (!result.ok) throw new Error(`Art pack "${id}" is broken: ${result.errors[0]}`);
        return pack;
      });
    p.catch(() => packs.delete(id));
    packs.set(id, p);
  }
  return packs.get(id);
}

/**
 * @param {string} ref "<pack>/<item>"
 * @returns {Promise<{ pack: object, item: object }>}
 */
export async function findItem(ref) {
  const [packId, itemId] = ref.split('/');
  const pack = await loadPack(packId);
  const item = pack.items.find((i) => i.id === itemId);
  if (!item) throw new Error(`"${ref}" is not in the art pack.`);
  return { pack, item };
}

/**
 * The sanitised SVG text of a pack item.
 * @param {string} ref "<pack>/<item>"
 * @returns {Promise<string>}
 */
export function svgText(ref) {
  if (!svgs.has(ref)) {
    const p = findItem(ref)
      .then(({ item }) => {
        if (!item.file.toLowerCase().endsWith('.svg')) throw new Error(`"${ref}" is not an SVG.`);
        return fetch(`${base()}${ref.split('/')[0]}/${item.file}`);
      })
      .then((res) => {
        if (!res.ok) throw new Error(`Could not load "${ref}".`);
        return res.text();
      })
      .then((text) => sanitizeSvg(text));
    p.catch(() => svgs.delete(ref));
    svgs.set(ref, p);
  }
  return svgs.get(ref);
}

/**
 * Swap the recolour key for a colour.
 * @param {string} svg
 * @param {string | null} color #rrggbb or null to keep the art's own colour
 */
export function recolour(svg, color) {
  if (!color) return svg;
  return svg.split(RECOLOUR_KEY).join(color).split(RECOLOUR_KEY.toUpperCase()).join(color);
}
