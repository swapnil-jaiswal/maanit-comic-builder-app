import { describe, it, expect } from 'vitest';
import {
  SHEET_COLS, SHEET_ROWS, gridCells, cellPixels, splitSheet, splitCell, looksLikeSheet, posePrompt,
} from '../../src/packages/mychars/poseSheet.js';
import { POSES } from '../../src/packages/mychars/prompt.js';

const WHITE = [255, 255, 255, 255];
const INK = [30, 60, 200, 255];

/** A picture of one colour: plain white unless told otherwise. */
function picture(width, height, colour = WHITE) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < width * height; i++) data.set(colour, i * 4);
  return data;
}

/** Paint a solid block onto a picture. */
function block(data, width, x, y, w, h, colour = INK) {
  for (let row = 0; row < h; row++) {
    for (let col = 0; col < w; col++) data.set(colour, ((y + row) * width + (x + col)) * 4);
  }
}

/** How many pixels of this picture are not see-through. */
function opaqueCount(data) {
  let count = 0;
  for (let i = 0; i < data.length; i += 4) if (data[i + 3] > 16) count++;
  return count;
}

describe('gridCells', () => {
  it('cuts a square picture into four equal cells, in reading order', () => {
    expect(gridCells(400, 400)).toEqual([
      { x: 0, y: 0, w: 200, h: 200 },
      { x: 200, y: 0, w: 200, h: 200 },
      { x: 0, y: 200, w: 200, h: 200 },
      { x: 200, y: 200, w: 200, h: 200 },
    ]);
    expect(SHEET_COLS * SHEET_ROWS).toBe(4);
  });

  it('covers every pixel of an odd-sized picture exactly once', () => {
    const width = 401;
    const height = 399;
    const cells = gridCells(width, height);
    expect(cells).toHaveLength(4);
    for (const cell of cells) {
      for (const side of ['x', 'y', 'w', 'h']) expect(Number.isInteger(cell[side])).toBe(true);
      expect(cell.w).toBeGreaterThan(0);
      expect(cell.h).toBeGreaterThan(0);
    }
    // Add up the cells: every pixel must be claimed once, with no gap and no overlap.
    const seen = new Int32Array(width * height);
    for (const cell of cells) {
      for (let row = 0; row < cell.h; row++) {
        for (let col = 0; col < cell.w; col++) seen[(cell.y + row) * width + cell.x + col]++;
      }
    }
    expect(seen.every((count) => count === 1)).toBe(true);
    // The spare pixel of an odd side goes to the last cell, never lost.
    expect(cells[0].w + cells[1].w).toBe(width);
    expect(cells[0].h + cells[2].h).toBe(height);
    expect(cells[1].x).toBe(200);
    expect(cells[2].y).toBe(199);
  });

  it('takes the grid it is given, and asks for none of a picture with no size', () => {
    expect(gridCells(400, 400, 1, 1)).toEqual([{ x: 0, y: 0, w: 400, h: 400 }]);
    expect(gridCells(400, 400, 2, 1)).toEqual([
      { x: 0, y: 0, w: 200, h: 400 },
      { x: 200, y: 0, w: 200, h: 400 },
    ]);
    expect(gridCells(0, 400)).toEqual([]);
    expect(gridCells(400, -1)).toEqual([]);
  });
});

describe('cellPixels', () => {
  it('copies the pixels of one cell, and leaves the sheet alone', () => {
    const width = 401;
    const data = picture(width, 399);
    block(data, width, 210, 20, 3, 2);
    const before = Uint8ClampedArray.from(data);
    const cells = gridCells(width, 399);
    const topRight = cellPixels(data, width, cells[1]);
    expect(topRight).toHaveLength(201 * 199 * 4);
    // The block sits at (210,20) on the sheet, so (10,20) inside the cell.
    const at = (20 * 201 + 10) * 4;
    expect([...topRight.subarray(at, at + 4)]).toEqual(INK);
    expect([...topRight.subarray(0, 4)]).toEqual(WHITE);
    expect(Uint8ClampedArray.from(data)).toEqual(before);
  });

  it('throws when the sheet is shorter than the cell it is asked for', () => {
    expect(() => cellPixels(new Uint8ClampedArray(16), 4, { x: 0, y: 0, w: 4, h: 4 }))
      .toThrow('The picture data is smaller than its size.');
  });
});

describe('splitSheet', () => {
  /** A 400x400 sheet carrying one 40x60 pose in each of its four cells. */
  function fourOnes() {
    const data = picture(400, 400);
    const cells = gridCells(400, 400);
    for (const cell of cells) block(data, 400, cell.x + 80, cell.y + 70, 40, 60);
    return data;
  }

  it('gives four pictures, each trimmed to its own pose', () => {
    const data = fourOnes();
    const before = Uint8ClampedArray.from(data);
    const sheet = splitSheet(data, 400, 400);
    expect(sheet).toHaveLength(4);
    for (const one of sheet) {
      expect(one.empty).toBe(false);
      // The 40x60 pose, plus the one soft edge pixel the wand leaves on each
      // side, and nothing of the white cell.
      expect(one.width).toBe(42);
      expect(one.height).toBe(62);
      expect(one.data).toHaveLength(one.width * one.height * 4);
      // Everything kept is the pose (the middle of it is solid ink; the rim
      // is the wand's half-there edge, never a white corner).
      expect(opaqueCount(one.data)).toBe(one.width * one.height);
      const middle = (Math.floor(one.height / 2) * one.width + Math.floor(one.width / 2)) * 4;
      expect([...one.data.subarray(middle, middle + 4)]).toEqual(INK);
    }
    // The sheet handed in is never changed.
    expect(Uint8ClampedArray.from(data)).toEqual(before);
  });

  it('marks a blank cell empty and keeps the other three', () => {
    const data = picture(400, 400);
    // Three poses; the bottom-right cell is left plain white.
    block(data, 400, 80, 70, 40, 60);
    block(data, 400, 280, 70, 40, 60);
    block(data, 400, 80, 270, 40, 60);
    const sheet = splitSheet(data, 400, 400);
    expect(sheet.map((one) => one.empty)).toEqual([false, false, false, true]);
    const blank = sheet[3];
    expect(blank.width).toBe(200);
    expect(blank.height).toBe(200);
    expect(opaqueCount(blank.data)).toBe(0);
    expect(blank.cell).toEqual({ x: 200, y: 200, w: 200, h: 200 });
  });

  it('works on an odd-sized sheet, cell by cell', () => {
    const width = 401;
    const height = 399;
    const data = picture(width, height);
    for (const cell of gridCells(width, height)) block(data, width, cell.x + 20, cell.y + 20, 30, 50);
    const sheet = splitSheet(data, width, height);
    expect(sheet).toHaveLength(4);
    for (const one of sheet) {
      expect(one.empty).toBe(false);
      expect(one.width).toBe(32);
      expect(one.height).toBe(52);
    }
  });

  it('gives nothing for a picture with no size', () => {
    expect(splitSheet(picture(1, 1), 0, 0)).toEqual([]);
    expect(splitSheet(null, 400, 400)).toEqual([]);
  });
});

describe('looksLikeSheet (fix B2-2: one hero is not four poses)', () => {
  it('says yes to a 2x2 sheet: plain space runs through its middle', () => {
    const data = picture(400, 400);
    for (const cell of gridCells(400, 400)) block(data, 400, cell.x + 60, cell.y + 50, 80, 100);
    expect(looksLikeSheet(data, 400, 400)).toBe(true);
  });

  it('says yes to a sheet drawn on a coloured page, not only on white', () => {
    const cream = [250, 244, 230, 255];
    const data = picture(400, 400, cream);
    for (const cell of gridCells(400, 400)) block(data, 400, cell.x + 60, cell.y + 50, 80, 100);
    expect(looksLikeSheet(data, 400, 400)).toBe(true);
  });

  it('says no to one hero standing across the middle of the picture', () => {
    const data = picture(400, 400);
    // One tall subject, centred: it crosses both the middle row and the middle column.
    block(data, 400, 100, 40, 200, 320);
    expect(looksLikeSheet(data, 400, 400)).toBe(false);
  });

  it('says no to a picture with no size, and to data that is too short', () => {
    expect(looksLikeSheet(null, 400, 400)).toBe(false);
    expect(looksLikeSheet(picture(400, 400), 0, 0)).toBe(false);
    expect(looksLikeSheet(new Uint8ClampedArray(16), 40, 40)).toBe(false);
  });
});

describe('splitCell', () => {
  it('cuts one cell exactly as splitSheet cuts it', () => {
    const data = picture(401, 399);
    const cells = gridCells(401, 399);
    for (const cell of cells) block(data, 401, cell.x + 20, cell.y + 20, 30, 50);
    const all = splitSheet(data, 401, 399);
    cells.forEach((cell, at) => {
      const one = splitCell(data, 401, cell);
      expect(one.cell).toEqual(cell);
      expect(one.empty).toBe(all[at].empty);
      expect(one.width).toBe(all[at].width);
      expect(one.height).toBe(all[at].height);
      expect([...one.data]).toEqual([...all[at].data]);
    });
  });
});

describe('posePrompt', () => {
  it('asks for a 2x2 grid of the same character in four poses', () => {
    const text = posePrompt('Hero');
    expect(text).toContain('A 2x2 picture grid of Hero');
    expect(text).toContain('the same character in all four cells');
    for (const pose of POSES.slice(0, 4)) expect(text).toContain(pose);
    expect(text).toContain('One pose per cell');
    expect(text).toContain('Plain white background');
    expect(text).toContain('no text');
    // Four poses only: the fifth one of the list is somebody else's sheet.
    expect(text).not.toContain(POSES[4]);
  });

  it('reads cleanly with no name, and takes a messy one', () => {
    expect(posePrompt()).toContain('A 2x2 picture grid of your character,');
    expect(posePrompt('   ')).toBe(posePrompt());
    expect(posePrompt(undefined)).toBe(posePrompt());
    const messy = posePrompt('  Blue\n\nRocket  ');
    expect(messy).toContain('A 2x2 picture grid of Blue Rocket,');
    expect(messy).not.toMatch(/\s{2,}|undefined|null/);
    expect(posePrompt('x'.repeat(200)).length).toBeLessThan(400);
  });
});
