/**
 * Format 5: flipbook actors (wave 7, piece 1).
 *
 * Every new field is optional and written only when it is not the default, so
 * an old comic and an old flipbook keep their bytes and play exactly as they
 * did. The rules live in src/format/flipbook.js and in the shared object check
 * in src/format/comic.js; this file states them as the plan does.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  FORMAT_VERSION, createComic, createPage, createObject, validateComic, migrateComic, checkObjectBody,
} from '../src/format/comic.js';
import {
  STAGE, DEFAULT_FPS, FLIP_LIMITS, EASE_STEPS, ACTOR_TYPES, KEY_LIMITS,
  flipbookDefaults, toPlaybook, actorCharacterIds, actorSprite,
} from '../src/format/flipbook.js';
import { Editor } from '../src/core/editor.js';

const here = dirname(fileURLToPath(import.meta.url));
const readFixture = (name) => JSON.parse(readFileSync(join(here, 'fixtures', name), 'utf8'));

function comicWith(...objects) {
  const comic = createComic('Actors');
  comic.pages[0].objects.push(...objects);
  return comic;
}
const errorsOf = (comic) => validateComic(comic).errors;
const hasError = (errors, path) => errors.some((e) => e.startsWith(`${path}:`));

const CHARACTER = { id: 'ch_mia', name: 'Mia', style: 'blocky', parts: {}, colors: {} };
const STICKER = 'blocky-basic/star';

/** A flipbook with four blank frames, ready for actors. */
function fourFrames(props = {}) {
  return createObject('flipbook', {
    x: 100, y: 100, w: 400, h: 300,
    frames: ['f1', 'f2', 'f3', 'f4'].map((id) => ({ id, hold: 1, strokes: [] })),
    ...props,
  });
}

/** One actor key at `frame`, centred on the stage unless told otherwise. */
function key(frame, props = {}) {
  return { frame, x: 500, y: 600, scale: 1, rot: 0, flipX: false, ...props };
}

function characterActor(props = {}) {
  return {
    id: 'actor_mia',
    ease: 'even',
    obj: createObject('character', { characterId: CHARACTER.id, expression: 'happy', w: 200, h: 400 }),
    keys: [key('f1'), key('f4', { x: 800 })],
    ...props,
  };
}

function stickerActor(props = {}) {
  return {
    id: 'actor_star',
    ease: 'gentle',
    obj: createObject('sticker', { assetRef: STICKER, w: 160, h: 160 }),
    keys: [key('f1', { x: 100, y: 600 }), key('f4', { x: 800, y: 600 })],
    ...props,
  };
}

function sfxActor(props = {}) {
  return {
    id: 'actor_boom',
    ease: 'even',
    obj: createObject('sfx', { text: 'BOOM!', sound: 'boom', w: 220, h: 120 }),
    keys: [key('f3', { hide: true }), key('f4')],
    ...props,
  };
}

/** A comic holding one flipbook, with the character its actor uses. */
function comicWithActors(...actors) {
  const comic = createComic('Actors');
  comic.characters.push(CHARACTER);
  comic.pages[0].objects.push(fourFrames({ actors }));
  return comic;
}

describe('format 5: version and migration', () => {
  it('is version 5 and a new comic says so', () => {
    expect(FORMAT_VERSION).toBe(6);
    expect(createComic('x').version).toBe(6);
    expect(createComic('x').version).toBe(FORMAT_VERSION);
  });

  it('raises a version 1, 2, 3 and 4 comic to 5 in place and changes nothing else', () => {
    const wide = readFixture('wide-3page.json'); // version 3
    const legacy = readFixture('tall-legacy-v2.json'); // version 2
    const v1 = JSON.parse(JSON.stringify(wide));
    v1.version = 1;
    const v4 = JSON.parse(JSON.stringify(wide));
    v4.version = 4;

    for (const [doc, from] of [[v1, 1], [legacy, 2], [wide, 3], [v4, 4]]) {
      expect(doc.version).toBe(from);
      const before = JSON.parse(JSON.stringify(doc));
      delete before.version;
      expect(migrateComic(doc)).toBe(doc);
      expect(doc.version).toBe(6);
      const after = JSON.parse(JSON.stringify(doc));
      delete after.version;
      expect(after).toEqual(before);
      expect(validateComic(doc)).toEqual({ ok: true, errors: [] });
    }
  });

  it('keeps an old flipbook at the speed it was saved with', () => {
    const doc = readFixture('tall-legacy-v2.json');
    migrateComic(doc);
    const flipbook = doc.pages.flatMap((p) => p.objects).find((o) => o.type === 'flipbook');
    expect(flipbook.fps).toBe(6);
    expect(flipbook.pingpong).toBeUndefined();
    expect(flipbook.actors).toBeUndefined();
    expect(validateComic(doc).ok).toBe(true);
  });

  it('refuses a version 7 comic with the friendly message', () => {
    const doc = createComic('New');
    doc.version = 7;
    expect(() => migrateComic(doc)).toThrow(/newer version/);
    expect(validateComic(doc).ok).toBe(false);
  });

  it('opens a version 4 comic through the editor', () => {
    const editor = new Editor({ comic: createComic('A') });
    const old = createComic('B');
    old.version = 4;
    editor.loadComic(old);
    expect(editor.comic.version).toBe(6);
  });
});

describe('format 5: a new flipbook', () => {
  it('starts at twelve frames a second and writes no new key', () => {
    expect(DEFAULT_FPS).toBe(12);
    const book = createObject('flipbook');
    expect(book.fps).toBe(12);
    expect(book.loop).toBe(true);
    expect({ fps: book.fps, loop: book.loop, frames: book.frames }).toEqual(flipbookDefaults());
    expect(Object.keys(book)).not.toContain('pingpong');
    expect(Object.keys(book)).not.toContain('actors');
  });

  it('adds no field at its default to a flipbook with no actors', () => {
    const comic = comicWith(fourFrames());
    expect(validateComic(comic)).toEqual({ ok: true, errors: [] });
    const saved = JSON.parse(JSON.stringify(comic.pages[0].objects[0]));
    expect(Object.keys(saved)).not.toContain('pingpong');
    expect(Object.keys(saved)).not.toContain('actors');
  });
});

describe('format 5: pingpong', () => {
  it('takes true or false, or nothing at all', () => {
    for (const value of [true, false, undefined]) {
      const comic = comicWith(fourFrames(value === undefined ? {} : { pingpong: value }));
      expect(validateComic(comic).ok).toBe(true);
    }
  });

  it('refuses a pingpong that is not true or false', () => {
    const errors = errorsOf(comicWith(fourFrames({ pingpong: 'yes' })));
    expect(hasError(errors, 'pages[0].objects[0].pingpong')).toBe(true);
  });
});

describe('format 5: actors', () => {
  it('names the two eases and the three actor types', () => {
    expect(EASE_STEPS).toEqual(['even', 'gentle']);
    expect(ACTOR_TYPES).toEqual(['character', 'sticker', 'sfx']);
    expect(FLIP_LIMITS.maxActors).toBe(6);
  });

  it('accepts a character, a sticker and a sound word', () => {
    expect(validateComic(comicWithActors(characterActor())).ok).toBe(true);
    expect(validateComic(comicWithActors(stickerActor())).ok).toBe(true);
    expect(validateComic(comicWithActors(sfxActor())).ok).toBe(true);
    expect(validateComic(comicWithActors(characterActor(), stickerActor(), sfxActor())).ok).toBe(true);
  });

  it('allows six actors a flipbook, not seven', () => {
    const six = Array.from({ length: 6 }, (_, i) => stickerActor({ id: `actor_${i + 1}` }));
    expect(validateComic(comicWithActors(...six)).ok).toBe(true);
    const seven = Array.from({ length: 7 }, (_, i) => stickerActor({ id: `actor_${i + 1}` }));
    const errors = errorsOf(comicWithActors(...seven));
    expect(hasError(errors, 'pages[0].objects[0].actors')).toBe(true);
  });

  it('needs a safe, short, unique id', () => {
    const bad = (props) => {
      const errors = errorsOf(comicWithActors(stickerActor(props)));
      return { errors, has: hasError(errors, 'pages[0].objects[0].actors[0].id') };
    };
    expect(bad({ id: '' }).has).toBe(true);
    expect(bad({ id: 'x'.repeat(41) }).has).toBe(true);
    expect(bad({ id: 'Actor One' }).has).toBe(true);
    expect(bad({ id: 'Actor' }).has).toBe(true);
    expect(bad({ id: 'a-b_c9' }).has).toBe(false);
    const twice = errorsOf(comicWithActors(stickerActor(), stickerActor()));
    expect(hasError(twice, 'pages[0].objects[0].actors[1].id')).toBe(true);
  });

  it('needs a known ease', () => {
    expect(hasError(
      errorsOf(comicWithActors(stickerActor({ ease: 'bouncy' }))),
      'pages[0].objects[0].actors[0].ease',
    )).toBe(true);
    expect(validateComic(comicWithActors(stickerActor({ ease: 'gentle' }))).ok).toBe(true);
  });

  it('accepts only a character, sticker or sound word, and checks it as a real object', () => {
    for (const type of ['bubble', 'caption', 'image', 'drawing', 'flipbook']) {
      const actor = stickerActor({ obj: createObject(type) });
      expect(hasError(errorsOf(comicWithActors(actor)), 'pages[0].objects[0].actors[0].obj.type')).toBe(true);
    }
    // The character rule comes from the shared check in comic.js, so an actor
    // cannot point at a character the comic does not have.
    const unknown = characterActor();
    unknown.obj.characterId = 'ch_ghost';
    expect(hasError(
      errorsOf(comicWithActors(unknown)),
      'pages[0].objects[0].actors[0].obj.characterId',
    )).toBe(true);
    // ...and a sticker's art is checked the same way a page sticker's is.
    const ref = stickerActor();
    ref.obj.assetRef = 'not a ref';
    expect(hasError(errorsOf(comicWithActors(ref)), 'pages[0].objects[0].actors[0].obj.assetRef')).toBe(true);
    // A sound word keeps its sound rule.
    const word = sfxActor();
    word.obj.sound = 'moo';
    expect(hasError(errorsOf(comicWithActors(word)), 'pages[0].objects[0].actors[0].obj.sound')).toBe(true);
  });

  it('needs a positive w and h in stage units', () => {
    for (const field of ['w', 'h']) {
      const actor = stickerActor();
      actor.obj[field] = 0;
      expect(hasError(
        errorsOf(comicWithActors(actor)),
        `pages[0].objects[0].actors[0].obj.${field}`,
      )).toBe(true);
    }
  });

  it('needs 1 to 48 keys', () => {
    expect(hasError(
      errorsOf(comicWithActors(stickerActor({ keys: [] }))),
      'pages[0].objects[0].actors[0].keys',
    )).toBe(true);

    const many = createComic('Many keys');
    many.pages[0].objects.push(fourFrames({
      frames: Array.from({ length: 48 }, (_, i) => ({ id: `f${i + 1}`, hold: 1, strokes: [] })),
      actors: [stickerActor({ keys: Array.from({ length: 48 }, (_, i) => key(`f${i + 1}`)) })],
    }));
    expect(validateComic(many)).toEqual({ ok: true, errors: [] });

    // A 49th key cannot name a new frame, because there are only 48: the count
    // is refused first, and the repeated frame is refused too.
    const tooMany = createComic('Too many keys');
    tooMany.pages[0].objects.push(fourFrames({
      frames: Array.from({ length: 48 }, (_, i) => ({ id: `f${i + 1}`, hold: 1, strokes: [] })),
      actors: [stickerActor({ keys: [...Array.from({ length: 48 }, (_, i) => key(`f${i + 1}`)), key('f48')] })],
    }));
    expect(hasError(validateComic(tooMany).errors, 'pages[0].objects[0].actors[0].keys')).toBe(true);
  });

  it('keys go in frame order, one key a frame, on frames that exist', () => {
    const unknownFrame = errorsOf(comicWithActors(stickerActor({ keys: [key('f9')] })));
    expect(hasError(unknownFrame, 'pages[0].objects[0].actors[0].keys[0].frame')).toBe(true);
    const twice = errorsOf(comicWithActors(stickerActor({ keys: [key('f2'), key('f2')] })));
    expect(hasError(twice, 'pages[0].objects[0].actors[0].keys[1].frame')).toBe(true);
    const backwards = errorsOf(comicWithActors(stickerActor({ keys: [key('f4'), key('f2')] })));
    expect(hasError(backwards, 'pages[0].objects[0].actors[0].keys[1].frame')).toBe(true);
    expect(validateComic(comicWithActors(stickerActor({ keys: [key('f2'), key('f4')] }))).ok).toBe(true);
  });

  it('keeps a key inside its limits', () => {
    const cases = [
      ['x', -501], ['x', 1501], ['y', -501], ['y', 1501],
      ['scale', 0.2], ['scale', 4.5], ['rot', -361], ['rot', 361],
      ['x', 'middle'], ['scale', null],
    ];
    for (const [field, value] of cases) {
      const actor = stickerActor({ keys: [key('f1', { [field]: value })] });
      expect(hasError(
        errorsOf(comicWithActors(actor)),
        `pages[0].objects[0].actors[0].keys[0].${field}`,
      ), `${field} = ${value}`).toBe(true);
    }
    expect(KEY_LIMITS).toEqual({ minX: -500, maxX: 1500, minY: -500, maxY: 1500, minScale: 0.25, maxScale: 4, minRot: -360, maxRot: 360 });
    const edges = stickerActor({
      keys: [key('f1', { x: -500, y: 1500, scale: 0.25, rot: -360 }), key('f4', { x: 1500, y: -500, scale: 4, rot: 360 })],
    });
    expect(validateComic(comicWithActors(edges)).ok).toBe(true);
  });

  it('wants flipX true or false, and hide only when it hides', () => {
    expect(hasError(
      errorsOf(comicWithActors(stickerActor({ keys: [key('f1', { flipX: 'yes' })] }))),
      'pages[0].objects[0].actors[0].keys[0].flipX',
    )).toBe(true);
    expect(hasError(
      errorsOf(comicWithActors(stickerActor({ keys: [key('f1', { hide: false })] }))),
      'pages[0].objects[0].actors[0].keys[0].hide',
    )).toBe(true);
    expect(validateComic(comicWithActors(stickerActor({ keys: [key('f1', { hide: true }), key('f4')] }))).ok).toBe(true);
  });

  it('lets only a character change its face', () => {
    expect(validateComic(comicWithActors(characterActor({
      keys: [key('f1', { expression: 'sad' }), key('f4', { expression: 'happy' })],
    }))).ok).toBe(true);
    expect(hasError(
      errorsOf(comicWithActors(stickerActor({ keys: [key('f1', { expression: 'sad' })] }))),
      'pages[0].objects[0].actors[0].keys[0].expression',
    )).toBe(true);
    expect(hasError(
      errorsOf(comicWithActors(sfxActor({ keys: [key('f3', { expression: 'sad' })] }))),
      'pages[0].objects[0].actors[0].keys[0].expression',
    )).toBe(true);
    expect(hasError(
      errorsOf(comicWithActors(characterActor({ keys: [key('f1', { expression: '' })] }))),
      'pages[0].objects[0].actors[0].keys[0].expression',
    )).toBe(true);
  });

  it('a flipbook that is not a list of actors is refused', () => {
    expect(hasError(errorsOf(comicWithActors('actor_mia')), 'pages[0].objects[0].actors[0]')).toBe(true);
    expect(hasError(errorsOf(comicWithActors()), 'pages[0].objects[0].actors')).toBe(false);
  });
});

describe('format 5: squash and stretch (one actor at a time, off by default)', () => {
  it('takes squash: true, or nothing at all', () => {
    expect(validateComic(comicWithActors(stickerActor({ squash: true }))).ok).toBe(true);
    expect(validateComic(comicWithActors(stickerActor())).ok).toBe(true);
  });

  it('refuses anything but true, because only true is ever written', () => {
    for (const value of [false, 'yes', 1, null]) {
      expect(hasError(
        errorsOf(comicWithActors(stickerActor({ squash: value }))),
        'pages[0].objects[0].actors[0].squash',
      ), `squash = ${String(value)}`).toBe(true);
    }
  });

  it('gives the painter squash: true for the actor that asked, and no other', () => {
    const object = comicWithActors(
      stickerActor({ id: 'actor_squash', squash: true }),
      stickerActor({ id: 'actor_plain' }),
    ).pages[0].objects[0];
    const book = toPlaybook(object);
    expect(book.actors[0].squash).toBe(true);
    expect(book.actors[1].squash).toBeUndefined();
    expect(Object.keys(book.actors[1])).not.toContain('squash');
    // The saved comic keeps the switch; the format version does not move.
    expect(JSON.parse(JSON.stringify(object)).actors[0].squash).toBe(true);
    expect(createComic('x').version).toBe(6);
  });

  it('leaves a book without squash byte-for-byte as it was', () => {
    const book = toPlaybook(fourFrames({ actors: [stickerActor()] }));
    // The one new field is the flipbook object's own id; every other byte is
    // what it always was, and no actor writes `squash`.
    const { objectId, ...rest } = book;
    expect(typeof objectId).toBe('string');
    expect(JSON.stringify(rest)).toBe(
      '{"fps":12,"loop":true,"pingpong":false,"frames":[{"hold":1,"strokes":[]},{"hold":1,"strokes":[]},'
      + '{"hold":1,"strokes":[]},{"hold":1,"strokes":[]}],"actors":[{"w":160,"h":160,"ease":"gentle",'
      + '"sound":null,"keys":[{"f":0,"x":100,"y":600,"scale":1,"rot":0,"flipX":false,"sprite":"actor_star:art"},'
      + '{"f":3,"x":800,"y":600,"scale":1,"rot":0,"flipX":false,"sprite":"actor_star:art"}]}]}',
    );
    expect(JSON.stringify(book)).not.toContain('squash');
  });
});

describe('toPlaybook', () => {
  it('gives every painter the one shape it draws from', () => {
    const book = toPlaybook(comicWithActors(stickerActor()).pages[0].objects[0]);
    expect(book.fps).toBe(12);
    expect(book.loop).toBe(true);
    expect(book.pingpong).toBe(false);
    expect(book.frames).toEqual([
      { hold: 1, strokes: [] }, { hold: 1, strokes: [] }, { hold: 1, strokes: [] }, { hold: 1, strokes: [] },
    ]);
    expect(book.actors).toEqual([{
      w: 160,
      h: 160,
      ease: 'gentle',
      sound: null,
      keys: [
        { f: 0, x: 100, y: 600, scale: 1, rot: 0, flipX: false, sprite: 'actor_star:art' },
        { f: 3, x: 800, y: 600, scale: 1, rot: 0, flipX: false, sprite: 'actor_star:art' },
      ],
    }]);
  });

  it('carries holds and a copy of the strokes', () => {
    const object = fourFrames({
      frames: [
        { id: 'f1', hold: 3, strokes: [{ color: '#e53935', width: 6, points: [10, 10, 20, 20] }] },
        { id: 'f2', hold: 1, strokes: [] },
      ],
    });
    const book = toPlaybook(object);
    expect(book.frames[0]).toEqual({ hold: 3, strokes: [{ color: '#e53935', width: 6, points: [10, 10, 20, 20] }] });
    book.frames[0].strokes[0].points[0] = 999;
    expect(object.frames[0].strokes[0].points[0]).toBe(10);
  });

  it('turns frame ids into frame numbers and keeps a hide key', () => {
    const book = toPlaybook(comicWithActors(stickerActor({
      keys: [key('f1'), key('f2', { hide: true }), key('f4', { x: 700 })],
    })).pages[0].objects[0]);
    expect(book.actors[0].keys.map((k) => k.f)).toEqual([0, 1, 3]);
    expect(book.actors[0].keys[1].hide).toBe(true);
    expect(book.actors[0].keys[2].hide).toBeUndefined();
  });

  it('names the picture of each pose: a character follows its expression keys', () => {
    const book = toPlaybook(comicWithActors(characterActor({
      keys: [key('f1'), key('f2', { expression: 'sad' }), key('f4')],
    })).pages[0].objects[0]);
    expect(book.actors[0].keys.map((k) => k.sprite)).toEqual(['actor_mia:happy', 'actor_mia:sad', 'actor_mia:sad']);
    expect(actorSprite({ id: 'a1', obj: { type: 'character' } })).toBe('a1:happy');
    expect(actorSprite({ id: 'a1', obj: { type: 'sticker' } })).toBe('a1:art');
    expect(actorSprite({ id: 'a1', obj: { type: 'sfx' } })).toBe('a1:word');
  });

  it('gives a sound word its sound, and pingpong its flag', () => {
    const object = comicWithActors(sfxActor()).pages[0].objects[0];
    object.pingpong = true;
    const book = toPlaybook(object);
    expect(book.pingpong).toBe(true);
    expect(book.actors[0].sound).toBe('boom');
  });

  it('reads a broken flipbook without throwing', () => {
    const book = toPlaybook({ fps: 0, frames: [{ id: 'f1', hold: 99, strokes: [null, { color: 1 }] }] });
    expect(book.fps).toBe(DEFAULT_FPS);
    expect(book.loop).toBe(true);
    expect(book.frames[0].hold).toBe(3);
    expect(book.frames[0].strokes).toEqual([{ color: '#000000', width: 1, points: [] }]);
    expect(toPlaybook(null)).toEqual({ fps: DEFAULT_FPS, loop: true, pingpong: false, frames: [], actors: [] });
    expect(STAGE).toEqual({ width: 1000, height: 750 });
  });
});

describe('actorCharacterIds', () => {
  it('lists each character an actor uses once, in order', () => {
    const other = { ...CHARACTER, id: 'ch_sam', name: 'Sam' };
    const object = fourFrames({
      actors: [
        characterActor({ id: 'a1' }),
        stickerActor({ id: 'a2' }),
        characterActor({ id: 'a3', obj: createObject('character', { characterId: other.id, expression: 'happy', w: 200, h: 400 }) }),
        characterActor({ id: 'a4' }),
      ],
    });
    expect(actorCharacterIds(object)).toEqual(['ch_mia', 'ch_sam']);
    expect(actorCharacterIds(fourFrames())).toEqual([]);
    expect(actorCharacterIds(createObject('caption'))).toEqual([]);
    expect(actorCharacterIds(null)).toEqual([]);
  });
});

describe('checkObjectBody is one rule for page objects and actor objects', () => {
  it('refuses a page character and an actor character by the same path rule', () => {
    const comic = createComic('Same');
    comic.pages[0].objects.push(createObject('character', { characterId: 'ch_ghost' }));
    expect(hasError(validateComic(comic).errors, 'pages[0].objects[0].characterId')).toBe(true);

    const direct = [];
    checkObjectBody(createObject('character', { characterId: 'ch_ghost' }), 'o', (path, msg) => direct.push(`${path}: ${msg}`), {
      characterIds: new Set(), panelIds: new Set(), assets: {},
    });
    expect(direct.join('\n')).toMatch(/^o\.characterId: unknown character/);
  });

  it('keeps every page object type working', () => {
    const comic = createComic('All kinds');
    const page = createPage('story', '1');
    comic.pages.push(page);
    page.objects.push(
      createObject('bubble', { x: 1, y: 1, w: 10, h: 10 }),
      createObject('caption', { x: 1, y: 1, w: 10, h: 10 }),
      createObject('sfx', { x: 1, y: 1, w: 10, h: 10 }),
      createObject('sticker', { x: 1, y: 1, w: 10, h: 10, assetRef: STICKER }),
      createObject('drawing', { x: 1, y: 1, w: 10, h: 10 }),
      createObject('flipbook', { x: 1, y: 1, w: 10, h: 10 }),
    );
    expect(validateComic(comic)).toEqual({ ok: true, errors: [] });
  });
});