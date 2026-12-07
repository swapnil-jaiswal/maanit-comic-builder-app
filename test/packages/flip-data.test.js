/**
 * The flip data a publication carries (flipbook plan piece P9).
 *
 * flipData.js is the one place that turns a comic's flipbooks into the books a
 * reader plays, the sprite pictures those books need, and the compact JSON the
 * reader's script is given. The publisher writes that data and
 * scripts/build-gallery.mjs reads it back through the same cleaner, so the two
 * sides can never disagree about what a published flipbook may contain.
 *
 * Plain data tests: no DOM, no browser, no canvas.
 */
import { describe, it, expect } from 'vitest';
import { createComic, createObject, createPage } from '../../src/format/comic.js';
import { toPlaybook } from '../../src/format/flipbook.js';
import {
  cleanFlipBooks,
  cleanFlipSprites,
  flipBooks,
  flipEntries,
  flipScriptData,
  flipSpriteFiles,
  flipSpriteKeys,
  isPngStart,
  isSpriteFile,
  MAX_SPRITE_BYTES,
  MAX_SPRITES,
  missingSprites,
} from '../../src/packages/publish/flipData.js';
import { spriteFileName } from '../../src/packages/publish/names.js';

/** The eight bytes every PNG file starts with. */
const PNG_HEAD = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/** One clean book: two frames, one stroke, one sticker actor. */
function goodBook() {
  return {
    fps: 6,
    loop: false,
    pingpong: false,
    frames: [
      { hold: 1, strokes: [{ color: '#000000', width: 4, points: [0, 0, 100, 100] }] },
      { hold: 2, strokes: [] },
    ],
    actors: [
      {
        w: 120,
        h: 90,
        ease: 'even',
        sound: null,
        keys: [{ f: 0, x: 100, y: 600, scale: 1, rot: 0, flipX: false, sprite: 'actor_1:art' }],
      },
    ],
  };
}

/** One book entry as publication.json writes it. */
function goodEntry(page = 0) {
  return { page, x: 100, y: 200, w: 400, h: 300, book: goodBook() };
}

/** A comic with one page carrying one flipbook. */
function comicWithBook(pageChanges = {}, props = {}) {
  const comic = createComic('Flip test');
  comic.pages[0] = createPage('story', '1');
  comic.pages[0].objects.push(createObject('flipbook', {
    x: 120, y: 240, w: 420, h: 315, ...props,
  }));
  Object.assign(comic.pages[0], pageChanges);
  return comic;
}

describe('flipEntries', () => {
  it('is empty for a comic without a flipbook', () => {
    expect(flipEntries(createComic('Plain'))).toEqual([]);
    expect(flipEntries({})).toEqual([]);
    expect(flipEntries(undefined)).toEqual([]);
  });

  it('gives one entry per flipbook, with the box in page units', () => {
    const comic = comicWithBook();
    const entries = flipEntries(comic);
    expect(entries).toHaveLength(1);
    const [entry] = entries;
    expect(entry.pageIndex).toBe(0);
    expect(entry.objectId).toBe(comic.pages[0].objects[0].id);
    expect([entry.x, entry.y, entry.w, entry.h]).toEqual([120, 240, 420, 315]);
    expect(entry.book).toEqual(toPlaybook(comic.pages[0].objects[0]));
    expect(entry.book.fps).toBe(12);
    expect(entry.book.frames).toHaveLength(1);
  });

  it('keeps pages in order and then the drawings on each page', () => {
    const comic = createComic('Two pages');
    comic.pages = [createPage('story', '1'), createPage('story', '1')];
    comic.pages[0].objects.push(createObject('flipbook', { x: 0, y: 0, w: 100, h: 75 }));
    comic.pages[1].objects.push(createObject('flipbook', { x: 10, y: 10, w: 100, h: 75 }));
    comic.pages[1].objects.push(createObject('flipbook', { x: 20, y: 20, w: 100, h: 75 }));
    expect(flipEntries(comic).map((entry) => [entry.pageIndex, entry.x])).toEqual([[0, 0], [1, 10], [1, 20]]);
  });

  it('leaves out a flipbook that cannot play or cannot be found', () => {
    const comic = createComic('Odd');
    comic.pages[0] = createPage('story', '1');
    comic.pages[0].objects.push(createObject('flipbook', { x: 0, y: 0, w: 0, h: 75 }));
    const empty = createObject('flipbook', { x: 0, y: 0, w: 100, h: 75 });
    empty.frames = [];
    comic.pages[0].objects.push(empty);
    // A sticker is not a flipbook, however it looks.
    comic.pages[0].objects.push(createObject('sticker', { x: 0, y: 0, w: 100, h: 100 }));
    expect(flipEntries(comic)).toEqual([]);
  });

  it('never changes the comic it reads', () => {
    const comic = comicWithBook();
    comic.pages[0].objects[0].frames = [{ id: 'f1', hold: 1, strokes: [{ color: '#e53935', width: 3, points: [1, 2, 3, 4] }] }];
    const before = JSON.stringify(comic);
    const [entry] = flipEntries(comic);
    entry.book.frames[0].strokes[0].points[0] = 999;
    expect(JSON.stringify(comic)).toBe(before);
  });

  it('names each book’s pictures after the book, so two books cannot share one', () => {
    // An actor id is unique only inside its own flipbook: two books may both hold
    // an actor called "same", showing different art. The reader has ONE picture
    // table, so a name must belong to one book.
    const comic = createComic('Two books');
    comic.pages[0] = createPage('story', '1');
    const first = createObject('flipbook', { x: 0, y: 0, w: 300, h: 225 });
    const second = createObject('flipbook', { x: 0, y: 300, w: 300, h: 225 });
    first.frames = [{ id: 'a1', hold: 1, strokes: [] }];
    second.frames = [{ id: 'b1', hold: 1, strokes: [] }];
    first.actors = [{ id: 'same', ease: 'even', obj: createObject('sticker', { assetRef: 'blocky-basic/star', w: 80, h: 80 }), keys: [{ frame: 'a1', x: 100, y: 100 }] }];
    second.actors = [{ id: 'same', ease: 'even', obj: createObject('sticker', { assetRef: 'blocky-basic/moon', w: 80, h: 80 }), keys: [{ frame: 'b1', x: 200, y: 200 }] }];
    comic.pages[0].objects.push(first, second);

    const entries = flipEntries(comic);
    expect(entries).toHaveLength(2);
    const keys = flipSpriteKeys(entries);
    expect(keys).toEqual([`${first.id}~same:art`, `${second.id}~same:art`]);
    // Each book's own keys name its own picture.
    expect(entries[0].book.actors[0].keys[0].sprite).toBe(`${first.id}~same:art`);
    expect(entries[1].book.actors[0].keys[0].sprite).toBe(`${second.id}~same:art`);
    // Both survive the reader's own cleaner, so both reach the zip.
    const files = flipSpriteFiles(entries);
    expect(Object.values(files)).toEqual(['flip/s001.png', 'flip/s002.png']);
    expect(cleanFlipSprites(files)).toEqual(files);
  });

  it('keeps a turned or mirrored book turned and mirrored', () => {
    const comic = comicWithBook({}, { rotation: 30, flipX: true });
    const [entry] = flipEntries(comic);
    expect([entry.angle, entry.flipX === true, entry.flipY === true]).toEqual([30, true, false]);
    // A book that is drawn straight carries nothing extra, so old files stay small.
    const plain = flipEntries(comicWithBook())[0];
    expect([plain.angle, plain.flipX === true, plain.flipY === true]).toEqual([0, false, false]);
  });
});

describe('the books the reader is given', () => {
  it('names the page, not the page index', () => {
    const comic = createComic('Two');
    comic.pages = [createPage('story', '1'), createPage('story', '1')];
    comic.pages[1].objects.push(createObject('flipbook', { x: 5, y: 6, w: 100, h: 75 }));
    expect(flipBooks(flipEntries(comic))).toEqual([
      { page: 1, x: 5, y: 6, w: 100, h: 75, book: toPlaybook(comic.pages[1].objects[0]) },
    ]);
  });

  it('gives a turned or mirrored book its turn and its mirror to the reader', () => {
    const comic = comicWithBook({}, { rotation: -20, flipY: true });
    const [book] = flipBooks(flipEntries(comic));
    expect([book.angle, book.flipX === true, book.flipY === true]).toEqual([-20, false, true]);
    // Nothing is added for a book that is drawn straight: the file stays as it was.
    const plainComic = comicWithBook();
    const [plain] = flipBooks(flipEntries(plainComic));
    expect(plain).toEqual({ page: 0, x: 120, y: 240, w: 420, h: 315, book: toPlaybook(plainComic.pages[0].objects[0]) });
    expect(Object.keys(plain)).toEqual(['page', 'x', 'y', 'w', 'h', 'book']);
  });

  it('lists every sprite key once, in page, actor and key order', () => {
    const first = goodEntry(0);
    first.book.actors = [
      { ...goodBook().actors[0], keys: [
        { f: 0, x: 0, y: 0, scale: 1, rot: 0, flipX: false, sprite: 'a:happy' },
        { f: 1, x: 0, y: 0, scale: 1, rot: 0, flipX: false, sprite: 'a:art' },
      ] },
      { ...goodBook().actors[0], keys: [
        { f: 0, x: 0, y: 0, scale: 1, rot: 0, flipX: false, sprite: 'b:word' },
      ] },
    ];
    const second = goodEntry(1);
    second.book.actors = [
      { ...goodBook().actors[0], keys: [
        { f: 0, x: 0, y: 0, scale: 1, rot: 0, flipX: false, sprite: 'a:art' },
        { f: 1, x: 0, y: 0, scale: 1, rot: 0, flipX: false, sprite: 'c:happy' },
      ] },
    ];
    expect(flipSpriteKeys([first, second])).toEqual(['a:happy', 'a:art', 'b:word', 'c:happy']);
  });

  it('counts a hidden key’s picture too, because the actor can come back', () => {
    const entry = goodEntry();
    entry.book.actors[0].keys = [
      { f: 0, x: 0, y: 0, scale: 1, rot: 0, flipX: false, sprite: 'a:art' },
      { f: 1, x: 0, y: 0, scale: 1, rot: 0, flipX: false, hide: true, sprite: 'a:word' },
    ];
    expect(flipSpriteKeys([entry])).toEqual(['a:art', 'a:word']);
  });

  it('numbers the sprite files from one, in that order', () => {
    const entry = goodEntry();
    entry.book.actors[0].keys = ['a:one', 'a:two'].map((sprite, f) => (
      { f, x: 0, y: 0, scale: 1, rot: 0, flipX: false, sprite }
    ));
    expect(flipSpriteFiles([entry])).toEqual({ 'a:one': 'flip/s001.png', 'a:two': 'flip/s002.png' });
  });

  it('refuses to number more sprites than three digits can name', () => {
    const entry = goodEntry();
    entry.book.actors[0].keys = Array.from({ length: MAX_SPRITES + 1 }, (unused, f) => (
      { f: f % 2, x: 0, y: 0, scale: 1, rot: 0, flipX: false, sprite: `a:p${f}` }
    ));
    expect(flipSpriteFiles([entry])).toBeNull();
  });

  it('names no sprite at all for a book without actors', () => {
    const entry = goodEntry();
    entry.book.actors = [];
    expect(flipSpriteFiles([entry])).toEqual({});
  });
});

describe('flipScriptData', () => {
  it('is the compact JSON the reader is given', () => {
    const entry = goodEntry();
    const files = flipSpriteFiles([entry]);
    const text = flipScriptData([entry], files);
    expect(text).not.toContain('\n');
    expect(text).not.toContain(' ');
    expect(JSON.parse(text)).toEqual({
      books: [{ page: 0, x: 100, y: 200, w: 400, h: 300, book: goodBook() }],
      sprites: { 'actor_1:art': 'flip/s001.png' },
    });
  });

  it('lists only the sprites the books use', () => {
    const entry = goodEntry();
    const files = { ...flipSpriteFiles([entry]), 'gone:art': 'flip/s009.png' };
    const data = JSON.parse(flipScriptData([entry], files));
    expect(Object.keys(data.sprites)).toEqual(['actor_1:art']);
  });

  it('writes the same text every time, so the same comic gives the same zip', () => {
    const entry = goodEntry();
    const files = flipSpriteFiles([entry]);
    expect(flipScriptData([entry], files)).toBe(flipScriptData([goodEntry()], files));
  });

  it('copes with no books and no sprites', () => {
    expect(JSON.parse(flipScriptData([], undefined))).toEqual({ books: [], sprites: {} });
    expect(JSON.parse(flipScriptData(undefined, undefined))).toEqual({ books: [], sprites: {} });
  });
});

describe('cleanFlipBooks', () => {
  it('keeps a good book exactly as it is', () => {
    expect(cleanFlipBooks([goodEntry()], 1)).toEqual([goodEntry()]);
  });

  it('keeps a book without actors and without pingpong', () => {
    const entry = goodEntry();
    delete entry.book.actors;
    delete entry.book.pingpong;
    const [clean] = cleanFlipBooks([entry], 1);
    expect(clean.book.actors).toEqual([]);
    expect(clean.book.pingpong).toBe(false);
  });

  it('drops a book on a page the publication does not have', () => {
    expect(cleanFlipBooks([goodEntry(3)], 1)).toEqual([]);
    expect(cleanFlipBooks([goodEntry(-1)], 1)).toEqual([]);
    expect(cleanFlipBooks([goodEntry(0.5)], 1)).toEqual([]);
    expect(cleanFlipBooks([goodEntry(0)], 0)).toEqual([]);
  });

  it('drops a book with an unknown speed, or a loop flag that is not true or false', () => {
    for (const fps of [5, 0, 12.5, '6', null, undefined]) {
      const entry = goodEntry();
      entry.book.fps = fps;
      expect(cleanFlipBooks([entry], 1), String(fps)).toEqual([]);
    }
    const entry = goodEntry();
    entry.book.loop = 'yes';
    expect(cleanFlipBooks([entry], 1)).toEqual([]);
  });

  it('drops a book with no frames, too many frames or a broken hold', () => {
    const none = goodEntry();
    none.book.frames = [];
    expect(cleanFlipBooks([none], 1)).toEqual([]);

    const many = goodEntry();
    many.book.frames = Array.from({ length: 49 }, () => ({ hold: 1, strokes: [] }));
    expect(cleanFlipBooks([many], 1)).toEqual([]);

    for (const hold of [0, 4, 1.5, '1']) {
      const entry = goodEntry();
      entry.book.frames[0].hold = hold;
      expect(cleanFlipBooks([entry], 1), String(hold)).toEqual([]);
    }
  });

  it('drops a book whose ink is not ink the reader can draw', () => {
    const badStrokes = [
      { color: 'red', width: 2, points: [0, 0] },
      { color: '#ff0000', width: 0, points: [0, 0] },
      { color: '#ff0000', width: 2, points: [0, 0, 1] },
      { color: '#ff0000', width: 2, points: ['a', 0] },
      { color: '#ff0000', width: 2, points: [0, 1e9] },
      { color: '#ff0000', width: 2, points: null },
    ];
    for (const stroke of badStrokes) {
      const entry = goodEntry();
      entry.book.frames[0].strokes = [stroke];
      expect(cleanFlipBooks([entry], 1), JSON.stringify(stroke)).toEqual([]);
    }
  });

  it('caps the ink at the format’s own 40,000 points', () => {
    const entry = goodEntry();
    // 11 frames of 4,000 points each is 44,000: over the ceiling.
    entry.book.frames = Array.from({ length: 11 }, () => ({
      hold: 1,
      strokes: [{ color: '#000000', width: 1, points: Array.from({ length: 8000 }, (unused, i) => i % 100) }],
    }));
    expect(cleanFlipBooks([entry], 1)).toEqual([]);
  });

  it('drops a book whose actors are not actors the reader can draw', () => {
    const bad = [
      (book) => { book.actors = Array.from({ length: 7 }, () => goodBook().actors[0]); },
      (book) => { book.actors = [{ ...goodBook().actors[0], w: 0 }]; },
      (book) => { book.actors = [{ ...goodBook().actors[0], keys: [] }]; },
      (book) => { book.actors = [{ ...goodBook().actors[0], keys: [{ ...goodBook().actors[0].keys[0], f: 2 }] }]; },
      (book) => { book.actors = [{ ...goodBook().actors[0], keys: [{ ...goodBook().actors[0].keys[0], x: 2000 }] }]; },
      (book) => { book.actors = [{ ...goodBook().actors[0], keys: [{ ...goodBook().actors[0].keys[0], scale: 9 }] }]; },
      (book) => { book.actors = [{ ...goodBook().actors[0], keys: [{ ...goodBook().actors[0].keys[0], rot: 400 }] }]; },
      (book) => { book.actors = [{ ...goodBook().actors[0], keys: [{ ...goodBook().actors[0].keys[0], sprite: '' }] }]; },
      (book) => { book.actors = [{ ...goodBook().actors[0], keys: [{ ...goodBook().actors[0].keys[0], sprite: 'a/<b>' }] }]; },
    ];
    for (const breakIt of bad) {
      const entry = goodEntry();
      breakIt(entry.book);
      expect(cleanFlipBooks([entry], 1), String(breakIt)).toEqual([]);
    }
  });

  it('keeps a hidden pose hidden and never writes hide: false', () => {
    const entry = goodEntry();
    entry.book.actors[0].keys = [
      { f: 0, x: 0, y: 0, scale: 1, rot: 0, flipX: false, sprite: 'a:art' },
      { f: 1, x: 0, y: 0, scale: 1, rot: 0, flipX: false, hide: true, sprite: 'a:word' },
      { f: 1, x: 0, y: 0, scale: 1, rot: 0, flipX: false, hide: false, sprite: 'a:art' },
    ];
    const [clean] = cleanFlipBooks([entry], 1);
    expect(clean.book.actors[0].keys.map((key) => key.hide)).toEqual([undefined, true, undefined]);
  });

  it('fills in the actor defaults a hand-written file may leave out', () => {
    const entry = goodEntry();
    entry.book.actors = [{
      w: 100,
      h: 50,
      keys: [{ f: 0, x: 10, y: 20, sprite: 'a:art' }],
    }];
    const [clean] = cleanFlipBooks([entry], 1);
    expect(clean.book.actors[0]).toEqual({
      w: 100,
      h: 50,
      ease: 'even',
      sound: null,
      keys: [{ f: 0, x: 10, y: 20, scale: 1, rot: 0, flipX: false, sprite: 'a:art' }],
    });
  });

  it('keeps "Bouncy landing" (squash), so the published reader lands the actor too', () => {
    const entry = goodEntry();
    entry.book.actors[0].squash = true;
    const [clean] = cleanFlipBooks([entry], 1);
    expect(clean.book.actors[0].squash).toBe(true);
    // Only ever true, so a book that does not ask for it keeps its bytes.
    const plain = goodEntry();
    plain.book.actors[0].squash = false;
    const [kept] = cleanFlipBooks([plain], 1);
    expect(kept.book.actors[0]).not.toHaveProperty('squash');
  });

  it('keeps a turned or mirrored book, and drops a turn that is not a number', () => {
    const entry = goodEntry();
    entry.angle = -20;
    entry.flipY = true;
    const [clean] = cleanFlipBooks([entry], 1);
    expect([clean.angle, clean.flipX === true, clean.flipY === true]).toEqual([-20, false, true]);
    // A straight book carries nothing extra.
    const [plain] = cleanFlipBooks([goodEntry()], 1);
    expect(plain).toEqual(goodEntry());
    // A hand-edited angle that is not a number is a straight book, not a hole.
    const odd = goodEntry();
    odd.angle = 'sideways';
    expect(cleanFlipBooks([odd], 1)).toEqual([goodEntry()]);
  });

  it('reads anything that is not a list of books as no flipbooks', () => {
    expect(cleanFlipBooks(undefined, 1)).toEqual([]);
    expect(cleanFlipBooks('soon', 1)).toEqual([]);
    expect(cleanFlipBooks([null, 5, 'x'], 1)).toEqual([]);
  });
});

describe('cleanFlipSprites', () => {
  it('keeps good keys and file names', () => {
    expect(cleanFlipSprites({ 'a:art': 'flip/s001.png', 'b:word': 'flip/s999.png' })).toEqual({
      'a:art': 'flip/s001.png',
      'b:word': 'flip/s999.png',
    });
  });

  it('drops a file name that is not a published sprite', () => {
    const bad = ['flip/s000.png', 'flip/s1000.png', 'flip/s01.png', 'flip/s001.PNG', '/flip/s001.png',
      'flip/../../evil.png', 's001.png', '', 42, null];
    for (const file of bad) {
      expect(cleanFlipSprites({ 'a:art': file }), String(file)).toEqual({});
    }
  });

  it('drops a key that is not an actor sprite name', () => {
    for (const key of ['', 'art', 'a:', ':art', 'a b:art', 'a:<b>', 'a:art:more']) {
      expect(cleanFlipSprites({ [key]: 'flip/s001.png' }), key).toEqual({});
    }
  });

  it('reads anything that is not a map as no sprites', () => {
    expect(cleanFlipSprites(undefined)).toEqual({});
    expect(cleanFlipSprites([])).toEqual({});
    expect(cleanFlipSprites('flip/s001.png')).toEqual({});
  });

  it('knows the one shape a sprite file may have', () => {
    expect(isSpriteFile('flip/s001.png')).toBe(true);
    expect(isSpriteFile('flip/s999.png')).toBe(true);
    expect(isSpriteFile('flip/s000.png')).toBe(false);
    expect(isSpriteFile('flip/s001.png.png')).toBe(false);
    expect(isSpriteFile(undefined)).toBe(false);
  });
});

describe('missingSprites', () => {
  it('names the pictures a book needs and the map does not have', () => {
    const entry = goodEntry();
    expect(missingSprites([entry], flipSpriteFiles([entry]))).toEqual([]);
    expect(missingSprites([entry], {})).toEqual(['actor_1:art']);
    expect(missingSprites([entry], { 'actor_1:art': 'flip/s002.png' })).toEqual([]);
  });
});

describe('isPngStart', () => {
  it('recognises a PNG and refuses anything else', () => {
    expect(isPngStart(PNG_HEAD)).toBe(true);
    expect(isPngStart([...PNG_HEAD, 1, 2])).toBe(true);
    expect(isPngStart(new Uint8Array([0xff, 0xd8, 0xff, 0xd9]))).toBe(false);
    expect(isPngStart(new Uint8Array([0x89, 0x50, 0x4e]))).toBe(false);
    expect(isPngStart(new Uint8Array())).toBe(false);
    expect(isPngStart(null)).toBe(false);
  });

  it('caps a sprite at 256 KB', () => {
    expect(MAX_SPRITE_BYTES).toBe(256 * 1024);
  });
});

describe('spriteFileName', () => {
  it('numbers the sprite files with three digits', () => {
    expect(spriteFileName(1)).toBe('flip/s001.png');
    expect(spriteFileName(10)).toBe('flip/s010.png');
    expect(spriteFileName(999)).toBe('flip/s999.png');
  });

  it('never makes a name that cannot be numbered', () => {
    expect(spriteFileName(0)).toBe('flip/s001.png');
    expect(spriteFileName(-4)).toBe('flip/s001.png');
    expect(spriteFileName(1000)).toBe('flip/s999.png');
    expect(spriteFileName('nonsense')).toBe('flip/s001.png');
  });
});