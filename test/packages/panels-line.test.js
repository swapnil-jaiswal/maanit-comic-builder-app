/**
 * The panel line, and the copy a background picture paints on its own edge.
 *
 * The frames are drawn by the panels page layer, under every object, so a
 * background picture hides the inner half of the frame's line. That picture
 * strokes the same line again, and it must be an EXACT copy of the frame: the
 * same box, the same 8 units, centred on the box so 4 fall inside and 4
 * outside. This file pins the numbers and the stroke, and pins the module the
 * number is imported from (the panels package may not import the canvas).
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { PANEL_LINE, invertMatrix, panelLinePath, strokePanelLine } from '../../src/packages/panels/line.js';

/** A matrix with -0 turned into 0, so an inverted flip compares cleanly. */
function sameNumbers(actual) {
  return actual.map((value) => value + 0);
}

/** A context that records the path and the line it was stroked with. */
function recordingContext() {
  /** @type {{ path: number[], lineWidth: number, colour: string }[]} */
  const strokes = [];
  const stack = [];
  const ctx = {
    lineWidth: 1,
    strokeStyle: '#ffffff',
    strokes,
    path: null,
    beginPath() {
      this.path = null;
    },
    /** @param {...number} box */
    rect(...box) {
      this.path = box;
    },
    stroke() {
      strokes.push({ path: this.path, lineWidth: this.lineWidth, colour: this.strokeStyle });
    },
    save() {
      stack.push({ lineWidth: this.lineWidth, strokeStyle: this.strokeStyle, path: this.path });
    },
    restore() {
      Object.assign(this, stack.pop());
    },
  };
  return ctx;
}

describe('PANEL_LINE', () => {
  it('is the 8-unit black line the panel frames are drawn with', () => {
    expect(PANEL_LINE.width).toBe(8);
    expect(PANEL_LINE.colour).toBe('#000000');
    expect(Object.isFrozen(PANEL_LINE)).toBe(true);
  });

  it('lives beside the frames, and both the frames and the canvas import it', () => {
    const panels = readFileSync(new URL('../../src/packages/panels/index.js', import.meta.url), 'utf8');
    const page = readFileSync(new URL('../../src/canvas/page.js', import.meta.url), 'utf8');
    expect(panels).toMatch(/import \{ PANEL_LINE \} from '\.\/line\.js';/);
    expect(page).toMatch(/from '\.\.\/packages\/panels\/line\.js';/);
    // One package may not import the canvas to borrow the number from it.
    expect(panels).not.toMatch(/from '\.\.\/\.\.\/canvas\//);
  });
});

describe('strokePanelLine', () => {
  it('strokes the frame on the very path a fabric.Rect frame is stroked on', () => {
    const context = recordingContext();
    strokePanelLine(context, { x: 30, y: 30, w: 200, h: 300 });
    // Fabric's own line on that frame runs from the frame's left/top edge to
    // half a line past its right/bottom edge: 30..37 and 230..237 at scale 1.
    expect(context.strokes).toEqual([
      { path: [34, 34, 200, 300], lineWidth: 8, colour: '#000000' },
    ]);
  });

  it('puts the line where the frame puts it, not a line beside it', () => {
    const path = panelLinePath({ x: 30, y: 30, w: 200, h: 300 });
    expect(path).toEqual({ x: 34, y: 34, w: 200, h: 300 });
    // The 8-unit line is centred on that path: dark 30..37 on the left, 230..237 on the right.
    expect([path.x - 4, path.x + 4]).toEqual([30, 38]);
    expect([path.x + path.w - 4, path.x + path.w + 4]).toEqual([230, 238]);
  });

  it('puts the context back as it found it', () => {
    const context = recordingContext();
    strokePanelLine(context, { x: 0, y: 0, w: 10, h: 10 });
    expect(context.lineWidth).toBe(1);
    expect(context.strokeStyle).toBe('#ffffff');
  });
});

describe('invertMatrix', () => {
  it('undoes a move', () => {
    const inverse = invertMatrix([1, 0, 0, 1, 40, 30]);
    expect(sameNumbers(inverse)).toEqual([1, 0, 0, 1, -40, -30]);
  });

  it('undoes a flip and a move', () => {
    const inverse = invertMatrix([-1, 0, 0, 1, 200, 0]);
    expect(sameNumbers(inverse)).toEqual([-1, 0, 0, 1, 200, 0]);
    // A flipped object's own edge is back at page x = 0 once the flip is taken out.
    expect(inverse[0] * 200 + inverse[4]).toBe(0);
  });

  it('undoes a move and a scale (a picture is scaled inside its box)', () => {
    const matrix = [200 / 400, 0, 0, 300 / 400, 30, 40];
    const inverse = invertMatrix(matrix);
    const product = [
      matrix[0] * inverse[0] + matrix[2] * inverse[1],
      matrix[1] * inverse[0] + matrix[3] * inverse[1],
      matrix[0] * inverse[2] + matrix[2] * inverse[3],
      matrix[1] * inverse[2] + matrix[3] * inverse[3],
    ];
    expect(product[0]).toBeCloseTo(1, 12);
    expect(product[1]).toBeCloseTo(0, 12);
    expect(product[2]).toBeCloseTo(0, 12);
    expect(product[3]).toBeCloseTo(1, 12);
  });

  it('falls back to no change for a matrix it cannot undo', () => {
    expect(invertMatrix([0, 0, 0, 0, 5, 5])).toEqual([1, 0, 0, 1, 0, 0]);
  });
});
