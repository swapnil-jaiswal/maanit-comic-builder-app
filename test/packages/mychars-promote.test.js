/**
 * Piece A2: "🧑 Make it a character" on a picture already on the page.
 * Fails today: src/packages/mychars/promote.js does not exist yet.
 */
import { describe, it, expect } from 'vitest';
import { createComic, createObject, validateComic } from '../../src/format/comic.js';
import { Editor } from '../../src/core/editor.js';
import { addObject } from '../../src/core/edits.js';
import { addAssetCommand } from '../../src/core/assetEdits.js';
import { promoteToCharacter } from '../../src/packages/mychars/promote.js';

const H = (c) => c.repeat(64);

function withPicture() {
  const editor = new Editor({ comic: createComic('test') });
  const comic = editor.comic;
  const entry = { hash: H('a'), mime: 'image/png', width: 300, height: 600 };
  const below = createObject('caption', { x: 0, y: 0, w: 100, h: 50 });
  const image = createObject('image', { assetHash: entry.hash, x: 40, y: 60, w: 150, h: 300 });
  const above = createObject('caption', { x: 300, y: 0, w: 100, h: 50 });
  editor.stack.transaction('setup', () => {
    editor.stack.execute(addAssetCommand(comic, entry));
    editor.stack.execute(addObject(comic, editor.currentPageId, below));
    editor.stack.execute(addObject(comic, editor.currentPageId, image));
    editor.stack.execute(addObject(comic, editor.currentPageId, above));
  });
  return { editor, comic, image };
}

describe('promoteToCharacter', () => {
  it('turns the picture into a picture character in the same place and stacking spot', () => {
    const { editor, comic, image } = withPicture();
    const object = promoteToCharacter(editor, image.id, { name: 'Hero' });
    const objects = editor.currentPage.objects;
    expect(objects).toHaveLength(3);
    expect(objects[1].id).toBe(object.id);
    expect(object.type).toBe('character');
    expect({ x: object.x, y: object.y, w: object.w, h: object.h }).toEqual({ x: 40, y: 60, w: 150, h: 300 });
    const made = comic.characters.find((c) => c.id === object.characterId);
    expect(made.name).toBe('Hero');
    expect(made.style).toBe('picture');
    expect(made.poses[0].hash).toBe(H('a'));
    expect(object.expression).toBe(made.poses[0].name);
    expect(objects.some((o) => o.id === image.id)).toBe(false);
    expect(validateComic(comic).ok).toBe(true);
  });
  it('is one undo step that gives the picture back', () => {
    const { editor, comic, image } = withPicture();
    promoteToCharacter(editor, image.id, { name: 'Hero' });
    expect(editor.stack.undoLabel).toBe('make character');
    editor.stack.undo();
    const objects = editor.currentPage.objects;
    expect(objects[1].id).toBe(image.id);
    expect(comic.characters.some((c) => c.name === 'Hero')).toBe(false);
  });
  it('refuses something that is not a picture', () => {
    const { editor } = withPicture();
    const words = editor.currentPage.objects[0];
    expect(() => promoteToCharacter(editor, words.id, { name: 'Hero' })).toThrow();
  });
  it('works on a page that is already full (200 objects)', () => {
    const { editor, comic, image } = withPicture();
    // Fill the page up to its limit, the picture among the 200.
    for (let i = editor.currentPage.objects.length; i < 200; i += 1) {
      editor.stack.execute(addObject(comic, editor.currentPageId, createObject('caption', { x: i, y: 0, w: 20, h: 20 })));
    }
    expect(editor.currentPage.objects).toHaveLength(200);
    const object = promoteToCharacter(editor, image.id, { name: 'Hero' });
    expect(editor.currentPage.objects).toHaveLength(200);
    expect(editor.currentPage.objects.some((o) => o.id === object.id)).toBe(true);
    expect(validateComic(comic).ok).toBe(true);
  });
});
