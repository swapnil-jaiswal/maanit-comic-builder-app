/**
 * Fix round, PR 59/60 (I1, DeepSeek): askedOnly with a shared /g/ regex,
 * carrySentence giving up with '' while room remained, carryWords / carryRoom
 * never taking room the child's own words need.
 */
import { describe, it, expect } from 'vitest';
import { continuationLines } from '../../src/packages/aipicture/continuity/words.js';
import { MAX_REQUEST, MAX_WHAT, buildRequest, carryRoom, carrySentence, carryWords } from '../../src/packages/aipicture/request.js';

describe('askedOnly keeps no state between calls', () => {
  const earlier = "Please draw a background for a kids' comic: a red barn. Style: flat.";
  const later = "A picture. Please draw one panel of a kids' comic with made-up characters (not real people): the hero runs home";

  it('gives the same quote every time, whatever came before', () => {
    const asked = { hasPicture: false, choice: 'moment' };
    const text = (previousWords) => continuationLines({ ...asked, previousWords });
    const one = text(`${earlier} ${later}`);
    const two = text(`${earlier} ${later}`);
    expect(two).toBe(one);
    expect(one).toContain('the hero runs home');
    expect(one).not.toContain('red barn');
    // A call in between, on another text with an opener, changes nothing.
    text(earlier);
    expect(text(`${earlier} ${later}`)).toBe(one);
  });
});

describe('carrySentence', () => {
  it('says what there is room for instead of nothing when the sentence cannot settle (hard)', () => {
    const asked = { choice: 'moment', previousWords: 'x'.repeat(900), hasPicture: true };
    const room = 40;
    expect(carrySentence(asked, room)).toBe('');
    const hard = carrySentence(asked, room, { hard: true });
    expect(hard.length).toBeGreaterThan(0);
    expect(hard.length).toBeLessThanOrEqual(room);
    expect(hard.startsWith('The picture I just pasted')).toBe(true);
  });

  it('still fits the whole sentence when there is room', () => {
    const asked = { choice: 'newPlace', previousWords: 'x'.repeat(900), hasPicture: false };
    const text = carrySentence(asked, 300);
    expect(text.length).toBeGreaterThan(0);
    expect(text.length).toBeLessThanOrEqual(300);
    expect(text).toContain('xxxx');
  });
});

describe('carryWords', () => {
  const continuity = { choice: 'moment', previousWords: 'x'.repeat(900), hasPicture: true };

  it('keeps part of the continuation when not even the choice sentence fits whole', () => {
    expect(carryWords(continuity, null, 60).length).toBeGreaterThan(0);
    expect(carryWords(continuity, null, 60).length).toBeLessThanOrEqual(60);
  });

  it('drops the look rather than take room it does not have', () => {
    expect(carryWords(null, { style: 'cartoon', light: 'night' }, 5)).toBe('');
    expect(carryWords(null, { style: 'cartoon', light: 'night' }, 500)).toContain("Keep this comic's look");
  });
});

describe('carryRoom', () => {
  it('counts the joining space and never goes below nothing', () => {
    expect(carryRoom(['a'.repeat(100)])).toBe(MAX_REQUEST - 100 - 21);
    expect(carryRoom(['a'.repeat(MAX_REQUEST + 50)])).toBe(0);
  });

  it("never cuts the child's own words, whatever else the request carries", () => {
    const what = 'wa wa wa '.repeat(30).slice(0, MAX_WHAT).trim();
    const characters = Array.from({ length: 12 }, (_, i) => ({ name: `Name${i}`, looks: 'looks '.repeat(30) }));
    for (const mode of ['scene', 'panel']) {
      const text = buildRequest({
        mode,
        what,
        characters,
        story: { title: 'T', summary: 'story '.repeat(100) },
        artLook: { style: 'cartoon', light: 'night' },
        continuity: { choice: 'moment', hasPicture: true, previousWords: 'p'.repeat(900) },
      });
      expect(text.length).toBeLessThanOrEqual(MAX_REQUEST);
      expect(text).toContain(what);
    }
  });
});
