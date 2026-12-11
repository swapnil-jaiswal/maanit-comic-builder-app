import { describe, it, expect } from 'vitest';
import { requestOptions, pendingFor } from '../../src/packages/aipicture/continuity/flow.js';

const last = { hash: 'h', scene: { at: '2026-12-11T10:00:00.000Z', words: 'a cave' } };
const state = (over) => ({ ticked: true, choice: 'moment', pictureCopied: true, ...over });

describe('requestOptions', () => {
  it('ticked: the earlier words, the choice and whether a picture went', () => {
    expect(requestOptions('scene', state(), last, { style: 'cartoon' })).toEqual({
      continuity: { choice: 'moment', previousWords: 'a cave', hasPicture: true }, artLook: { style: 'cartoon' } });
  });
  it('no saved words: picture only (decision 4)', () => {
    const r = requestOptions('panel', state(), { hash: 'h', scene: { at: 'x' } }, null);
    expect(r.continuity).toEqual({ choice: 'moment', previousWords: null, hasPicture: true });
  });
  it('unticked or first scene: no continuity, the look still goes', () => {
    expect(requestOptions('scene', state({ ticked: false }), last, { light: 'day' })).toEqual({ continuity: null, artLook: { light: 'day' } });
    expect(requestOptions('scene', state(), null, undefined)).toEqual({ continuity: null, artLook: null });
  });
  it('not a scene or panel: nothing', () => {
    expect(requestOptions('object', state(), last, null).continuity).toBe(null);
  });
});

describe('pendingFor', () => {
  const copy = { comicId: 'c1', words: 'w', mode: 'scene', camera: 'eye', now: 5 };
  it('ticked with a last scene: a continuation', () => {
    expect(pendingFor(copy, state({ choice: 'newTime' }), last)).toEqual({
      comicId: 'c1', words: 'w', mode: 'scene', choice: 'newTime', continued: true, camera: 'eye', at: 5 });
  });
  it('unticked or no last scene: not a continuation', () => {
    expect(pendingFor(copy, state({ ticked: false }), last)).toMatchObject({ choice: null, continued: false });
    expect(pendingFor(copy, state(), null)).toMatchObject({ choice: null, continued: false });
  });
});
