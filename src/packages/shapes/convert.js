/**
 * Plane geometry of changing a comic's page shape (page shapes piece 4).
 *
 * planConversion(comic, toShape) answers one question: if this comic became
 * Wide (or Square, or Tall), where would every panel and every object go? It
 * changes nothing and touches no DOM — the command of piece 6 applies the
 * plan, Undo reverses it, and the dialog of piece 14 previews it. That is why
 * the result is a list of small patches (the fields that really change) rather
 * than whole objects: the size budget is charged for the difference.
 *
 * The rules are plan v2 section 4, rules 1 to 5:
 *
 * 1. Frames are effectivePanels. Saved panels keep their ids. A set that is
 *    the shape's own template is mapped by count to the new shape's template;
 *    a set a child arranged by hand is re-flowed into a grid of equal cells
 *    that suits the new content area (reflow.js), read row by row. Implicit
 *    frames stay implicit: the page keeps `panels: []` and only its layout
 *    changes.
 * 2. An object follows the panel it belongs to (its panelId, or else the frame
 *    that holds it, plan C3), and a background or a picture across the page
 *    follows the page content area. Each move is a uniform, centred
 *    contain-fit, so nothing is stretched. The one exception is a hand-arranged
 *    page that is re-flowed: its panels get new cells, and an object of one is
 *    scaled by the area ratio of its panel into its cell — cut down only until
 *    its turned box fits the cell — with its centre keeping its fractional
 *    place inside the panel (fit.js), so a tall panel's words stay readable in
 *    a short wide cell.
 * 3. Text is what a child notices: fontSize and the bubble tail are scaled by
 *    the same factor, and the font is clamped to 8..400. `null` (shrink to fit)
 *    stays null. On a re-flowed page a font that was 18 or more before is never
 *    left below 18; the box keeps its computed size, and the overflow checker
 *    warns when the bigger words no longer fit.
 * 4. An object bigger than the whole new page is scaled down until it fits,
 *    font and tail by the same extra factor, and every object keeps at least
 *    min(40, w, h) units of its turned box on the page. Turned boxes are
 *    measured about the top-left corner with the bubble tail included.
 * 5. Boxes are rounded to one decimal, never smaller than 0.1, and a rounding
 *    that would spoil the proportions by more than 1% re-derives a side from
 *    the one the grid can hold: the height from the rounded width on a plain
 *    page (as it always did), the longer side from the rounded shorter one in
 *    a cell, where rounding must not grow a box out of its panel -- a side
 *    under a page unit included.
 *
 * Warnings are piece 5's work (shapes/overflow.js): this file only calls the
 * checker it is given.
 */

import { newId } from '../../format/comic.js';
import { PAGE_SIZES, SHAPES, shapeOf } from '../../format/shapes.js';
import { effectivePanels, frameOf } from '../panels/effective.js';
import { isPanelColour, panelBox } from '../panels/isColour.js';
import {
  contentArea, layoutFor, metricsFor, panelsForLayout, reservesStoryText,
} from '../panels/layouts.js';
import { rotatedBounds, roundBox, visibleShift } from './bounds.js';
import { READABLE_FONT_SIZE, reflowFit } from './fit.js';
import { reflowPanels } from './reflow.js';

/** The font range a converted text object stays in (format limits). */
const MIN_FONT_SIZE = 8;
const MAX_FONT_SIZE = 400;
/** How far, in page units, saved panels may sit from a template and still be that template. */
const TEMPLATE_SLACK = 1;
/** The spared room a last-resort shrink keeps, in page units, so rounding cannot undo it. */
const ROUND_SLACK = 0.1;
/**
 * The smallest side a stored box may have, in page units: the one-decimal grid
 * cannot go below it, so a box at the minimum cannot be shrunk any further.
 */
const MIN_BOX_SIZE = 0.1;
/**
 * How many times a too-big box is shrunk before its cell is given up on.
 * Rounding a shrunk box back onto the tenth grid can leave it a hair too big,
 * so the shrink is re-measured and repeated; a box that reaches the 0.1
 * minimum or stops getting smaller ends the loop at once.
 */
const SHRINK_ROUNDS = 12;

/** @typedef {{ x: number, y: number, w: number, h: number }} Box */
/** @typedef {{ id: string | null, x: number, y: number, w: number, h: number }} Frame */
/**
 * @typedef {{ pageId: string, pageNumber: number, kind: string, objectId?: string }} Warning
 */
/**
 * What the checker of piece 5 is told: the whole plan, so it can measure the
 * new story box, the new fonts and the new page.
 * @typedef {{ comic: object, fromShape: string, toShape: string, pageSize: { width: number, height: number }, pages: object[] }} CheckContext
 */

/**
 * Plan a change of page shape. Pure: the comic is only read.
 *
 * @param {object} comic a format v3 comic
 * @param {'tall'|'wide'|'square'} toShape
 * @param {(context: CheckContext) => Warning[]} [check] filled in by piece 5;
 *   by default a conversion makes no warnings
 * @returns {{ pageSize: { width: number, height: number }, pages: object[], warnings: Warning[] } | null}
 *   null when the comic already has that shape (plan C4: choosing the current
 *   shape is a no-op)
 */
export function planConversion(comic, toShape, check = () => []) {
  if (!SHAPES.includes(toShape)) throw new Error(`Unknown page shape "${toShape}"`);
  const fromShape = shapeOf(comic && comic.page);
  if (toShape === fromShape) return null;
  const pageSize = { ...PAGE_SIZES[toShape] };
  const pages = (comic.pages || []).map((page) => convertPage(comic, page, toShape, pageSize));
  const warnings = check({ comic, fromShape, toShape, pageSize, pages });
  return { pageSize, pages, warnings: Array.isArray(warnings) ? warnings : [] };
}

/**
 * One page of the plan.
 * @param {object} comic
 * @param {object} page
 * @param {'tall'|'wide'|'square'} toShape
 * @param {{ width: number, height: number }} pageSize the new page size
 * @returns {{ pageId: string, layout: string, panels: Frame[], objects: Array<{ id: string, patch: object }> }}
 */
function convertPage(comic, page, toShape, pageSize) {
  const titleBar = Boolean(page && page.titleBar);
  const oldLayout = page && typeof page.layout === 'string' ? page.layout : '1';
  const layout = layoutForShape(oldLayout, toShape);
  const saved = page && Array.isArray(page.panels) ? page.panels : [];
  const sourceFrames = effectivePanels(comic, page);
  const template = panelsForLayout(layout, pageSize, {
    titleBar,
    storyText: reservesStoryText(layout),
  });
  const custom = saved.length > 0 && !matchesTemplate(saved, comic.page, oldLayout, titleBar);
  const panels = custom
    // A hand-arranged page is read row by row and put back into a grid of
    // equal cells that suits the new content area, so the page looks tidy in
    // the new shape instead of keeping boxes made for the old one.
    ? reflowPanels(
      saved,
      contentArea(pageSize, { titleBar, storyText: reservesStoryText(layout) }),
      metricsFor(pageSize).gutter,
    )
    : saved.length
      // A panel the page did not have keeps its place with a fresh id: every
      // layout keeps its panel count today, but a template with one panel more
      // must not crash the whole change (review fix 6).
      ? template.map((frame, i) => ({ id: saved[i] ? saved[i].id : newId('panel'), ...roundBox(frame) }))
      : [];
  // Objects are placed against the template itself (not its rounded copy) so
  // a whole page of objects keeps one consistent transform.
  const destinationFrames = custom ? panels : template;
  const pageTransform = containFit(
    contentArea(comic.page, { titleBar, storyText: reservesStoryText(oldLayout) }),
    contentArea(pageSize, { titleBar, storyText: reservesStoryText(layout) }),
  );
  const objects = (page && Array.isArray(page.objects) ? page.objects : []).map((object) => {
    const index = frameIndexOf(object, sourceFrames);
    const frame = index >= 0 && destinationFrames[index] ? destinationFrames[index] : null;
    // A panel colour is a fill of its panel, not artwork: it is refitted to
    // the new frame with the same inset (panelBox) instead of being
    // contain-fitted with it, which would scale the inset (leaving a band of
    // page white inside the frame) or spill past the frame on the other page.
    if (frame && isPanelColour(object)) {
      return { id: object.id, patch: roundBox(panelBox(frame)) };
    }
    // A hand-arranged page keeps objects balanced and readable: by area rather
    // than by the letterbox of the old panel into the new cell, kept inside
    // the cell, and a font that was readable stays readable (fit.js).
    const transform = frame
      ? (custom ? reflowFit(object, sourceFrames[index], frame) : containFit(sourceFrames[index], frame))
      : pageTransform;
    const options = frame && custom ? { cell: frame, fontFloor: READABLE_FONT_SIZE } : {};
    return { id: object.id, patch: convertObject(object, transform, pageSize, options) };
  });
  return { pageId: page.id, layout, panels, objects };
}

/**
 * The layout of the new shape with the same number of panels. A layout this
 * version does not know (only a hand-edited file) becomes the one-panel page
 * rather than throwing at a child.
 * @param {string} layout
 * @param {'tall'|'wide'|'square'} toShape
 * @returns {string}
 */
function layoutForShape(layout, toShape) {
  try {
    return layoutFor(layout, toShape);
  } catch {
    return '1';
  }
}

/**
 * @param {Boxed} object
 * @param {Frame[]} frames
 * @returns {number} the index of the frame the object belongs to, or -1
 */
function frameIndexOf(object, frames) {
  if (!Array.isArray(frames) || frames.length === 0) return -1;
  if (object && typeof object.panelId === 'string') {
    const index = frames.findIndex((frame) => frame.id === object.panelId);
    if (index >= 0) return index;
  }
  return frameOf(object, frames);
}

/**
 * A uniform, centred contain-fit of one rectangle into another.
 * `{ s, ox, oy }` maps a point with x' = ox + x * s and y' = oy + y * s.
 * @param {Box} src
 * @param {Box} dst
 * @returns {{ s: number, ox: number, oy: number }}
 */
function containFit(src, dst) {
  const sw = Math.abs(Number(src.w)) || 1e-6;
  const sh = Math.abs(Number(src.h)) || 1e-6;
  const s = Math.min(dst.w / sw, dst.h / sh);
  if (!Number.isFinite(s) || s <= 0) {
    return { s: 1, ox: Number(dst.x) - Number(src.x), oy: Number(dst.y) - Number(src.y) };
  }
  return {
    s,
    ox: dst.x + (dst.w - sw * s) / 2 - src.x * s,
    oy: dst.y + (dst.h - sh * s) / 2 - src.y * s,
  };
}

/**
 * Do these saved panels sit where the page's own layout would put them?
 * @param {Array<Box & { id?: string }>} panels
 * @param {{ width: number, height: number }} pageSize the page's current size
 * @param {string} layout
 * @param {boolean} titleBar
 * @returns {boolean}
 */
function matchesTemplate(panels, pageSize, layout, titleBar) {
  let template;
  try {
    template = panelsForLayout(layout, pageSize, { titleBar, storyText: reservesStoryText(layout) });
  } catch {
    return false;
  }
  if (template.length !== panels.length) return false;
  return panels.every((panel, i) => {
    const frame = template[i];
    return Math.abs(panel.x - frame.x) <= TEMPLATE_SLACK &&
      Math.abs(panel.y - frame.y) <= TEMPLATE_SLACK &&
      Math.abs(panel.w - frame.w) <= TEMPLATE_SLACK &&
      Math.abs(panel.h - frame.h) <= TEMPLATE_SLACK;
  });
}

/**
 * @typedef {{ cell?: Box | null, fontFloor?: number | null }} ConvertOptions
 *   `cell`: the new cell of a re-flowed panel; the object's turned box is kept
 *   inside it. `fontFloor`: a font that was at least this big before the change
 *   is never left below it.
 */

/**
 * Where one object goes: its box scaled, fitted to the page if it is bigger
 * than the page, pulled back on the page when too little of it would show, and
 * rounded. Font and tail follow every scale factor, so the bubble still holds
 * its words.
 * @param {object} object
 * @param {{ s: number, ox: number, oy: number }} transform
 * @param {{ width: number, height: number }} pageSize
 * @param {ConvertOptions} [options] set for an object of a re-flowed panel
 * @returns {object} the fields that change (always x, y, w and h)
 */
function convertObject(object, transform, pageSize, options = {}) {
  const rotation = Number(object.rotation) || 0;
  const tail = object.type === 'bubble' && object.tail && typeof object.tail === 'object'
    ? { x: (Number(object.tail.x) || 0) * transform.s, y: (Number(object.tail.y) || 0) * transform.s }
    : null;
  const hadFont = typeof object.fontSize === 'number' && Number.isFinite(object.fontSize);
  let fontSize = hadFont ? clampFont(object.fontSize * transform.s) : null;
  let x = transform.ox + (Number(object.x) || 0) * transform.s;
  let y = transform.oy + (Number(object.y) || 0) * transform.s;
  let w = Math.abs(Number(object.w) || 0) * transform.s;
  let h = Math.abs(Number(object.h) || 0) * transform.s;

  // Rule 4a: an object bigger than the page is scaled down until it fits, and
  // the words inside it shrink by the same extra factor.
  const grown = rotatedBounds({ x, y, w, h, rotation, tail });
  if (grown.w > pageSize.width || grown.h > pageSize.height) {
    const extra = Math.min(pageSize.width / grown.w, pageSize.height / grown.h);
    if (Number.isFinite(extra) && extra > 0 && extra < 1) {
      w *= extra;
      h *= extra;
      if (fontSize !== null) fontSize = clampFont(fontSize * extra);
      if (tail) {
        tail.x *= extra;
        tail.y *= extra;
      }
      const fitted = rotatedBounds({ x, y, w, h, rotation, tail });
      if (fitted.x < 0) x -= fitted.x;
      if (fitted.y < 0) y -= fitted.y;
      if (fitted.x + fitted.w > pageSize.width) x -= fitted.x + fitted.w - pageSize.width;
      if (fitted.y + fitted.h > pageSize.height) y -= fitted.y + fitted.h - pageSize.height;
    }
  }

  // Rule 5: rounding, then rule 4b on the rounded box, so rounding can never
  // shave the last units off the page. An object of a re-flowed panel is
  // rounded inward, the way fit.js measured it: the shorter side is floored and
  // the longer one is taken from it, so rounding cannot round the box past its
  // cell the way taking the height from the rounded width would. The long side
  // is still rounded to the nearest tenth, so it can gain half a tenth, and a
  // side under the 0.1 minimum is raised to it -- nudgeInside below catches a
  // box that grew and no longer fits.
  const box = roundBox({ x, y, w, h }, { inward: Boolean(options.cell) });
  if (fontSize !== null) fontSize = round1(fontSize);
  const roundedTail = tail ? { x: round1(tail.x), y: round1(tail.y) } : null;
  // A re-flowed panel's object stays inside its own cell: the fractional place
  // it kept can leave a box near the panel's edge outside, and a cell is not
  // the page. Rounding away from the edge keeps the one-decimal box inside.
  if (options.cell) nudgeInside(box, { rotation, tail: roundedTail }, options.cell);
  // "Balanced and readable": words that were readable before are not left
  // small. The box keeps the size computed above, so nothing is stretched; if
  // the bigger words no longer fit, the overflow checker warns in the preview.
  if (fontSize !== null && options.fontFloor && Number(object.fontSize) >= options.fontFloor &&
      fontSize < options.fontFloor) {
    fontSize = options.fontFloor;
  }
  const shift = visibleShift({ ...box, rotation, tail: roundedTail }, pageSize);
  if (shift.dx) box.x = inward(box.x + shift.dx, shift.dx);
  if (shift.dy) box.y = inward(box.y + shift.dy, shift.dy);

  const patch = { x: box.x, y: box.y, w: box.w, h: box.h };
  if (hadFont && object.fontSize !== fontSize) patch.fontSize = fontSize;
  if (roundedTail && (roundedTail.x !== (Number(object.tail.x) || 0) ||
      roundedTail.y !== (Number(object.tail.y) || 0))) {
    patch.tail = roundedTail;
  }
  return patch;
}

/**
 * Keep a rounded box's turned outline (tail included) inside `cell`, rounding
 * away from the edge it crossed so the one-decimal box never spills.
 *
 * When the outline is still bigger than the cell -- fit.js caps the scale but
 * rounding can regrow a very thin box, and a box the page rule already scaled
 * can arrive already too big -- the box and its tail are shrunk about the box
 * centre until they fit, and only then centred. Shrinking is the last resort
 * (a broken file must still not paint outside its panel); an outline that even
 * that cannot fit is centred and left as it is.
 * @param {Box} box  moved in place
 * @param {{ rotation: number, tail: { x: number, y: number } | null }} shape  its tail is scaled in place too
 * @param {Box} cell
 */
function nudgeInside(box, shape, cell) {
  let bounds = rotatedBounds({ ...box, rotation: shape.rotation, tail: shape.tail });
  const over = (span, room) => span > room + 1e-6;
  // Shrink, re-measure, shrink again: rounding a shrunk box back onto the
  // tenth grid can leave it a hair too big, and a box that reached the 0.1
  // minimum cannot shrink at all (then it is centred below and left as it is).
  for (let round = 0; round < SHRINK_ROUNDS &&
    (over(bounds.w, Number(cell.w)) || over(bounds.h, Number(cell.h))); round += 1) {
    const room = Math.min(
      (Number(cell.w) - ROUND_SLACK) / Math.max(bounds.w, 1e-6),
      (Number(cell.h) - ROUND_SLACK) / Math.max(bounds.h, 1e-6),
    );
    if (!(room < 1)) break; // it already fits, or the cell has no room at all
    if (!shrinkAboutCentre(box, shape, Math.max(1e-3, room))) break;
    bounds = rotatedBounds({ ...box, rotation: shape.rotation, tail: shape.tail });
  }
  for (const axis of ['x', 'y']) {
    const size = axis === 'x' ? 'w' : 'h';
    const start = bounds[axis];
    const limit = Number(cell[axis]);
    const room = Number(cell[size]);
    const span = bounds[size];
    if (!(room > 0)) continue;
    if (span > room + 1e-6) {
      // Centre the outline, not a box that starts at the outline's start: a
      // turned object or a bubble with a tail starts above/left of its own
      // origin, so move the box by the measured difference between where its
      // outline starts now and where the centred outline must start.
      box[axis] = round1(box[axis] + limit + (room - span) / 2 - start);
    } else if (start < limit - 1e-6) {
      box[axis] = inward(box[axis] + (limit - start), 1);
    } else if (start + span > limit + room + 1e-6) {
      box[axis] = inward(box[axis] - (start + span - limit - room), -1);
    }
  }
}

/**
 * Shrink a rounded box and its tail by `k` about the box centre, on the one-
 * decimal grid every box is stored on, keeping one factor for both sides.
 *
 * The factor is taken from the SHORTER side, floored to its tenth, and the
 * longer side is derived from that factor -- roundBox's inward rule, which is
 * what a box that has to stay inside a cell needs. A tenth of the short side is
 * the whole side, so the grid cannot hold it any closer, and keeping it as the
 * one that is rounded means the long side's own tenth can never be turned into
 * a size error on the short side. Taking the factor from the width (what this
 * did before) stretched every flat object: a 1000 x 1.5 drawing came back 2.7%
 * off its shape (review fix 4).
 *
 * When the shorter side is already at the 0.1 minimum the grid cannot hold the
 * shape, so the longer side takes the factor the shrink asked for and the
 * minimum is accepted (a 0.1 box is as small as a stored box goes).
 *
 * @param {Box} box  changed in place
 * @param {{ tail: { x: number, y: number } | null }} shape  its tail changed in place
 * @param {number} k  the factor to shrink by, less than 1
 * @returns {boolean} whether the box got smaller; false when it is at the minimum
 */
function shrinkAboutCentre(box, shape, k) {
  const had = { w: box.w, h: box.h };
  const cx = box.x + box.w / 2;
  const cy = box.y + box.h / 2;
  const across = had.w <= had.h ? 'w' : 'h';
  const along = across === 'w' ? 'h' : 'w';
  let short = floor1(had[across] * k);
  let s = k;
  if (short < MIN_BOX_SIZE) {
    // No tenth of the shorter side is left: it stops at the minimum and the
    // longer side keeps the factor the shrink asked for, so the shape is lost
    // only because the grid cannot hold it.
    short = MIN_BOX_SIZE;
  } else {
    // One factor for both sides, and it is the one that can be stored.
    s = short / had[across];
  }
  const long = Math.max(MIN_BOX_SIZE, floor1(had[along] * s));
  const w = across === 'w' ? short : long;
  const h = across === 'h' ? short : long;
  if (!(w < had.w - 1e-9) && !(h < had.h - 1e-9)) return false;
  box.w = w;
  box.h = h;
  box.x = round1(cx - w / 2);
  box.y = round1(cy - h / 2);
  if (shape.tail) {
    shape.tail.x = toward0(shape.tail.x * s);
    shape.tail.y = toward0(shape.tail.y * s);
  }
  return true;
}

/**
 * @param {number} size
 * @returns {number} the size inside the format's 8..400 range
 */
function clampFont(size) {
  if (!Number.isFinite(size)) return MIN_FONT_SIZE;
  return Math.min(MAX_FONT_SIZE, Math.max(MIN_FONT_SIZE, size));
}

/**
 * Move a coordinate by a shift and keep one decimal, rounding away from the
 * page edge so the object never ends up less visible than the shift made it.
 * @param {number} value
 * @param {number} direction the shift that was applied
 * @returns {number}
 */
function inward(value, direction) {
  const scaled = value * 10;
  if (direction > 0) return Math.ceil(scaled - 1e-6) / 10;
  return Math.floor(scaled + 1e-6) / 10;
}

/**
 * @param {number} v
 * @returns {number} v rounded to one decimal
 */
function round1(v) {
  return Math.round(v * 10) / 10;
}

/**
 * @param {number} v
 * @returns {number} v rounded down to one decimal
 */
function floor1(v) {
  return Math.floor(v * 10 + 1e-9) / 10;
}

/**
 * @param {number} v
 * @returns {number} v rounded to one decimal, towards zero
 */
function toward0(v) {
  return (v < 0 ? Math.ceil(v * 10 - 1e-9) : Math.floor(v * 10 + 1e-9)) / 10;
}
