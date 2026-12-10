/**
 * Piece A2: new things land in the right panel (#3).
 * Fails today: addPictureCharacter / placeShelfPicture ignore `where`,
 * shelf.js has no landingPlace, and src/core/placeInPanel.js does not exist.
 */
import { describe, it, expect } from 'vitest';
import { createComic, createObject } from '../../src/format/comic.js';
import { Editor } from '../../src/core/editor.js';
import { addObject } from '../../src/core/edits.js';
import { placeSize } from '../../src/packages/mychars/poses.js';
import { landingPlace } from '../../src/packages/mychars/shelf.js';
import { addPictureCharacter, placeShelfPicture } from '../../src/packages/mychars/save.js';
import { placeInFrame, backIndex } from '../../src/core/placeInPanel.js';

const H = (c) => c.repeat(64);
const entry = (c, w = 300, h = 600) => ({ hash: H(c), mime: 'image/png', width: w, height: h });
const P1 = { id: 'p1', x: 0, y: 0, w: 500, h: 600 };
const P2 = { id: 'p2', x: 500, y: 0, w: 500, h: 600 };

function editorWithPanels() {
  const editor = new Editor({ comic: createComic('test') });
  editor.comic.pages[0].panels = [{ ...P1 }, { ...P2 }];
  return editor;
}

describe('addPictureCharacter with where', () => {
  it('stands the character on the floor of the remembered panel, one undo step with the given label', () => {
    const editor = editorWithPanels();
    const e = entry('a');
    const object = addPictureCharacter(editor, { name: 'Hero', poseName: 'standing', entry: e, where: { rememberedId: 'p2' }, label: 'paste picture' });
    const want = placeInFrame('character', e.width, e.height, P2);
    expect({ x: object.x, y: object.y, w: object.w, h: object.h, panelId: object.panelId }).toEqual(want);
    expect(editor.stack.undoLabel).toBe('paste picture');
    editor.stack.undo();
    expect(editor.currentPage.objects).toHaveLength(0);
    expect(editor.comic.characters.some((c) => c.name === 'Hero')).toBe(false);
  });
  it('the selected object\'s panel wins over the remembered one', () => {
    const editor = editorWithPanels();
    // An image object must point at a picture the comic has (addObject checks).
    editor.comic.assets[H('z')] = entry('z', 40, 40);
    const other = createObject('image', { assetHash: H('z'), x: 10, y: 10, w: 40, h: 40, panelId: 'p1' });
    editor.stack.execute(addObject(editor.comic, editor.currentPageId, other));
    const object = addPictureCharacter(editor, { name: 'Zap', poseName: 'standing', entry: entry('b'), where: { selected: [other], rememberedId: 'p2' } });
    expect(object.panelId).toBe('p1');
  });
  it('without where nothing changes from today', () => {
    const editor = editorWithPanels();
    const e = entry('c');
    const object = addPictureCharacter(editor, { name: 'Old', poseName: 'standing', entry: e });
    const size = placeSize(e.width, e.height, editor.comic.page);
    expect({ x: object.x, y: object.y, w: object.w, h: object.h }).toEqual({ x: size.x, y: size.y, w: size.w, h: size.h });
    expect(editor.stack.undoLabel).toBe('add Old');
  });
});

describe('placeShelfPicture with where', () => {
  function shelved(editor, c, shelf, w, h) {
    editor.comic.assets[H(c)] = { ...entry(c, w, h), shelf, label: shelf, shelvedAt: '2026-12-10T10:00:00.000Z' };
    return H(c);
  }
  it('a background fills the panel and goes behind everything', () => {
    const editor = editorWithPanels();
    const words = createObject('caption', { x: 520, y: 20, w: 100, h: 50, panelId: 'p2' });
    editor.stack.execute(addObject(editor.comic, editor.currentPageId, words));
    const hash = shelved(editor, 'd', 'background', 500, 600);
    const object = placeShelfPicture(editor, hash, null, { where: { rememberedId: 'p2' } });
    expect({ x: object.x, y: object.y, w: object.w, h: object.h, panelId: object.panelId }).toEqual({ x: 500, y: 0, w: 500, h: 600, panelId: 'p2' });
    const objects = editor.currentPage.objects;
    expect(objects.indexOf(objects.find((o) => o.id === object.id))).toBe(backIndex({ objects: [words] }));
    expect(objects[objects.length - 1].id).toBe(words.id);
  });
  it('an object stands on the floor of the panel at about 35%', () => {
    const editor = editorWithPanels();
    const hash = shelved(editor, 'e', 'object', 200, 200);
    const object = placeShelfPicture(editor, hash, null, { where: { rememberedId: 'p1' } });
    expect({ x: object.x, y: object.y, w: object.w, h: object.h, panelId: object.panelId })
      .toEqual(placeInFrame('object', 200, 200, P1));
  });
  it('without where nothing changes from today (middle half of the panel)', () => {
    const editor = editorWithPanels();
    const hash = shelved(editor, 'f', 'object', 200, 200);
    const object = placeShelfPicture(editor, hash, P1);
    expect(object.panelId).toBe('p1');
    expect(object.w).toBe(250); // fitted into the middle half: 250 x 300 box, square picture
  });
});

describe('landingPlace', () => {
  it('is placeInFrame, for the shelf UI', () => {
    for (const kind of ['character', 'object', 'background']) {
      expect(landingPlace(kind, 640, 480, P2)).toEqual(placeInFrame(kind, 640, 480, P2));
    }
  });
});
