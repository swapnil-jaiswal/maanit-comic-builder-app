import { describe, it, expect } from 'vitest';
import {
  DEFAULT_CHOICE, MAX_PREVIOUS, continuationLines,
} from '../../src/packages/aipicture/continuity/words.js';
import {
  SAFETY_LINE, buildRequest, describeShape,
} from '../../src/packages/aipicture/request.js';
import { sceneFields } from '../../src/packages/aipicture/continuity/scenes.js';

/** One scene request, built the way the dialog builds it. */
function sceneRequest(what, previousWords) {
  return buildRequest({
    mode: 'scene',
    what,
    shape: describeShape(1600, 1000),
    style: 'cartoon',
    continuity: previousWords ? { choice: DEFAULT_CHOICE, previousWords, hasPicture: true } : null,
    artLook: { style: 'cartoon', light: 'day' },
  });
}

describe('a continuation quotes the scene, not the older request', () => {
  const orchard = sceneRequest('an apple orchard in autumn', null);
  const ocean = sceneRequest('a blue ocean with big waves', orchard);
  const desert = sceneRequest('a hot desert with sand dunes', ocean);

  it('the stored words are still the whole request (provenance)', () => {
    const scene = sceneFields({ pending: { words: ocean, mode: 'scene' }, now: 0 });
    expect(scene.words).toBe(ocean);
    expect(scene.words.startsWith(SAFETY_LINE)).toBe(true);
  });

  it('quotes the place the last scene showed, not the request boilerplate', () => {
    const said = continuationLines({ choice: DEFAULT_CHOICE, previousWords: ocean, hasPicture: true });
    expect(said).toContain('a blue ocean with big waves');
    expect(said).not.toContain(SAFETY_LINE);
    expect(said).not.toContain('Please draw');
    expect(said).not.toContain('Shape:');
  });

  it('scrolls no older scene into the quote', () => {
    const said = continuationLines({ choice: DEFAULT_CHOICE, previousWords: ocean, hasPicture: true });
    expect(said).not.toContain('apple orchard');
  });

  it('after three scenes the newest place is still described', () => {
    expect(desert).toContain('a hot desert with sand dunes');
    expect(desert).toContain('a blue ocean with big waves');
    expect(desert).not.toContain('apple orchard');
    // The safety line is said once, the sentence a child must never lose.
    expect(desert.split(SAFETY_LINE).length - 1).toBe(1);
  });

  it('the chained quote never grows past MAX_PREVIOUS', () => {
    let words = null;
    let request;
    for (let step = 0; step < 6; step += 1) {
      request = sceneRequest(`a place number ${step}`, words);
      const said = continuationLines({ choice: DEFAULT_CHOICE, previousWords: request, hasPicture: true });
      const quoted = said.slice(said.indexOf('"') + 1, said.lastIndexOf('"'));
      expect(quoted.length).toBeLessThanOrEqual(MAX_PREVIOUS);
      words = request;
    }
  });

  it('keeps working for the words a caller hands in that are not a request', () => {
    const said = continuationLines({ choice: DEFAULT_CHOICE, previousWords: 'a dark cave', hasPicture: true });
    expect(said).toContain('a dark cave');
  });

  it('keeps the story part of the last scene', () => {
    const withStory = buildRequest({
      mode: 'scene',
      what: 'a stone bridge',
      shape: describeShape(1600, 1000),
      style: 'cartoon',
      story: { narration: 'The bridge is very old', captions: [], dialogue: [], speech: [], characters: [] },
      continuity: null,
    });
    const said = continuationLines({ choice: DEFAULT_CHOICE, previousWords: withStory, hasPicture: true });
    expect(said).toContain('a stone bridge');
    expect(said).toContain('The bridge is very old');
  });
});
