/**
 * Reading stops: how a published page is read on a phone (page shapes piece
 * 10, plan v2 section 7).
 *
 * On a phone held upright the reader shows one piece of the page at a time
 * instead of a whole Wide page shrunk to the width of a hand. This file works
 * out those pieces — the "stops" — from the comic alone: the title bar, then
 * one rectangle per picture in the order a child reads them, then the
 * narration block.
 *
 * Every number is a fraction of the page (0..1, four decimals), so the reader
 * needs no page units and no knowledge of shapes: the same numbers work for a
 * Tall, Wide or Square page. Pure: no DOM, no Fabric.js, no editor.
 *
 * A picture's stop is grown to hold the things drawn in it, bubble tails
 * included, so a tail that hangs below its bubble is never cut off. When
 * something sits partly outside every stop — a sticker over two pictures and
 * the gutter between them, a bubble whose tail leaves its panel — the page is
 * marked `uncovered`: the reader then offers the whole page, instead of hiding
 * part of the child's drawing.
 */
import { PAGE_SIZES } from '../../format/shapes.js';
import { LAYOUTS_BY_SHAPE, metricsFor, storyTextBox } from '../panels/layouts.js';
import { effectivePanels, frameOf } from '../panels/effective.js';

/** @typedef {{ x: number, y: number, w: number, h: number }} Rect */
/** @typedef {{ x: number, y: number, w: number, h: number, kind: 'title'|'panel'|'story' }} Stop */

/** The stops can be no finer than this on a published page. */
const PLACES = 4;
/** How far apart two page-unit coordinates have to be to count as different. */
const EPSILON = 1e-6;

/** Every layout any shape offers, so an unknown one is never asked about. */
const KNOWN_LAYOUTS = new Set();
for (const shape of Object.keys(LAYOUTS_BY_SHAPE)) {
  for (const layout of LAYOUTS_BY_SHAPE[shape]) KNOWN_LAYOUTS.add(layout);
}

/**
 * The page size of a comic. A comic without one is read as Tall, like
 * shapeOf() does.
 * @param {{ page?: { width: number, height: number } }} comic
 * @returns {{ width: number, height: number }}
 */
function pageSizeOf(comic) {
  const page = comic && comic.page;
  if (page && Number(page.width) > 0 && Number(page.height) > 0) {
    return { width: Number(page.width), height: Number(page.height) };
  }
  return PAGE_SIZES.tall;
}

/** Four decimals, never negative zero. @param {number} value @returns {number} */
function round(value) {
  const rounded = Math.round(value * 10 ** PLACES) / 10 ** PLACES;
  return Object.is(rounded, -0) ? 0 : rounded;
}

/** @param {unknown} value @returns {number} */
function num(value) {
  const number = Number(value);
  return Number.isFinite(number) ? number : 0;
}

/**
 * The title bar, when it has words in it. A bar with no text is not worth a
 * stop of its own.
 *
 * The bar is drawn edge to edge from the page's top-left corner (panels/
 * index.js: a rect at 0, 0 of the page width and the shape's title bar
 * height), and its words are centred in that band. The stop has to be the same
 * rectangle: measuring from the margin left the tops of the letters out of the
 * phone reader's crop (review fix 2).
 * @param {object} page
 * @param {{ width: number, height: number }} pageSize
 * @returns {Rect | null}
 */
function titleRect(page, pageSize) {
  const bar = page && page.titleBar;
  const text = bar && typeof bar.text === 'string' ? bar.text.trim() : '';
  if (!text) return null;
  const metrics = metricsFor(pageSize);
  return {
    x: 0,
    y: 0,
    w: pageSize.width,
    h: metrics.titleBar,
  };
}

/**
 * The narration block, when there is something to read in it. Narration and
 * dialogue share the one block at the bottom of the page (plan v2 section 3).
 * @param {object} page
 * @param {{ width: number, height: number }} pageSize
 * @param {string} layout
 * @returns {Rect | null}
 */
function storyRect(page, pageSize, layout) {
  const box = storyTextBox(pageSize, layout);
  if (!box) return null;
  const narration = page && typeof page.narration === 'string' ? page.narration.trim() : '';
  const dialogue = page && Array.isArray(page.dialogue) ? page.dialogue : [];
  const spoken = dialogue.some((line) => line && typeof line.text === 'string' && line.text.trim() !== '');
  return narration !== '' || spoken ? box : null;
}

/**
 * The box an object covers once it is turned about its top-left corner, the
 * same corner Fabric.js uses (the maths of panels/effective.js, repeated here
 * because that file does not export it).
 * @param {object} object
 * @returns {Rect}
 */
function rotatedBounds(object) {
  const w = num(object.w);
  const h = num(object.h);
  const x = num(object.x);
  const y = num(object.y);
  const degrees = num(object.rotation);
  if (!degrees) return { x, y, w, h };
  const rad = (degrees * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  /** @type {number[]} */
  const xs = [];
  /** @type {number[]} */
  const ys = [];
  for (const [px, py] of [[0, 0], [w, 0], [w, h], [0, h]]) {
    xs.push(x + px * cos - py * sin);
    ys.push(y + px * sin + py * cos);
  }
  const minX = Math.min(...xs);
  const minY = Math.min(...ys);
  return { x: minX, y: minY, w: Math.max(...xs) - minX, h: Math.max(...ys) - minY };
}

/**
 * Where the point of a speech bubble's tail sits on the page, in page units:
 * the tail is stored from the object's top-left corner, and turns with it.
 * @param {object} object
 * @returns {{ x: number, y: number } | null}
 */
function tailPoint(object) {
  const tail = object && object.tail;
  if (!tail || !Number.isFinite(Number(tail.x)) || !Number.isFinite(Number(tail.y))) return null;
  const x = num(object.x);
  const y = num(object.y);
  const rad = (num(object.rotation) * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  return { x: x + tail.x * cos - tail.y * sin, y: y + tail.x * sin + tail.y * cos };
}

/**
 * Widen a rectangle so it holds a point, when the point is outside it.
 * @param {Rect} rect
 * @param {{ x: number, y: number } | null} point
 * @returns {Rect}
 */
function include(rect, point) {
  if (!point) return rect;
  return union(rect, { x: point.x, y: point.y, w: 0, h: 0 });
}

/**
 * The smallest rectangle holding both.
 * @param {Rect} a
 * @param {Rect} b
 * @returns {Rect}
 */
function union(a, b) {
  const left = Math.min(a.x, b.x);
  const top = Math.min(a.y, b.y);
  const right = Math.max(a.x + a.w, b.x + b.w);
  const bottom = Math.max(a.y + a.h, b.y + b.h);
  return { x: left, y: top, w: right - left, h: bottom - top };
}

/**
 * The numbers an object covers, tail included, for the stop and the coverage
 * check.
 * @param {object} object
 * @returns {Rect}
 */
function objectBox(object) {
  return include(rotatedBounds(object), tailPoint(object));
}

/**
 * The frame an object belongs to: its own panel when that panel still exists,
 * otherwise the frame whose middle holds it (panels/effective.js).
 * @param {object} object
 * @param {{ id: string | null, x: number, y: number, w: number, h: number }[]} frames
 * @returns {number}
 */
function frameOfObject(object, frames) {
  const panelId = object && object.panelId;
  if (typeof panelId === 'string' && panelId) {
    for (let i = 0; i < frames.length; i++) {
      if (frames[i].id === panelId) return i;
    }
  }
  return frameOf(object, frames);
}

/**
 * The pictures in the order a child reads them.
 *
 * Pictures are sorted by their top edge into rows, and a picture starts a new
 * row when its top is at least half the shortest picture of the row below that
 * row's top; each row is then read left to right. That gives
 *
 *   4      -> top-left, top-right, bottom-left, bottom-right
 *   3      -> top, bottom-left, bottom-right
 *   w3     -> left, middle, right (one row of three columns)
 *   w3b    -> big left, right-top, right-bottom (the big one starts the row)
 *
 * and whatever the templates do, a saved panel a child dragged about keeps its
 * place on the page.
 * @param {{ x: number, y: number, w: number, h: number }[]} frames
 * @returns {number[]} the indexes of the frames, in reading order
 */
export function readingOrder(frames) {
  /** @type {{ top: number, shortest: number, entries: { frame: object, index: number }[] }[]} */
  const rows = [];
  const byTop = (Array.isArray(frames) ? frames : [])
    .map((frame, index) => ({ frame, index }))
    .sort((a, b) => num(a.frame.y) - num(b.frame.y) || num(a.frame.x) - num(b.frame.x) || a.index - b.index);
  for (const entry of byTop) {
    const row = rows.length ? rows[rows.length - 1] : null;
    const top = num(entry.frame.y);
    if (!row || top >= row.top + row.shortest / 2) {
      rows.push({ top, shortest: num(entry.frame.h), entries: [entry] });
    } else {
      row.entries.push(entry);
      row.shortest = Math.min(row.shortest, num(entry.frame.h));
    }
  }
  /** @type {number[]} */
  const order = [];
  for (const row of rows) {
    row.entries.sort((a, b) => num(a.frame.x) - num(b.frame.x) || a.index - b.index);
    for (const entry of row.entries) order.push(entry.index);
  }
  return order;
}

/**
 * One rectangle as fractions of the page, clamped so a picture that hangs off
 * the page still reads as 0..1.
 * @param {Rect} rect
 * @param {{ width: number, height: number }} pageSize
 * @param {'title'|'panel'|'story'} kind
 * @returns {Stop}
 */
function toStop(rect, pageSize, kind) {
  const clamp = (value) => Math.min(Math.max(value, 0), 1);
  const left = clamp(rect.x / pageSize.width);
  const top = clamp(rect.y / pageSize.height);
  const right = clamp((rect.x + rect.w) / pageSize.width);
  const bottom = clamp((rect.y + rect.h) / pageSize.height);
  return {
    x: round(left),
    y: round(top),
    w: round(Math.max(right - left, 0)),
    h: round(Math.max(bottom - top, 0)),
    kind,
  };
}

/**
 * Is the point inside the rectangle, edges included?
 * @param {Rect} rect
 * @param {number} x
 * @param {number} y
 * @returns {boolean}
 */
function pointIn(rect, x, y) {
  return x >= rect.x && x <= rect.x + rect.w && y >= rect.y && y <= rect.y + rect.h;
}

/**
 * Is the whole box inside the union of the pieces?
 *
 * The union of rectangles is not itself a rectangle, so this cuts the box into
 * columns at every piece edge and asks, column by column, whether the pieces
 * crossing it reach from the box's top to its bottom. A picture over two
 * panels and the gutter between them is then covered only when a stop holds
 * the gutter too (review fix 3).
 * @param {Rect} box
 * @param {Rect[]} pieces
 * @returns {boolean}
 */
function coveredBy(box, pieces) {
  const left = box.x;
  const right = box.x + box.w;
  const top = box.y;
  const bottom = box.y + box.h;
  // A box with no area is a point: one piece has to hold it.
  if (!(box.w > 0) || !(box.h > 0)) {
    return pieces.some((piece) => pointIn(piece, left, top));
  }
  /** @type {number[]} */
  const cuts = [left, right];
  for (const piece of pieces) {
    if (piece.x > left && piece.x < right) cuts.push(piece.x);
    if (piece.x + piece.w > left && piece.x + piece.w < right) cuts.push(piece.x + piece.w);
  }
  cuts.sort((a, b) => a - b);
  for (let i = 0; i < cuts.length - 1; i++) {
    const x0 = cuts[i];
    const x1 = cuts[i + 1];
    if (!(x1 - x0 > EPSILON)) continue;
    const middle = (x0 + x1) / 2;
    /** @type {[number, number][]} */
    const spans = [];
    for (const piece of pieces) {
      if (piece.x > middle || piece.x + piece.w < middle) continue;
      const from = Math.max(piece.y, top);
      const to = Math.min(piece.y + piece.h, bottom);
      if (to > from) spans.push([from, to]);
    }
    spans.sort((a, b) => a[0] - b[0]);
    let reach = top;
    for (const [from, to] of spans) {
      if (from > reach + EPSILON) break;
      if (to > reach) reach = to;
    }
    if (reach < bottom - EPSILON) return false;
  }
  return true;
}

/**
 * Mark the page `uncovered` when something on it is not wholly inside the
 * stops, so the reader can offer the whole page (plan v2 section 7) instead of
 * showing the child's art cut off at a stop's edge. The flag is set on the page
 * object the caller passed in: publication.js passes a copy, so publishing
 * still never changes the comic.
 * @param {object} page
 * @param {Rect[]} pieces  the stops, in page units
 * @returns {void}
 */
function markCoverage(page, pieces) {
  if (!page) return;
  const objects = Array.isArray(page.objects) ? page.objects : [];
  const missed = objects.some((object) => !coveredBy(objectBox(object), pieces));
  if (missed) page.uncovered = true;
  else delete page.uncovered;
}

/**
 * Every rectangle the phone reader shows for a page, in order, as fractions of
 * the page.
 *
 * @param {{ page: { width: number, height: number }, pages?: object[] }} comic
 * @param {object} page  a page of that comic
 * @returns {Stop[]}
 */
export function readingStops(comic, page) {
  const pageSize = pageSizeOf(comic);
  const saved = page && typeof page.layout === 'string' ? page.layout : '';
  const usable = KNOWN_LAYOUTS.has(saved);
  // A page whose layout this version cannot draw is read as one picture, so
  // the reserved text block is still found the way a known layout finds it.
  const layout = usable ? saved : '1';
  /** @type {Rect[]} */
  const pieces = [];
  /** @type {('title'|'panel'|'story')[]} */
  const kinds = [];

  // What the reader has already been shown, before the pictures.
  const title = titleRect(page, pageSize);
  if (title) {
    pieces.push(title);
    kinds.push('title');
  }

  // A splash page is one picture edge to edge, so it is one whole-page stop.
  // A page whose layout this version cannot draw falls back to the same thing,
  // which is what an old publication needs.
  const frames = usable ? effectivePanels(comic, page) : [];
  if (!usable || saved === 'splash' || frames.length === 0) {
    pieces.push({ x: 0, y: 0, w: pageSize.width, h: pageSize.height });
    kinds.push('panel');
  } else {
    // Each picture grows to hold what is drawn in it, tails included.
    const boxes = frames.map((frame) => ({ x: num(frame.x), y: num(frame.y), w: num(frame.w), h: num(frame.h) }));
    const objects = Array.isArray(page.objects) ? page.objects : [];
    for (const object of objects) {
      const index = frameOfObject(object, frames);
      if (index >= 0) boxes[index] = union(boxes[index], objectBox(object));
    }
    for (const index of readingOrder(frames)) {
      pieces.push(boxes[index]);
      kinds.push('panel');
    }
  }

  // Narration and dialogue come last, so a child reads the pictures first.
  const story = storyRect(page, pageSize, layout);
  if (story) {
    pieces.push(story);
    kinds.push('story');
  }

  markCoverage(page, pieces);
  return pieces.map((rect, i) => toStop(rect, pageSize, kinds[i]));
}

/**
 * The stops of every page of a comic.
 * The page objects are copied before they are asked, so the coverage flag never
 * lands on the comic itself.
 * @param {{ page: { width: number, height: number }, pages?: object[] }} comic
 * @returns {Stop[][]}
 */
export function stopsForPages(comic) {
  const pages = comic && Array.isArray(comic.pages) ? comic.pages : [];
  return pages.map((page) => readingStops(comic, { ...page }));
}
