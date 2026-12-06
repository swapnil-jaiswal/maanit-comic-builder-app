import { describe, it, expect, vi } from 'vitest';
import {
  FONT_CHOICES,
  SIZE_STEPS,
  registerLookFonts,
  textOptions,
  boxPath,
  lookPatch,
} from '../src/core/textLook.js';

describe('FONT_CHOICES and SIZE_STEPS', () => {
  it('names five fonts by pack/item reference', () => {
    expect(FONT_CHOICES).toHaveLength(5);
    expect(FONT_CHOICES.map((c) => c.ref)).toEqual([
      'core/comic-body',
      'core/hand',
      'core/blocky',
      'core/round',
      'core/serif',
    ]);
    for (const choice of FONT_CHOICES) {
      expect(choice.ref).toMatch(/^[a-z0-9-]+\/[a-z0-9-]+$/);
      expect(typeof choice.label).toBe('string');
      expect(choice.label.length).toBeGreaterThan(0);
      expect(typeof choice.stack).toBe('string');
    }
  });

  it('registers every font with the font registry, no downloads', () => {
    const register = vi.fn();
    registerLookFonts(register);
    expect(register).toHaveBeenCalledTimes(5);
    expect(register.mock.calls.map((call) => call[0])).toEqual(FONT_CHOICES.map((c) => c.ref));
    for (const call of register.mock.calls) expect(call[1]).toBe(call[1].trim());
  });

  it('offers Fit plus four sizes, and only Fit is automatic', () => {
    expect(SIZE_STEPS).toEqual({ Fit: null, S: 28, M: 40, L: 56, XL: 80 });
  });
});

describe('textOptions', () => {
  it('gives an object with none of the new fields the old renderer options', () => {
    const object = { id: 'obj-1', type: 'caption', text: 'Hi' };
    // toStrictEqual, not toEqual: a stray key with an undefined value must fail too.
    expect(textOptions(object, 40)).toStrictEqual({
      fontWeight: 'normal',
      fontStyle: 'normal',
      stroke: null,
    });
  });

  it('turns bold and italic on', () => {
    expect(textOptions({ bold: true }, 40).fontWeight).toBe('bold');
    expect(textOptions({ italic: true }, 40).fontStyle).toBe('italic');
  });

  it('draws the outline under the letters, at least 2 px wide', () => {
    const big = textOptions({ outlineColor: '#ffffff', outlineWidth: 6 }, 40);
    expect(big.paintFirst).toBe('stroke');
    expect(big.stroke).toBe('#ffffff');
    expect(big.strokeWidth).toBeGreaterThanOrEqual(2);
    // The brief's formula: max(2, outlineWidth * fontSize / 40).
    expect(big.strokeWidth).toBe(6);
    expect(textOptions({ outlineColor: '#000000', outlineWidth: 8 }, 80).strokeWidth).toBe(16);
    // A thin setting on small letters is still 2 px, so it stays readable.
    expect(textOptions({ outlineColor: '#ffffff', outlineWidth: 1 }, 10).strokeWidth).toBe(2);
  });

  it('leaves the outline off when its width is zero or missing', () => {
    const off = textOptions({ outlineColor: '#ffffff', outlineWidth: 0 }, 40);
    expect(off.stroke).toBeNull();
    expect(off.strokeWidth).toBeUndefined();
    expect(off.paintFirst).toBeUndefined();
  });
});

describe('boxPath', () => {
  it('draws a square box as its four corners', () => {
    const square = boxPath('square', 300, 180, 'obj-abc');
    expect(square.radius).toBe(0);
    expect(square.points).toEqual([
      { x: 0, y: 0 },
      { x: 300, y: 0 },
      { x: 300, y: 180 },
      { x: 0, y: 180 },
    ]);
    expect(typeof square.d).toBe('string');
    expect(square.d.endsWith('Z')).toBe(true);
  });

  it('rounds the corners by no more than a sixth of the width', () => {
    const wide = boxPath('rounded', 600, 100, 'obj-abc');
    expect(wide.radius).toBeLessThanOrEqual(600 / 6);
    expect(wide.radius).toBeGreaterThan(0);
    const small = boxPath('rounded', 60, 30, 'obj-abc');
    expect(small.radius).toBeLessThanOrEqual(60 / 6);
    expect(small.radius).toBeLessThanOrEqual(30 / 2);
  });

  it('makes the same torn box for the same seed and a different one for another', () => {
    const a = boxPath('torn', 300, 180, 'obj-abc');
    const b = boxPath('torn', 300, 180, 'obj-abc');
    const c = boxPath('torn', 300, 180, 'obj-xyz');
    expect(a).toStrictEqual(b);
    expect(a).not.toStrictEqual(c);
    expect(a.teeth).toBeGreaterThanOrEqual(14);
    expect(a.teeth).toBeLessThanOrEqual(22);
    // A torn top and bottom edge is many points, not four.
    expect(a.points.length).toBeGreaterThan(4);
  });

  it('keeps every torn point inside the box', () => {
    for (const seed of ['obj-abc', 'obj-xyz', 'obj-1', 0, 1, 42]) {
      const torn = boxPath('torn', 300, 180, seed);
      for (const p of torn.points) {
        expect(p.x).toBeGreaterThanOrEqual(0);
        expect(p.x).toBeLessThanOrEqual(300);
        expect(p.y).toBeGreaterThanOrEqual(0);
        expect(p.y).toBeLessThanOrEqual(180);
      }
    }
  });

  it('falls back to a square for a box name it does not know', () => {
    expect(boxPath('zigzag', 100, 50, 'obj-abc').points).toHaveLength(4);
    expect(boxPath(undefined, 100, 50, 'obj-abc').radius).toBe(0);
  });
});

describe('lookPatch', () => {
  it('writes nothing when a field is set to its default and is not there', () => {
    expect(lookPatch({}, { bold: false })).toStrictEqual({});
  });

  it('deletes a field that goes back to its default', () => {
    expect(lookPatch({ bold: true }, { bold: false })).toStrictEqual({ bold: undefined });
  });

  it('writes only the fields that really change', () => {
    const object = { id: 'obj-1', text: 'Hi', color: '#000000', font: 'core/comic-body' };
    const patch = lookPatch(object, { bold: true, italic: false, color: '#FF0000', font: 'core/comic-body' });
    expect(patch).toStrictEqual({ bold: true, color: '#ff0000' });
  });

  it('clears the outline when it is turned off', () => {
    const object = { outlineColor: '#ffffff', outlineWidth: 6 };
    expect(lookPatch(object, { outlineColor: null, outlineWidth: 0 }))
      .toStrictEqual({ outlineColor: undefined, outlineWidth: undefined });
    // "Fit" is the default size and is written as null, never deleted.
    expect(lookPatch({ fontSize: 56 }, { fontSize: null })).toStrictEqual({ fontSize: null });
  });

  it('ignores fields that are not part of the look', () => {
    expect(lookPatch({}, { text: 'hello', x: 10 })).toStrictEqual({});
  });
});
