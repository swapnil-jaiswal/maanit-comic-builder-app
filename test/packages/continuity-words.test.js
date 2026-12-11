import { describe, it, expect } from 'vitest';
import {
  CHOICE_LABELS, DEFAULT_CHOICE, MATCH_LINE, MAX_PREVIOUS, STAY_TIP, continuationLines, lookLine, nextCamera,
} from '../../src/packages/aipicture/continuity/words.js';
import { buildRequest, describeShape, MAX_REQUEST, STYLE_WORDS, LIGHTS, SAFETY_LINE } from '../../src/packages/aipicture/request.js';

describe('words', () => {
  it('labels and tip', () => {
    expect(Object.keys(CHOICE_LABELS)).toEqual(['moment', 'newTime', 'newPlace']);
    expect(DEFAULT_CHOICE).toBe('moment');
    expect(STAY_TIP).toMatch(/same ChatGPT chat/);
  });
  it('picture and words: quotes the words, one line', () => {
    const s = continuationLines({ choice: 'moment', previousWords: 'a castle\non a hill', hasPicture: true });
    expect(s).toContain('a castle on a hill');
    expect(s).not.toMatch(/\n/);
    expect(s).not.toContain(MATCH_LINE);
  });
  it('picture without words says match this place and style (decision 4)', () => {
    expect(continuationLines({ choice: 'moment', previousWords: null, hasPicture: true })).toContain(MATCH_LINE);
  });
  it('nothing to continue from gives nothing', () => {
    expect(continuationLines({ choice: 'moment', previousWords: null, hasPicture: false })).toBe('');
  });
  it('the three choices say different things; unknown is the default', () => {
    const base = { previousWords: 'a cave', hasPicture: true };
    const all = ['moment', 'newTime', 'newPlace'].map((choice) => continuationLines({ ...base, choice }));
    expect(new Set(all).size).toBe(3);
    expect(continuationLines({ ...base, choice: 'zzz' })).toBe(all[0]);
  });
  it('cuts long earlier words', () => {
    const s = continuationLines({ choice: 'moment', previousWords: 'w'.repeat(2000), hasPicture: true });
    expect(s.match(/w+/)[0].length).toBeLessThanOrEqual(MAX_PREVIOUS);
  });
  it('look line', () => {
    expect(lookLine(null)).toBe('');
    expect(lookLine({ style: 'nope' })).toBe('');
    const s = lookLine({ style: 'cartoon', light: 'night' });
    expect(s).toContain(STYLE_WORDS.cartoon);
    expect(s).toContain(LIGHTS.night);
    expect(lookLine({ style: 'cartoon', light: 'night' }, { skipLight: true })).not.toContain(LIGHTS.night);
  });
  it('next camera walks wide, closer, new angle', () => {
    expect(nextCamera(null)).toBe('far');
    expect(nextCamera('far')).toBe('eye');
    expect(nextCamera('eye')).toBe('close');
    expect(nextCamera('close')).toBe('above');
    expect(nextCamera('above')).toBe('far');
  });
});

describe('buildRequest with continuity', () => {
  const base = { mode: 'scene', what: 'a castle on a hill', shape: describeShape(1600, 1000), style: 'cartoon' };
  it('is byte-identical without the new fields', () => {
    expect(buildRequest({ ...base, continuity: null, artLook: null })).toBe(buildRequest(base));
  });
  it('adds the continuity and the look after the safety line', () => {
    const s = buildRequest({ ...base, continuity: { choice: 'moment', previousWords: 'a dark cave', hasPicture: true },
      artLook: { style: 'cartoon', light: 'night' } });
    expect(s.startsWith(SAFETY_LINE)).toBe(true);
    expect(s).toContain('a dark cave');
    expect(s).toContain(LIGHTS.night);
    expect(s.indexOf('a dark cave')).toBeLessThan(s.indexOf('a castle on a hill'));
  });
  it('new time leaves the saved light out', () => {
    const s = buildRequest({ ...base, continuity: { choice: 'newTime', previousWords: 'x', hasPicture: true },
      artLook: { light: 'day' } });
    expect(s).not.toContain(LIGHTS.day);
  });
  it('the look alone still goes in (new place keeps the look)', () => {
    expect(buildRequest({ ...base, artLook: { style: 'blocky' }, style: undefined })).toContain(STYLE_WORDS.blocky);
  });
  it('stays within MAX_REQUEST', () => {
    const s = buildRequest({ ...base, what: 'z'.repeat(200),
      continuity: { choice: 'moment', previousWords: 'p'.repeat(1500), hasPicture: true }, artLook: { style: 'cartoon', light: 'day' } });
    expect(s.length).toBeLessThanOrEqual(MAX_REQUEST);
  });
  it('ignores continuity for an object', () => {
    const o = { mode: 'object', kind: 'other', what: 'a key', shape: describeShape(1600, 1600) };
    expect(buildRequest({ ...o, continuity: { choice: 'moment', previousWords: 'cave', hasPicture: true } })).toBe(buildRequest(o));
  });
});
