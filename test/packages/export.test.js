/**
 * Unit tests for the export package's pure helpers: file names and the
 * "next episode" title rules. Drawing needs a browser canvas, so it is
 * checked by hand in the app, not here (docs/FORMAT.md, plan A5).
 */
import { describe, it, expect } from 'vitest';
import { safeName, pageNumber, pngFileName, zipFileName, zipEntryName } from '../../src/packages/export/names.js';
import {
  nextEpisodeNumber,
  nextEpisodeTitle,
  nextEpisodeComic,
  copyCharacters,
  collectAssets,
} from '../../src/packages/export/episode.js';
import { createComic, createPage, createObject, validateComic } from '../../src/format/comic.js';

describe('export file names', () => {
  it('makes safe lowercase names from a title', () => {
    expect(safeName('My comic')).toBe('my-comic');
    expect(safeName('JJ & Mikey!')).toBe('jj-mikey');
    expect(safeName('  Spaces   and   gaps  ')).toBe('spaces-and-gaps');
    expect(safeName('!!!')).toBe('comic');
    expect(safeName('')).toBe('comic');
    expect(safeName(undefined)).toBe('comic');
  });

  it('keeps names short and never ends with a dash', () => {
    const name = safeName('A very long comic title that goes on and on and on forever');
    expect(name.length).toBeLessThanOrEqual(40);
    expect(name.startsWith('-')).toBe(false);
    expect(name.endsWith('-')).toBe(false);
  });

  it('numbers pages with two digits', () => {
    expect(pageNumber(0)).toBe('01');
    expect(pageNumber(9)).toBe('10');
    expect(pageNumber(99)).toBe('100');
    expect(pageNumber(-1)).toBe('01');
    expect(pageNumber('nonsense')).toBe('01');
  });

  it('names one page, the zip and the pages inside it', () => {
    const comic = { title: 'My comic' };
    expect(pngFileName(comic, 0)).toBe('my-comic-page-01.png');
    expect(pngFileName(comic, 14)).toBe('my-comic-page-15.png');
    expect(zipFileName(comic)).toBe('my-comic-pages.zip');
    expect(zipEntryName(0)).toBe('page-01.png');
    expect(zipEntryName(11)).toBe('page-12.png');
    expect(zipFileName({ title: 'JJ & Mikey!' })).toBe('jj-mikey-pages.zip');
  });
});

describe('next episode', () => {
  it('adds 2 to a title with no number', () => {
    expect(nextEpisodeTitle('My comic')).toBe('My comic 2');
    expect(nextEpisodeNumber('My comic')).toBe(2);
  });

  it('counts up a trailing number', () => {
    expect(nextEpisodeTitle('Episode 2')).toBe('Episode 3');
    expect(nextEpisodeNumber('Episode 2')).toBe(3);
    expect(nextEpisodeTitle('My comic 9')).toBe('My comic 10');
    expect(nextEpisodeNumber('My comic 9')).toBe(10);
  });

  it('copes with an empty title and with a title that is only a number', () => {
    expect(nextEpisodeTitle('')).toBe('My comic 2');
    expect(nextEpisodeTitle('2')).toBe('2 2');
  });
});

describe('nextEpisodeComic', () => {
  it('keeps the characters, drops the pages and names the cover', () => {
    const comic = createComic('Episode 2');
    comic.credits = ['Sam'];
    comic.characters = [
      { id: 'char_1', name: 'Mikey', style: 'blocky', parts: { head: 'blocky-basic/head-01' }, colors: { name: '#ffffff' } },
    ];
    comic.pages.push(createPage('story', '2'));

    const next = nextEpisodeComic(comic);

    expect(next.title).toBe('Episode 3');
    expect(next.pages).toHaveLength(1);
    expect(next.pages[0].kind).toBe('cover');
    expect(next.pages[0].titleBar).toEqual({ text: 'Episode 3', color: '#ffdd00' });
    expect(next.characters).toEqual(comic.characters);
    expect(next.credits).toEqual(['Sam']);
    expect(validateComic(next).ok).toBe(true);
    // A new episode is a new document, and the old comic is untouched.
    expect(next.id).not.toBe(comic.id);
    expect(comic.pages).toHaveLength(2);
    expect(comic.title).toBe('Episode 2');
  });

  it('does not share character objects with the old comic', () => {
    const comic = createComic();
    comic.characters = [{ id: 'char_1', name: 'Ann', style: 'cartoon', parts: {}, colors: {} }];
    const next = nextEpisodeComic(comic);
    next.characters[0].name = 'Bob';
    expect(comic.characters[0].name).toBe('Ann');
  });
});

describe('copying artwork', () => {
  it('copies characters deeply', () => {
    const characters = [{ id: 'c1', name: 'Ann', style: 'blocky', parts: { head: 'p/h' }, colors: {} }];
    const copy = copyCharacters(characters);
    expect(copy).toEqual(characters);
    expect(copy[0]).not.toBe(characters[0]);
    expect(copy[0].parts).not.toBe(characters[0].parts);
    expect(copyCharacters()).toEqual([]);
  });

  it('collects the asset entries that image objects use', () => {
    const hash = 'a'.repeat(64);
    const other = 'b'.repeat(64);
    const comic = createComic();
    comic.assets = { [hash]: { hash, mime: 'image/png', width: 10, height: 10 } };
    const objects = [
      createObject('image', { assetHash: hash }),
      createObject('image', { assetHash: other }), // missing from assets
      createObject('caption'),
    ];
    const out = collectAssets(comic, objects);
    expect(Object.keys(out)).toEqual([hash]);
    expect(out[hash]).toEqual(comic.assets[hash]);
    expect(out[hash]).not.toBe(comic.assets[hash]);
  });
});
