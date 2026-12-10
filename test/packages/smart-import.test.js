/**
 * Piece A1: guess Character / Object / Background, suggest a name.
 * Fails today: src/packages/images/smartImport.js does not exist yet.
 */
import { describe, it, expect } from 'vitest';
import { MAX_NAME } from '../../src/packages/mychars/poses.js';
import { pictureStats, guessKind, importSteps, suggestName, KIND_LABELS } from '../../src/packages/images/smartImport.js';

/** width x height RGBA, painted by fn(x, y) -> [r, g, b]. */
function paint(width, height, fn) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const [r, g, b] = fn(x, y);
      const at = (y * width + x) * 4;
      data[at] = r; data[at + 1] = g; data[at + 2] = b; data[at + 3] = 255;
    }
  }
  return data;
}
const WHITE = [255, 255, 255];
const DARK = [30, 30, 40];
const inside = (x, y, r) => x >= r.x && x < r.x + r.w && y >= r.y && y < r.y + r.h;

describe('pictureStats', () => {
  it('a plain block has a plain border and no subject', () => {
    const s = pictureStats(paint(400, 300, () => [51, 102, 255]), 400, 300);
    expect(s.plainShare).toBeGreaterThanOrEqual(0.9);
    expect(s.subject).toBeNull();
    expect(s.border.map(Math.round)).toEqual([51, 102, 255]);
  });
  it('finds a tall subject on white', () => {
    const rect = { x: 70, y: 100, w: 60, h: 200 };
    const s = pictureStats(paint(200, 400, (x, y) => (inside(x, y, rect) ? DARK : WHITE)), 200, 400);
    expect(s.plainShare).toBeGreaterThanOrEqual(0.9);
    expect(s.subject).not.toBeNull();
    expect(Math.abs(s.subject.x - rect.x)).toBeLessThanOrEqual(8);
    expect(Math.abs(s.subject.y - rect.y)).toBeLessThanOrEqual(8);
    expect(Math.abs(s.subject.w - rect.w)).toBeLessThanOrEqual(16);
    expect(Math.abs(s.subject.h - rect.h)).toBeLessThanOrEqual(16);
  });
  it('a busy picture has a low plain share', () => {
    const s = pictureStats(paint(600, 300, (x, y) => [(x * 37 + y * 91) % 256, (x * 13) % 256, (y * 29) % 256]), 600, 300);
    expect(s.plainShare).toBeLessThan(0.6);
  });
});

describe('guessKind (owner default: the app guesses, one tap to change)', () => {
  const guess = (w, h, fn) => guessKind(pictureStats(paint(w, h, fn), w, h), w, h);
  it('a plain block is an object (keeps e2e/paste.spec.js and ai-picture.spec.js as they are)', () => {
    expect(guess(400, 300, () => [51, 102, 255])).toBe('object');
  });
  it('a tall shape on a plain background is a character', () => {
    const rect = { x: 70, y: 100, w: 60, h: 200 };
    expect(guess(200, 400, (x, y) => (inside(x, y, rect) ? DARK : WHITE))).toBe('character');
  });
  it('a wide shape on a plain background is an object', () => {
    const rect = { x: 50, y: 150, w: 300, h: 100 };
    expect(guess(400, 400, (x, y) => (inside(x, y, rect) ? DARK : WHITE))).toBe('object');
  });
  it('a busy wide picture is a background', () => {
    expect(guess(600, 300, (x, y) => [(x * 37 + y * 91) % 256, (x * 13) % 256, (y * 29) % 256])).toBe('background');
  });
  it('a busy square picture is an object', () => {
    expect(guess(300, 300, (x, y) => [(x * 37 + y * 91) % 256, (x * 13) % 256, (y * 29) % 256])).toBe('object');
  });
});

describe('importSteps', () => {
  it('wand on for characters and objects, off for backgrounds', () => {
    expect(importSteps('character')).toEqual({ wand: true, makeCharacter: true, shelf: null });
    expect(importSteps('object')).toEqual({ wand: true, makeCharacter: false, shelf: 'object' });
    expect(importSteps('background')).toEqual({ wand: false, makeCharacter: false, shelf: 'background' });
  });
  it('refuses an unknown kind', () => {
    expect(() => importSteps('sticker')).toThrow();
  });
});

describe('suggestName', () => {
  it('Hero, then Hero 2, Hero 3, never a taken one', () => {
    expect(suggestName([])).toBe('Hero');
    expect(suggestName([{ name: 'Hero' }])).toBe('Hero 2');
    expect(suggestName([{ name: 'Hero' }, { name: 'Hero 2' }])).toBe('Hero 3');
    expect(suggestName([{ name: 'hero' }])).toBe('Hero 2'); // names are the same whatever the case
    expect(suggestName([{ name: 'Hero 2' }])).toBe('Hero');
  });
  it('takes another stem and stays short enough', () => {
    expect(suggestName([{ name: 'Dragon' }], 'Dragon')).toBe('Dragon 2');
    const long = 'x'.repeat(MAX_NAME);
    const got = suggestName([{ name: long }], long);
    expect(got.length).toBeLessThanOrEqual(MAX_NAME);
    expect(got).not.toBe(long);
  });
  it('copes with a missing list', () => {
    expect(suggestName(undefined)).toBe('Hero');
  });
});

describe('KIND_LABELS', () => {
  it('are short, emoji-led and in card order', () => {
    expect(KIND_LABELS).toEqual({ character: '🧑 Character', object: '📦 Object', background: '🏞️ Background' });
    expect(Object.isFrozen(KIND_LABELS)).toBe(true);
  });
});
