import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import {
  PALETTE,
  MAX_SAVED,
  SAVED_KEY,
  pickColour,
  rgbToHex,
  saveColour,
  savedColours,
} from '../../src/packages/drawing/colours.js';

const HEX = /^#[0-9a-f]{6}$/;

/**
 * The colours drawing/index.js already offers, read from its source because
 * that file keeps COLORS private. The palette must contain every one of them,
 * so a child who liked a colour does not lose it (old 12 per the brief; the
 * base actually ships 8).
 */
const OLD_COLORS = (() => {
  const source = readFileSync(new URL('../../src/packages/drawing/index.js', import.meta.url), 'utf8');
  const block = source.match(/const COLORS = \[([\s\S]*?)\n\];/);
  if (!block) throw new Error('drawing/index.js no longer has a COLORS array');
  return [...block[1].matchAll(/#([0-9a-fA-F]{6})/g)].map((m) => `#${m[1].toLowerCase()}`);
})();

/** A storage stub like window.localStorage. */
function storage(initial) {
  const map = new Map();
  if (initial !== undefined) map.set(SAVED_KEY, initial);
  return {
    getItem: (key) => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => map.set(key, String(value)),
    removeItem: (key) => map.delete(key),
    read: () => map.get(SAVED_KEY),
  };
}

/** A storage that throws on everything, like a private window. */
const blocked = {
  getItem() {
    throw new Error('blocked');
  },
  setItem() {
    throw new Error('blocked');
  },
};

describe('PALETTE', () => {
  it('has 24 colours with a plain name each', () => {
    expect(PALETTE.length).toBe(24);
    for (const entry of PALETTE) {
      expect(Object.keys(entry).sort()).toEqual(['color', 'name']);
      expect(entry.color).toMatch(HEX);
      expect(entry.name.length).toBeGreaterThan(1);
      expect(entry.name.length).toBeLessThan(16);
      // Plain words a 10-year-old reads: letters and spaces, nothing else.
      expect(entry.name).toMatch(/^[A-Z][a-z]*( [a-z]+)*$/);
    }
  });

  it('has no repeated colours and no repeated names', () => {
    const colors = PALETTE.map((c) => c.color);
    const names = PALETTE.map((c) => c.name);
    expect(new Set(colors).size).toBe(24);
    expect(new Set(names).size).toBe(24);
  });

  it('has black and white', () => {
    expect(PALETTE.map((c) => c.color)).toContain('#000000');
    expect(PALETTE.map((c) => c.color)).toContain('#ffffff');
  });

  it('keeps every colour drawing/index.js already offers', () => {
    expect(OLD_COLORS.length).toBeGreaterThanOrEqual(8);
    const colors = PALETTE.map((c) => c.color);
    for (const old of OLD_COLORS) expect(colors).toContain(old);
  });
});

describe('savedColours', () => {
  it('starts empty and reads the documented key', () => {
    expect(SAVED_KEY).toBe('cs-saved-colours');
    expect(MAX_SAVED).toBe(12);
    expect(savedColours(storage())).toEqual([]);
  });

  it('reads a saved list newest first, cleaned up', () => {
    const store = storage(JSON.stringify(['#FF0000', '#00ff00', 'red', 7, '#00ff00']));
    expect(savedColours(store)).toEqual(['#ff0000', '#00ff00']);
  });

  it('returns [] for broken JSON and for JSON that is not a list', () => {
    expect(savedColours(storage('{not json'))).toEqual([]);
    expect(savedColours(storage('null'))).toEqual([]);
    expect(savedColours(storage('{"a":1}'))).toEqual([]);
  });

  it('returns [] when storage is blocked', () => {
    expect(savedColours(blocked)).toEqual([]);
    expect(savedColours(undefined)).toEqual([]);
  });
});

describe('saveColour', () => {
  it('keeps 12, newest first, when 13 are saved', () => {
    const store = storage();
    const lists = [];
    for (let i = 0; i < 13; i += 1) lists.push(saveColour(store, `#0000${i.toString(16).padStart(2, '0')}`));
    const list = lists[lists.length - 1];
    expect(list.length).toBe(12);
    // Newest is the 13th colour; the first one saved fell off the end.
    expect(list[0]).toBe('#00000c');
    expect(list).not.toContain('#000000');
    expect(JSON.parse(store.read())).toEqual(list);
    expect(savedColours(store)).toEqual(list);
  });

  it('moves a duplicate to the front without growing', () => {
    const store = storage();
    saveColour(store, '#111111');
    saveColour(store, '#222222');
    const list = saveColour(store, '#111111');
    expect(list).toEqual(['#111111', '#222222']);
    expect(savedColours(store)).toEqual(['#111111', '#222222']);
  });

  it('matches hex case-insensitively for duplicates', () => {
    const store = storage(JSON.stringify(['#a1b2c3']));
    expect(saveColour(store, '#A1B2C3')).toEqual(['#a1b2c3']);
  });

  it('ignores a colour that is not #rrggbb', () => {
    const store = storage(JSON.stringify(['#123456']));
    expect(saveColour(store, 'red')).toEqual(['#123456']);
    expect(saveColour(store, '#12345')).toEqual(['#123456']);
    expect(saveColour(store, '')).toEqual(['#123456']);
    expect(savedColours(store)).toEqual(['#123456']);
  });

  it('repairs a broken list before adding', () => {
    const store = storage('{oops');
    expect(saveColour(store, '#abcdef')).toEqual(['#abcdef']);
  });

  it('still returns the new list when storage is blocked', () => {
    expect(saveColour(blocked, '#abcdef')).toEqual(['#abcdef']);
  });
});

describe('rgbToHex', () => {
  it('writes #rrggbb with two digits each', () => {
    expect(rgbToHex(1, 2, 3)).toBe('#010203');
    expect(rgbToHex(255, 255, 255)).toBe('#ffffff');
    expect(rgbToHex(0, 0, 0)).toBe('#000000');
  });

  it('rounds and clamps what a canvas can return', () => {
    expect(rgbToHex(15.6, -5, 300)).toBe('#1000ff');
  });

  it('takes a list as well', () => {
    expect(rgbToHex([255, 0, 128])).toBe('#ff0080');
  });
});

describe('pickColour', () => {
  // A closed square, 0..100, filled red.
  const SQUARE = [0, 0, 100, 0, 100, 100, 0, 100, 0, 0];
  const filled = { color: '#000000', width: 6, fill: '#e53935', points: SQUARE };
  const blueLine = { color: '#1e88e5', width: 6, points: [0, 50, 100, 50] };

  it('takes the fill of a closed stroke the tap is inside', () => {
    expect(pickColour({ strokes: [filled], x: 40, y: 40, pixel: [255, 255, 255, 255] })).toBe('#e53935');
  });

  it('prefers a fill over a line, even a line nearer the tap', () => {
    const hit = { strokes: [filled, blueLine], x: 50, y: 51, pixel: null };
    expect(pickColour(hit)).toBe('#e53935');
  });

  it('falls to the line colour within 12 units of a stroke', () => {
    expect(pickColour({ strokes: [blueLine], x: 50, y: 58, pixel: [255, 255, 255, 255] })).toBe('#1e88e5');
    // 12 units out still counts; 30 does not.
    expect(pickColour({ strokes: [blueLine], x: 50, y: 62, pixel: null })).toBe('#1e88e5');
    expect(pickColour({ strokes: [blueLine], x: 50, y: 80, pixel: [0, 0, 0, 255] })).toBe('#000000');
  });

  it('does not take the fill of a stroke the tap is outside', () => {
    const hit = { strokes: [filled], x: 300, y: 300, pixel: [10, 20, 30, 255] };
    expect(pickColour(hit)).toBe('#0a141e');
  });

  it('takes the topmost line when two overlap', () => {
    const green = { color: '#43a047', width: 6, points: [0, 50, 100, 50] };
    const hit = { strokes: [blueLine, green], x: 50, y: 52, pixel: null };
    expect(pickColour(hit)).toBe('#43a047');
  });

  it('falls to the pixel under the tap', () => {
    expect(pickColour({ strokes: [], x: 5, y: 5, pixel: [18, 52, 86, 255] })).toBe('#123456');
    expect(pickColour({ strokes: [blueLine], x: 500, y: 500, pixel: [1, 2, 3, 255] })).toBe('#010203');
  });

  it('treats a nearly transparent pixel as nothing (alpha under 10)', () => {
    expect(pickColour({ strokes: [], x: 5, y: 5, pixel: [1, 2, 3, 0] })).toBe(null);
    expect(pickColour({ strokes: [], x: 5, y: 5, pixel: [1, 2, 3, 9] })).toBe(null);
    expect(pickColour({ strokes: [], x: 5, y: 5, pixel: [1, 2, 3, 10] })).toBe('#010203');
  });

  it('is null with no strokes and no pixel', () => {
    expect(pickColour({ strokes: [], x: 5, y: 5, pixel: null })).toBe(null);
    expect(pickColour({ x: 5, y: 5 })).toBe(null);
    expect(pickColour(null)).toBe(null);
  });

  it('ignores strokes with no points and keeps working', () => {
    const broken = { color: '#8e24aa', width: 6, points: [] };
    expect(pickColour({ strokes: [broken], x: 0, y: 0, pixel: [255, 255, 255, 255] })).toBe('#ffffff');
  });

  it('hits a single-point dot', () => {
    const dot = { color: '#fdd835', width: 6, points: [50, 50] };
    expect(pickColour({ strokes: [dot], x: 52, y: 50, pixel: null })).toBe('#fdd835');
  });
});
