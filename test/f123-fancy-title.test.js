/**
 * The fancy title: its looks and colour sets, and the parts it draws
 * (addendum 2, F5, piece D2).
 *
 * Fabric is stood in for, so the numbers checked here are the renderer's own:
 * the stand-in measures a letter the way a chunky font does and records the
 * options it is given, and nothing here needs a canvas, a window or a network.
 */
import { describe, it, expect } from 'vitest';
import {
  FANCY_LOOKS, FANCY_COLOURS, CURVES, defaultFancy, normalizeFancy,
} from '../src/packages/captions/fancy/looks.js';
import {
  buildFancyParts, fancyFontReady, FANCY_FONT_FAMILY, FANCY_FONT_FILE,
} from '../src/packages/captions/fancy/render.js';

/** A Fabric stand-in: text measures itself, paths keep their own `d`. */
function fakeFabric() {
  class FakeText {
    constructor(text, props = {}) {
      this.type = 'text';
      this.text = text;
      Object.assign(this, props);
      const fontSize = this.fontSize || 20;
      const perLetter = 0.62 * fontSize;
      this.width = [...text].reduce((sum, ch) => sum + (ch === ' ' ? 0.3 : 0.62) * fontSize, 0) || perLetter;
      this.height = fontSize;
    }
  }
  class FakePath {
    constructor(d, props = {}) {
      this.type = 'path';
      this.path = d;
      Object.assign(this, props);
    }
  }
  return { Text: FakeText, Path: FakePath };
}

const RED = FANCY_COLOURS.red;
const GREEN = FANCY_COLOURS.green;
const GOLD = FANCY_COLOURS.gold;

/** The parts of one caption, drawn into a box. */
function partsOf(text, fancy, w = 420, h = 140) {
  return buildFancyParts(fakeFabric(), { id: 'cap-1', text, fancy }, { w, h });
}

/** The rectangle a part covers, its line and its lean included. */
function extentOf(part) {
  const halfW = (part.width || 0) / 2;
  const halfH = (part.height || 0) / 2;
  const line = (part.strokeWidth || 0) / 2;
  const rad = ((part.angle || 0) * Math.PI) / 180;
  const outX = Math.abs(Math.cos(rad)) * halfW + Math.abs(Math.sin(rad)) * halfH;
  const outY = Math.abs(Math.sin(rad)) * halfW + Math.abs(Math.cos(rad)) * halfH;
  return {
    minX: part.left - outX - line,
    maxX: part.left + outX + line,
    minY: part.top - outY - line,
    maxY: part.top + outY + line,
    angle: part.angle || 0,
  };
}

describe('the fancy looks', () => {
  it('are the four looks, in the panel order, each with a label and a picture', () => {
    expect(FANCY_LOOKS.map((look) => look.id)).toEqual(['hero', 'ribbon', 'spooky', 'cool']);
    for (const look of FANCY_LOOKS) {
      expect(look.label.length).toBeGreaterThan(0);
      expect(look.emoji.length).toBeGreaterThan(0);
    }
    expect(FANCY_LOOKS[0].label).toBe('Hero title');
  });

  it('give five colour sets, each with every colour the drawing uses', () => {
    expect(Object.keys(FANCY_COLOURS)).toEqual(['red', 'blue', 'green', 'purple', 'gold']);
    for (const set of Object.values(FANCY_COLOURS)) {
      expect(Object.keys(set).sort()).toEqual(
        ['extrude', 'face', 'inner', 'outer', 'ribbon', 'ribbonInner'],
      );
      for (const colour of Object.values(set)) expect(colour).toMatch(/^#[0-9a-f]{6}$/);
    }
  });

  it('offer the three curves', () => {
    expect(CURVES).toEqual([0, 1, 2]);
  });
});

describe('defaultFancy', () => {
  it('starts each look on its own colour set, so the first tap already looks right', () => {
    expect(defaultFancy('hero')).toEqual({ look: 'hero', colours: 'red', curve: 1, pop: false });
    expect(defaultFancy('ribbon')).toEqual({ look: 'ribbon', colours: 'gold', curve: 0, pop: false });
    expect(defaultFancy('spooky')).toEqual({ look: 'spooky', colours: 'green', curve: 1, pop: false });
    expect(defaultFancy('cool')).toEqual({ look: 'cool', colours: 'blue', curve: 0, pop: false });
  });

  it('falls back to the first look, and hands out a fresh object each time', () => {
    expect(defaultFancy('nonsense').look).toBe('hero');
    const first = defaultFancy('hero');
    first.colours = 'gold';
    expect(defaultFancy('hero').colours).toBe('red');
  });
});

describe('normalizeFancy', () => {
  it('reads a stored field', () => {
    expect(normalizeFancy({ look: 'cool', colours: 'purple', curve: 2, pop: true }))
      .toEqual({ look: 'cool', colours: 'purple', curve: 2, pop: true });
  });

  it('fills unknown values from the look, never throws', () => {
    expect(normalizeFancy({ look: 'spooky', colours: 'pink', curve: 9, pop: 'yes' }))
      .toEqual({ look: 'spooky', colours: 'green', curve: 1, pop: false });
    expect(normalizeFancy(undefined)).toEqual({ look: 'hero', colours: 'red', curve: 1, pop: false });
    expect(normalizeFancy('hero')).toEqual({ look: 'hero', colours: 'red', curve: 1, pop: false });
  });
});

describe('buildFancyParts', () => {
  it('draws a hero title with a face, a light inner line and a thick outer line', () => {
    const parts = partsOf('HERO', defaultFancy('hero'));
    const faces = parts.filter((part) => part.fill === RED.face);
    const outers = parts.filter((part) => part.fill === RED.outer && part.stroke === RED.outer);
    expect(faces).toHaveLength(4);
    for (const face of faces) {
      expect(face.stroke).toBe(RED.inner);
      expect(face.paintFirst).toBe('stroke');
      expect(face.strokeWidth).toBeGreaterThan(0);
      expect(face.strokeLineJoin).toBe('round');
    }
    expect(outers).toHaveLength(4);
    // The outside line is the thicker of the two, and drawn under the face.
    expect(outers[0].strokeWidth).toBeGreaterThan(faces[0].strokeWidth);
    expect(parts.indexOf(outers[0])).toBeLessThan(parts.indexOf(faces[0]));
    expect(parts.indexOf(outers[0])).toBeGreaterThan(parts.indexOf(faces[0]) - 9);
  });

  it('stands the letters on five solid steps, down and to the right', () => {
    const parts = partsOf('HERO', defaultFancy('hero'));
    const steps = parts.filter((part) => part.fill === RED.extrude);
    expect(steps).toHaveLength(20);
    const face = parts.find((part) => part.fill === RED.face && part.text === 'H');
    const deepest = steps.filter((part) => part.text === 'H').sort((a, b) => b.left - a.left)[0];
    expect(deepest.left).toBeGreaterThan(face.left);
    expect(deepest.top).toBeGreaterThan(face.top);
    expect(deepest.top - face.top).toBeCloseTo(5 * (face.fontSize * 0.05), 1);
    // Only the deepest step carries the outside line, so the edge is solid.
    expect(steps.filter((part) => part.stroke === RED.outer)).toHaveLength(4);
  });

  it('shrinks a long title until the whole thing is inside the box', () => {
    const w = 420;
    const h = 140;
    const parts = partsOf('A VERY LONG COVER TITLE THAT KEEPS GOING', defaultFancy('hero'), w, h);
    expect(parts.length).toBeGreaterThan(0);
    for (const part of parts.filter((part) => part.type === 'text')) {
      const box = extentOf(part);
      expect(box.minX).toBeGreaterThan(-0.5);
      expect(box.maxX).toBeLessThan(w + 0.5);
      expect(box.minY).toBeGreaterThan(-0.5);
      expect(box.maxY).toBeLessThan(h + 0.5);
    }
    // A long title is smaller than a short one in the same box.
    const shortSize = partsOf('HI', defaultFancy('hero'), w, h).find((part) => part.fill === RED.face).fontSize;
    const longSize = parts.find((part) => part.fill === RED.face).fontSize;
    expect(longSize).toBeLessThan(shortSize);
  });

  it('arches the words: a big arch lifts the middle higher than a flat title', () => {
    const flat = `HERO`.split('').length;
    const flatParts = partsOf('HERO', { look: 'hero', colours: 'red', curve: 0, pop: false });
    const archParts = partsOf('HERO', { look: 'hero', colours: 'red', curve: 2, pop: false });
    const flatFaces = flatParts.filter((part) => part.fill === RED.face);
    const archFaces = archParts.filter((part) => part.fill === RED.face);
    expect(flatFaces).toHaveLength(flat);
    // Flat letters all share one baseline; an arch leans them and lifts the ends.
    for (const face of flatFaces) expect(face.angle).toBe(0);
    const leans = archFaces.map((face) => face.angle);
    expect(leans[0]).toBeLessThan(0);
    expect(leans[leans.length - 1]).toBeGreaterThan(0);
    expect(Math.abs(leans[0])).toBeGreaterThan(3);
  });

  it('makes spooky letters wave, on the green set', () => {
    const parts = partsOf('BOO', defaultFancy('spooky'));
    const faces = parts.filter((part) => part.fill === GREEN.face);
    expect(faces).toHaveLength(3);
    const tops = faces.map((face) => face.top);
    expect(new Set(tops.map((top) => Math.round(top))).size).toBe(3);
    // Three steps, not five: a haunted title sits lower.
    expect(parts.filter((part) => part.fill === GREEN.extrude)).toHaveLength(9);
  });

  it('puts a folded banner behind a ribbon title, with no steps of its own', () => {
    const objects = partsOf('THE END', defaultFancy('ribbon'));
    const paths = objects.filter((part) => part.type === 'path');
    expect(paths).toHaveLength(3);
    const band = paths[2];
    expect(band.fill).toBe(GOLD.ribbon);
    expect(band.stroke).toBe(GOLD.ribbonInner);
    // The folds are drawn first, then the band, then the words on top.
    expect(paths[0].fill).toBe(GOLD.ribbonInner);
    expect(objects.indexOf(band)).toBeLessThan(objects.findIndex((part) => part.fill === GOLD.face));
    expect(objects.filter((part) => part.fill === GOLD.extrude)).toHaveLength(0);
    // The band really sits behind the words, inside the box: Fabric places a
    // path by its own bounding box, so the corners have to come from the path.
    const numbers = band.path.match(/-?\d+(?:\.\d+)?/g).map(Number);
    const bandXs = numbers.filter((_, index) => index % 2 === 0);
    const bandYs = numbers.filter((_, index) => index % 2 === 1);
    const faces = objects.filter((part) => part.fill === GOLD.face);
    expect(Math.min(...bandXs)).toBeGreaterThanOrEqual(0);
    expect(Math.max(...bandXs)).toBeLessThanOrEqual(420);
    expect(Math.min(...bandXs)).toBeLessThan(faces[0].left - faces[0].width / 2);
    expect(Math.max(...bandXs)).toBeGreaterThan(faces[faces.length - 1].left + faces[0].width / 2);
    expect(band.left).toBeCloseTo(Math.min(...bandXs), 2);
    expect(band.top).toBeCloseTo(Math.min(...bandYs), 2);
  });

  it('adds a burst behind everything when the title pops', () => {
    const quiet = partsOf('WOW', { look: 'cool', colours: 'blue', curve: 0, pop: false });
    const popping = partsOf('WOW', { look: 'cool', colours: 'blue', curve: 0, pop: true });
    expect(popping.length).toBe(quiet.length + 1);
    expect(popping[0].type).toBe('path');
    expect(popping[0].fill).toBe(FANCY_COLOURS.blue.ribbon);
    const box = extentOf(popping[0]);
    expect(box.minX).toBeGreaterThanOrEqual(0);
    expect(box.maxX).toBeLessThanOrEqual(420);
  });

  it('draws the same title the same way every time', () => {
    const once = partsOf('SAME AGAIN', defaultFancy('hero'));
    const twice = partsOf('SAME AGAIN', defaultFancy('hero'));
    expect(JSON.stringify(twice)).toBe(JSON.stringify(once));
  });

  it('draws nothing for a hero title with no words yet, but keeps a ribbon visible', () => {
    expect(partsOf('   ', defaultFancy('hero'))).toEqual([]);
    const ribbon = partsOf('', defaultFancy('ribbon'));
    expect(ribbon.filter((part) => part.type === 'path').length).toBe(3);
    expect(ribbon.every((part) => part.type === 'path')).toBe(true);
  });

  it('copes with a tiny box and with no box at all', () => {
    expect(partsOf('HI', defaultFancy('hero'), 10, 8).length).toBeGreaterThan(0);
    const noBox = buildFancyParts(fakeFabric(), { text: 'HI', fancy: defaultFancy('hero') }, undefined);
    expect(noBox.length).toBeGreaterThan(0);
  });
});

describe('the bundled font', () => {
  it('names the family and the file under public/', () => {
    expect(FANCY_FONT_FAMILY.startsWith('"Bangers"')).toBe(true);
    expect(FANCY_FONT_FILE).toBe('fonts/Bangers-Regular.ttf');
  });

  it('resolves without a browser, once, and never throws', async () => {
    const first = fancyFontReady();
    expect(first).toBeInstanceOf(Promise);
    await expect(first).resolves.toBeUndefined();
    expect(fancyFontReady()).toBe(first);
  });
});
