/**
 * A flipbook whose actor is a picture sticker carries that picture with it
 * (fix1b, finding 1 — blocker: "actors[0].obj.assetHash: must name an entry in
 * assets").
 *
 * A 🌟 picture sticker shows a picture from the comic's assets, and a flipbook
 * actor is a real object, so a book moving one needs that picture exactly as
 * an image object does. `pictureHash()` only ever saw the top object, so the
 * actor's picture was left behind and the pasted comic would not validate.
 * One helper — `objectPictureHashes()` — now answers for every place that
 * collects used pictures: the copy, the paste, the clean-up and the export.
 */
import { describe, expect, it } from 'vitest';
import { createComic, createObject, createPage, objectPictureHashes, validateComic } from '../../src/format/comic.js';
import { addAssetCommand, assetInUse } from '../../src/core/assetEdits.js';
import { collectAssets } from '../../src/packages/export/episode.js';
import { CommandStack } from '../../src/core/commands.js';
import { addObject } from '../../src/core/edits.js';
import { clipboardNeeds, pasteObjects, pasteable, pastedUses } from '../../src/packages/objects/ops.js';

const HASH = 'a'.repeat(64);

/** A comic holding the picture, with `objects` on a second page. */
function comicWith(objects, { withPicture = true } = {}) {
  const comic = createComic('Source');
  if (withPicture) comic.assets[HASH] = { hash: HASH, mime: 'image/png', width: 200, height: 200 };
  const page = createPage('story', '1');
  page.objects.push(...objects);
  comic.pages.push(page);
  return comic;
}

/** A flipbook whose one actor is the child's own picture sticker. */
function flipbookWithPictureSticker(props = {}) {
  const book = createObject('flipbook', {
    w: 400,
    h: 300,
    frames: ['f1', 'f2'].map((id) => ({ id, hold: 1, strokes: [] })),
  });
  book.actors = [{
    id: 'actor_star',
    ease: 'even',
    obj: createObject('sticker', { assetHash: HASH, w: 160, h: 160, ...props }),
    keys: [
      { frame: 'f1', x: 100, y: 600, scale: 1, rot: 0, flipX: false },
      { frame: 'f2', x: 800, y: 600, scale: 1, rot: 0, flipX: false },
    ],
  }];
  return book;
}

describe('objectPictureHashes', () => {
  it('answers for the object itself, as pictureHash always did', () => {
    expect(objectPictureHashes(createObject('sticker', { assetHash: HASH }))).toEqual([HASH]);
    expect(objectPictureHashes(createObject('image', { assetHash: HASH }))).toEqual([HASH]);
    expect(objectPictureHashes(createObject('sticker', { assetRef: 'blocky-basic/star' }))).toEqual([]);
    expect(objectPictureHashes(null)).toEqual([]);
  });

  it('names every picture a flipbook\'s actors show', () => {
    const book = flipbookWithPictureSticker();
    expect(objectPictureHashes(book)).toEqual([HASH]);
    // Every actor counts, in drawing order, and a pack sticker adds nothing.
    const other = 'b'.repeat(64);
    book.actors.push({ ...book.actors[0], id: 'actor_two', obj: createObject('sticker', { assetHash: other }) });
    book.actors.push({ ...book.actors[0], id: 'actor_three', obj: createObject('sticker', { assetRef: 'blocky-basic/star' }) });
    expect(objectPictureHashes(book)).toEqual([HASH, other]);
  });
});

describe('copying a flipbook with a picture-sticker actor', () => {
  it('brings the actor\'s picture with the clipboard', () => {
    const book = flipbookWithPictureSticker();
    const source = comicWith([book]);
    const extras = clipboardNeeds([book], source);
    expect(extras.assets.map((entry) => entry.hash)).toEqual([HASH]);
  });

  it('pastes into an empty comic through the real addObject path, and the comic stays valid', () => {
    const source = comicWith([flipbookWithPictureSticker()]);
    const clipboard = JSON.parse(JSON.stringify(source.pages[1].objects));
    const extras = clipboardNeeds(clipboard, source);

    const target = createComic('Target'); // no pictures at all
    const pageId = target.pages[0].id;
    expect(pasteable(clipboard[0], new Set(), new Set())).toBe(false);
    // The picture comes with the paste, so the same object can be pasted.
    const hashes = new Set(extras.assets.map((entry) => entry.hash));
    expect(pasteable(clipboard[0], new Set(), hashes)).toBe(true);

    const pasted = pasteObjects(clipboard, pageId);
    const stack = new CommandStack();
    stack.transaction('paste', () => {
      for (const entry of extras.assets) {
        if (pastedUses(pasted, extras.characters, entry.hash)) stack.execute(addAssetCommand(target, entry));
      }
      for (const object of pasted) stack.execute(addObject(target, pageId, object));
    });

    expect(Object.prototype.hasOwnProperty.call(target.assets, HASH)).toBe(true);
    const carried = target.pages[0].objects.find((o) => o.type === 'flipbook');
    expect(carried.actors[0].obj.assetHash).toBe(HASH);
    const checked = validateComic(target);
    expect(checked.errors).toEqual([]);
    expect(checked.ok).toBe(true);

    // One Undo takes the paste back, picture and all.
    stack.undo();
    expect(target.pages[0].objects).toHaveLength(0);
    expect(validateComic(target).ok).toBe(true);
  });

  it('can be pasted only when every picture it uses is there', () => {
    const book = flipbookWithPictureSticker();
    expect(pasteable(book, new Set(), new Set())).toBe(false);
    expect(pasteable(book, new Set(), new Set([HASH]))).toBe(true);
    // A flipbook with two picture-sticker actors needs both.
    const other = 'b'.repeat(64);
    book.actors.push({ ...book.actors[0], id: 'actor_two', obj: createObject('sticker', { assetHash: other }) });
    expect(pasteable(book, new Set(), new Set([HASH]))).toBe(false);
    expect(pasteable(book, new Set(), new Set([HASH, other]))).toBe(true);
  });
});

describe('everything that collects used pictures agrees', () => {
  it('keeps the actor\'s picture in use, so undo cannot take it away', () => {
    const book = flipbookWithPictureSticker();
    expect(assetInUse(comicWith([book]), HASH)).toBe(true);
  });

  it('collects it for the next episode', () => {
    const book = flipbookWithPictureSticker();
    const comic = comicWith([book]);
    expect(Object.keys(collectAssets(comic, [book]))).toEqual([HASH]);
  });

  it('sees it as used by the pasted objects', () => {
    const book = flipbookWithPictureSticker();
    expect(pastedUses([book], [], HASH)).toBe(true);
    expect(pastedUses([book], [], 'b'.repeat(64))).toBe(false);
  });
});
