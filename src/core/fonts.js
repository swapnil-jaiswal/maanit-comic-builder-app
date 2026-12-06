/**
 * Fonts by reference. Text objects name a font as "<pack>/<item>"
 * (docs/FORMAT.md). Font packs register the CSS family they load; until then
 * a safe fallback stack is used, so text always shows.
 */

const FALLBACK = '"Comic Neue", "Comic Sans MS", "Chalkboard SE", "Comic Relief", sans-serif';

/** @type {Map<string, string>} font reference to CSS font-family */
const families = new Map([['core/comic-body', FALLBACK]]);

/** @param {string} ref @param {string} family CSS font-family value */
export function registerFont(ref, family) {
  families.set(ref, family);
}

/** @param {string} ref @returns {string} a CSS font-family value */
export function fontFamily(ref) {
  return families.get(ref) || FALLBACK;
}

/**
 * Wait until the fonts used by these refs are loaded, so measuring and
 * export use the real font (plan B5). Missing fonts are skipped quietly.
 * @param {Iterable<string>} refs
 */
export async function ensureFonts(refs) {
  if (typeof document === 'undefined' || !document.fonts) return;
  const loads = [];
  for (const ref of new Set(refs)) {
    const first = fontFamily(ref).split(',')[0].trim();
    loads.push(document.fonts.load(`32px ${first}`).catch(() => []));
  }
  await Promise.all(loads);
}
