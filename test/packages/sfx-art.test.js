import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import {
  ART_KINDS,
  SOUND_IDS,
  SOUND_WORDS,
  artPath,
  gradientFor,
} from '../../src/packages/captions/sfxArt.js';

const SOURCE = new URL('../../src/packages/captions/sfxArt.js', import.meta.url);

/**
 * Every on-curve point of an SVG path, so a test can check the box without
 * needing a renderer. Command letters are consumed, numbers are read in the
 * groups each command takes (M/L: 2, C: 6, A: rx ry rot large sweep x y).
 * @param {string} d path data
 * @returns {{ x: number, y: number }[]}
 */
function pointsOf(d) {
  const tokens = d.match(/[A-Za-z]|-?\d*\.?\d+/g) || [];
  const points = [];
  let cmd = '';
  let i = 0;
  const num = () => Number(tokens[i++]);
  while (i < tokens.length) {
    const token = tokens[i];
    if (/[A-Za-z]/.test(token)) {
      cmd = token;
      i += 1;
      continue;
    }
    if (cmd === 'M' || cmd === 'L') {
      const x = num();
      const y = num();
      points.push({ x, y });
    } else if (cmd === 'C') {
      for (let k = 0; k < 3; k++) {
        const x = num();
        const y = num();
        points.push({ x, y });
      }
    } else if (cmd === 'A') {
      num(); // rx
      num(); // ry
      num(); // rotation
      num(); // large-arc flag
      num(); // sweep flag
      const x = num();
      const y = num();
      points.push({ x, y });
    } else {
      throw new Error(`unexpected path command ${cmd}`);
    }
  }
  return points;
}

describe('artPath', () => {
  const arts = ART_KINDS.filter((art) => art !== 'plain');

  it('draws every art kind as one closed path inside the box', () => {
    expect(arts).toEqual(['burst', 'zap', 'crash', 'splat', 'cloud']);
    for (const art of arts) {
      const d = artPath(art, 300, 120, 'seed-a');
      expect(typeof d, art).toBe('string');
      expect(d.startsWith('M'), art).toBe(true);
      expect(d.trim().endsWith('Z'), art).toBe(true);
      const points = pointsOf(d);
      expect(points.length, art).toBeGreaterThan(2);
      for (const p of points) {
        expect(Number.isFinite(p.x) && Number.isFinite(p.y), `${art} ${JSON.stringify(p)}`).toBe(true);
        expect(p.x, `${art} x ${JSON.stringify(p)}`).toBeGreaterThanOrEqual(0);
        expect(p.x, `${art} x ${JSON.stringify(p)}`).toBeLessThanOrEqual(300);
        expect(p.y, `${art} y ${JSON.stringify(p)}`).toBeGreaterThanOrEqual(0);
        expect(p.y, `${art} y ${JSON.stringify(p)}`).toBeLessThanOrEqual(120);
      }
    }
  });

  it('gives the same path for the same seed', () => {
    for (const art of arts) {
      const a = artPath(art, 300, 120, 'seed-a');
      const b = artPath(art, 300, 120, 'seed-a');
      expect(b, art).toBe(a);
    }
  });

  it('draws nothing for plain, or for a word from a newer version', () => {
    expect(artPath('plain', 300, 120, 'seed-a')).toBe('');
    expect(artPath('', 300, 120, 'seed-a')).toBe('');
    expect(artPath('lasers', 300, 120, 'seed-a')).toBe('');
  });

  it('keeps its points inside a wide shallow box too', () => {
    for (const art of arts) {
      for (const p of pointsOf(artPath(art, 420, 60, 7))) {
        expect(p.x, art).toBeGreaterThanOrEqual(0);
        expect(p.x, art).toBeLessThanOrEqual(420);
        expect(p.y, art).toBeGreaterThanOrEqual(0);
        expect(p.y, art).toBeLessThanOrEqual(60);
      }
    }
  });
});

describe('SOUND_WORDS', () => {
  it('has the 12 ready words with unique text', () => {
    expect(SOUND_WORDS).toHaveLength(12);
    const texts = SOUND_WORDS.map((word) => word.text);
    expect(new Set(texts).size).toBe(12);
    expect(texts).toEqual([
      'BOOM!',
      'ZAP!',
      'CRASH!',
      'POW!',
      'WHOOSH',
      'SPLAT!',
      'DING!',
      'BOING!',
      'ZOOM!',
      'POP!',
      'BONK!',
      'KABOOM!',
    ]);
  });

  it('points every word at a known art shape, colour and sound', () => {
    for (const word of SOUND_WORDS) {
      expect(ART_KINDS, word.text).toContain(word.art);
      expect(SOUND_IDS, `${word.text} sound`).toContain(word.sound);
      for (const key of ['fill', 'fill2', 'stroke']) {
        expect(word[key], `${word.text} ${key}`).toMatch(/^#[0-9a-f]{6}$/);
      }
    }
  });

  it('maps the rough words to their own sound', () => {
    const byText = (text) => SOUND_WORDS.find((word) => word.text === text);
    expect(byText('BONK!').sound).toBe('boing');
    expect(byText('KABOOM!').sound).toBe('boom');
    expect(SOUND_IDS).toHaveLength(10);
  });
});

describe('gradientFor', () => {
  it('is a linear gradient from the top to the bottom of the letters', () => {
    const gradient = gradientFor('#ff0000', '#ffff00', 100);
    expect(gradient.type).toBe('linear');
    expect(gradient.coords).toEqual({ x1: 0, y1: 0, x2: 0, y2: 100 });
    expect(gradient.colorStops).toHaveLength(2);
    expect(gradient.colorStops[0]).toEqual({ offset: 0, color: '#ff0000' });
    expect(gradient.colorStops[1]).toEqual({ offset: 1, color: '#ffff00' });
  });

  it('never asks for a zero-height gradient', () => {
    for (const h of [0, -20, undefined, NaN]) {
      const gradient = gradientFor('#ff0000', '#ffff00', h);
      expect(gradient.coords.y2).toBe(1);
    }
  });
});

describe('the module itself', () => {
  it('has no external URLs', () => {
    const source = readFileSync(SOURCE, 'utf8');
    expect(source).not.toMatch(/https?:\/\//i);
    expect(source).not.toMatch(/\bwww\./i);
  });
});

describe('one sound list', () => {
  it('uses the format module\'s SOUND_IDS, not a second copy', async () => {
    const look = await import('../../src/format/look.js');
    expect(SOUND_IDS).toBe(look.SOUND_IDS);
  });
});
