/**
 * Unit tests for the AI package's pure modules (plan E1 part 2, M5).
 *
 * Node environment: no DOM, no Fabric canvas. The settings store and the
 * PIN lockout are plain functions so they can be checked here. The Worker
 * picture service they were written for is gone (plan ai-5); these tests
 * stay until the Drive work moves the PIN code into src/ui/.
 */
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_SETTINGS,
  STORAGE_KEY,
  aiReady,
  hashPin,
  normalizeSettings,
  pinMatches,
  readSettings,
  validPin,
  validWorkerUrl,
  workerImageUrl,
  writeSettings,
} from '../../src/packages/ai/settings.js';
import {
  FIRST_LOCK_MS,
  FREE_TRIES,
  createLockout,
  lockMessage,
  lockMillis,
} from '../../src/packages/ai/lockout.js';

/** A stand-in for localStorage. */
function fakeStorage() {
  const map = new Map();
  return {
    getItem: (key) => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => map.set(key, String(value)),
    removeItem: (key) => map.delete(key),
    get size() {
      return map.size;
    },
    map,
  };
}

/** A storage that throws on every call, like a browser in private mode. */
const brokenStorage = {
  getItem() {
    throw new Error('blocked');
  },
  setItem() {
    throw new Error('blocked');
  },
};

describe('validPin', () => {
  it('accepts 4 to 6 digits', () => {
    expect(validPin('1234')).toBe(true);
    expect(validPin('123456')).toBe(true);
    expect(validPin(' 4821 ')).toBe(true);
  });

  it('refuses too short, too long and non-digits', () => {
    expect(validPin('123')).toBe(false);
    expect(validPin('1234567')).toBe(false);
    expect(validPin('12a4')).toBe(false);
    expect(validPin('')).toBe(false);
    expect(validPin(null)).toBe(false);
    expect(validPin(1234)).toBe(false);
  });
});

describe('validWorkerUrl', () => {
  it('accepts https and localhost http', () => {
    expect(validWorkerUrl('https://comic-ai.example.workers.dev')).toBe(true);
    expect(validWorkerUrl(' https://ai.example.com/image ')).toBe(true);
    expect(validWorkerUrl('http://localhost:8787')).toBe(true);
    expect(validWorkerUrl('http://127.0.0.1:8787')).toBe(true);
  });

  it('refuses plain http anywhere else and every other scheme', () => {
    expect(validWorkerUrl('http://example.com')).toBe(false);
    expect(validWorkerUrl('javascript:alert(1)')).toBe(false);
    expect(validWorkerUrl('ftp://example.com')).toBe(false);
    expect(validWorkerUrl('')).toBe(false);
    expect(validWorkerUrl('not a url')).toBe(false);
    expect(validWorkerUrl(null)).toBe(false);
  });
});

describe('workerImageUrl', () => {
  it('appends /image once', () => {
    expect(workerImageUrl('https://a.example.com')).toBe('https://a.example.com/image');
    expect(workerImageUrl('https://a.example.com/')).toBe('https://a.example.com/image');
    expect(workerImageUrl('https://a.example.com///')).toBe('https://a.example.com/image');
  });
});

describe('settings', () => {
  it('starts with AI off', () => {
    expect(DEFAULT_SETTINGS).toEqual({ enabled: false, workerUrl: '', pinHash: '', appToken: '' });
    expect(readSettings(fakeStorage())).toEqual(DEFAULT_SETTINGS);
  });

  it('round-trips what was saved, under one key', () => {
    const storage = fakeStorage();
    const saved = writeSettings(
      { enabled: true, workerUrl: 'https://ai.example.com', pinHash: 'a'.repeat(64), appToken: 'k3y-abc' },
      storage,
    );
    expect(saved).toEqual({
      enabled: true,
      workerUrl: 'https://ai.example.com',
      pinHash: 'a'.repeat(64),
      appToken: 'k3y-abc',
    });
    expect(readSettings(storage)).toEqual(saved);
    expect([...storage.map.keys()]).toEqual([STORAGE_KEY]);
  });

  it('drops a broken address and a broken hash instead of trusting them', () => {
    const storage = fakeStorage();
    storage.setItem(
      STORAGE_KEY,
      JSON.stringify({ enabled: true, workerUrl: 'http://example.com', pinHash: 'nope' }),
    );
    // The switch stays as the parent left it, but without a usable address
    // the panel keeps saying "off" (see aiReady).
    expect(readSettings(storage)).toEqual({ enabled: true, workerUrl: '', pinHash: '', appToken: '' });
    expect(aiReady(readSettings(storage))).toBe(false);
  });

  it('treats a hand-edited value as off rather than crashing', () => {
    const storage = fakeStorage();
    storage.setItem(STORAGE_KEY, '{not json');
    expect(readSettings(storage)).toEqual(DEFAULT_SETTINGS);
    expect(normalizeSettings(null)).toEqual(DEFAULT_SETTINGS);
    expect(normalizeSettings('off')).toEqual(DEFAULT_SETTINGS);
  });

  it('ignores storage that throws', () => {
    expect(readSettings(brokenStorage)).toEqual(DEFAULT_SETTINGS);
    expect(() => writeSettings({ enabled: true }, brokenStorage)).not.toThrow();
    expect(writeSettings({ enabled: true }, brokenStorage).enabled).toBe(true);
  });

  it('knows when the AI is usable, and never without a real PIN hash', () => {
    const hash = 'a'.repeat(64);
    expect(aiReady({ enabled: true, workerUrl: 'https://ai.example.com', pinHash: hash })).toBe(true);
    expect(aiReady({ enabled: false, workerUrl: 'https://ai.example.com', pinHash: hash })).toBe(false);
    expect(aiReady({ enabled: true, workerUrl: '', pinHash: hash })).toBe(false);
    expect(aiReady({ enabled: true, workerUrl: 'http://evil.example.com', pinHash: hash })).toBe(false);
    // No PIN hash means the grown-up check could be skipped, so it is not ready.
    expect(aiReady({ enabled: true, workerUrl: 'https://ai.example.com', pinHash: '' })).toBe(false);
    expect(aiReady({ enabled: true, workerUrl: 'https://ai.example.com' })).toBe(false);
    expect(aiReady({ enabled: true, workerUrl: 'https://ai.example.com', pinHash: 'nope' })).toBe(false);
  });

  it('keeps a plain shared key and drops anything odd', () => {
    expect(normalizeSettings({ appToken: '  k3y-abc  ' }).appToken).toBe('k3y-abc');
    expect(normalizeSettings({ appToken: 'two words' }).appToken).toBe('');
    expect(normalizeSettings({ appToken: 'x'.repeat(201) }).appToken).toBe('');
    expect(normalizeSettings({ appToken: 42 }).appToken).toBe('');
  });
});

describe('hashPin', () => {
  it('hashes the digits with SHA-256 and matches them again', async () => {
    const hash = await hashPin('4821');
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(hash).toBe(await hashPin('4821'));
    expect(hash).toBe(await hashPin(' 4821 '));
    expect(await pinMatches('4821', hash)).toBe(true);
    expect(await pinMatches('1234', hash)).toBe(false);
    expect(await pinMatches('4821', 'nope')).toBe(false);
  });

  it('refuses a PIN that is not 4 to 6 digits', async () => {
    await expect(hashPin('12')).rejects.toThrow();
  });
});

describe('wrong-PIN lockout', () => {
  it('starts at 30 seconds and doubles each further miss', () => {
    expect(lockMillis(0)).toBe(0);
    expect(lockMillis(FREE_TRIES)).toBe(FIRST_LOCK_MS);
    expect(lockMillis(FREE_TRIES + 1)).toBe(FIRST_LOCK_MS * 2);
    expect(lockMillis(FREE_TRIES + 2)).toBe(FIRST_LOCK_MS * 4);
    expect(lockMillis(-1)).toBe(0);
    expect(lockMillis('many')).toBe(0);
  });

  it('blocks, counts down and resets', () => {
    let clock = 1000;
    const lock = createLockout(() => clock);
    expect(lock.blocked()).toBe(false);
    expect(lock.fail()).toBe(0);
    expect(lock.fail()).toBe(0);
    expect(lock.fail()).toBe(FIRST_LOCK_MS); // third miss locks it
    expect(lock.blocked()).toBe(true);
    expect(lock.remaining()).toBe(FIRST_LOCK_MS);
    expect(lock.attempts()).toBe(3);
    clock += FIRST_LOCK_MS;
    expect(lock.blocked()).toBe(false);
    expect(lock.remaining()).toBe(0);
    // One more miss doubles the wait.
    expect(lock.fail()).toBe(FIRST_LOCK_MS * 2);
    lock.reset();
    expect(lock.blocked()).toBe(false);
    expect(lock.attempts()).toBe(0);
  });

  it('says how long to wait', () => {
    expect(lockMessage(30000)).toContain('30');
    expect(lockMessage(1)).toContain('1');
  });
});
