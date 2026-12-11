/**
 * Format 6: a sticker's two extra turns (turnY around the up-down line, tipX
 * forwards/back), owner-approved on 2026-12-09 ("rotate stickers on any axis",
 * stickers only).
 *
 * Both fields are optional and absent when the sticker is flat, so a version 5
 * comic opens unchanged: migrateComic only raises the version, and the check
 * lives once in checkObjectFields, which a page object and a flipbook's actor
 * both go through.
 */
import { describe, expect, it } from 'vitest';
import {
  FORMAT_VERSION, STICKER_TURNS, STICKER_TURN_LIMIT, STICKER_TURN_STEP,
  createComic, createObject, createPage, migrateComic, validateComic,
} from '../src/format/comic.js';

/** A comic whose first page holds `objects`. */
function comicWith(objects) {
  const comic = createComic('Turns');
  const page = createPage('story', '2');
  page.objects.push(...objects);
  comic.pages.push(page);
  return comic;
}

/** The errors a comic with one sticker (and the props given) reports. */
function stickerErrors(props = {}) {
  const sticker = createObject('sticker', { assetRef: 'blocky-basic/star', x: 100, y: 100, w: 200, h: 200, ...props });
  return validateComic(comicWith([sticker])).errors;
}

describe('format 6', () => {
  it('is version 7, and a new comic says so', () => {
    expect(FORMAT_VERSION).toBe(7);
    expect(createComic('x').version).toBe(7);
  });

  it('moves a sticker a quarter-turn at a time, no further than 60 degrees', () => {
    expect(STICKER_TURNS).toEqual(['turnY', 'tipX']);
    expect(STICKER_TURN_STEP).toBe(15);
    expect(STICKER_TURN_LIMIT).toBe(60);
  });

  it('writes neither field on a sticker that has never turned', () => {
    const sticker = createObject('sticker', { assetRef: 'blocky-basic/star' });
    expect('turnY' in sticker).toBe(false);
    expect('tipX' in sticker).toBe(false);
    expect(validateComic(comicWith([sticker])).ok).toBe(true);
  });
});

describe('migrating an older comic', () => {
  it('raises a version 5 comic to 7 in place, changing nothing else', () => {
    const sticker = createObject('sticker', { assetRef: 'blocky-basic/star', tint: '#e53935' });
    const comic = comicWith([sticker]);
    comic.version = 5;
    const before = JSON.parse(JSON.stringify(comic));
    const after = migrateComic(comic);
    expect(after).toBe(comic); // the same document, not a copy
    expect(after.version).toBe(7);
    expect({ ...after, version: 5 }).toEqual(before);
    expect(validateComic(after).ok).toBe(true);
  });

  it('opens a version 5 comic with turns absent, unchanged in every byte', () => {
    const sticker = createObject('sticker', { assetRef: 'blocky-basic/star' });
    const comic = comicWith([sticker]);
    comic.version = 5;
    const json = JSON.stringify(comic);
    migrateComic(comic);
    expect(JSON.stringify({ ...comic, version: 5 })).toBe(json);
  });
});

describe('a turned sticker', () => {
  it('accepts a turn either way, up to the limit', () => {
    expect(stickerErrors({ turnY: 15 })).toEqual([]);
    expect(stickerErrors({ turnY: -60 })).toEqual([]);
    expect(stickerErrors({ tipX: 60 })).toEqual([]);
    expect(stickerErrors({ turnY: -30, tipX: 45 })).toEqual([]);
  });

  it('refuses a turn past 60 degrees either way', () => {
    expect(stickerErrors({ turnY: 61 }).join(' ')).toContain('turnY');
    expect(stickerErrors({ tipX: -75 }).join(' ')).toContain('tipX');
  });

  it('refuses a turn that is not a number', () => {
    expect(stickerErrors({ turnY: '15' }).join(' ')).toContain('turnY: must be a number');
    expect(stickerErrors({ tipX: NaN }).join(' ')).toContain('tipX: must be a number');
    expect(stickerErrors({ tipX: Infinity }).join(' ')).toContain('tipX: must be a number');
  });

  it('refuses a turn on anything that is not a sticker', () => {
    const bubble = createObject('bubble', { text: 'Hi!', turnY: 15 });
    expect(validateComic(comicWith([bubble])).errors.join(' ')).toContain('only a sticker turns this way');
    const drawing = createObject('drawing', { tipX: 15 });
    expect(validateComic(comicWith([drawing])).errors.join(' ')).toContain('only a sticker turns this way');
  });

  it('keeps its turns through a save and an open', () => {
    const sticker = createObject('sticker', {
      assetRef: 'blocky-basic/star', turnY: 30, tipX: -15, flipY: true,
    });
    const comic = comicWith([sticker]);
    const reopened = JSON.parse(JSON.stringify(comic));
    migrateComic(reopened);
    expect(validateComic(reopened).ok).toBe(true);
    const kept = reopened.pages[1].objects[0];
    expect(kept.turnY).toBe(30);
    expect(kept.tipX).toBe(-15);
    expect(kept.flipY).toBe(true);
  });

  it('is checked on an actor too, so a flipbook cannot hold a folded sticker', () => {
    const book = createObject('flipbook', { x: 0, y: 0, w: 400, h: 300 });
    book.frames = [{ id: 'f1', hold: 1, strokes: [] }];
    book.actors = [{
      id: 'actor_star',
      ease: 'even',
      obj: createObject('sticker', { assetRef: 'blocky-basic/star', x: 0, y: 0, w: 100, h: 100, turnY: 80 }),
      keys: [{ frame: 'f1', x: 500, y: 600, scale: 1, rot: 0, flipX: false }],
    }];
    expect(validateComic(comicWith([book])).errors.join(' ')).toContain('turnY');
  });
});
