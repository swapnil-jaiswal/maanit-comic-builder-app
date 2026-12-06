import { describe, it, expect } from 'vitest';
import { AI_KEY, keepOnlyPinHash } from '../../src/save/aiKey.js';

function fakeStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    map,
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => { map.set(k, String(v)); },
    removeItem: (k) => { map.delete(k); },
  };
}

const HASH = 'a'.repeat(64);

describe('the removed AI key (review fix 11)', () => {
  it('keeps only the Drive PIN hash', () => {
    const s = fakeStorage({ [AI_KEY]: JSON.stringify({ enabled: true, workerUrl: 'https://old.example', pinHash: HASH, appToken: 'secret' }) });
    keepOnlyPinHash(s);
    expect(JSON.parse(s.map.get(AI_KEY))).toEqual({ pinHash: HASH });
    expect(s.map.get(AI_KEY)).not.toMatch(/workerUrl|appToken|enabled/);
  });

  it('removes the key when there is no PIN hash', () => {
    const empty = fakeStorage({ [AI_KEY]: JSON.stringify({ enabled: false, workerUrl: '', appToken: '' }) });
    keepOnlyPinHash(empty);
    expect(empty.map.has(AI_KEY)).toBe(false);

    const broken = fakeStorage({ [AI_KEY]: '{not json' });
    keepOnlyPinHash(broken);
    expect(broken.map.has(AI_KEY)).toBe(false);
  });

  it('does nothing without storage or when storage throws', () => {
    expect(() => keepOnlyPinHash(null)).not.toThrow();
    const throwing = {
      getItem() { throw new Error('denied'); },
      setItem() { throw new Error('full'); },
      removeItem() { throw new Error('denied'); },
    };
    expect(() => keepOnlyPinHash(throwing)).not.toThrow();
  });
});
