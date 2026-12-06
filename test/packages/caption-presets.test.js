import { describe, it, expect } from 'vitest';
import {
  CAPTION_PRESETS, BUBBLE_PRESETS, applyPreset,
} from '../../src/packages/captions/presets.js';
import { validateLook } from '../../src/format/look.js';
import { createObject } from '../../src/format/comic.js';

/**
 * Everything a preset may write: the format-v4 look fields plus the existing
 * text fields a caption or bubble already has. `style` is here because a
 * preset that writes a box shape must switch a speech bubble to a story box
 * (narrator) in the same command, or the comic fails validation.
 * Kept here by hand (not imported from the module under test) so the test
 * really checks the module.
 */
const ALLOWED_KEYS = [
  'bold', 'italic', 'outlineColor', 'outlineWidth', 'borderWidth', 'box',
  'fill', 'stroke', 'color', 'font', 'fontSize', 'text', 'style',
];

const ALL = [...CAPTION_PRESETS, ...BUBBLE_PRESETS];

/**
 * Run one patch through validateLook. Piece 1 owns src/format/look.js and is
 * being written at the same time as this piece, so the call shape is taken as
 * either the err-callback style used by validateFlipbook (o, path, err) or a
 * plain validator that returns { ok, errors }. Both are supported here; a
 * wrong patch reports errors either way.
 * @param {object} patch
 * @returns {string[]} error messages, empty when the patch is valid
 */
function lookErrors(patch) {
  const reported = [];
  const out = validateLook(patch, 'patch', (path, msg) => reported.push(`${path}: ${msg}`));
  if (Array.isArray(out)) return out;
  if (out && Array.isArray(out.errors)) return reported.concat(out.errors);
  if (out && out.ok === false) return reported.length > 0 ? reported : ['invalid look'];
  return reported;
}

describe('the preset sets', () => {
  it('holds 8 captions and 5 bubbles', () => {
    expect(CAPTION_PRESETS).toHaveLength(8);
    expect(BUBBLE_PRESETS).toHaveLength(5);
  });

  it('gives every preset a unique id', () => {
    const ids = ALL.map((p) => p.id);
    expect(new Set(ids).size).toBe(ids.length);
    ids.forEach((id) => expect(id).toMatch(/^[a-z][a-z0-9-]*$/));
  });

  it('keeps every label short, plain and with one emoji', () => {
    ALL.forEach((p) => {
      expect(p.label.length).toBeLessThanOrEqual(18);
      expect(p.label).toBe(p.label.trim());
      const letters = p.label.replace(/[^A-Za-z]/g, '');
      expect(letters.length).toBeLessThanOrEqual(18);
      expect(letters.length).toBeGreaterThan(0);
      // One emoji: one pictographic code point, no skin tone or keycap extras.
      const parts = Array.from(p.emoji).filter((c) => c !== '\uFE0F');
      expect(parts).toHaveLength(1);
      expect(/\p{Extended_Pictographic}/u.test(p.emoji)).toBe(true);
    });
  });

  it('names the promised ready-made looks', () => {
    expect(CAPTION_PRESETS.map((p) => p.id)).toEqual(
      ['meanwhile', 'later', 'elsewhere', 'morning', 'end', 'scary', 'narrator', 'sign'],
    );
    expect(BUBBLE_PRESETS.map((p) => p.id)).toEqual(
      ['normal', 'loud', 'quiet', 'robot', 'spooky'],
    );
  });
});

describe('the patches', () => {
  // A bare patch has no `type`, so validateLook would ignore it and pass every
  // patch. Each patch is checked on the kind of object it is meant for: a
  // caption, or a bubble whose style the patch may change.
  it('validates every patch with the format v4 look rules', () => {
    CAPTION_PRESETS.forEach((p) => {
      const errors = lookErrors({ ...createObject('caption'), ...p.patch });
      expect({ id: p.id, errors }).toEqual({ id: p.id, errors: [] });
    });
    BUBBLE_PRESETS.forEach((p) => {
      const errors = lookErrors({ ...createObject('bubble'), ...p.patch });
      expect({ id: p.id, errors }).toEqual({ id: p.id, errors: [] });
    });
  });

  // The check above only means something if a bad patch really fails it: a
  // box shape the format does not know, and a box line on a sound word, are
  // refused. (A box shape left on a speech bubble is ignored, not refused:
  // changing a story box to Speech must never make a comic unreadable.)
  it('would catch a patch the format refuses', () => {
    expect(lookErrors({ ...createObject('bubble', { style: 'narrator' }), box: 'wavy' })).not.toEqual([]);
    expect(lookErrors({ ...createObject('bubble', { style: 'speech' }), box: 'torn' })).toEqual([]);
    expect(lookErrors({ ...createObject('bubble', { style: 'narrator' }), box: 'torn' })).toEqual([]);
    expect(lookErrors({ ...createObject('sfx'), borderWidth: 4 })).not.toEqual([]);
    // A bubble preset that writes a box shape must also switch the style,
    // or it would have been caught above by its own object failing.
    const spooky = BUBBLE_PRESETS.find((p) => p.id === 'spooky').patch;
    expect(spooky.style).toBe('narrator');
    expect(lookErrors({ ...createObject('bubble', { style: 'speech' }), ...spooky })).toEqual([]);
  });

  it('"meanwhile" is exactly the planned look', () => {
    const meanwhile = CAPTION_PRESETS.find((p) => p.id === 'meanwhile');
    expect(meanwhile.patch).toEqual({
      fill: '#ffe14d', bold: true, italic: true, box: 'square', text: 'Meanwhile...',
    });
  });

  it('writes only look fields, never a key outside the allowed list', () => {
    ALL.forEach((p) => {
      Object.keys(p.patch).forEach((key) => {
        expect({ id: p.id, key, allowed: ALLOWED_KEYS.includes(key) })
          .toEqual({ id: p.id, key, allowed: true });
      });
    });
  });

  it('never writes a default value, so old objects keep their bytes', () => {
    ALL.forEach((p) => {
      expect(p.patch.bold).not.toBe(false);
      expect(p.patch.italic).not.toBe(false);
      expect(p.patch.outlineWidth).not.toBe(0);
      expect(p.patch.borderWidth).not.toBe(0);
      expect(Object.prototype.hasOwnProperty.call(p.patch, 'fontSize')).toBe(false);
    });
  });

  it('gives the loud, quiet, robot and spooky bubbles their promised look', () => {
    const byId = (id) => BUBBLE_PRESETS.find((p) => p.id === id).patch;
    expect(byId('loud')).toMatchObject({ bold: true, stroke: '#e01b2b' });
    expect(byId('quiet')).toMatchObject({ italic: true, color: '#7a7a7a' });
    expect(byId('robot')).toMatchObject({ font: 'core/blocky', fill: '#1d2b1d', color: '#7dff8a' });
    expect(byId('spooky')).toMatchObject({ style: 'narrator', box: 'torn', fill: '#4b2a72' });
    // "Normal" is the plain look: it changes nothing and costs no bytes.
    expect(byId('normal')).toEqual({});
  });

  it('gives the scary, narrator and sign captions their promised look', () => {
    const byId = (id) => CAPTION_PRESETS.find((p) => p.id === id).patch;
    expect(byId('scary')).toMatchObject({ box: 'torn', color: '#ffffff' });
    expect(byId('narrator')).toMatchObject({ fill: '#cfe0ff' });
    expect(byId('sign')).toMatchObject({ box: 'rounded', fill: '#d9a066', stroke: '#6b4a2a' });
  });
});

describe('applyPreset', () => {
  const meanwhile = CAPTION_PRESETS.find((p) => p.id === 'meanwhile');
  const loud = BUBBLE_PRESETS.find((p) => p.id === 'loud');

  it('keeps the words the child already typed', () => {
    const caption = createObject('caption', { text: 'My own words' });
    const patch = applyPreset(caption, meanwhile);
    expect(patch).toEqual({ fill: '#ffe14d', bold: true, italic: true, box: 'square' });
    expect(Object.prototype.hasOwnProperty.call(patch, 'text')).toBe(false);
    expect(caption.text).toBe('My own words');
  });

  it('puts the preset words in an empty caption', () => {
    const caption = createObject('caption');
    expect(caption.text).toBe('');
    expect(applyPreset(caption, meanwhile).text).toBe('Meanwhile...');
    expect(applyPreset({}, meanwhile).text).toBe('Meanwhile...');
    expect(applyPreset(createObject('caption', { text: '   ' }), meanwhile).text).toBe('Meanwhile...');
  });

  it('adds no words when the preset has none', () => {
    const bubble = createObject('bubble');
    const patch = applyPreset(bubble, loud);
    expect(patch).toEqual({ bold: true, stroke: '#e01b2b', borderWidth: 6 });
    expect(Object.prototype.hasOwnProperty.call(patch, 'text')).toBe(false);
  });

  it('returns a fresh patch, so a caller cannot change the presets', () => {
    const caption = createObject('caption');
    const patch = applyPreset(caption, meanwhile);
    patch.fill = '#000000';
    expect(meanwhile.patch.fill).toBe('#ffe14d');
    expect(applyPreset(caption, meanwhile).fill).toBe('#ffe14d');
    expect(caption.text).toBe('');
  });

  it('turns a speech bubble into a story box with "Spooky"', () => {
    const speech = createObject('bubble', { style: 'speech', text: 'Boo' });
    const spooky = BUBBLE_PRESETS.find((p) => p.id === 'spooky');
    const patch = applyPreset(speech, spooky);
    expect(patch.style).toBe('narrator');
    expect(patch.box).toBe('torn');
    // One command, one patch: the result is a comic the format accepts.
    expect(lookErrors({ ...speech, ...patch })).toEqual([]);
    expect(speech.style).toBe('speech');
  });

  it('is a patch the format accepts after it is applied', () => {
    const caption = createObject('caption');
    const patch = applyPreset(caption, meanwhile);
    const next = { ...caption, ...patch };
    expect(lookErrors(patch)).toEqual([]);
    expect(next.text).toBe('Meanwhile...');
    expect(next.box).toBe('square');
  });
});
