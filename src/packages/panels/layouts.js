/**
 * Panel layout maths for the "panels" package (plan A1, page shapes piece 2).
 *
 * Pure functions only: no DOM, no Fabric.js and no editor, so they can be
 * unit tested and so the page layer and the Layout tool share exactly the
 * same numbers. Every value is in page units (docs/FORMAT.md).
 *
 * Each shape has its own four numbers (margin, gutter, title bar, story text),
 * so a Wide page does not use the Tall margins and a Square page gets a
 * shorter story box. The Tall numbers are the ones every comic made before
 * shape v3 already has, and they are unchanged.
 *
 * The content area is the page minus the margin on every side, minus the title
 * bar and one gutter at the top when the page has a title bar, and minus the
 * story-text block and one gutter at the bottom when the page keeps room for
 * the narration and dialogue that another package draws.
 */
import { PAGE_SIZES, shapeOf } from '../../format/shapes.js';

/** Blank space around the page content on a tall page, in page units. */
export const MARGIN = 40;
/** Space between two panels on a tall page, in page units. */
export const GUTTER = 30;
/** Height of the coloured title bar on a tall page, in page units. */
export const TITLE_BAR_HEIGHT = 110;
/** Height reserved for narration and dialogue on a tall page, in page units. */
export const STORY_TEXT_HEIGHT = 420;

/** @typedef {{ x: number, y: number, w: number, h: number }} Rect */
/** @typedef {{ margin: number, gutter: number, titleBar: number, storyText: number }} Metrics */

/**
 * The four numbers of each shape. Tall is the A4 page every old comic has,
 * Wide is 16:9 and gets thinner margins and a shorter story box, Square sits
 * between them.
 * @type {Readonly<Record<'tall'|'wide'|'square', Readonly<Metrics>>>}
 */
const METRICS = Object.freeze({
  tall: Object.freeze({ margin: 40, gutter: 30, titleBar: 110, storyText: 420 }),
  wide: Object.freeze({ margin: 30, gutter: 24, titleBar: 90, storyText: 200 }),
  square: Object.freeze({ margin: 36, gutter: 28, titleBar: 100, storyText: 300 }),
});

/**
 * The margins and the two reserved blocks of a page, by the shape of its size.
 * A size this version does not know gets the tall numbers.
 * @param {{ width: number, height: number } | undefined | null} pageSize
 * @returns {Metrics}
 */
export function metricsFor(pageSize) {
  return METRICS[shapeOf(pageSize)];
}

/** The layouts each shape offers, in the order the Layout tool shows them. */
export const LAYOUTS_BY_SHAPE = Object.freeze({
  tall: Object.freeze(['splash', '1', '2', '3', '4']),
  wide: Object.freeze(['splash', '1', 'w2', 'w3', 'w3b', '4']),
  square: Object.freeze(['splash', '1', 's2', '3', '4']),
});

/** How many panels each layout has; splash and "1" are one picture. */
const PANELS_IN_LAYOUT = Object.freeze({
  splash: 'splash',
  '1': '1',
  '2': '2',
  w2: '2',
  s2: '2',
  '3': '3',
  w3: '3',
  w3b: '3',
  '4': '4',
});

/** The layout of a shape that holds n panels. */
const SAME_COUNT = Object.freeze({
  tall: Object.freeze({ 2: '2', 3: '3' }),
  wide: Object.freeze({ 2: 'w2', 3: 'w3' }),
  square: Object.freeze({ 2: 's2', 3: '3' }),
});

/**
 * The layout of `toShape` that has the same number of panels as `layout`.
 * A layout the shape already offers is returned unchanged, so a page keeps
 * its exact template when it is converted and converted back.
 * @param {string} layout
 * @param {'tall'|'wide'|'square'} [toShape]
 * @returns {string}
 */
export function layoutFor(layout, toShape = 'tall') {
  const count = PANELS_IN_LAYOUT[layout];
  if (!count) throw new Error(`Unknown layout "${layout}"`);
  const shape = LAYOUTS_BY_SHAPE[toShape] ? toShape : 'tall';
  if (LAYOUTS_BY_SHAPE[shape].includes(layout)) return layout;
  if (count === 'splash' || count === '1' || count === '4') return count;
  return SAME_COUNT[shape][count];
}

/**
 * Does this layout leave room for the narration and dialogue block?
 * Splash pages are one big picture, so they take the whole area.
 * @param {string} layout
 * @returns {boolean}
 */
export function reservesStoryText(layout) {
  return layout !== 'splash';
}

/**
 * The area panels may use, after margins, the title bar and reserved text.
 * @param {{ width: number, height: number }} pageSize
 * @param {{ titleBar?: boolean, storyText?: boolean, metrics?: Metrics }} [options]
 * @returns {Rect}
 */
export function contentArea(pageSize, { titleBar = false, storyText = false, metrics = metricsFor(pageSize) } = {}) {
  const top = metrics.margin + (titleBar ? metrics.titleBar + metrics.gutter : 0);
  const bottom = metrics.margin + (storyText ? metrics.storyText + metrics.gutter : 0);
  return {
    x: metrics.margin,
    y: top,
    w: pageSize.width - metrics.margin * 2,
    h: pageSize.height - top - bottom,
  };
}

/**
 * Split an area into the panels of one layout, leaving `gap` between them.
 * One panel per row/column keeps the last piece exact (its size is the
 * remainder), so panels never stick out of the area.
 * @param {Rect} area
 * @param {string} layout  one of the nine keys of PANELS_IN_LAYOUT
 * @param {number} gap
 * @returns {Rect[]}
 */
function splitArea(area, layout, gap) {
  const { x, y, w, h } = area;
  const halfH = (h - gap) / 2;
  const halfW = (w - gap) / 2;
  switch (layout) {
    case 'splash':
    case '1':
      return [{ x, y, w, h }];
    case '2':
    case 's2':
      return [
        { x, y, w, h: halfH },
        { x, y: y + halfH + gap, w, h: h - halfH - gap },
      ];
    case 'w2':
      return [
        { x, y, w: halfW, h },
        { x: x + halfW + gap, y, w: w - halfW - gap, h },
      ];
    case '3':
      return [
        { x, y, w, h: halfH },
        { x, y: y + halfH + gap, w: halfW, h: h - halfH - gap },
        { x: x + halfW + gap, y: y + halfH + gap, w: w - halfW - gap, h: h - halfH - gap },
      ];
    case 'w3': {
      // Three across (docs/FORMAT.md): three equal columns side by side, each
      // the full content height, with one gutter between them. The last column
      // takes the remainder so the row ends exactly at the content edge.
      const colW = (w - gap * 2) / 3;
      return [
        { x, y, w: colW, h },
        { x: x + colW + gap, y, w: colW, h },
        { x: x + colW * 2 + gap * 2, y, w: w - colW * 2 - gap * 2, h },
      ];
    }
    case 'w3b':
      return [
        { x, y, w: halfW, h },
        { x: x + halfW + gap, y, w: w - halfW - gap, h: halfH },
        { x: x + halfW + gap, y: y + halfH + gap, w: w - halfW - gap, h: h - halfH - gap },
      ];
    case '4':
      return [
        { x, y, w: halfW, h: halfH },
        { x: x + halfW + gap, y, w: w - halfW - gap, h: halfH },
        { x, y: y + halfH + gap, w: halfW, h: h - halfH - gap },
        { x: x + halfW + gap, y: y + halfH + gap, w: w - halfW - gap, h: h - halfH - gap },
      ];
    default:
      throw new Error(`Unknown layout "${layout}"`);
  }
}

/**
 * The rectangles of the panels for a layout, without ids.
 * @param {string} layout  one of the layouts of the page's shape
 * @param {{ width: number, height: number }} pageSize
 * @param {{ titleBar?: boolean, storyText?: boolean }} [options]
 * @returns {Rect[]}
 */
export function panelsForLayout(layout, pageSize, { titleBar = false, storyText = false } = {}) {
  const metrics = metricsFor(pageSize);
  // A splash page is one picture edge to edge, so it never leaves room for text.
  const area = contentArea(pageSize, {
    titleBar,
    storyText: layout === 'splash' ? false : storyText,
    metrics,
  });
  return splitArea(area, layout, metrics.gutter);
}

/**
 * The rectangle reserved at the bottom of a page for narration and dialogue,
 * so the narration package can use the same numbers. Splash pages have none.
 * @param {{ width: number, height: number }} pageSize
 * @param {string} layout
 * @returns {Rect | null}
 */
export function storyTextBox(pageSize, layout) {
  if (!reservesStoryText(layout)) return null;
  const metrics = metricsFor(pageSize);
  return {
    x: metrics.margin,
    y: pageSize.height - metrics.margin - metrics.storyText,
    w: pageSize.width - metrics.margin * 2,
    h: metrics.storyText,
  };
}

/**
 * A small drawing of a layout for its button. The frames are in one unit
 * where the longest side of the page is 100, so the drawing keeps the aspect
 * of the shape (a Wide preview is wider than it is tall).
 * @param {string} layout
 * @param {'tall'|'wide'|'square'} [shape]
 * @returns {Rect[]}
 */
export function previewFrames(layout, shape = 'tall') {
  const pageSize = PAGE_SIZES[shape] || PAGE_SIZES.tall;
  const scale = 100 / Math.max(pageSize.width, pageSize.height);
  const box = { x: 0, y: 0, w: pageSize.width * scale, h: pageSize.height * scale };
  return splitArea(box, layoutFor(layout, shape), 6);
}
