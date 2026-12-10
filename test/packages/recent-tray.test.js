/**
 * Piece B3-core: the "Use again" list, newest first, and putting one back.
 * Fails today: src/packages/mychars/recent.js does not exist yet.
 *
 * Time stamps: a shelf picture carries `shelvedAt` (format today); a picture
 * character's first pose picture is read for `addedAt` (an extra, ignored-by-
 * the-validator field on the asset entry, as shelvedAt was added).
 */
import { describe, it, expect } from 'vitest';
import { createComic, createObject } from '../../src/format/comic.js';
import { Editor } from '../../src/core/editor.js';
import { addObject } from '../../src/core/edits.js';
import { pictureCharacter } from '../../src/packages/mychars/poses.js';
import { placement, backIndex } from '../../src/core/placeInPanel.js';
import { recentItems, useRecent } from '../../src/packages/mychars/recent.js';

const H = (c) => c.repeat(64);
const at = (n) => `2026-12-${String(n).padStart(2, '0')}T10:00:00.000Z`;
const P1 = { id: 'p1', x: 0, y: 0, w: 500, h: 600 };
const P2 = { id: 'p2', x: 500, y: 0, w: 500, h: 600 };

function emptyEditor() {
  const editor = new Editor({ comic: createComic('test') });
  editor.comic.pages[0].panels = [{ ...P1 }, { ...P2 }];
  return editor;
}

function shelve(comic, c, shelf, label, day, w = 200, h = 200) {
  comic.assets[H(c)] = { hash: H(c), mime: 'image/png', width: w, height: h, shelf, label, shelvedAt: at(day) };
  return H(c);
}

function addCharacter(comic, c, name, day) {
  comic.assets[H(c)] = { hash: H(c), mime: 'image/png', width: 300, height: 600, addedAt: at(day) };
  const made = pictureCharacter({ id: `char_${c}`, name, hash: H(c) });
  comic.characters.push(made);
  return made;
}

describe('recentItems', () => {
  it('is an empty list for a comic with nothing in it', () => {
    expect(recentItems(createComic('t'))).toEqual([]);
  });

  it('mixes characters, objects and backgrounds, newest first', () => {
    const comic = createComic('t');
    shelve(comic, 'b', 'background', 'Hill', 1);
    addCharacter(comic, 'a', 'Robo', 2);
    shelve(comic, 'c', 'object', 'Tree', 3);
    const items = recentItems(comic);
    expect(items.map((i) => i.label)).toEqual(['Tree', 'Robo', 'Hill']);
    expect(items.map((i) => i.kind)).toEqual(['object', 'character', 'background']);
  });

  it('names each item by id (character) or hash (shelf picture) and a thumbnail picture', () => {
    const comic = createComic('t');
    addCharacter(comic, 'a', 'Robo', 2);
    shelve(comic, 'c', 'object', 'Tree', 3);
    const [tree, robo] = recentItems(comic);
    expect(tree.hash).toBe(H('c'));
    expect(tree.thumbHash).toBe(H('c'));
    expect(robo.id).toBe('char_a');
    expect(robo.thumbHash).toBe(H('a'));
    expect(tree.at >= robo.at).toBe(true);
  });

  it('keeps the newest 8 by default, or as many as asked', () => {
    const comic = createComic('t');
    for (let i = 1; i <= 10; i += 1) shelve(comic, String(i - 1), 'object', `Thing ${i}`, i);
    const items = recentItems(comic);
    expect(items).toHaveLength(8);
    expect(items[0].label).toBe('Thing 10');
    expect(items[7].label).toBe('Thing 3');
    expect(recentItems(comic, 3).map((i) => i.label)).toEqual(['Thing 10', 'Thing 9', 'Thing 8']);
  });

  it('leaves out a plain picture that is not a character pose and not on a shelf', () => {
    const comic = createComic('t');
    comic.assets[H('p')] = { hash: H('p'), mime: 'image/png', width: 50, height: 50 };
    shelve(comic, 's', 'object', 'Tree', 1);
    expect(recentItems(comic).map((i) => i.label)).toEqual(['Tree']);
  });
});

describe('useRecent', () => {
  it('stands a character in the remembered panel, as placement says, in one undo step', () => {
    const editor = emptyEditor();
    addCharacter(editor.comic, 'a', 'Robo', 2);
    const [item] = recentItems(editor.comic);
    const where = { rememberedId: 'p2' };
    useRecent(editor, item, where);
    const [object] = editor.currentPage.objects;
    const want = placement(editor.comic, editor.currentPage, 'character', 300, 600, where).box;
    expect(object.type).toBe('character');
    expect(object.characterId).toBe('char_a');
    expect({ x: object.x, y: object.y, w: object.w, h: object.h, panelId: object.panelId }).toEqual(want);
    expect(object.panelId).toBe('p2');
    editor.stack.undo();
    expect(editor.currentPage.objects).toHaveLength(0);
  });

  it('puts a shelf object on the floor of the panel, one undo step', () => {
    const editor = emptyEditor();
    shelve(editor.comic, 'c', 'object', 'Tree', 3, 200, 200);
    const [item] = recentItems(editor.comic);
    const where = { rememberedId: 'p1' };
    useRecent(editor, item, where);
    const [object] = editor.currentPage.objects;
    const want = placement(editor.comic, editor.currentPage, 'object', 200, 200, where).box;
    expect(object.type).toBe('image');
    expect(object.assetHash).toBe(H('c'));
    expect({ x: object.x, y: object.y, w: object.w, h: object.h, panelId: object.panelId }).toEqual(want);
    editor.stack.undo();
    expect(editor.currentPage.objects).toHaveLength(0);
  });

  it('puts a shelf background over the whole panel and behind everything else', () => {
    const editor = emptyEditor();
    const words = createObject('caption', { x: 520, y: 20, w: 100, h: 50, panelId: 'p2' });
    editor.stack.execute(addObject(editor.comic, editor.currentPageId, words));
    shelve(editor.comic, 'd', 'background', 'Hill', 4, 500, 600);
    const [item] = recentItems(editor.comic);
    expect(item.kind).toBe('background');
    useRecent(editor, item, { rememberedId: 'p2' });
    const objects = editor.currentPage.objects;
    const bg = objects.find((o) => o.assetHash === H('d'));
    expect({ x: bg.x, y: bg.y, w: bg.w, h: bg.h, panelId: bg.panelId }).toEqual({ x: 500, y: 0, w: 500, h: 600, panelId: 'p2' });
    expect(objects.indexOf(bg)).toBe(backIndex({ objects: [words] }));
    expect(objects[objects.length - 1].id).toBe(words.id);
  });
});
