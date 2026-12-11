/**
 * Two small turn rules from the PR 46 review (fix1b, findings 3 and 4).
 *
 * 3. ↕️ belongs to stickers and characters, and to nothing else. F1 extended
 *    the button to characters ("↕️ Flip upside-down"), so `flipVPatch` answers
 *    null for every other type - which is exactly what the object bar asks
 *    before it shows the button (`flipUpButton.hidden = !chosen.some((o) =>
 *    flipVPatch(o))`, src/packages/objects/index.js), so the bar hides it.
 * 4. The format used to accept `turnY: 0` and keep it, while the app took the
 *    field off at 0. migrateComic now drops the 0, so a file that kept it saves
 *    exactly the bytes a fresh sticker saves.
 */
import { describe, expect, it } from 'vitest';
import {
  FORMAT_VERSION, createComic, createObject, migrateComic, validateComic,
} from '../../src/format/comic.js';
import { flipVPatch, turnPatch } from '../../src/packages/objects/ops.js';

/** Every object type the object bar can be shown for. */
const TYPES = ['bubble', 'caption', 'sfx', 'image', 'character', 'sticker', 'drawing', 'flipbook'];

describe('↕️ is offered for stickers and characters only', () => {
  it('gives a patch for a sticker or a character, and null for everything else', () => {
    for (const type of TYPES) {
      const object = createObject(type, type === 'image' ? { assetHash: 'a'.repeat(64) } : {});
      const patch = flipVPatch(object);
      if (type === 'sticker' || type === 'character') expect(patch).toEqual({ flipY: true });
      else expect(patch).toBeNull();
    }
  });

  it('still flips a sticker that is already upside-down back', () => {
    const sticker = createObject('sticker', { assetRef: 'blocky-basic/star', flipY: true });
    expect(flipVPatch(sticker)).toEqual({ flipY: false });
  });

  it('is the rule the object bar hides the button by', () => {
    // F1 keeps ↕️ off pictures, drawings and flipbooks; a character now has it.
    const chosen = ['image', 'drawing', 'flipbook']
      .map((type) => createObject(type, type === 'image' ? { assetHash: 'a'.repeat(64) } : {}));
    expect(chosen.some((object) => flipVPatch(object))).toBe(false);
    chosen.push(createObject('character', { characterId: 'c1' }));
    expect(chosen.some((object) => flipVPatch(object))).toBe(true);
    chosen.push(createObject('sticker', { assetRef: 'blocky-basic/star' }));
    expect(chosen.some((object) => flipVPatch(object))).toBe(true);
  });
});

describe('a turn of 0 is flat, and the saved file says so once', () => {
  it('is what the app already does: Turn takes the field off again at flat', () => {
    const sticker = createObject('sticker', { assetRef: 'blocky-basic/star', turnY: 15 });
    const back = turnPatch({ ...sticker, turnY: 15 }, 'turnY', -1);
    expect(back).toEqual({ turnY: undefined });
  });

  it('is accepted by the format, then taken off by migrateComic', () => {
    const comic = createComic('Turns');
    comic.pages[0].objects.push(createObject('sticker', { assetRef: 'blocky-basic/star', turnY: 0, tipX: 0 }));
    expect(validateComic(comic).ok).toBe(true); // a 0 in a file is not an error
    migrateComic(comic);
    const sticker = comic.pages[0].objects[0];
    expect('turnY' in sticker).toBe(false);
    expect('tipX' in sticker).toBe(false);
    expect(validateComic(comic).ok).toBe(true);
  });

  it('leaves a real turn alone, and keeps the version', () => {
    const comic = createComic('Turns');
    comic.pages[0].objects.push(createObject('sticker', { assetRef: 'blocky-basic/star', turnY: 30, tipX: 0 }));
    migrateComic(comic);
    const sticker = comic.pages[0].objects[0];
    expect(sticker.turnY).toBe(30);
    expect('tipX' in sticker).toBe(false);
    expect(comic.version).toBe(FORMAT_VERSION);
  });

  it('takes the 0 off a flipbook actor\'s own sticker too', () => {
    const comic = createComic('Turns');
    const book = createObject('flipbook', { w: 400, h: 300, frames: [{ id: 'f1', hold: 1, strokes: [] }] });
    book.actors = [{
      id: 'actor_star',
      ease: 'even',
      obj: createObject('sticker', { assetRef: 'blocky-basic/star', turnY: 0 }),
      keys: [{ frame: 'f1', x: 100, y: 600, scale: 1, rot: 0, flipX: false }],
    }];
    comic.pages[0].objects.push(book);
    migrateComic(comic);
    expect('turnY' in comic.pages[0].objects[0].actors[0].obj).toBe(false);
  });

  it('saves a migrated file with the very bytes a fresh sticker has', () => {
    const fresh = createComic('Turns');
    fresh.pages[0].objects.push(createObject('sticker', { assetRef: 'blocky-basic/star' }));
    const kept = JSON.parse(JSON.stringify(fresh));
    kept.pages[0].objects[0].turnY = 0;
    migrateComic(kept);
    expect(kept.pages[0].objects[0]).toEqual(fresh.pages[0].objects[0]);
  });
});
