/**
 * Panel layout maths for the "panels" package (plan A1).
 *
 * Pure functions only: no DOM, no Fabric.js and no editor, so they can be
 * unit tested and so the page layer and the Layout tool share exactly the
 * same numbers. Every value is in page units (docs/FORMAT.md).
 *
 * The content area is the page minus MARGIN on every side, minus the title
 * bar and one gutter at the top when the page has a title bar, and minus the
 * story-text block and one gutter at the bottom when the page keeps room for
 * the narration and dialogue that another package draws.
 */

/** Blank space around the page content, in page units. */
export const MARGIN = 40;
/** Space between two panels, and between panels and the reserved blocks. */
export const GUTTER = 30;
/** Height of the coloured title bar at the top of a page. */
export const TITLE_BAR_HEIGHT = 110;
/** Height reserved at the bottom of a page for narration and dialogue. */
export const STORY_TEXT_HEIGHT = 420;

/** @typedef {{ x: number, y: number, w: number, h: number }} Rect */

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
 * @param {{ titleBar?: boolean, storyText?: boolean }} [options]
 * @returns {Rect}
 */
export function contentArea(pageSize, { titleBar = false, storyText = false } = {}) {
  const top = MARGIN + (titleBar ? TITLE_BAR_HEIGHT + GUTTER : 0);
  const bottom = MARGIN + (storyText ? STORY_TEXT_HEIGHT + GUTTER : 0);
  return {
    x: MARGIN,
    y: top,
    w: pageSize.width - MARGIN * 2,
    h: pageSize.height - top - bottom,
  };
}

/**
 * Split an area into the panels of one layout, leaving `gap` between them.
 * One panel per row/column keeps the last piece exact (its size is the
 * remainder), so panels never stick out of the area.
 * @param {Rect} area
 * @param {string} layout  "splash", "1", "2", "3" or "4"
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
      return [
        { x, y, w, h: halfH },
        { x, y: y + halfH + gap, w, h: h - halfH - gap },
      ];
    case '3':
      return [
        { x, y, w, h: halfH },
        { x, y: y + halfH + gap, w: halfW, h: h - halfH - gap },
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
 * @param {string} layout  "splash", "1", "2", "3" or "4"
 * @param {{ width: number, height: number }} pageSize
 * @param {{ titleBar?: boolean, storyText?: boolean }} [options]
 * @returns {Rect[]}
 */
export function panelsForLayout(layout, pageSize, { titleBar = false, storyText = false } = {}) {
  // A splash page is one picture edge to edge, so it never leaves room for text.
  const area = contentArea(pageSize, {
    titleBar,
    storyText: layout === 'splash' ? false : storyText,
  });
  return splitArea(area, layout, GUTTER);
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
  return {
    x: MARGIN,
    y: pageSize.height - MARGIN - STORY_TEXT_HEIGHT,
    w: pageSize.width - MARGIN * 2,
    h: STORY_TEXT_HEIGHT,
  };
}

/**
 * Small version of a layout for the preview inside a button: rectangles in a
 * 0..100 square, which the button draws as percentage widths and heights.
 * @param {string} layout
 * @returns {Rect[]}
 */
export function previewFrames(layout) {
  return splitArea({ x: 0, y: 0, w: 100, h: 100 }, layout, 6);
}
