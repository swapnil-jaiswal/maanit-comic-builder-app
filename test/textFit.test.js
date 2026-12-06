import { describe, it, expect } from 'vitest';
import { wrapLines, fitText } from '../src/core/textFit.js';

// Every character is 0.6 em wide.
const measure = (s, size) => s.length * size * 0.6;

describe('wrapLines', () => {
  it('wraps words to the width', () => {
    expect(wrapLines('one two three', 6 * 6, 10, measure)).toEqual(['one', 'two', 'three']);
    expect(wrapLines('one two three', 100, 10, measure)).toEqual(['one two three']);
  });
  it('keeps new lines and splits very long words', () => {
    expect(wrapLines('a\nb', 100, 10, measure)).toEqual(['a', 'b']);
    expect(wrapLines('abcdefghij', 30, 10, measure)).toEqual(['abcde', 'fghij']);
  });
});

describe('fitText', () => {
  it('finds the biggest size that fits', () => {
    const r = fitText('Hello there', { width: 200, height: 100, measure });
    expect(r.fits).toBe(true);
    const next = fitText('Hello there', { width: 200, height: 100, min: r.fontSize + 1, max: r.fontSize + 1, measure });
    expect(next.fits).toBe(false);
    expect(r.lines.length * r.fontSize * 1.16).toBeLessThanOrEqual(100);
  });
  it('shrinks longer text', () => {
    const short = fitText('Hi', { width: 200, height: 100, measure });
    const long = fitText('Hi there, this is a much longer sentence', { width: 200, height: 100, measure });
    expect(long.fontSize).toBeLessThan(short.fontSize);
  });
  it('says when even the smallest size does not fit', () => {
    const r = fitText('word '.repeat(200), { width: 50, height: 20, measure });
    expect(r).toMatchObject({ fontSize: 8, fits: false });
  });
});
