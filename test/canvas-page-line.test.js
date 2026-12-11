// @vitest-environment jsdom
/**
 * The panel line over a background picture, and which page an object is on.
 *
 * A picture that covers a panel's box exactly is that panel's background, and
 * it paints the panel's line on its own edge. Two things are pinned here:
 *  - the line is an exact copy of the frame: stroked on the frame's own box in
 *    PAGE coordinates (the picture's own move, scale and flip taken back out),
 *    with the panels page layer's own 8 units, whatever the picture's own
 *    transform is;
 *  - an object keeps its id when the child moves it to another page, so the
 *    page index must notice that its remembered page no longer holds it.
 */
import { describe, expect, it } from 'vitest';
import { backgroundFrame, keepPanelLine } from '../src/canvas/page.js';

/** A picture that covers panel p1 of the first page exactly. */
function comic() {
  return {
    page: { width: 400, height: 400 },
    pages: [
      {
        id: 'page1',
        panels: [{ id: 'p1', x: 30, y: 30, w: 200, h: 300 }],
        objects: [picture({ panelId: 'p1' })],
      },
      {
        id: 'page2',
        panels: [{ id: 'p2', x: 40, y: 40, w: 300, h: 200 }],
        objects: [],
      },
    ],
  };
}

/** @param {object} [patch] */
function picture(patch = {}) {
  return { id: 'img1', type: 'image', x: 30, y: 30, w: 200, h: 300, rotation: 0, ...patch };
}

/** Multiply two 2D affine matrices in fabric's [a, b, c, d, e, f] shape. */
function multiply(m, n) {
  return [
    m[0] * n[0] + m[2] * n[1],
    m[1] * n[0] + m[3] * n[1],
    m[0] * n[2] + m[2] * n[3],
    m[1] * n[2] + m[3] * n[3],
    m[0] * n[4] + m[2] * n[5] + m[4],
    m[1] * n[4] + m[3] * n[5] + m[5],
  ];
}

/**
 * A canvas context that starts at `start` (the viewport and the object's own
 * transform) and records every path in page coordinates, as a real context
 * would draw it.
 * @param {number[]} start
 */
function pageContext(start) {
  const strokes = [];
  const stack = [];
  const ctx = {
    matrix: start,
    lineWidth: 1,
    strokeStyle: '#ffffff',
    strokes,
    path: null,
    save() {
      stack.push({ matrix: this.matrix, lineWidth: this.lineWidth, strokeStyle: this.strokeStyle });
    },
    restore() {
      Object.assign(this, stack.pop());
    },
    transform(...m) {
      this.matrix = multiply(this.matrix, m);
    },
    beginPath() {
      this.path = null;
    },
    rect(x, y, w, h) {
      const [a, b, c, d, e, f] = this.matrix;
      const corners = [[x, y], [x + w, y], [x, y + h], [x + w, y + h]].map(([px, py]) => [
        a * px + c * py + e,
        b * px + d * py + f,
      ]);
      const xs = corners.map((p) => p[0]);
      const ys = corners.map((p) => p[1]);
      this.path = [
        Math.min(...xs),
        Math.min(...ys),
        Math.max(...xs) - Math.min(...xs),
        Math.max(...ys) - Math.min(...ys),
      ];
    },
    stroke() {
      strokes.push({ path: this.path, lineWidth: this.lineWidth, colour: this.strokeStyle });
    },
  };
  return ctx;
}

/**
 * A stand-in for the Fabric picture group: its paint lives on the prototype,
 * as a real Fabric object's does, so a line can be hung in front of it and
 * taken away again.
 * @param {number[]} matrix the picture's own transform
 */
function fakeFabricPicture(matrix) {
  const proto = {
    painted: 0,
    drawObject() {
      this.painted += 1;
    },
  };
  const view = Object.create(proto);
  view.objectCaching = true;
  view.calcTransformMatrix = () => matrix;
  return view;
}

describe('backgroundFrame', () => {
  it('is the panel a picture covers exactly', () => {
    const book = comic();
    const frame = backgroundFrame(book.pages[0].objects[0], { comic: book });
    expect(frame).toMatchObject({ id: 'p1', x: 30, y: 30, w: 200, h: 300 });
  });

  it('is nothing for a picture that covers no panel, or one that is turned', () => {
    const book = comic();
    expect(backgroundFrame(picture({ x: 31, id: 'img1' }), { comic: book })).toBeNull();
    expect(backgroundFrame(picture({ rotation: 90 }), { comic: book })).toBeNull();
  });

  it('follows a picture the child moved to another page', () => {
    const book = comic();
    const image = book.pages[0].objects[0];
    // The first look builds the comic's page index.
    expect(backgroundFrame(image, { comic: book })).toMatchObject({ id: 'p1' });

    // The child moves the picture to page 2, where it covers panel p2 exactly.
    book.pages[0].objects = [];
    book.pages[1].objects = [image];
    Object.assign(image, { x: 40, y: 40, w: 300, h: 200, panelId: 'p2' });

    // The page index still remembers page 1, which no longer holds the object:
    // it is rebuilt, and the line follows the picture instead of vanishing.
    expect(backgroundFrame(image, { comic: book })).toMatchObject({ id: 'p2' });
  });

  it('keeps the index cheap for an object that has not moved', () => {
    const book = comic();
    const image = book.pages[0].objects[0];
    const first = backgroundFrame(image, { comic: book });
    const second = backgroundFrame(image, { comic: book });
    expect(second).toEqual(first);
  });
});

describe('keepPanelLine', () => {
  it('strokes the frame box in page units, after the picture, outside its cache', () => {
    const book = comic();
    const image = book.pages[0].objects[0];
    // The picture's own transform: moved to its box and flipped left-right.
    const view = fakeFabricPicture([-1, 0, 0, 1, 230, 30]);
    keepPanelLine(view, image, { comic: book });

    // No cache: a cache is cut to the object's own box and would shave off the
    // outer 4 units of the line.
    expect(view.objectCaching).toBe(false);

    const context = pageContext([-1, 0, 0, 1, 230, 30]);
    view.drawObject(context, false, {});

    // The picture is painted first, then the line, so the line is above it.
    expect(view.painted).toBe(1);
    expect(context.strokes).toHaveLength(1);
    // Exactly the frame's own line: 30..37 and 230..237 at scale 1, as the
    // panels page layer paints a panel with no background.
    expect(context.strokes[0].path).toEqual([34, 34, 200, 300]);
    expect(context.strokes[0].lineWidth).toBe(8);
    expect(context.strokes[0].colour).toBe('#000000');
    // The context is handed back as it was found.
    expect(context.matrix).toEqual([-1, 0, 0, 1, 230, 30]);
    expect(context.lineWidth).toBe(1);
  });

  it('follows the picture onto another frame, and gives the picture back when it stops being a background', () => {
    const book = comic();
    const image = book.pages[0].objects[0];
    const view = fakeFabricPicture([1, 0, 0, 1, 30, 30]);
    keepPanelLine(view, image, { comic: book });
    book.pages[0].panels.push({ id: 'p3', x: 40, y: 40, w: 300, h: 200 });
    Object.assign(image, { x: 40, y: 40, w: 300, h: 200, panelId: 'p3' });
    keepPanelLine(view, image, { comic: book });
    // The picture's own transform follows its new box.
    view.calcTransformMatrix = () => [1, 0, 0, 1, 40, 40];
    const context = pageContext(view.calcTransformMatrix());
    view.drawObject(context, false, {});
    expect(context.strokes[0].path).toEqual([44, 44, 300, 200]);

    // Moved off every panel: the picture paints itself again, cache and all.
    Object.assign(image, { x: 90, y: 90 });
    keepPanelLine(view, image, { comic: book });
    expect(view.objectCaching).toBe(true);
    const plain = pageContext([1, 0, 0, 1, 90, 90]);
    view.drawObject(plain, false, {});
    expect(plain.strokes).toEqual([]);
    expect(view.painted).toBe(2);
  });
});
