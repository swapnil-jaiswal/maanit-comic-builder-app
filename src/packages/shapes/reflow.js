/**
 * Re-flow of hand-arranged panels when a page changes shape (change shape
 * follow-up, plan D1 and D2).
 *
 * A child who dragged their own panels into place expects the page to look
 * tidy in the new shape, not to keep a set of boxes that were made for the old
 * one. So the panels are read the way a child reads a comic — row by row, left
 * to right — and then put back into a grid of equal cells that suits the new
 * content area. Nothing here looks at the old sizes except to decide which
 * panels share a row.
 *
 * Three small pure functions, no DOM and no editor:
 *
 * - readingOrder(panels): the order a child reads them in (plan D1).
 * - chooseGrid(count, area, gutter): how many columns and rows (plan D2).
 * - reflowPanels(panels, area, gutter): the new frames, in the order the
 *   panels came in, ids kept, every box rounded the way plan rule 5 asks.
 *
 * Cells end up shaped like small copies of the page: the grid is scored by
 * |ln(cellAspect / areaAspect)| and the lowest score wins. Grids that score
 * the same are a draw, and a draw goes to fewer columns — a stacked page reads
 * easier and matches the two-panel template.
 *
 * Plan D2 asks for a 0.05 band around the best score, with a draw going to
 * fewer columns. That band cannot be honoured as written and is applied to
 * exact draws only: on a Wide page two panels score 0.7074 as one row and
 * 0.7277 stacked, so any slack wider than 0.02 would make two panels on Wide
 * stack — while D2 itself asks for one row there ("2 on Wide: 2 cols x 1 row")
 * and the re-flow test says the same.
 */

import { roundBox } from './bounds.js';

/** Two scores this close are the same score (floating point noise only). */
const TIE = 1e-9;
/** A cell may never be smaller than this (plan rule 5). */
const MIN_SIZE = 0.1;

/** @typedef {{ x: number, y: number, w: number, h: number }} Box */
/** @typedef {{ id: string | null, x: number, y: number, w: number, h: number }} Frame */
/** @typedef {{ start: number, size: number }} Span */

/**
 * @param {unknown} v
 * @returns {number} the number, or 0 for anything that is not a finite number
 */
function num(v) {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}

/**
 * The order a child reads the panels in (plan D1): the top of the panels is
 * sorted, a panel whose top is within half the row's own height of the row's
 * first top joins that row, and each row is then read left to right. So
 * a tall panel on the right that starts level with the top-left panel is read
 * second, which is how the eye goes.
 *
 * The tolerance belongs to the row, not to the page: one thin leftover strip at
 * the bottom of a page must not shrink the tolerance of the row above it, which
 * would split two panels that a child sees as side by side.
 * @param {Array<Box & { id?: string }>} panels
 * @returns {number[]} indices into `panels`, in reading order
 */
export function readingOrder(panels) {
  const list = Array.isArray(panels) ? panels : [];
  if (list.length === 0) return [];
  const rows = list.map((panel, index) => ({
    index,
    x: num(panel && panel.x),
    y: num(panel && panel.y),
    h: Math.abs(num(panel && panel.h)),
  }));
  const byTop = [...rows].sort(compareRows);
  const order = [];
  let row = [];
  let rowTop = null;
  let tolerance = 0;

  const flush = () => {
    row.sort(compareRow);
    for (const entry of row) order.push(entry.index);
    row = [];
  };

  for (const entry of byTop) {
    if (rowTop === null || entry.y > rowTop + tolerance) {
      flush();
      rowTop = entry.y;
      tolerance = entry.h / 2;
    }
    row.push(entry);
  }
  flush();
  return order;
}

/**
 * Reading order inside one row: left to right is what the child reads, so a
 * small difference in tops never puts the right-hand panel first.
 * @param {{ x: number, y: number, index: number }} a
 * @param {{ x: number, y: number, index: number }} b
 * @returns {number}
 */
function compareRow(a, b) {
  if (Math.abs(a.x - b.x) > 1e-9) return a.x - b.x;
  if (Math.abs(a.y - b.y) > 1e-9) return a.y - b.y;
  return a.index - b.index;
}

/**
 * @param {{ x: number, y: number, index: number }} a
 * @param {{ x: number, y: number, index: number }} b
 * @returns {number}
 */
function compareRows(a, b) {
  if (Math.abs(a.y - b.y) > 1e-9) return a.y - b.y;
  if (Math.abs(a.x - b.x) > 1e-9) return a.x - b.x;
  return a.index - b.index;
}

/**
 * The grid for `count` panels in `area` (plan D2). Every column count is tried
 * and scored by how close its cell is in shape to the whole content area; the
 * last column and the last row take the remainder, so the grid ends exactly on
 * the content edge (the splitArea rule of layouts.js).
 * @param {number} count  how many panels (1 to 12 in the format)
 * @param {Box} area  the new content area
 * @param {number} [gutter]  the shape's own gutter, in page units
 * @returns {{ cols: number, rows: number }}
 */
export function chooseGrid(count, area, gutter = 0) {
  const total = Math.max(1, Math.floor(num(count)));
  const w = Math.max(Math.abs(num(area && area.w)), MIN_SIZE);
  const h = Math.max(Math.abs(num(area && area.h)), MIN_SIZE);
  const gap = Math.max(num(gutter), 0);
  const areaAspect = w / h;
  let best = null;
  for (let cols = 1; cols <= total; cols++) {
    const rows = Math.ceil(total / cols);
    const cellW = (w - (cols - 1) * gap) / cols;
    const cellH = (h - (rows - 1) * gap) / rows;
    // A gutter wider than the area leaves no cell at all: another count wins.
    if (!(cellW > 0) || !(cellH > 0)) continue;
    const score = Math.abs(Math.log(cellW / cellH / areaAspect));
    // Tried from the fewest columns up, so an exact draw keeps the stacked grid.
    if (!best || score < best.score - TIE) best = { cols, rows, score };
  }
  return best ? { cols: best.cols, rows: best.rows } : { cols: 1, rows: total };
}

/**
 * The new frames of a hand-arranged page (plan D2): the panels are placed into
 * the chosen grid in reading order, and the result is returned in the SAME
 * order as `panels` so every object keeps the panel it had (convert.js looks a
 * frame up by its index). A shorter last row shares the full width, so no cell
 * is left empty.
 * @param {Array<Box & { id?: string }>} panels  the page's saved panels
 * @param {Box} area  the new content area
 * @param {number} [gutter]  the shape's own gutter, in page units
 * @returns {Frame[]}
 */
export function reflowPanels(panels, area, gutter = 0) {
  const list = Array.isArray(panels) ? panels : [];
  if (list.length === 0) return [];
  const box = {
    x: num(area && area.x),
    y: num(area && area.y),
    w: Math.max(Math.abs(num(area && area.w)), MIN_SIZE),
    h: Math.max(Math.abs(num(area && area.h)), MIN_SIZE),
  };
  const gap = Math.max(num(gutter), 0);
  const { cols, rows } = chooseGrid(list.length, box, gap);
  const order = readingOrder(list);
  const heights = split(box.y, box.h, rows, gap);
  const frames = new Array(list.length);

  for (let row = 0; row < rows; row++) {
    const inRow = order.slice(row * cols, (row + 1) * cols);
    if (inRow.length === 0) break;
    const widths = split(box.x, box.w, inRow.length, gap);
    inRow.forEach((index, column) => {
      const panel = list[index];
      frames[index] = {
        id: typeof (panel && panel.id) === 'string' ? panel.id : null,
        // A cell is a box every object in it has to stay inside, so it is
        // rounded inward: the longer side from the rounded shorter one.
        ...roundBox({
          x: widths[column].start,
          y: heights[row].start,
          w: widths[column].size,
          h: heights[row].size,
        }, { inward: true }),
      };
    });
  }
  return frames;
}

/**
 * `parts` pieces along one axis, `gap` between them, the last taking the
 * remainder so the run ends exactly on the far edge.
 * @param {number} start  the near edge
 * @param {number} size  the length of the whole run
 * @param {number} parts
 * @param {number} gap
 * @returns {Span[]}
 */
function split(start, size, parts, gap) {
  const each = (size - gap * (parts - 1)) / parts;
  const spans = [];
  for (let i = 0; i < parts; i++) {
    const at = start + i * (each + gap);
    const isLast = i === parts - 1;
    spans.push({ start: at, size: isLast ? start + size - at : each });
  }
  return spans;
}
