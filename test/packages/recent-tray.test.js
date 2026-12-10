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
import { addPictureCharacter, placeBackgroundOnFrame, shelveAsset } from '../../src/packages/mychars/save.js';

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

  it('lists a new hero before a background kept before it', () => {
    const editor = emptyEditor();
    // The background was kept on 1 December; the hero is added today, so its
    // pose picture's `addedAt` (stamped by the save) is the newer one.
    shelve(editor.comic, 'b', 'background', 'Hill', 1);
    const entry = { hash: H('h'), mime: 'image/png', width: 300, height: 600 };
    addPictureCharacter(editor, { name: 'Robo', poseName: 'standing', entry });

    expect(recentItems(editor.comic).map((i) => i.label)).toEqual(['Robo', 'Hill']);
  });

  it('takes the newest of addedAt and shelvedAt: a re-kept picture is the newest', () => {
    const comic = createComic('t');
    // Added on day 3, kept on the shelf on day 1 (an older stamp), then kept
    // again on day 5: the newer of the two stamps wins every time.
    comic.assets[H('a')] = {
      hash: H('a'), mime: 'image/png', width: 200, height: 200,
      shelf: 'object', label: 'Tree', addedAt: at(3), shelvedAt: at(1),
    };
    shelve(comic, 'b', 'object', 'Rock', 4);
    expect(recentItems(comic).map((i) => i.label)).toEqual(['Rock', 'Tree']);
  });

  it('stamps addedAt on a picture a save brings in, and keeps the same time on undo/redo', () => {
    const editor = emptyEditor();
    const entry = { hash: H('h'), mime: 'image/png', width: 300, height: 600 };
    addPictureCharacter(editor, { name: 'Robo', poseName: 'standing', entry });
    const stamped = editor.comic.assets[H('h')].addedAt;
    expect(typeof stamped).toBe('string');
    // The same shape of time shelfCommand writes.
    expect(new Date(stamped).toISOString()).toBe(stamped);

    editor.stack.undo();
    expect(editor.comic.assets[H('h')]).toBeUndefined();

    editor.stack.redo();
    // The very same time, not a fresh one: it lives in the step's own data.
    expect(editor.comic.assets[H('h')].addedAt).toBe(stamped);
  });

  it('stamps addedAt when a picture is (re)kept, in the same undo step', () => {
    const editor = emptyEditor();
    editor.comic.assets[H('k')] = {
      hash: H('k'), mime: 'image/png', width: 200, height: 200,
      shelf: 'object', label: 'Tree', shelvedAt: at(1),
    };
    shelveAsset(editor, H('k'), { shelf: 'object', label: 'Tree' });
    const kept = editor.comic.assets[H('k')];
    expect(new Date(kept.addedAt).toISOString()).toBe(kept.addedAt);
    expect(kept.addedAt > at(1)).toBe(true);

    editor.stack.undo();
    expect(editor.comic.assets[H('k')].addedAt).toBeUndefined();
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

  it('refuses a shelf picture that left the shelf since the list was drawn', () => {
    const editor = emptyEditor();
    shelve(editor.comic, 'c', 'object', 'Tree', 3, 200, 200);
    const [item] = recentItems(editor.comic);
    // Taken off its shelf, or swept: the row is stale either way.
    delete editor.comic.assets[item.hash];
    expect(() => useRecent(editor, item, { rememberedId: 'p1' })).toThrow(/not in this comic any more/);
    expect(editor.currentPage.objects).toHaveLength(0);
  });

  it('refuses a picture that moved to the other shelf', () => {
    const editor = emptyEditor();
    shelve(editor.comic, 'c', 'object', 'Tree', 3, 200, 200);
    const [item] = recentItems(editor.comic);
    editor.comic.assets[item.hash].shelf = 'background';
    expect(() => useRecent(editor, item, { rememberedId: 'p1' })).toThrow(/not in this comic any more/);
    expect(editor.currentPage.objects).toHaveLength(0);
  });

  it('refuses a character that was binned since the list was drawn', () => {
    const editor = emptyEditor();
    addCharacter(editor.comic, 'a', 'Robo', 2);
    const [item] = recentItems(editor.comic);
    editor.comic.characters[0].binnedAt = new Date().toISOString();
    expect(() => useRecent(editor, item, { rememberedId: 'p1' })).toThrow(/not in this comic any more/);
    expect(editor.currentPage.objects).toHaveLength(0);
  });
});

describe('placeBackgroundOnFrame', () => {
  /** A store with one blob in it, remembering what was put in. */
  function store(blob) {
    const wrote = [];
    return {
      wrote,
      async get() { return blob; },
      async has() { return false; },
      async put(bytes, size) {
        const made = { hash: 'f'.repeat(64), mime: 'image/jpeg', width: size.width, height: size.height };
        wrote.push(made);
        return made;
      },
      release() {},
    };
  }

  it('cuts a wide background to the panel instead of squashing it', async () => {
    const editor = emptyEditor();
    const hash = H('e');
    // 800 x 200, kept as a background: over panel 1 (500 x 600) it would be
    // squashed to a quarter of its height without a crop.
    editor.comic.assets[hash] = {
      hash, mime: 'image/jpeg', width: 800, height: 200, shelf: 'background', label: 'Sky', shelvedAt: at(5),
    };
    editor.assets = store(new Blob(['wide']));
    let asked = null;
    const crop = async (bytes, width, height, frame, type) => {
      asked = { bytes, width, height, frame, type };
      return { blob: new Blob(['cut']), width: 500, height: 600 };
    };

    const object = await placeBackgroundOnFrame(editor, hash, { rememberedId: 'p1' }, { crop });

    // The cut is asked for with the picture's own size and its own type, so a
    // JPEG stays a JPEG.
    expect(asked.width).toBe(800);
    expect(asked.height).toBe(200);
    expect(asked.type).toBe('image/jpeg');
    expect(asked.frame).toEqual({ id: 'p1', x: 0, y: 0, w: 500, h: 600 });
    // The cut copy is what went on the page, exactly over the panel: the
    // picture's own 800 x 200 shape is nowhere in it.
    expect(editor.assets.wrote).toHaveLength(1);
    expect(object.assetHash).toBe('f'.repeat(64));
    expect({ x: object.x, y: object.y, w: object.w, h: object.h }).toEqual({ x: 0, y: 0, w: 500, h: 600 });
    const stored = editor.comic.assets['f'.repeat(64)];
    expect({ width: stored.width, height: stored.height, mime: stored.mime }).toEqual({ width: 500, height: 600, mime: 'image/jpeg' });
    // The picture on the shelf is untouched.
    expect(editor.comic.assets[hash].width).toBe(800);
  });

  it('stores nothing when the picture already has the panel shape', async () => {
    const editor = emptyEditor();
    const hash = H('d');
    editor.comic.assets[hash] = {
      hash, mime: 'image/png', width: 500, height: 600, shelf: 'background', label: 'Hill', shelvedAt: at(4),
    };
    const blob = new Blob(['same shape']);
    editor.assets = store(blob);

    const object = await placeBackgroundOnFrame(editor, hash, { rememberedId: 'p1' }, {
      crop: async () => ({ blob, width: 500, height: 600 }),
    });

    expect(editor.assets.wrote).toHaveLength(0);
    expect(object.assetHash).toBe(hash);
    expect({ w: object.w, h: object.h }).toEqual({ w: 500, h: 600 });
  });

  it('stops and stores nothing once the comic or the page moved on', async () => {
    const editor = emptyEditor();
    const hash = H('c');
    editor.comic.assets[hash] = {
      hash, mime: 'image/png', width: 800, height: 200, shelf: 'background', label: 'Sky', shelvedAt: at(5),
    };
    editor.assets = store(new Blob(['wide']));
    let stale = false;

    const object = await placeBackgroundOnFrame(editor, hash, { rememberedId: 'p1' }, {
      isStale: () => stale,
      crop: async () => {
        stale = true; // the dialog closed while the picture was being cut
        return { blob: new Blob(['cut']), width: 500, height: 600 };
      },
    });

    expect(object).toBeNull();
    expect(editor.assets.wrote).toHaveLength(0);
    expect(editor.currentPage.objects).toHaveLength(0);
  });

  it('says so when the picture is no longer a background of this comic', async () => {
    const editor = emptyEditor();
    editor.assets = store(new Blob(['x']));
    await expect(placeBackgroundOnFrame(editor, H('z'), { rememberedId: 'p1' }, {}))
      .rejects.toThrow(/not in this comic any more/);
  });
});
