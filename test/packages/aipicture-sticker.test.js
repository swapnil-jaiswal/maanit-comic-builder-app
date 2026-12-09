/**
 * The words of the ⭐ sticker request (piece "make", point 1).
 *
 * A sticker is not a picture on the page: the app cuts its white away, so
 * ChatGPT has to draw one thing, alone, on a plain white square, in the shaded
 * 3D look of the app's own 🧸 pack. Every one of those rules is a sentence a
 * child can read, and one of them missing is a sticker that cannot be trimmed.
 */
import { describe, it, expect } from 'vitest';
import {
  MAX_REQUEST, MODES, SAFETY_LINE, FRIENDLY_LINE, NO_WORDS_LINE, STICKER_SHAPE, STEPS_FOR,
  buildRequest, describeShape,
} from '../../src/packages/aipicture/request.js';

/** The request a child gets for "a happy dragon" on a square page. */
const words = () => buildRequest({ mode: 'sticker', what: 'a happy dragon', shape: describeShape(1600, 1600) });

describe('a sticker request', () => {
  it('is a mode of its own', () => {
    expect(MODES).toContain('sticker');
  });

  it('says each rule a sticker needs', () => {
    const text = words();
    const rules = [
      'One single thing only',
      'centred',
      'about 80% of a square picture',
      'cartoon 3D look',
      'flat cel shading',
      'one darker flat shape toward the bottom right',
      'one lighter flat shape toward the top left',
      'a small white shine spot',
      'thin dark outline',
      'bright plain colours',
      'no gradients',
      'no soft blur',
      'Bright clear colours',
      'Plain pure white background',
      'no shadow under it',
      'No letters or numbers',
      'Nothing else in the picture',
      STICKER_SHAPE,
    ];
    for (const rule of rules) expect(text, rule).toContain(rule);
  });

  it('keeps the safety line, the no-words line and the friendly line', () => {
    const text = words();
    expect(text).toContain(SAFETY_LINE);
    expect(text).toContain(NO_WORDS_LINE);
    expect(text.trim().endsWith(FRIENDLY_LINE)).toBe(true);
  });

  it('keeps the child\'s own words, and has an example when they type none', () => {
    expect(words()).toContain('a happy dragon');
    expect(buildRequest({ mode: 'sticker' })).toContain('a happy dragon');
  });

  it('stays under the limit even with the longest words a child may type', () => {
    const text = buildRequest({ mode: 'sticker', what: 'a'.repeat(400), shape: describeShape(1600, 1600) });
    expect(text.length).toBeLessThanOrEqual(MAX_REQUEST);
    // The rules at the end are never the part a cut takes away.
    expect(text).toContain('Plain pure white background');
    expect(text).toContain(FRIENDLY_LINE);
  });

  it('tells the child to bring the picture back in', () => {
    const steps = STEPS_FOR.sticker;
    expect(steps.length).toBeGreaterThan(0);
    expect(steps.join(' ')).toContain('⭐ Bring in my sticker');
    expect(steps.join(' ')).toContain('save it');
  });
});
