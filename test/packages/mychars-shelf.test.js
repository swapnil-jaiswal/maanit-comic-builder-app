import { describe, it, expect } from 'vitest';
import { createComic, createObject, validateComic } from '../../src/format/comic.js';
import { FLIP_LIMITS } from '../../src/format/flipbook.js';
import { comicBytes, jsonBytes, recount, ComicFullError } from '../../src/core/sizeBudget.js';
import { Editor } from '../../src/core/editor.js';
import { addObject } from '../../src/core/edits.js';
import {
  SHELVES, MAX_SHELF_LABEL, shelfOf, shelfLabel, shelfItems, shelfCommand, objectPlace, backgroundPlace,
} from '../../src/packages/mychars/shelf.js';
import {
  addShelfPicture, shelveAsset, removeShelfPicture, placeShelfPicture, addPictureCharacter, removeCharacterPose, addCharacterPose,
} from '../../src/packages/mychars/save.js';
import { addAssetCommand, assetInUse } from '../../src/core/assetEdits.js';

const H = (c) => c.repeat(64);
const entry = (c, w = 400, h = 300) => ({ hash: H(c), mime: 'image/png', width: w, height: h });
const fresh = () => new Editor({ comic: createComic('test') });

describe('shelf words and lists', () => {
  it('knows its two shelves and cleans names', () => {
    expect(SHELVES).toEqual(['object', 'background']);
    expect(Object.isFrozen(SHELVES)).toBe(true);
    expect(shelfOf({ shelf: 'object' })).toBe('object');
    expect(shelfOf({ shelf: 'sofa' })).toBe('');
    expect(shelfOf(undefined)).toBe('');
    expect(shelfLabel('  a\nred   car ')).toBe('a red car');
    expect(shelfLabel('x'.repeat(99))).toHaveLength(MAX_SHELF_LABEL);
    expect(shelfLabel(7)).toBe('');
  });
  it('lists one shelf, newest first', () => {
    const comic = createComic('t');
    comic.assets[H('a')] = { ...entry('a'), shelf: 'object', label: 'A', shelvedAt: '2026-12-06T10:00:00.000Z' };
    comic.assets[H('b')] = { ...entry('b'), shelf: 'background', label: 'B', shelvedAt: '2026-12-06T11:00:00.000Z' };
    comic.assets[H('c')] = { ...entry('c'), shelf: 'object', label: 'C', shelvedAt: '2026-12-06T12:00:00.000Z' };
    comic.assets[H('d')] = entry('d');
    expect(shelfItems(comic, 'object').map((e) => e.label)).toEqual(['C', 'A']);
    expect(shelfItems(comic, 'background').map((e) => e.label)).toEqual(['B']);
    expect(shelfItems(null, 'object')).toEqual([]);
  });
});

describe('shelfCommand', () => {
  it('tags a copy of the entry and undo puts the old one back', () => {
    const comic = createComic('t');
    const old = entry('a');
    comic.assets[H('a')] = old;
    const cmd = shelfCommand(comic, H('a'), { shelf: 'object', label: ' tree ' }, () => '2026-12-06T10:00:00.000Z');
    cmd.do();
    expect(comic.assets[H('a')]).toEqual({ ...old, shelf: 'object', label: 'tree', shelvedAt: '2026-12-06T10:00:00.000Z' });
    expect(old.shelf).toBeUndefined();
    cmd.undo();
    expect(comic.assets[H('a')]).toBe(old);
  });
  it('refuses a missing picture or an unknown shelf, and null takes the tag off', () => {
    const comic = createComic('t');
    expect(() => shelfCommand(comic, H('z'), { shelf: 'object' }).do()).toThrow(/not in this comic/);
    comic.assets[H('a')] = { ...entry('a'), shelf: 'object', label: 'x', shelvedAt: 'y' };
    expect(() => shelfCommand(comic, H('a'), { shelf: 'sofa' }).do()).toThrow();
    shelfCommand(comic, H('a'), { shelf: null }).do();
    expect(comic.assets[H('a')]).toEqual(entry('a'));
  });
});

describe('shelf changes count their bytes (review fix 4)', () => {
  it('counts the entry exactly through do, undo and redo', () => {
    const comic = createComic('t');
    const plain = entry('a');
    comic.assets[H('a')] = plain;
    recount(comic);
    const before = comicBytes(comic);
    const cmd = shelfCommand(comic, H('a'), { shelf: 'object', label: 'tree' }, () => '2026-12-06T10:00:00.000Z');
    cmd.do();
    expect(comicBytes(comic)).toBe(jsonBytes(comic));
    expect(comicBytes(comic) - before).toBe(jsonBytes(comic.assets[H('a')]) - jsonBytes(plain));
    cmd.undo();
    expect(comic.assets[H('a')]).toBe(plain);
    expect(comicBytes(comic)).toBe(jsonBytes(comic));
    cmd.do(); // redo
    expect(comicBytes(comic)).toBe(jsonBytes(comic));
    expect(comic.assets[H('a')]).toMatchObject({ shelf: 'object', label: 'tree' });
  });

  it('refuses an add or a longer name at the byte ceiling, but never a shrink', () => {
    const comic = createComic('t');
    comic.assets[H('a')] = { ...entry('a'), shelf: 'object', label: 'x', shelvedAt: '2026-12-06T10:00:00.000Z' };
    comic.assets[H('b')] = entry('b');
    // An inert field fills the comic to the edit ceiling (a real comic can get there too).
    comic.spare = 'x'.repeat(FLIP_LIMITS.maxComicBytes);
    recount(comic);
    expect(comicBytes(comic)).toBeGreaterThan(FLIP_LIMITS.maxComicBytes);
    const before = JSON.stringify(comic.assets[H('a')]);

    expect(() => shelfCommand(comic, H('a'), { shelf: 'object', label: 'a much longer name' }).do()).toThrow(ComicFullError);
    expect(JSON.stringify(comic.assets[H('a')])).toBe(before);
    expect(comicBytes(comic)).toBe(jsonBytes(comic));

    // A shorter name is a shrink: allowed even over the ceiling.
    shelfCommand(comic, H('a'), { shelf: 'object', label: '' }).do();
    expect(comicBytes(comic)).toBe(jsonBytes(comic));

    // Tagging the plain picture would grow it: refused.
    expect(() => shelfCommand(comic, H('b'), { shelf: 'object', label: 'y' }).do()).toThrow(ComicFullError);
    expect(comic.assets[H('b')]).toEqual(entry('b'));

    // Taking the tag off is a shrink again: allowed.
    shelfCommand(comic, H('a'), { shelf: null }).do();
    expect(comicBytes(comic)).toBe(jsonBytes(comic));
  });
});

describe('the shelf words are checked wherever they appear (review fix 10)', () => {
  it('checks label and shelvedAt even without a shelf tag', () => {
    const comic = createComic('t');
    comic.assets[H('a')] = { ...entry('a'), label: 'x'.repeat(41) };
    const badLabel = validateComic(comic);
    expect(badLabel.ok).toBe(false);
    expect(badLabel.errors.join(' ')).toMatch(/label/);

    comic.assets[H('a')] = { ...entry('a'), shelvedAt: 'not a time' };
    const badTime = validateComic(comic);
    expect(badTime.ok).toBe(false);
    expect(badTime.errors.join(' ')).toMatch(/shelvedAt/);

    comic.assets[H('a')] = { ...entry('a'), label: 'a car', shelvedAt: '2026-12-06T10:00:00.000Z' };
    expect(validateComic(comic).ok).toBe(true);
  });
});

describe('placing', () => {
  it('puts an object in the middle half of the panel and a background over the whole panel', () => {
    const panel = { id: 'p1', x: 0, y: 0, w: 800, h: 600 };
    expect(objectPlace(1600, 1600, { width: 1240, height: 1754 }, panel)).toEqual({ x: 250, y: 150, w: 300, h: 300, panelId: 'p1' });
    expect(backgroundPlace(1600, 1200, { width: 1240, height: 1754 }, panel)).toEqual({ x: 0, y: 0, w: 800, h: 600, panelId: 'p1' });
    expect(objectPlace(100, 100, { width: 1240, height: 1754 }, null)).toEqual({ x: 310, y: 567, w: 620, h: 620, panelId: null });
  });
});

describe('My stuff in the comic, one undo step each', () => {
  it('keeps an object, puts it on the page, and the comic stays valid and backward compatible', () => {
    const editor = fresh();
    const kept = addShelfPicture(editor, { shelf: 'object', label: 'red box', entry: entry('a', 1600, 1600) });
    expect(kept).toMatchObject({ hash: H('a'), shelf: 'object', label: 'red box' });
    expect(validateComic(editor.comic).ok).toBe(true);
    const copy = JSON.parse(JSON.stringify(editor.comic));
    expect(validateComic(copy).ok).toBe(true);
    expect(shelfItems(copy, 'object')).toHaveLength(1);
    const placed = placeShelfPicture(editor, H('a'), null);
    expect(placed).toMatchObject({ type: 'image', assetHash: H('a'), panelId: null });
    expect(editor.selection).toEqual([placed.id]);
    editor.stack.undo();
    expect(editor.currentPage.objects.find((o) => o.id === placed.id)).toBeUndefined();
    editor.stack.undo();
    expect(editor.comic.assets[H('a')]).toBeUndefined();
  });
  it('keeps a pasted picture as a background without new bytes', () => {
    const editor = fresh();
    editor.comic.assets[H('b')] = entry('b');
    const image = createObject('image', { assetHash: H('b'), x: 0, y: 0, w: 400, h: 300 });
    editor.stack.execute(addObject(editor.comic, editor.currentPageId, image));
    shelveAsset(editor, H('b'), { shelf: 'background', label: '' });
    expect(shelfItems(editor.comic, 'background').map((e) => e.hash)).toEqual([H('b')]);
    expect(Object.keys(editor.comic.assets)).toHaveLength(1);
  });
  it('removing from the shelf keeps a picture the page still shows, and drops an unused one', () => {
    const editor = fresh();
    addShelfPicture(editor, { shelf: 'background', label: 'yard', entry: entry('c') });
    placeShelfPicture(editor, H('c'), null);
    removeShelfPicture(editor, H('c'));
    expect(editor.comic.assets[H('c')]).toBeDefined();
    expect(shelfOf(editor.comic.assets[H('c')])).toBe('');
    addShelfPicture(editor, { shelf: 'object', label: 'cup', entry: entry('d') });
    removeShelfPicture(editor, H('d'));
    expect(editor.comic.assets[H('d')]).toBeUndefined();
    editor.stack.undo();
    expect(shelfOf(editor.comic.assets[H('d')])).toBe('object');
  });
  it('removing a character pose never drops a picture that is on a shelf', () => {
    const editor = fresh();
    const object = addPictureCharacter(editor, { name: 'Zed', poseName: 'standing', entry: entry('e') });
    const id = object.characterId;
    addCharacterPose(editor, id, { poseName: 'waving', entry: entry('f') });
    shelveAsset(editor, H('f'), { shelf: 'object', label: 'wave' });
    removeCharacterPose(editor, id, 'waving');
    expect(editor.comic.assets[H('f')]).toBeDefined();
  });
});

describe('a picture kept in My stuff is in use (lead step L4)', () => {
  it('counts a shelf tag as use, so undo and pruning leave its bytes alone', () => {
    const editor = fresh();
    addShelfPicture(editor, { shelf: 'object', label: 'cup', entry: entry('9') });
    expect(assetInUse(editor.comic, H('9'))).toBe(true);
    // Nothing shows it and nothing keeps it: not in use.
    expect(assetInUse(editor.comic, H('8'))).toBe(false);

    // The same picture added again and undone must stay in the comic.
    const again = addAssetCommand(editor.comic, entry('9'));
    again.do();
    again.undo();
    expect(shelfOf(editor.comic.assets[H('9')])).toBe('object');

    // An untagged picture that nothing shows is not in use again.
    const plain = { ...editor.comic.assets[H('9')] };
    delete plain.shelf;
    editor.comic.assets[H('9')] = plain;
    expect(assetInUse(editor.comic, H('9'))).toBe(false);
  });

  it('still holds after the comic is saved and read back', () => {
    const editor = fresh();
    addShelfPicture(editor, { shelf: 'background', label: 'hill', entry: entry('7') });
    const saved = JSON.parse(JSON.stringify(editor.comic));
    expect(validateComic(saved).ok).toBe(true);
    expect(assetInUse(saved, H('7'))).toBe(true);
  });
});
