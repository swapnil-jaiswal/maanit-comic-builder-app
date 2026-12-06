import { describe, it, expect } from 'vitest';
import {
  createComic, createPage, validateComic, migrateComic, newId, FORMAT_VERSION, LIMITS,
} from '../src/format/comic.js';

const HASH = 'a'.repeat(64);

function base(overrides = {}) {
  return { id: newId('obj'), x: 10, y: 20, w: 100, h: 50, rotation: 0, flipX: false, locked: false, panelId: null, ...overrides };
}

function fullComic() {
  const c = createComic('JJ and Mikey');
  c.credits = ['Maker'];
  c.characters.push({ id: 'ch1', name: 'JJ', style: 'blocky', parts: { head: 'head-01' }, colors: { shirt: '#3366ff' } });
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
    base({ type: 'sticker', assetId: 'sword', tint: null }),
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
    ['unknown bubble style', (c) => { c.pages[1].objects[0].style = 'whisper'; }, 'style'],
    ['panel on another page', (c) => { c.pages[1].objects[1].panelId = 'nope'; }, 'panelId'],
    ['image with base64 instead of a hash', (c) => { c.pages[1].objects[3].assetHash = 'data:image/png;base64,AAAA'; }, 'assetHash'],
    ['asset key that is not a hash', (c) => { c.assets.abc = { hash: 'abc', mime: 'image/png', width: 1, height: 1 }; }, 'assets.abc'],
    ['oversized image', (c) => { c.assets[HASH].width = 4000; }, 'longest side'],
    ['unsupported image type', (c) => { c.assets[HASH].mime = 'image/svg+xml'; }, 'mime'],
    ['unknown character', (c) => { c.pages[1].objects[4].characterId = 'ghost'; }, 'characterId'],
    ['odd number of drawing points', (c) => { c.pages[1].objects[6].strokes[0].points.push(5); }, 'points'],
    ['negative width', (c) => { c.pages[1].objects[0].w = -1; }, 'positive w and h'],
    ['text too long', (c) => { c.pages[1].narration = 'x'.repeat(LIMITS.maxTextLength + 1); }, 'longer than'],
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
  it('refuses something that is not a comic', () => {
    expect(() => migrateComic({ hello: 1 })).toThrow(/not a comic/);
  });
});
