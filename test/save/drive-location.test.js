/**
 * The "where it was saved" line of the Drive block (src/save/drive/location.js).
 * A parent should be able to find the folder in Drive, so the line names it and
 * links to it. It must never be built from a token or anything else secret: the
 * only thing in the URL is the folder id, encoded.
 */
import { describe, it, expect } from 'vitest';
import { folderPath, folderUrl, whereLine } from '../../src/save/drive/location.js';
import { FOLDER_NAME } from '../../src/save/drive/api.js';

describe('folderUrl()', () => {
  it('is the Drive folder address, with the id encoded', () => {
    expect(folderUrl('f1')).toBe('https://drive.google.com/drive/folders/f1');
    expect(folderUrl('a/b c')).toBe('https://drive.google.com/drive/folders/a%2Fb%20c');
  });

  it('is empty when there is no id, so nothing can be shown for it', () => {
    expect(folderUrl('')).toBe('');
    expect(folderUrl(undefined)).toBe('');
    expect(folderUrl(null)).toBe('');
  });
});

describe('folderPath()', () => {
  it('is "My Drive > <the folder\'s own name>"', () => {
    expect(folderPath('Comic Studio')).toBe('My Drive > Comic Studio');
  });

  it('uses the app\'s folder name when no name was recorded', () => {
    expect(folderPath('')).toBe(`My Drive > ${FOLDER_NAME}`);
    expect(folderPath()).toBe(`My Drive > ${FOLDER_NAME}`);
  });

  it('folds line breaks and runs of spaces to one space', () => {
    expect(folderPath('  My\n Comics  ')).toBe('My Drive > My Comics');
  });

  it('cuts a long name to 60 characters and says, with an ellipsis, that it was cut', () => {
    expect(folderPath('x'.repeat(60))).toBe(`My Drive > ${'x'.repeat(60)}`);
    expect(folderPath('x'.repeat(61))).toBe(`My Drive > ${'x'.repeat(59)}…`);
    expect(folderPath('x'.repeat(500))).toBe(`My Drive > ${'x'.repeat(59)}…`);
  });

  it('cuts by characters, so a face or an accent is never split in half', () => {
    expect(folderPath('😀'.repeat(70))).toBe(`My Drive > ${'😀'.repeat(59)}…`);
  });

  it('drops zero-width and bidi characters, so a name cannot reorder the line', () => {
    // A name pasted from a right-to-left document can carry a bidi override or
    // an isolate that reorders everything after it; zero-width characters would
    // show as gaps. Neither may reach the line.
    expect(folderPath('\u200BComic Studio\u200B')).toBe('My Drive > Comic Studio');
    expect(folderPath('My\u202E Comics')).toBe('My Drive > My Comics');
    expect(folderPath('Comic\u2066 Studio\u2069')).toBe('My Drive > Comic Studio');
    expect(folderPath('a\u200Fb')).toBe('My Drive > ab');
    // A name of nothing but those characters has nothing to say: the app's
    // folder name stands in, as for any empty name.
    expect(folderPath('\u200B\u202A\u2066')).toBe(`My Drive > ${FOLDER_NAME}`);
  });
});

describe('whereLine()', () => {
  const state = { folderId: 'f1', folderName: 'Comic Studio' };

  it('after a save: "Saved to: My Drive > Comic Studio", with the link', () => {
    expect(whereLine('saved', state)).toEqual({
      text: 'Saved to: My Drive > Comic Studio',
      href: 'https://drive.google.com/drive/folders/f1',
    });
  });

  it('in Open from Drive: "Comics are in: My Drive > Comic Studio"', () => {
    expect(whereLine('list', state)).toEqual({
      text: 'Comics are in: My Drive > Comic Studio',
      href: 'https://drive.google.com/drive/folders/f1',
    });
  });

  it('shows nothing until the folder id is known', () => {
    expect(whereLine('saved', { folderId: '', folderName: 'Comic Studio' })).toBe(null);
    expect(whereLine('list', {})).toBe(null);
    expect(whereLine('saved', null)).toBe(null);
    expect(whereLine('saved', undefined)).toBe(null);
  });

  it('says nothing for any other kind, so a stale line can never linger', () => {
    expect(whereLine('', state)).toBe(null);
    expect(whereLine('none', state)).toBe(null);
    expect(whereLine(undefined, state)).toBe(null);
  });

  it('uses the folder\'s real name, not a name of its own', () => {
    expect(whereLine('saved', { folderId: 'f2', folderName: 'Comics by Maya' }).text)
      .toBe('Saved to: My Drive > Comics by Maya');
  });

  it('puts nothing but the folder id in the link', () => {
    const { href } = whereLine('saved', { ...state, token: 'secret', email: 'a@b.c' });
    expect(href).toBe('https://drive.google.com/drive/folders/f1');
    expect(href).not.toMatch(/token|secret|a@b\.c/);
  });
});
