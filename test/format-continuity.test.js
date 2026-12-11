import { describe, it, expect } from 'vitest';
import { createComic, createObject, validateComic } from '../src/format/comic.js';
import { validateScene, validateArtLook, CONTINUE_CHOICES } from '../src/format/continuity.js';

const H = '0000000000000000000000000000000000000000000000000000000000000001';
function withPicture(scene) {
  const c = createComic('t');
  c.assets[H] = { hash: H, mime: 'image/png', width: 10, height: 10 };
  if (scene !== undefined) c.assets[H].scene = scene;
  c.pages[0].objects.push(createObject('image', { assetHash: H }));
  return c;
}
const errs = (fn) => { const e = []; fn((p, m) => e.push(`${p}: ${m}`)); return e; };

describe('validateScene', () => {
  it('accepts a full scene', () => {
    expect(errs((err) => validateScene({ at: '2026-12-11T10:00:00.000Z', words: 'a castle', mode: 'scene',
      choice: 'moment', continued: true, camera: 'far', photo: false }, 'assets.x.scene', err))).toEqual([]);
  });
  it('needs at', () => {
    expect(errs((err) => validateScene({}, 's', err)).join()).toMatch(/s\.at/);
  });
  it('refuses bad fields', () => {
    const e = errs((err) => validateScene({ at: 'nope', words: 'x'.repeat(1501), mode: 'object', choice: 'later',
      continued: 'yes', camera: 'side', photo: 1 }, 's', err));
    for (const k of ['at', 'words', 'mode', 'choice', 'continued', 'camera', 'photo']) expect(e.join()).toContain(`s.${k}`);
  });
  it('ignores unknown keys and refuses a non-object', () => {
    expect(errs((err) => validateScene({ at: '2026-12-11T10:00:00.000Z', future: 1 }, 's', err))).toEqual([]);
    expect(errs((err) => validateScene('x', 's', err)).length).toBe(1);
  });
  it('has three choices', () => expect(CONTINUE_CHOICES).toEqual(['moment', 'newTime', 'newPlace']));
});

describe('validateArtLook', () => {
  it('accepts known keys, refuses unknown values', () => {
    expect(errs((err) => validateArtLook({ style: 'cartoon', light: 'night' }, err))).toEqual([]);
    expect(errs((err) => validateArtLook({}, err))).toEqual([]);
    const e = errs((err) => validateArtLook({ style: 'oil', light: 'neon' }, err)).join();
    expect(e).toContain('artLook.style');
    expect(e).toContain('artLook.light');
    expect(errs((err) => validateArtLook([], err)).length).toBe(1);
  });
});

describe('validateComic with the new fields (version stays 6)', () => {
  it('an old comic is unchanged and valid', () => {
    const c = withPicture();
    expect(c.version).toBe(6);
    expect(validateComic(c)).toEqual({ ok: true, errors: [] });
  });
  it('accepts a scene and a look', () => {
    const c = withPicture({ at: '2026-12-11T10:00:00.000Z', words: 'a castle', continued: true });
    c.artLook = { style: 'cartoon', light: 'day' };
    expect(validateComic(c).errors).toEqual([]);
  });
  it('reports a bad scene and a bad look', () => {
    const c = withPicture({ at: 5 });
    c.artLook = { style: 'oil' };
    const r = validateComic(c);
    expect(r.ok).toBe(false);
    expect(r.errors.join()).toMatch(/assets\.000000000000\.scene\.at/);
    expect(r.errors.join()).toMatch(/artLook\.style/);
  });
});
