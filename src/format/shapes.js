/**
 * Page shapes: Tall, Wide and Square.
 *
 * A comic's page size is the only thing that differs between the shapes; every
 * coordinate in the format is in page units, so a page that is 1760 x 990 is
 * read exactly like a 1240 x 1754 one. This file is deliberately standalone
 * (no import from comic.js) so that both the format and the packages can ask
 * about a page without a cycle.
 *
 * Tall is A4 at 150 dpi and is what every comic made before shape v3 has.
 * Wide is 16:9, for the old laptop's screen and for printing landscape.
 * Square is for a cover or a one-picture page.
 */

/** @typedef {{ width: number, height: number }} PageSize */

/** The shapes in the order the chooser shows them; the first is the default. */
export const SHAPES = Object.freeze(['tall', 'wide', 'square']);

/** The one page size of each shape, in page units. */
export const PAGE_SIZES = Object.freeze({
  tall: Object.freeze({ width: 1240, height: 1754 }),
  wide: Object.freeze({ width: 1760, height: 990 }),
  square: Object.freeze({ width: 1240, height: 1240 }),
});

/**
 * The shape of a page. A size this version does not know is reported as
 * 'tall', which is what such a page was made with (validateComic still says
 * the size is wrong; this only picks a layout set to draw with).
 * @param {PageSize|undefined|null} page
 * @returns {'tall'|'wide'|'square'}
 */
export function shapeOf(page) {
  if (!isObj(page)) return 'tall';
  for (const shape of SHAPES) {
    const size = PAGE_SIZES[shape];
    if (page.width === size.width && page.height === size.height) return shape;
  }
  return 'tall';
}

/**
 * Is this page one of the three sizes this version can save and open?
 * @param {PageSize|undefined|null} page
 * @returns {boolean}
 */
export function isKnownPageSize(page) {
  if (!isObj(page)) return false;
  return SHAPES.some((shape) => {
    const size = PAGE_SIZES[shape];
    return page.width === size.width && page.height === size.height;
  });
}

/**
 * The three sizes in words, for the one error message a wrong page gets:
 * "1240 x 1754, 1760 x 990 or 1240 x 1240".
 * @returns {string}
 */
export function pageSizeChoices() {
  const parts = SHAPES.map((shape) => `${PAGE_SIZES[shape].width} x ${PAGE_SIZES[shape].height}`);
  return `${parts.slice(0, -1).join(', ')} or ${parts[parts.length - 1]}`;
}

/**
 * @param {unknown} v
 * @returns {boolean} a plain object (not an array, not null)
 */
function isObj(v) {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}
