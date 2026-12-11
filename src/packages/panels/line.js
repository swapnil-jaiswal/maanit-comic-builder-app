/**
 * The line a panel is drawn with.
 *
 * The panel frames live on a page layer, under every object, so a background
 * picture hides the inner half of the frame's line where it meets the frame's
 * edge. That picture therefore strokes the very same line on the very same box
 * again, above itself and outside its own cache. One constant and one stroke
 * for both, so the frame drawn under the objects and the one a background
 * picture repaints on its edge can never drift apart.
 *
 * No DOM and no Fabric.js here: the caller passes a context already in page
 * coordinates, so the stroke can be tested without a canvas.
 */

/** The line every panel is drawn with, in page units. */
export const PANEL_LINE = Object.freeze({ colour: '#000000', width: 8 });

/**
 * The path a panel frame is stroked along, in page coordinates.
 *
 * Not the frame's raw box: Fabric.js puts a rect's own centre half a line
 * outside its box on the right and the bottom (the box it keeps does not
 * count half the stroke on those two sides), so the 8-unit line of a
 * fabric.Rect runs from the frame's own left and top edge to half a line past
 * its right and bottom edge. This is that path, so a copy of the line drawn
 * anywhere else lands exactly where the frame's own line does.
 * @param {{ x: number, y: number, w: number, h: number }} frame
 * @returns {{ x: number, y: number, w: number, h: number }}
 */
export function panelLinePath(frame) {
  const half = PANEL_LINE.width / 2;
  return { x: frame.x + half, y: frame.y + half, w: frame.w, h: frame.h };
}

/**
 * Stroke one panel frame exactly as the panels page layer draws it: its
 * 8-unit line, centred on the frame's own path, in page coordinates.
 * @param {CanvasRenderingContext2D} context already in page coordinates
 * @param {{ x: number, y: number, w: number, h: number }} frame
 */
export function strokePanelLine(context, frame) {
  const path = panelLinePath(frame);
  context.save();
  context.beginPath();
  context.rect(path.x, path.y, path.w, path.h);
  context.strokeStyle = PANEL_LINE.colour;
  context.lineWidth = PANEL_LINE.width;
  context.stroke();
  context.restore();
}

/**
 * The inverse of a 2D affine matrix `[a, b, c, d, e, f]`, the shape Fabric.js
 * uses. Used to step out of an object's own turn, scale and flip and back into
 * page coordinates, so a line painted from inside an object lands exactly where
 * the page layer puts it.
 * @param {number[]} matrix
 * @returns {number[]}
 */
export function invertMatrix([a, b, c, d, e, f]) {
  const det = a * d - b * c;
  if (!Number.isFinite(det) || Math.abs(det) < 1e-12) return [1, 0, 0, 1, 0, 0];
  return [d / det, -b / det, -c / det, a / det, (c * f - d * e) / det, (b * e - a * f) / det];
}
