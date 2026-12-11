import { describe, it, expect } from 'vitest';
import {
  DEFAULT_CHOICE,
} from '../../src/packages/aipicture/continuity/words.js';
import {
  MAX_REQUEST, buildRequest, describeShape,
} from '../../src/packages/aipicture/request.js';

const WHAT = 'a wide green valley with a river and a wooden bridge and a tall tree beside it, with a small hut on the far bank and birds over the water';
const BEFORE = 'a rocky cave with a fire inside and a narrow way out to a bright beach with palm trees and a blue sea beyond it'
  + ', and long grass on the sand and a small boat pulled up near the rocks';

/** A scene request with everything the dialog can set. */
function request(previousWords) {
  return buildRequest({
    mode: 'scene',
    what: WHAT,
    shape: describeShape(1600, 900),
    style: 'blockworld',
    light: 'sunset',
    camera: 'far',
    continuity: { choice: DEFAULT_CHOICE, previousWords, hasPicture: true },
    artLook: { style: 'blockworld', light: 'sunset' },
  });
}

describe('the child\'s own words are budgeted before the earlier ones', () => {
  const long = 'p'.repeat(MAX_REQUEST);

  it('keeps the whole new description', () => {
    expect(request(long)).toContain(WHAT);
  });

  it('shrinks the quoted earlier words instead', () => {
    const said = request(long);
    const quoted = said.slice(said.indexOf('It was: "') + 9, said.lastIndexOf('"'));
    expect(quoted.length).toBeLessThan(MAX_REQUEST - WHAT.length);
    expect(quoted.length).toBeLessThan(4 * MAX_REQUEST);
  });

  it('widens the quote again when there is room', () => {
    const short = request('a rocky cave');
    expect(short).toContain('a rocky cave');
    expect(short).toContain(WHAT);
    expect(short.length).toBeLessThanOrEqual(MAX_REQUEST);
  });

  it('still fits the comic limit', () => {
    expect(request(long).length).toBeLessThanOrEqual(MAX_REQUEST);
    expect(request(BEFORE).length).toBeLessThanOrEqual(MAX_REQUEST);
  });

  it('keeps the choice sentence even when the quote has to go', () => {
    const said = request(long);
    expect(said).toContain('Same place, the same things and the same light, a moment later.');
  });

  it('keeps a whole panel request inside the limit too', () => {
    const panel = buildRequest({
      mode: 'panel',
      what: WHAT,
      shape: describeShape(1200, 1600),
      style: 'blockworld',
      light: 'sunset',
      camera: 'far',
      characters: [{ name: 'Asha', looks: 'short hair, blue hoodie' }],
      story: { narration: 'They cross the bridge', captions: [], dialogue: [], speech: [], characters: [] },
      continuity: { choice: 'newTime', previousWords: long, hasPicture: true },
      artLook: { style: 'blockworld', light: 'sunset' },
    });
    expect(panel).toContain(WHAT);
    expect(panel.length).toBeLessThanOrEqual(MAX_REQUEST);
  });

  it('a request without continuity is unchanged', () => {
    const plain = {
      mode: 'scene',
      what: WHAT,
      shape: describeShape(1600, 900),
      style: 'blockworld',
      light: 'sunset',
      camera: 'far',
      artLook: { style: 'blockworld', light: 'sunset' },
    };
    expect(buildRequest({ ...plain, continuity: null })).toBe(buildRequest(plain));
  });
});
