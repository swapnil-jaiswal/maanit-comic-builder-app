/**
 * A sticker that holds the child's own picture (format v6, no new version).
 *
 * "🌟 My sticker" — a picture made with ChatGPT and cleaned by the app — is a
 * real sticker: it carries `assetHash` (a picture in the comic's assets) in
 * place of `assetRef` (a pack item), exactly one of the two. Everything that
 * counts used pictures counts it like an image object.
 */
import { describe, expect, it } from 'vitest';
import {
  FORMAT_VERSION, createComic, createObject, createPage, checkObjectBody,
  checkObjectFields, validateComic,
} from '../../src/format/comic.js';
import { assetInUse } from '../../src/core/assetEdits.js';
import { collectAssets } from '../../src/packages/export/episode.js';
import { clipboardNeeds, pastedUses, pasteable } from '../../src/packages/objects/ops.js';
import { validateFlipbook } from '../../src/format/flipbook.js';

const HASH = 'a'.repeat(64); // a sha-256 shaped name

/** A comic with one asset entry and `objects` on its second page. */
function comicWith(objects) {
  const comic = createComic('My sticker');
  comic.assets[HASH] = { hash: HASH, mime: 'image/png', width: 200, height: 200, bytes: 100 };
  const page = createPage('story', '1');
  page.objects.push(...objects);
  comic.pages.push(page);
  return comic;
}

/** A picture sticker as the app makes one. */
function pictureSticker(props = {}) {
  return createObject('sticker', { assetHash: HASH, x: 10, y: 10, w: 200, h: 200, ...props });
}

/** The errors one sticker reports inside a comic that has the picture. */
function errors(props) {
  return validateComic(comicWith([pictureSticker(props)])).errors;
}

describe('a sticker with a picture', () => {
  it('is still format 6 — no new version, because a pack sticker is unchanged', () => {
    expect(FORMAT_VERSION).toBe(7);
    expect(validateComic(comicWith([pictureSticker()])).ok).toBe(true);
  });

  it('has a pack item or a picture, never both', () => {
    expect(errors({ assetRef: 'blocky-basic/star' }).some((e) => e.includes('.assetHash: '))).toBe(true);
  });

  it('needs one of the two, so a sticker with neither is refused', () => {
    const sticker = createObject('sticker', { assetRef: '' });
    const found = validateComic(comicWith([sticker])).errors;
    expect(found.some((e) => e.includes('.assetRef: '))).toBe(true);
  });

  it('names a picture the comic has', () => {
    const found = errors({ assetHash: 'b'.repeat(64) });
    expect(found.some((e) => e.includes('.assetHash: '))).toBe(true);
  });

  it('refuses a picture name that is not a hash at all', () => {
    expect(errors({ assetHash: 'not-a-hash' }).some((e) => e.includes('.assetHash: '))).toBe(true);
  });

  it('saves and reads back unchanged, and needs no turn to be written', () => {
    const sticker = pictureSticker();
    expect('turnY' in sticker).toBe(false);
    expect(Object.keys(sticker).includes('assetRef')).toBe(true);
    expect(sticker.assetRef).toBe('');
    const read = JSON.parse(JSON.stringify(sticker));
    expect(read).toEqual(sticker);
  });
});

describe('the comic counts a picture sticker as using its picture', () => {
  it('keeps the picture while the sticker is on a page', () => {
    const comic = comicWith([pictureSticker()]);
    expect(assetInUse(comic, HASH)).toBe(true);
  });

  it('keeps the picture while a flipbook actor shows it', () => {
    const book = createObject('flipbook', {});
    book.actors = [{ id: 'actor_1', obj: pictureSticker({ assetRef: '' }), keys: [] }];
    const comic = comicWith([book]);
    expect(assetInUse(comic, HASH)).toBe(true);
  });

  it('carries the picture into the next episode’s asset table', () => {
    const comic = comicWith([pictureSticker()]);
    expect(Object.keys(collectAssets(comic, comic.pages[1].objects))).toEqual([HASH]);
  });

  it('brings the picture along when the sticker is pasted into another comic', () => {
    const source = comicWith([pictureSticker()]);
    const sticker = source.pages[1].objects[0];
    const needs = clipboardNeeds([sticker], source);
    expect(needs.assets.map((a) => a.hash)).toEqual([HASH]);
    expect(pastedUses([sticker], [], HASH)).toBe(true);
    const other = createComic('Other');
    other.assets[HASH] = { ...source.assets[HASH] };
    expect(pasteable(sticker, new Set(), new Set(Object.keys(other.assets)))).toBe(true);
    expect(pasteable(sticker, new Set(), new Set())).toBe(false);
  });
});

describe('a flipbook actor made from a picture sticker', () => {
  it('is accepted, keeps the picture name, and is checked like any sticker', () => {
    const key = { frame: 'f1', x: 0, y: 0, scale: 1, rot: 0, flipX: false };
    const book = {
      fps: 12,
      loop: true,
      frames: [{ id: 'f1', hold: 1, strokes: [] }],
      actors: [{ id: 'actor_1', ease: 'even', obj: pictureSticker(), keys: [{ ...key }] }],
    };
    const errs = [];
    const ctx = { characterIds: new Set(), panelIds: new Set(), assets: { [HASH]: {} } };
    validateFlipbook(book, 'b', (path, msg) => errs.push(`${path}: ${msg}`), (obj, path, err) => {
      checkObjectFields(obj, path, err, ctx);
      checkObjectBody(obj, path, err, ctx);
    });
    expect(errs).toEqual([]);
    const saved = JSON.parse(JSON.stringify(book));
    expect(saved.actors[0].obj.assetHash).toBe(HASH);
    expect(saved.actors[0].obj.turnY).toBeUndefined();
  });

  it('is refused when its picture is not in the comic', () => {
    const key = { frame: 'f1', x: 0, y: 0, scale: 1, rot: 0, flipX: false };
    const book = {
      fps: 12,
      loop: true,
      frames: [{ id: 'f1', hold: 1, strokes: [] }],
      actors: [{ id: 'actor_1', ease: 'even', obj: pictureSticker(), keys: [{ ...key }] }],
    };
    const errs = [];
    const ctx = { characterIds: new Set(), panelIds: new Set(), assets: {} };
    validateFlipbook(book, 'b', (path, msg) => errs.push(`${path}: ${msg}`), (obj, path, err) => {
      checkObjectFields(obj, path, err, ctx);
      checkObjectBody(obj, path, err, ctx);
    });
    expect(errs.some((e) => e.includes('.assetHash: '))).toBe(true);
  });
});
