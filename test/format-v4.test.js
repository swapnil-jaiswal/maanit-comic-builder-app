/**
 * Format 4: looks and sounds (wave 1, piece 1).
 *
 * Every new field is optional and written only when it is not the default, so
 * an old comic and its byte count stay the same. The rules live in
 * src/format/look.js; this file states them as the lead's plan section 1 does.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  FORMAT_VERSION, CHARACTER_STYLES, BUBBLE_STYLES, createComic, createObject, validateComic, migrateComic,
} from '../src/format/comic.js';
import {
  SOUND_IDS, SFX_ARTS, BOX_SHAPES, NEW_BUBBLE_STYLES,
} from '../src/format/look.js';
import { blockworldPresets } from '../src/packages/characters/blockworld.js';
import { Editor } from '../src/core/editor.js';

const here = dirname(fileURLToPath(import.meta.url));
const fixtures = join(here, 'fixtures');
const readFixture = (name) => JSON.parse(readFileSync(join(fixtures, name), 'utf8'));

function pageWith(objects) {
  const c = createComic('Looks');
  c.pages[0].objects.push(...objects);
  return c;
}
const errorsOf = (c) => validateComic(c).errors;
const hasError = (errors, path) => errors.some((e) => e.startsWith(`${path}:`));

const bubble = (props = {}) => createObject('bubble', { x: 10, y: 10, w: 200, h: 100, ...props });
const caption = (props = {}) => createObject('caption', { x: 10, y: 10, w: 200, h: 100, ...props });
const sfx = (props = {}) => createObject('sfx', { x: 10, y: 10, w: 200, h: 100, ...props });
const drawing = (strokes) => createObject('drawing', { x: 10, y: 10, w: 200, h: 100, strokes });

describe('format 4: version and migration', () => {
  it('keeps every format 4 rule at version 5', () => {
    expect(FORMAT_VERSION).toBe(7);
    expect(createComic('x').version).toBe(7);
  });

  it('raises a version 1, 2 and 3 comic to the newest version in place and changes nothing else', () => {
    const v3 = readFixture('wide-3page.json');
    const v2 = readFixture('tall-legacy-v2.json');
    const v1 = JSON.parse(JSON.stringify(v3));
    v1.version = 1;

    for (const [doc, from] of [[v1, 1], [v2, 2], [v3, 3]]) {
      expect(doc.version).toBe(from);
      const before = JSON.parse(JSON.stringify(doc));
      delete before.version;
      expect(migrateComic(doc)).toBe(doc);
      expect(doc.version).toBe(FORMAT_VERSION);
      const after = JSON.parse(JSON.stringify(doc));
      delete after.version;
      expect(after).toEqual(before);
      expect(validateComic(doc)).toEqual({ ok: true, errors: [] });
    }
  });

  // The block-world style landed on main as format 3; format 4 must keep it
  // (its style name, its 14 parts and its feet-anchored box) while it raises
  // the version.
  it('keeps a version 3 block-world comic on the way up', () => {
    const tavi = blockworldPresets()[0];
    const c = createComic('Block world');
    c.characters.push(tavi);
    c.pages[0].objects.push(createObject('character', { characterId: tavi.id, w: 326, h: 978 }));
    c.version = 3;

    const before = JSON.parse(JSON.stringify(c));
    delete before.version;
    expect(migrateComic(c)).toBe(c);
    expect(c.version).toBe(FORMAT_VERSION);
    const after = JSON.parse(JSON.stringify(c));
    delete after.version;
    expect(after).toEqual(before);
    expect(CHARACTER_STYLES).toContain('blockworld');
    expect(validateComic(c)).toEqual({ ok: true, errors: [] });
  });
});

describe('format 4: bubble styles', () => {
  it('keeps the seven styles in order', () => {
    expect(BUBBLE_STYLES).toEqual(['speech', 'thought', 'shout', 'whisper', 'scream', 'robot', 'narrator']);
    expect(NEW_BUBBLE_STYLES).toEqual(['whisper', 'scream', 'robot', 'narrator']);
  });
});

describe('format 4: text look', () => {
  it('refuses bold or italic that is not true or false', () => {
    for (const field of ['bold', 'italic']) {
      for (const value of [1, 'yes', null, '']) {
        const errs = errorsOf(pageWith([bubble({ [field]: value })]));
        expect(hasError(errs, `pages[0].objects[0].${field}`)).toBe(true);
      }
      expect(errorsOf(pageWith([bubble({ [field]: true })])).length).toBe(0);
      expect(errorsOf(pageWith([bubble({ [field]: false })])).length).toBe(0);
    }
  });

  it('checks the letter outline width from 0 to 12', () => {
    expect(hasError(
      errorsOf(pageWith([bubble({ outlineWidth: 13, outlineColor: '#ffffff' })])),
      'pages[0].objects[0].outlineWidth',
    )).toBe(true);
    expect(hasError(
      errorsOf(pageWith([bubble({ outlineWidth: -1, outlineColor: '#ffffff' })])),
      'pages[0].objects[0].outlineWidth',
    )).toBe(true);
    expect(errorsOf(pageWith([bubble({ outlineWidth: 0, outlineColor: '#ffffff' })])).length).toBe(0);
    expect(errorsOf(pageWith([bubble({ outlineWidth: 12, outlineColor: '#ffffff' })])).length).toBe(0);
  });

  it('checks the outline colour as a colour', () => {
    expect(hasError(
      errorsOf(pageWith([bubble({ outlineColor: 'red' })])),
      'pages[0].objects[0].outlineColor',
    )).toBe(true);
    expect(errorsOf(pageWith([bubble({ outlineColor: '#ff00ff' })])).length).toBe(0);
  });

  it('checks the box line width from 0 to 16 on a bubble and a caption', () => {
    expect(hasError(
      errorsOf(pageWith([caption({ borderWidth: -1 })])),
      'pages[0].objects[0].borderWidth',
    )).toBe(true);
    expect(hasError(
      errorsOf(pageWith([bubble({ borderWidth: 17 })])),
      'pages[0].objects[0].borderWidth',
    )).toBe(true);
    expect(errorsOf(pageWith([caption({ borderWidth: 0 })])).length).toBe(0);
    expect(errorsOf(pageWith([caption({ borderWidth: 16 })])).length).toBe(0);
  });

  it('knows the three box shapes and refuses any other', () => {
    expect(BOX_SHAPES).toEqual(['square', 'rounded', 'torn']);
    expect(hasError(
      errorsOf(pageWith([caption({ box: 'wavy' })])),
      'pages[0].objects[0].box',
    )).toBe(true);
    for (const box of BOX_SHAPES) {
      expect(errorsOf(pageWith([caption({ box })])).length).toBe(0);
      expect(errorsOf(pageWith([bubble({ style: 'narrator', box })])).length).toBe(0);
    }
  });

  it('keeps the box shape for a caption or a story box only', () => {
    // A box shape left behind on a bubble that is no longer a story box is
    // ignored, not refused: changing the style must never damage the comic.
    expect(errorsOf(pageWith([bubble({ style: 'speech', box: 'torn' })])).length).toBe(0);
  });

  it('opens a comic whose story box kept its box shape after a change to Speech', () => {
    const comic = pageWith([]);
    // What the old writer left behind: a story box drawn on paper, then made
    // into a speech bubble. The next open must not call the comic damaged.
    const changed = bubble({ style: 'speech', box: 'torn' });
    comic.pages[0].objects.push(changed);
    const saved = JSON.parse(JSON.stringify(comic));
    const editor = new Editor({ comic: createComic('before') });
    expect(() => editor.loadComic(saved)).not.toThrow();
    expect(editor.comic.pages[0].objects[0].style).toBe('speech');
  });
});

describe('format 4: sound words', () => {
  it('names the ten sounds', () => {
    expect(SOUND_IDS).toEqual(['boom', 'zap', 'crash', 'pow', 'whoosh', 'splat', 'ding', 'boing', 'zoom', 'pop']);
    expect(SFX_ARTS).toEqual(['plain', 'burst', 'zap', 'crash', 'splat', 'cloud']);
  });

  it('accepts every sound and refuses an unknown one', () => {
    for (const sound of SOUND_IDS) {
      expect(errorsOf(pageWith([sfx({ sound })])).length).toBe(0);
    }
    expect(hasError(errorsOf(pageWith([sfx({ sound: 'moo' })])), 'pages[0].objects[0].sound')).toBe(true);
  });

  it('accepts every art and refuses an unknown one', () => {
    for (const art of SFX_ARTS) {
      expect(errorsOf(pageWith([sfx({ art })])).length).toBe(0);
    }
    expect(hasError(errorsOf(pageWith([sfx({ art: 'heart' })])), 'pages[0].objects[0].art')).toBe(true);
  });

  it('checks the second fill as a colour', () => {
    expect(errorsOf(pageWith([sfx({ fill2: '#00ccff' })])).length).toBe(0);
    expect(hasError(errorsOf(pageWith([sfx({ fill2: 'blue' })])), 'pages[0].objects[0].fill2')).toBe(true);
  });
});

describe('format 4: joined bubbles', () => {
  it('joins two bubbles', () => {
    expect(errorsOf(pageWith([
      bubble({ joinId: 'pair-1' }), bubble({ joinId: 'pair-1' }),
    ])).length).toBe(0);
  });

  it('lets a join of one bubble through: it is simply a bubble with no join', () => {
    // Deleting one bubble of a pair, duplicating one, or pasting one onto
    // another page leaves a lone joinId. That must never make a comic
    // unreadable, so it is not an error.
    expect(errorsOf(pageWith([bubble({ joinId: 'alone' })])).length).toBe(0);
  });

  it('lets a group of five through: more than four is not a join either', () => {
    const five = [];
    for (let i = 0; i < 5; i++) five.push(bubble({ joinId: 'crowd' }));
    expect(errorsOf(pageWith(five)).length).toBe(0);
  });

  it('opens a comic whose pair lost one bubble', () => {
    // The crash-recovery and file-open path: save a pair, delete one bubble
    // without repairing the id, and open it again.
    const comic = pageWith([
      bubble({ joinId: 'pair-1' }), bubble({ joinId: 'pair-1' }),
    ]);
    comic.pages[0].objects.splice(1, 1);
    const saved = JSON.parse(JSON.stringify(comic));
    const editor = new Editor({ comic: createComic('before') });
    expect(() => editor.loadComic(saved)).not.toThrow();
  });

  it('refuses a caption with a joinId', () => {
    expect(hasError(
      errorsOf(pageWith([caption({ joinId: 'pair-2' })])),
      'pages[0].objects[0].joinId',
    )).toBe(true);
  });

  it('refuses a joinId that is not 1 to 40 safe letters', () => {
    for (const joinId of ['', 'has space', 'UPPER', 'x'.repeat(41)]) {
      const errs = errorsOf(pageWith([bubble({ joinId }), bubble({ joinId })]));
      expect(hasError(errs, 'pages[0].objects[0].joinId')).toBe(true);
    }
    expect(errorsOf(pageWith([
      bubble({ joinId: 'a-b_c9' }), bubble({ joinId: 'a-b_c9' }),
    ])).length).toBe(0);
  });
});

describe('format 4: curved tails', () => {
  it('bends a tail from -1 to 1', () => {
    expect(errorsOf(pageWith([bubble({ tailBend: -1 })])).length).toBe(0);
    expect(errorsOf(pageWith([bubble({ tailBend: 0.5 })])).length).toBe(0);
    expect(hasError(
      errorsOf(pageWith([bubble({ tailBend: 1.5 })])),
      'pages[0].objects[0].tailBend',
    )).toBe(true);
    expect(hasError(
      errorsOf(pageWith([bubble({ tailBend: -1.5 })])),
      'pages[0].objects[0].tailBend',
    )).toBe(true);
  });
});

describe('format 4: filled drawing strokes', () => {
  it('fills a closed stroke only', () => {
    const closed = [0, 0, 100, 0, 100, 100, 0, 0];
    const open = [0, 0, 100, 0, 100, 100];
    expect(errorsOf(pageWith([
      drawing([{ color: '#000000', width: 3, points: closed, fill: '#ff0000' }]),
    ])).length).toBe(0);
    expect(hasError(
      errorsOf(pageWith([drawing([{ color: '#000000', width: 3, points: open, fill: '#ff0000' }])])),
      'pages[0].objects[0].strokes[0].fill',
    )).toBe(true);
    // A fill still has to be a colour, closed or not.
    expect(hasError(
      errorsOf(pageWith([drawing([{ color: '#000000', width: 3, points: closed, fill: 'red' }])])),
      'pages[0].objects[0].strokes[0].fill',
    )).toBe(true);
  });
});

describe('format 4: defaults stay out of the file', () => {
  it('writes no new key on a new bubble, caption or sound word', () => {
    for (const type of ['bubble', 'caption', 'sfx']) {
      const keys = Object.keys(JSON.parse(JSON.stringify(createObject(type))));
      for (const field of ['bold', 'italic', 'outlineColor', 'outlineWidth', 'box', 'art', 'fill2', 'sound', 'joinId', 'tailBend', 'borderWidth']) {
        expect(keys).not.toContain(field);
      }
    }
  });
});