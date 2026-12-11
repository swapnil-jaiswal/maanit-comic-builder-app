/** B1: character defaults store (charDefaults.js + history.js). Failing first. */
import { beforeEach, describe, expect, it } from 'vitest';
import { STAR_KEY, EMPTY_FORM, DEFAULT_FORM, cleanForm, readStar, saveStar, startForm, recentForms, forgetAll, canStore } from '../src/packages/aipicture/charDefaults.js';
import { POSES, STYLES } from '../src/packages/mychars/prompt.js';
import { addToHistory, readHistory } from '../src/packages/aipicture/history.js';

function mem() {
  const m = new Map();
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => { m.set(k, String(v)); }, removeItem: (k) => { m.delete(k); }, _m: m };
}
const refusing = { getItem: () => null, setItem: () => { throw new Error('quota'); }, removeItem: () => {} };
const form = (who, p = {}) => ({ who, clothes: 'red cape', colours: 'red', pose: 'waving', style: 'cartoon', ...p });
const addChar = (s, comic, f, at) => addToHistory(s, comic, { mode: 'character', character: f, text: 'x', what: f.who }, at);

let s;
beforeEach(() => { s = mem(); });

describe('character defaults', () => {
  it('opens as main did until the star is pressed: standing and cartoon, nothing typed (S1)', () => {
    expect(DEFAULT_FORM.pose).toBe(POSES[0]);
    expect(DEFAULT_FORM.pose).toBe('standing');
    expect(DEFAULT_FORM.style).toBe(STYLES[0]);
    expect(DEFAULT_FORM.style).toBe('cartoon');
    addChar(s, 'c1', form('a dragon'), 1000);
    expect(startForm(s, 'c1')).toEqual({ ...DEFAULT_FORM });
    // the free-text fields open empty; only the two pickers have a value
    expect(startForm(s, 'c1')).toMatchObject({ who: '', clothes: '', colours: '' });
  });
  it('a star or the last request still fills all five (F2)', () => {
    saveStar(s, form('a robot', { pose: 'jumping', style: 'cute' }));
    expect(startForm(s, 'c2')).toEqual({ who: 'a robot', clothes: 'red cape', colours: 'red', pose: 'jumping', style: 'cute' });
    addChar(s, 'c1', form('a dragon', { pose: 'sitting', style: 'pixel art' }));
    expect(startForm(s, 'c1')).toEqual({ who: 'a dragon', clothes: 'red cape', colours: 'red', pose: 'sitting', style: 'pixel art' });
  });
  it('after the star: last request of this comic, else the star', () => {
    expect(saveStar(s, form('a robot'))).toBe(true);
    expect(startForm(s, 'c1').who).toBe('a robot');
    addChar(s, 'c1', form('a dragon'), 1000);
    addChar(s, 'c1', form('a cat'), 2000);
    expect(startForm(s, 'c1').who).toBe('a cat');
    expect(startForm(s, 'c2').who).toBe('a robot');
  });
  it('pressing the star again replaces it', () => {
    saveStar(s, form('a robot')); saveStar(s, form('a fox'));
    expect(readStar(s).who).toBe('a fox');
    expect(s.getItem(STAR_KEY)).toContain('a fox');
  });
  it('re-checks stored values', () => {
    s.setItem(STAR_KEY, JSON.stringify({ who: 'x'.repeat(99), pose: 'flying', style: 'oil', clothes: 5 }));
    const f = readStar(s);
    expect(f.who.length).toBe(60);
    expect(f.pose).toBe('');
    expect(f.style).toBe('');
    expect(f.clothes).toBe('');
    expect(cleanForm(null)).toEqual({ ...EMPTY_FORM });
    s.setItem(STAR_KEY, '{broken');
    expect(readStar(s)).toBeNull();
  });
  it('recent chips: 3 newest of this comic, else other comics', () => {
    for (const [i, who] of ['a', 'b', 'c', 'd'].entries()) addChar(s, 'c1', form(who), 1000 + i);
    expect(recentForms(s, 'c1').map((f) => f.who)).toEqual(['d', 'c', 'b']);
    expect(recentForms(s, 'c9').length).toBe(3);
  });
  it('forget clears the star and character forms only', () => {
    saveStar(s, form('a robot'));
    addChar(s, 'c1', form('a cat'), 1000);
    addToHistory(s, 'c1', { mode: 'scene', text: 'a beach', what: 'a beach' }, 1001);
    expect(forgetAll(s)).toBe(true);
    expect(readStar(s)).toBeNull();
    expect(startForm(s, 'c1')).toEqual({ ...DEFAULT_FORM });
    expect(readHistory(s, 'c1').map((e) => e.mode)).toEqual(['scene']);
  });
  it('a refused storage still works and claims nothing', () => {
    expect(canStore(refusing)).toBe(false);
    expect(saveStar(refusing, form('x'))).toBe(false);
    // Nothing could be read: the form opens exactly as main did (S1).
    expect(startForm(refusing, 'c1')).toEqual({ ...DEFAULT_FORM });
    expect(canStore(s)).toBe(true);
    expect(startForm(null, 'c1')).toEqual({ ...DEFAULT_FORM });
  });
});
