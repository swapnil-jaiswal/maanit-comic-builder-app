import { describe, it, expect } from 'vitest';
import {
  HISTORY_KEY, MAX_PER_COMIC, MAX_COMICS, MAX_TEXT, readHistory, addToHistory, removeFromHistory, clearHistory,
} from '../../src/packages/aipicture/history.js';

function fakeStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    map,
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => { map.set(k, String(v)); },
    removeItem: (k) => { map.delete(k); },
  };
}

describe('the request history', () => {
  it('has the agreed key and limits', () => {
    expect(HISTORY_KEY).toBe('comic-studio:ai-requests');
    expect(MAX_PER_COMIC).toBe(20);
    expect(MAX_COMICS).toBe(30);
    expect(MAX_TEXT).toBe(2000);
  });

  it('starts empty and keeps an entry', () => {
    const s = fakeStorage();
    expect(readHistory(s, 'c1')).toEqual([]);
    const list = addToHistory(s, 'c1', { mode: 'scene', what: 'a castle', text: 'T1' }, 1000);
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ at: 1000, mode: 'scene', what: 'a castle', text: 'T1' });
    expect(typeof list[0].id).toBe('string');
    expect(list[0].id.length).toBeGreaterThan(0);
    const stored = JSON.parse(s.map.get(HISTORY_KEY));
    expect(stored.v).toBe(1);
    expect(stored.comics.c1[0].text).toBe('T1');
    expect(readHistory(s, 'c1')).toEqual(list);
  });

  it('keeps the newest 20, newest first, with unique ids', () => {
    const s = fakeStorage();
    for (let i = 0; i < 25; i += 1) addToHistory(s, 'c1', { mode: 'panel', what: '', text: `T${i}` }, 1000 + i);
    const list = readHistory(s, 'c1');
    expect(list.map((e) => e.text)).toEqual(Array.from({ length: 20 }, (_, i) => `T${24 - i}`));
    expect(new Set(list.map((e) => e.id)).size).toBe(20);
  });

  it('moves the same words to the top instead of copying them', () => {
    const s = fakeStorage();
    addToHistory(s, 'c1', { mode: 'scene', what: 'a', text: 'A' }, 1);
    addToHistory(s, 'c1', { mode: 'scene', what: 'b', text: 'B' }, 2);
    const list = addToHistory(s, 'c1', { mode: 'scene', what: 'a', text: 'A' }, 3);
    expect(list.map((e) => [e.text, e.at])).toEqual([['A', 3], ['B', 2]]);
  });

  it('keeps each comic to itself', () => {
    const s = fakeStorage();
    addToHistory(s, 'c1', { mode: 'scene', what: '', text: 'one' }, 1);
    addToHistory(s, 'c2', { mode: 'panel', what: '', text: 'two' }, 2);
    expect(readHistory(s, 'c1').map((e) => e.text)).toEqual(['one']);
    expect(readHistory(s, 'c2').map((e) => e.text)).toEqual(['two']);
  });

  it('forgets the comic used longest ago after 30 comics', () => {
    const s = fakeStorage();
    for (let i = 0; i < 30; i += 1) addToHistory(s, `c${i}`, { mode: 'scene', what: '', text: 'x' }, 100 + i);
    addToHistory(s, 'c0', { mode: 'scene', what: '', text: 'y' }, 500); // c0 is fresh again; c1 is now the oldest
    addToHistory(s, 'new', { mode: 'scene', what: '', text: 'z' }, 600);
    const comics = Object.keys(JSON.parse(s.map.get(HISTORY_KEY)).comics);
    expect(comics).toHaveLength(30);
    expect(comics).toContain('c0');
    expect(comics).toContain('new');
    expect(comics).not.toContain('c1');
  });

  it('caps long words', () => {
    const s = fakeStorage();
    const [entry] = addToHistory(s, 'c1', { mode: 'scene', what: 'w'.repeat(300), text: 't'.repeat(3000) }, 1);
    expect(entry.text).toHaveLength(2000);
    expect(entry.what).toHaveLength(200);
  });

  it('keeps the character choices, and old entries still read with defaults (review fix 9)', () => {
    const s = fakeStorage();
    const character = { who: 'Robo', clothes: 'a red scarf', colours: 'silver and blue', pose: 'waving', style: 'cute' };
    const [entry] = addToHistory(s, 'c1', { mode: 'character', what: 'Robo', text: 'P', character }, 1);
    expect(entry.character).toEqual(character);
    expect(readHistory(s, 'c1')[0].character).toEqual(character);
    // A saved copy is not shared with the caller.
    entry.character.who = 'changed';
    expect(readHistory(s, 'c1')[0].character.who).toBe('Robo');

    // An entry written before the fix has no choices: it reads back as it was.
    const old = fakeStorage({ [HISTORY_KEY]: JSON.stringify({ v: 1, comics: { c1: [
      { id: 'x', at: 1, mode: 'character', what: 'Old Zed', text: 'Old words' },
    ] } }) });
    const [back] = readHistory(old, 'c1');
    expect(back.character).toBeUndefined();
    expect(back.what).toBe('Old Zed');
  });

  it('ignores bad input and broken storage', () => {
    const s = fakeStorage({ [HISTORY_KEY]: '{not json' });
    expect(readHistory(s, 'c1')).toEqual([]);
    expect(addToHistory(s, 'c1', { mode: 'scene', what: '', text: 'ok' }, 1).map((e) => e.text)).toEqual(['ok']);
    expect(addToHistory(s, '', { mode: 'scene', what: '', text: 'no' }, 2)).toEqual([]);
    expect(addToHistory(s, 'c1', { mode: 'video', what: '', text: 'no' }, 3).map((e) => e.text)).toEqual(['ok']);
    // L3: a character or object request is kept too (fresh storage: a list of 1).
    expect(addToHistory(fakeStorage(), 'c1', { mode: 'object', what: '', text: 'O' }, 1)).toHaveLength(1);
    expect(addToHistory(s, 'c1', { mode: 'scene', what: '', text: '' }, 4).map((e) => e.text)).toEqual(['ok']);

    const mixed = fakeStorage({ [HISTORY_KEY]: JSON.stringify({ v: 1, comics: { c1: [
      { id: 'a', at: 1, mode: 'scene', what: '', text: 'good' },
      { id: 'b', at: 2, mode: 'bad', what: '', text: 'bad mode' },
      { id: 'c', at: 3, mode: 'panel', what: '' },
      'nonsense',
    ] } }) });
    expect(readHistory(mixed, 'c1').map((e) => e.text)).toEqual(['good']);

    const throwing = { getItem() { throw new Error('denied'); }, setItem() { throw new Error('full'); }, removeItem() { throw new Error('denied'); } };
    expect(readHistory(throwing, 'c1')).toEqual([]);
    expect(addToHistory(throwing, 'c1', { mode: 'scene', what: '', text: 'still fine' }, 1).map((e) => e.text)).toEqual(['still fine']);
    expect(clearHistory(throwing, 'c1')).toEqual([]);
  });

  it('removes one entry and clears a comic', () => {
    const s = fakeStorage();
    addToHistory(s, 'c1', { mode: 'scene', what: '', text: 'A' }, 1);
    const [b] = addToHistory(s, 'c1', { mode: 'scene', what: '', text: 'B' }, 2);
    expect(removeFromHistory(s, 'c1', b.id).map((e) => e.text)).toEqual(['A']);
    expect(clearHistory(s, 'c1')).toEqual([]);
    expect(readHistory(s, 'c1')).toEqual([]);
    expect(s.map.has(HISTORY_KEY)).toBe(false);
  });
});
