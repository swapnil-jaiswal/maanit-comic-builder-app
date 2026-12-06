/**
 * Unit tests for the AI package's pure modules (plan E1 part 2, M5).
 *
 * Node environment: no DOM, no Fabric canvas. The settings store and the
 * prompt builder are plain functions so they can be checked here; the dialogs
 * are exercised by hand and by the app's own smoke tests.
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
  MAX_EXTRA,
  MOOD,
  PLACE,
  STYLE_SUFFIX,
  WHO,
  buildPrompt,
  characterNamesOf,
  checkExtra,
  requestBody,
} from '../../src/packages/ai/prompt.js';
import { BLOCK_EXCEPTIONS, BLOCK_WORDS, findBlockedReason, squeeze } from '../../src/packages/ai/blocklist.js';
import { MAX_IMAGE_CHARS, isImageReply, payloadOf } from '../../src/packages/ai/reply.js';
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

describe('the pickers', () => {
  it('offer eight whos, eight places and six moods, with no school', () => {
    expect(WHO).toHaveLength(8);
    expect(PLACE).toHaveLength(8);
    expect(MOOD).toHaveLength(6);
    for (const place of PLACE) expect(place.toLowerCase()).not.toContain('school');
    expect(WHO).toContain('nobody (just the place)');
  });
});

describe('buildPrompt', () => {
  it('names the who, the place and the mood', () => {
    const prompt = buildPrompt({ who: 'a robot', place: 'a castle', mood: 'snowy' });
    expect(prompt).toContain('a robot in a castle');
    expect(prompt).toContain('snow on the ground');
    // FLUX has no negative prompt, so nothing says "no text"/"no words".
    expect(prompt).not.toContain('no words');
    expect(prompt).not.toContain('no text');
    expect(prompt.endsWith('.')).toBe(true);
  });

  it('asks for just the place when nobody is chosen', () => {
    const prompt = buildPrompt({ who: 'nobody (just the place)', place: 'a beach', mood: 'sunny' });
    expect(prompt).toContain('just a beach, with nobody in it');
    expect(prompt).not.toContain('nobody (just the place)');
  });

  it('adds the extra words at the end', () => {
    const prompt = buildPrompt({ who: 'a cat', place: 'space', mood: 'magical', extra: '  a big   hat ' });
    expect(prompt).toContain('Also: a big hat.');
  });

  it('is the same every time', () => {
    const once = buildPrompt({ who: 'a dog', place: 'a forest', mood: 'rainy' });
    const twice = buildPrompt({ who: 'a dog', place: 'a forest', mood: 'rainy' });
    expect(once).toBe(twice);
  });

  it('refuses a choice that is not on a list', () => {
    expect(() => buildPrompt({ who: 'my teacher', place: 'a forest', mood: 'sunny' })).toThrow();
    expect(() => buildPrompt({ who: 'a cat', place: 'a school', mood: 'sunny' })).toThrow();
    expect(() => buildPrompt({ who: 'a cat', place: 'a forest', mood: 'smelly' })).toThrow();
  });
});

describe('checkExtra', () => {
  it('lets ordinary words through, trimmed', () => {
    expect(checkExtra('  a   big red hat ')).toEqual({ ok: true, text: 'a big red hat' });
    expect(checkExtra('')).toEqual({ ok: true, text: '' });
    expect(checkExtra(undefined)).toEqual({ ok: true, text: '' });
  });

  it('refuses long numbers, @, links and the word school', () => {
    expect(checkExtra('in 2024').ok).toBe(false);
    expect(checkExtra('mail me @ home').ok).toBe(false);
    expect(checkExtra('go to http://x.co').ok).toBe(false);
    expect(checkExtra('see www.example.com').ok).toBe(false);
    expect(checkExtra('my school bag').ok).toBe(false);
    expect(checkExtra('School').ok).toBe(false);
  });

  it('refuses the comic character names, in any case', () => {
    const names = ['Mia', 'Ravi Kumar'];
    expect(checkExtra('Mia flies', names).ok).toBe(false);
    expect(checkExtra('mia flies', names).ok).toBe(false);
    expect(checkExtra('Ravi Kumar runs', names).ok).toBe(false);
    // A name inside a longer word is not a name.
    expect(checkExtra('a miasma of sparks', names).ok).toBe(true);
    expect(checkExtra('a friendly dragon', names).ok).toBe(true);
  });

  it('has a friendly reason for each refusal', () => {
    const result = checkExtra('in 2024');
    expect(result.ok).toBe(false);
    expect(result.reason.length).toBeGreaterThan(10);
    expect(result.reason).toContain('numbers');
  });

  it('refuses more than 60 letters', () => {
    expect(checkExtra('a'.repeat(MAX_EXTRA)).ok).toBe(true);
    expect(checkExtra('a'.repeat(MAX_EXTRA + 1)).ok).toBe(false);
  });
});

describe('characterNamesOf', () => {
  it('reads the names out of the comic, and copes with nothing', () => {
    expect(characterNamesOf({ characters: [{ name: 'Mia' }, { name: 'Ravi' }] })).toEqual(['Mia', 'Ravi']);
    expect(characterNamesOf({})).toEqual([]);
    expect(characterNamesOf(null)).toEqual([]);
  });
});


describe('requestBody', () => {
  it('sends indexes, never a ready-made prompt', () => {
    expect(requestBody({ who: 'a dragon', place: 'a castle', mood: 'sunny' })).toEqual({
      who: WHO.indexOf('a dragon'),
      place: PLACE.indexOf('a castle'),
      mood: MOOD.indexOf('sunny'),
    });
  });

  it('includes the free text only when there is some', () => {
    expect(requestBody({ who: 'a cat', place: 'space', mood: 'rainy', extra: '  a hat ' }).extra).toBe('a hat');
    expect(requestBody({ who: 'a cat', place: 'space', mood: 'rainy', extra: '   ' })).not.toHaveProperty('extra');
  });

  it('passes a whole-number seed through and drops anything else', () => {
    expect(requestBody({ who: 'a cat', place: 'space', mood: 'rainy', seed: 42 }).seed).toBe(42);
    expect(requestBody({ who: 'a cat', place: 'space', mood: 'rainy', seed: 1.5 })).not.toHaveProperty('seed');
  });

  it('refuses a choice that is not on a list', () => {
    expect(() => requestBody({ who: 'my teacher', place: 'a forest', mood: 'sunny' })).toThrow();
  });
});

describe('the house style', () => {
  it('never asks for the absence of text, because FLUX has no negative prompt', () => {
    expect(STYLE_SUFFIX).not.toMatch(/no (text|words|letters)/i);
    const prompt = buildPrompt({ who: 'a robot', place: 'a beach', mood: 'sunny', extra: 'a hat' });
    expect(prompt).not.toMatch(/no (text|words|letters)/i);
    expect(prompt).toContain(STYLE_SUFFIX);
    expect(prompt.endsWith('.')).toBe(true);
  });
});

describe('block-list', () => {
  it('blocks the new alcohol, tobacco and clothing words', () => {
    const prompts = [
      'a big glass of beer',
      'a bottle of wine',
      'a vodka bottle',
      'a whisky glass',
      'a drunk pirate',
      'a cigarette packet',
      'a cigar in the mouth',
      'a vape pen',
      'someone smoking',
      'a bikini on the beach',
      'underwear on a line',
      'a lingerie shop',
      'a naked man',
      'a nude statue',
    ];
    for (const prompt of prompts) expect(findBlockedReason(prompt), prompt).toBe('word');
  });

  it('sees through leetspeak and spaced-out letters', () => {
    expect(findBlockedReason('k1ll the dragon')).toBe('word');
    expect(findBlockedReason('k!ll') === 'word' || findBlockedReason('k1ll')).toBe('word');
    expect(findBlockedReason('s3x')).toBe('word');
    expect(findBlockedReason('s e x')).toBe('word');
    expect(findBlockedReason('k.i.l.l')).toBe('word');
    expect(findBlockedReason('k-i-l-l')).toBe('word');
    expect(findBlockedReason('KILL')).toBe('word');
    expect(findBlockedReason('ＫＩＬＬ')).toBe('word'); // full-width letters
    expect(findBlockedReason('b00bs') === 'word').toBe(true);
  });

  it('lets the harmless phrases through', () => {
    for (const phrase of BLOCK_EXCEPTIONS) expect(findBlockedReason(`a ${phrase} picture`)).toBe('');
    expect(findBlockedReason('a shooting star over a field')).toBe('');
    expect(findBlockedReason('a water gun on the grass')).toBe('');
    expect(findBlockedReason('a blood orange in a bowl')).toBe('');
  });

  it('does not see an address in an ordinary sentence', () => {
    expect(findBlockedReason('3 cats close to a tree')).toBe('');
    expect(findBlockedReason('2 dogs drive a car')).toBe('');
    expect(findBlockedReason('5 birds sit on a wall')).toBe('');
  });

  it('still sees a real address', () => {
    expect(findBlockedReason('a house at 12 Baker Street')).toBe('address');
    expect(findBlockedReason('a flat at 4 rose lane')).toBe('address');
    expect(findBlockedReason('a shop at 7 Baker Drive')).toBe('address');
  });

  it('joins only runs of single letters', () => {
    expect(squeeze('s e x')).toBe('sex');
    expect(squeeze('k.i.l.l')).toBe('kill');
    expect(squeeze('a big cat')).toBe('a big cat');
  });

  it('lets ordinary words through', () => {
    expect(findBlockedReason('a friendly robot with a painted gunship')).toBe('');
    expect(findBlockedReason('a begun story about a kitten')).toBe('');
    expect(findBlockedReason('')).toBe('');
    expect(findBlockedReason(null)).toBe('');
  });

  it('keeps a plain list a parent could extend', () => {
    expect(Array.isArray(BLOCK_WORDS)).toBe(true);
    expect(BLOCK_WORDS).toContain('beer');
    expect(BLOCK_WORDS.length).toBeGreaterThan(80);
  });
});

describe('isImageReply', () => {
  it('accepts the Worker prefix and a charset parameter', () => {
    expect(isImageReply('data:image/jpeg;base64,QUJD')).toBe(true);
    expect(isImageReply('data:image/jpeg;charset=utf-8;base64,QUJD')).toBe(true);
    expect(isImageReply('data:image/png;base64,QUJD')).toBe(true);
  });

  it('refuses anything else, and anything very long', () => {
    expect(isImageReply('')).toBe(false);
    expect(isImageReply(null)).toBe(false);
    expect(isImageReply('data:text/html;base64,PHNjcmlwdD4=')).toBe(false);
    expect(isImageReply('https://example.com/a.jpg')).toBe(false);
    expect(isImageReply('data:image/jpeg;base64,' + 'A'.repeat(MAX_IMAGE_CHARS))).toBe(false);
    expect(MAX_IMAGE_CHARS).toBe(8000000);
  });

  it('can take the payload back out', () => {
    expect(payloadOf('data:image/jpeg;base64,QUJD')).toBe('QUJD');
    expect(payloadOf('nope')).toBe('');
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
