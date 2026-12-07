import { describe, it, expect } from 'vitest';
import {
  createComic, createPage, createObject, validateComic, migrateComic, newId, FORMAT_VERSION, LIMITS, MAX_ERRORS, OBJECT_TYPES,
} from '../src/format/comic.js';

const HASH = 'a'.repeat(64);

function base({ type, ...rest }) {
  return createObject(type, { x: 10, y: 20, w: 100, h: 50, ...rest });
}

function fullComic() {
  const c = createComic('JJ and Mikey');
  c.credits = ['Maker'];
  c.characters.push({ id: 'ch1', name: 'JJ', style: 'blocky', parts: { head: 'blocky-basic/head-01' }, colors: { shirt: '#3366ff' } });
  c.assets[HASH] = { hash: HASH, mime: 'image/png', width: 800, height: 600 };
  const p = createPage('story', '2');
  p.titleBar = { text: 'Page 3 · Episode 3', color: '#ffcc00' };
  p.narration = 'They ran.';
  p.dialogue.push({ speaker: 'JJ', text: 'Run!' });
  p.panels.push({ id: 'pn1', x: 0, y: 0, w: 1240, h: 800 });
  p.objects.push(
    base({ type: 'bubble', style: 'speech', text: 'Hi', tail: { x: 5, y: 90 }, panelId: 'pn1' }),
    base({ type: 'caption', text: 'Later...' }),
    base({ type: 'sfx', text: 'BANG!', fill: '#ff0000', stroke: '#000000' }),
    base({ type: 'image', assetHash: HASH }),
    base({ type: 'character', characterId: 'ch1', expression: 'happy' }),
    base({ type: 'sticker', assetRef: 'blocky-basic/sword', tint: null }),
    base({ type: 'drawing', strokes: [{ color: '#000000', width: 3, points: [0, 0, 10, 10] }] }),
  );
  c.pages.push(p);
  return c;
}

describe('comic format v1', () => {
  it('creates a valid empty comic', () => {
    const c = createComic();
    expect(c.version).toBe(FORMAT_VERSION);
    expect(validateComic(c)).toEqual({ ok: true, errors: [] });
  });

  it('accepts every object type', () => {
    const r = validateComic(fullComic());
    expect(r.errors).toEqual([]);
  });

  it('survives a JSON round trip', () => {
    const c = fullComic();
    expect(validateComic(JSON.parse(JSON.stringify(c))).ok).toBe(true);
  });

  it('creates every object type with valid defaults', () => {
    for (const type of OBJECT_TYPES) {
      const o = createObject(type);
      expect(o.type).toBe(type);
      expect(o.flipY).toBe(false);
    }
    expect(() => createObject('laser')).toThrow(/Unknown/);
    const a = createObject('bubble');
    a.tail.x = 99;
    expect(createObject('bubble').tail.x).toBe(0);
  });

  it('makes unique ids', () => {
    const ids = new Set(Array.from({ length: 500 }, () => newId('x')));
    expect(ids.size).toBe(500);
  });

  const broken = [
    ['not an object', () => null, 'comic'],
    ['wrong format name', (c) => { c.format = 'other'; }, 'format'],
    ['no pages', (c) => { c.pages = []; }, 'pages'],
    ['bad layout', (c) => { c.pages[1].layout = '7'; }, 'pages[1].layout'],
    ['bad title bar colour', (c) => { c.pages[1].titleBar.color = 'red'; }, 'titleBar.color'],
    ['duplicate page id', (c) => { c.pages[1].id = c.pages[0].id; }, 'pages[1].id'],
    ['unknown object type', (c) => { c.pages[1].objects[0].type = 'laser'; }, 'type'],
    ['unknown bubble style', (c) => { c.pages[1].objects[0].style = 'growl'; }, 'style'],
    ['panel on another page', (c) => { c.pages[1].objects[1].panelId = 'nope'; }, 'panelId'],
    ['image with base64 instead of a hash', (c) => { c.pages[1].objects[3].assetHash = 'data:image/png;base64,AAAA'; }, 'assetHash'],
    ['asset key that is not a hash', (c) => { c.assets.abc = { hash: 'abc', mime: 'image/png', width: 1, height: 1 }; }, 'assets.abc'],
    ['oversized image', (c) => { c.assets[HASH].width = 4000; }, 'longest side'],
    ['unsupported image type', (c) => { c.assets[HASH].mime = 'image/svg+xml'; }, 'mime'],
    ['unknown character', (c) => { c.pages[1].objects[4].characterId = 'ghost'; }, 'characterId'],
    ['odd number of drawing points', (c) => { c.pages[1].objects[6].strokes[0].points.push(5); }, 'points'],
    ['negative width', (c) => { c.pages[1].objects[0].w = -1; }, 'positive w and h'],
    ['text too long', (c) => { c.pages[1].narration = 'x'.repeat(LIMITS.maxTextLength + 1); }, 'longer than'],
    ['an array where a hash should be', (c) => { c.pages[1].objects[3].assetHash = [HASH]; }, 'assetHash'],
    ['an array where a colour should be', (c) => { c.pages[1].titleBar.color = ['#aabbcc']; }, 'titleBar.color'],
    ['a sticker reference without a pack', (c) => { c.pages[1].objects[5].assetRef = 'sword'; }, 'assetRef'],
    ['a character part without a pack', (c) => { c.characters[0].parts.head = 'head-01'; }, 'parts.head'],
    ['a character part that is a number', (c) => { c.characters[0].parts.head = 123; }, 'parts.head'],
    ['an unknown part slot', (c) => { c.characters[0].parts.wings = 'a/b'; }, 'parts.wings'],
    ['duplicate panel ids', (c) => { c.pages[1].panels.push({ ...c.pages[1].panels[0] }); }, 'panels[1].id'],
    ['a missing createdAt', (c) => { delete c.createdAt; }, 'createdAt'],
    ['an object as updatedAt', (c) => { c.updatedAt = {}; }, 'updatedAt'],
    ['a huge page', (c) => { c.page = { width: 1e9, height: 1e9 }; }, 'page'],
    ['a font size that is too small', (c) => { c.pages[1].objects[0].fontSize = 2; }, 'fontSize'],
    ['a font without a pack', (c) => { c.pages[1].objects[1].font = 'Arial'; }, 'font'],
    ['an unknown text alignment', (c) => { c.pages[1].objects[2].align = 'justify'; }, 'align'],
    ['a missing flipY', (c) => { delete c.pages[1].objects[0].flipY; }, 'flipY'],
    ['too many drawing points', (c) => {
      c.pages[1].objects[6].strokes[0].points = new Array(LIMITS.maxPointsPerDrawing * 2 + 2).fill(1);
    }, 'points'],
    ['too many dialogue lines', (c) => {
      c.pages[1].dialogue = Array.from({ length: LIMITS.maxDialogueLines + 1 }, () => ({ speaker: 'A', text: 'b' }));
    }, 'dialogue'],
    ['too many objects', (c) => {
      const p = c.pages[1];
      while (p.objects.length <= LIMITS.maxObjectsPerPage) p.objects.push(base({ type: 'caption', text: '' }));
    }, 'more than'],
  ];
  for (const [name, breakIt, expected] of broken) {
    it(`rejects ${name}`, () => {
      let c = fullComic();
      const replaced = breakIt(c);
      if (replaced === null) c = null;
      const r = validateComic(c);
      expect(r.ok).toBe(false);
      expect(r.errors.join('\n')).toContain(expected);
    });
  }

  it('reports several problems at once', () => {
    const c = fullComic();
    c.format = 'x';
    c.pages[1].layout = '9';
    expect(validateComic(c).errors.length).toBeGreaterThanOrEqual(2);
  });
});

describe('migrateComic', () => {
  it('passes a current comic through', () => {
    const c = createComic();
    expect(migrateComic(c)).toBe(c);
  });
  it('refuses a comic from a newer app', () => {
    const c = createComic();
    c.version = FORMAT_VERSION + 1;
    expect(() => migrateComic(c)).toThrow(/newer version/);
  });
  it('refuses a version that is not a whole number', () => {
    for (const v of [0, 0.5, '1']) {
      const c = createComic();
      c.version = v;
      expect(() => migrateComic(c)).toThrow(/version/);
    }
  });
  it('refuses something that is not a comic', () => {
    expect(() => migrateComic({ hello: 1 })).toThrow(/not a comic/);
  });
});

describe('picture characters', () => {
  const HASH = 'a'.repeat(64);
  function withPictureCharacter(poses) {
    const comic = createComic('Test');
    comic.assets[HASH] = { hash: HASH, mime: 'image/png', width: 100, height: 200 };
    comic.characters.push({ id: 'char_pic', name: 'Zip', style: 'picture', parts: {}, colors: {}, poses });
    return comic;
  }

  it('accepts a picture character whose poses are stored pictures', () => {
    expect(validateComic(withPictureCharacter([{ name: 'happy', hash: HASH }])).ok).toBe(true);
  });

  it('refuses no poses, a missing picture or poses on a pack character', () => {
    expect(validateComic(withPictureCharacter([])).ok).toBe(false);
    expect(validateComic(withPictureCharacter([{ name: 'happy', hash: 'b'.repeat(64) }])).ok).toBe(false);
    const comic = createComic('Test');
    comic.characters.push({ id: 'c1', name: 'JJ', style: 'blocky', parts: {}, colors: {}, poses: [] });
    expect(validateComic(comic).ok).toBe(false);
  });

  it('holds pose names to the dialog\'s own rules', () => {
    /** The errors a file with these pose names gets. */
    const problems = (names) => validateComic(withPictureCharacter(names.map((name) => ({ name, hash: HASH })))).errors;
    const at = 'characters[0].poses[0].name';
    expect(problems(['standing'])).toEqual([]);
    expect(problems([''])[0]).toContain(at);
    expect(problems([''])[0]).toMatch(/blank/);
    expect(problems(['   '])[0]).toMatch(/blank/);
    expect(problems(['x'.repeat(25)])[0]).toMatch(/24 characters/);
    expect(problems(['x'.repeat(24)])).toEqual([]);
    expect(problems(['stan\u0007ding'])[0]).toMatch(/control/);
    // Duplicates ignore case and the spaces around a name, as the dialog does.
    expect(problems(['standing', ' Standing '])[0]).toMatch(/duplicate pose name/);
    expect(problems(['standing', 'jumping'])).toEqual([]);
    expect(problems(['standing', 'Standing'])[0]).toContain('characters[0].poses[1].name');
  });
});

describe('🧺 My stuff fields on a picture entry (lead step L4)', () => {
  /** A valid comic with one picture entry, shown on nothing. */
  function withShelf(fields) {
    const comic = createComic('Test');
    comic.assets[HASH] = { hash: HASH, mime: 'image/png', width: 100, height: 200, ...fields };
    return comic;
  }

  it('accepts an object and a background, named, with a time', () => {
    expect(validateComic(withShelf({ shelf: 'object', label: 'red car', shelvedAt: '2026-12-06T10:00:00.000Z' })).ok).toBe(true);
    expect(validateComic(withShelf({ shelf: 'background', label: '', shelvedAt: '2026-12-06T10:00:00.000Z' })).ok).toBe(true);
    // The three fields are optional even when the tag is there: an app that
    // only knows the hash still writes a comic this one can open.
    expect(validateComic(withShelf({ shelf: 'object' })).ok).toBe(true);
    expect(validateComic(withShelf({ shelf: 'object', label: 'x'.repeat(40) })).ok).toBe(true);
  });

  it('turns down an unknown shelf, a long or wrong name and a broken time', () => {
    const at = `assets.${HASH.slice(0, 12)}`;
    const errors = (fields) => validateComic(withShelf(fields)).errors;
    expect(errors({ shelf: 'sofa' })[0]).toContain(`${at}.shelf`);
    expect(errors({ shelf: 'character' })[0]).toContain(`${at}.shelf`);
    expect(errors({ shelf: null })[0]).toContain(`${at}.shelf`);
    expect(errors({ shelf: 'object', label: 'x'.repeat(41) })[0]).toContain(`${at}.label`);
    expect(errors({ shelf: 'object', label: 7 })[0]).toContain(`${at}.label`);
    expect(errors({ shelf: 'background', shelvedAt: 'yesterday' })[0]).toContain(`${at}.shelvedAt`);
    expect(errors({ shelf: 'background', shelvedAt: 12 })[0]).toContain(`${at}.shelvedAt`);
  });

  it('still accepts an old comic whose pictures carry no shelf fields', () => {
    expect(validateComic(withShelf({})).ok).toBe(true);
    const old = JSON.parse(JSON.stringify(fullComic()));
    expect(validateComic(old)).toEqual({ ok: true, errors: [] });
  });
});

describe('validation limits', () => {
  it('stops at the page limit instead of walking every page', () => {
    const c = createComic('Too many pages');
    c.pages = Array.from({ length: LIMITS.maxPages + 1 }, () => createPage());
    const result = validateComic(c);
    expect(result.ok).toBe(false);
    expect(result.errors).toEqual([`pages: more than ${LIMITS.maxPages} pages`]);
  });

  it('stops at the object limit instead of walking every object', () => {
    const c = createComic('Too many objects');
    c.pages[0].objects = Array.from({ length: LIMITS.maxObjectsPerPage + 1 }, () => createObject('bubble'));
    const result = validateComic(c);
    expect(result.ok).toBe(false);
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0]).toContain(`more than ${LIMITS.maxObjectsPerPage} objects`);
  });

  it('caps the errors it reports', () => {
    const c = createComic('Many mistakes');
    c.pages[0].objects = Array.from({ length: LIMITS.maxObjectsPerPage }, (_, i) => ({
      id: `obj_${i}`, type: 'laser',
    }));
    const errors = validateComic(c).errors;
    expect(errors.length).toBe(MAX_ERRORS);
    expect(MAX_ERRORS).toBeLessThanOrEqual(20);
  });

  it('keeps unknown fields when validating and migrating', () => {
    const c = fullComic();
    c.fromTheFuture = { lens: 'wide' };
    c.pages[1].objects[0].futureField = true;
    migrateComic(c);
    expect(validateComic(c).ok).toBe(true);
    expect(c.fromTheFuture).toEqual({ lens: 'wide' });
    expect(c.pages[1].objects[0].futureField).toBe(true);
  });
});
