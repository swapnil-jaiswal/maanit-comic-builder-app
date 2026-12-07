// @vitest-environment jsdom
/**
 * The grown-up PIN (src/ui/grownUpPin.js): storage, hashing, lockout and the
 * dialog with its first-time "Set a grown-up PIN" step. jsdom, no network.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import {
  PIN_KEY,
  LEGACY_PIN_KEY,
  LOCK_KEY,
  PIN_NOTE,
  readPinHash,
  savePinHash,
  hasPin,
  validPin,
  hashPin,
  pinMatches,
  lockMillis,
  FIRST_LOCK_MS,
  MAX_LOCK_MS,
  createGrownUpPin,
  createLockout,
} from '../../src/ui/grownUpPin.js';

const HASH_1234 = '03ac674216f3e15c761ee1a5e255f067953623c8b388b4459e13f978d7c846f4';

function memoryStorage() {
  const map = new Map();
  return {
    map,
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
  };
}

beforeEach(() => {
  document.body.textContent = '';
  document.head.textContent = '';
  localStorage.clear();
  sessionStorage.clear();
});

describe('the module stands alone', () => {
  it('does not import the AI package; it only reads the old key to keep a PIN working', () => {
    const rel = '../../src/ui/grownUpPin.js';
    const source = readFileSync(new URL(rel, import.meta.url), 'utf8');
    expect(source).not.toMatch(/packages\/ai/);
    expect(source).not.toMatch(/innerHTML/);
    // The one exception: the old AI panel's hash is read (and copied) so an
    // existing grown-up PIN keeps working once the AI panel is removed.
    expect(source).toMatch(/comic-studio:ai/);
    expect(PIN_KEY).toBe('comic-studio:grown-up-pin');
    expect(LEGACY_PIN_KEY).toBe('comic-studio:ai');
  });
});

describe('PIN rules and hashing', () => {
  it('accepts 4 to 6 digits only', () => {
    expect(validPin('1234')).toBe(true);
    expect(validPin('123456')).toBe(true);
    expect(validPin('123')).toBe(false);
    expect(validPin('1234567')).toBe(false);
    expect(validPin('12a4')).toBe(false);
    expect(validPin(1234)).toBe(false);
  });

  it('hashes with SHA-256 and compares', async () => {
    expect(await hashPin('1234')).toBe(HASH_1234);
    expect(await pinMatches('1234', HASH_1234)).toBe(true);
    expect(await pinMatches('4321', HASH_1234)).toBe(false);
    expect(await pinMatches('1234', 'not-a-hash')).toBe(false);
    await expect(hashPin('12')).rejects.toThrow();
  });

  it('locks after three wrong tries, doubling, with a ceiling', () => {
    expect(lockMillis(2)).toBe(0);
    expect(lockMillis(3)).toBe(FIRST_LOCK_MS);
    expect(lockMillis(4)).toBe(FIRST_LOCK_MS * 2);
    expect(lockMillis(100)).toBe(MAX_LOCK_MS);
  });
});

describe('a planted lock cannot shut the PIN for ever', () => {
  it('ignores an end time far past the longest real lock', () => {
    // A child with the developer tools open can write the lock itself. A value
    // like {"until":1e15} would otherwise keep the PIN (and Drive Connect)
    // locked for about thirty thousand years.
    const lock = memoryStorage();
    lock.setItem(LOCK_KEY, JSON.stringify({ until: 1e15, failures: 0 }));
    const clock = { t: 1_000_000 };
    const lockout = createLockout(() => clock.t, lock);
    expect(lockout.blocked()).toBe(false);
    expect(lockout.remaining()).toBe(0);
  });

  it('ignores an end time that is not a number at all', () => {
    const lock = memoryStorage();
    lock.setItem(LOCK_KEY, JSON.stringify({ until: '1e15', failures: 0 }));
    const clock = { t: 1_000_000 };
    expect(createLockout(() => clock.t, lock).blocked()).toBe(false);
  });

  it('still honours the longest real lock', () => {
    const lock = memoryStorage();
    const clock = { t: 1_000_000 };
    lock.setItem(LOCK_KEY, JSON.stringify({ until: clock.t + MAX_LOCK_MS, failures: 3 }));
    const lockout = createLockout(() => clock.t, lock);
    expect(lockout.blocked()).toBe(true);
    expect(lockout.remaining()).toBe(MAX_LOCK_MS);
  });

  it('caps a planted failure count so the lock stays at the ceiling', () => {
    const lock = memoryStorage();
    lock.setItem(LOCK_KEY, JSON.stringify({ until: 0, failures: 1e15 }));
    const clock = { t: 1_000_000 };
    const lockout = createLockout(() => clock.t, lock);
    expect(lockout.attempts()).toBeLessThanOrEqual(20);
    expect(lockout.fail()).toBe(MAX_LOCK_MS);
    // And the count stays a small number the app can write back.
    expect(lockout.attempts()).toBeLessThanOrEqual(20);
  });
});

describe('stored hash', () => {
  it('stores only a real hash, never the digits', () => {
    const storage = memoryStorage();
    expect(readPinHash(storage)).toBe('');
    expect(hasPin(storage)).toBe(false);
    expect(savePinHash('1234', storage)).toBe(false);
    expect(storage.map.size).toBe(0);
    expect(savePinHash(HASH_1234, storage)).toBe(true);
    expect(JSON.parse(storage.getItem(PIN_KEY))).toEqual({ pinHash: HASH_1234 });
    expect(readPinHash(storage)).toBe(HASH_1234);
    expect(hasPin(storage)).toBe(true);
  });

  it('treats broken data and storage errors as "no PIN"', () => {
    const storage = memoryStorage();
    storage.setItem(PIN_KEY, '{oops');
    expect(readPinHash(storage)).toBe('');
    storage.setItem(PIN_KEY, JSON.stringify({ pinHash: 'abc' }));
    expect(readPinHash(storage)).toBe('');
    const broken = { getItem: () => { throw new Error('blocked'); }, setItem: () => { throw new Error('full'); } };
    expect(readPinHash(broken)).toBe('');
    expect(savePinHash(HASH_1234, broken)).toBe(false);
  });

  it('uses the old AI panel PIN when there is no grown-up PIN yet, and copies it', () => {
    const storage = memoryStorage();
    storage.setItem(LEGACY_PIN_KEY, JSON.stringify({ enabled: true, pinHash: HASH_1234 }));
    expect(readPinHash(storage)).toBe(HASH_1234);
    expect(JSON.parse(storage.getItem(PIN_KEY))).toEqual({ pinHash: HASH_1234 });
    // It keeps working even if the old key is removed afterwards.
    storage.removeItem(LEGACY_PIN_KEY);
    expect(readPinHash(storage)).toBe(HASH_1234);
  });

  it('prefers its own PIN over the old AI one', () => {
    const other = 'f'.repeat(64);
    const storage = memoryStorage();
    storage.setItem(PIN_KEY, JSON.stringify({ pinHash: HASH_1234 }));
    storage.setItem(LEGACY_PIN_KEY, JSON.stringify({ pinHash: other }));
    expect(readPinHash(storage)).toBe(HASH_1234);
  });
});

/** Helpers for the dialog. */
const dialog = () => document.querySelector('dialog.grown-up-pin');
const q = (sel) => dialog().querySelector(sel);
const type = (sel, value) => {
  const input = q(sel);
  input.value = value;
  input.dispatchEvent(new Event('input', { bubbles: true }));
};
const ok = () => q('[data-ok]').click();
const message = () => q('[data-msg]').textContent;
const stageShown = (name) => !q(`[data-stage="${name}"]`).hidden;

describe('first time: set a grown-up PIN', () => {
  it('shows the set step, checks the two entries, then saves only the hash', async () => {
    const storage = memoryStorage();
    const pin = createGrownUpPin({ doc: document, storage });
    const answer = pin.askPin('☁️ Connect Google Drive');
    expect(document.querySelectorAll('dialog.grown-up-pin').length).toBe(1);
    expect(dialog().open).toBe(true);
    expect(q('h2').textContent).toBe('🔒 Set a grown-up PIN');
    expect(stageShown('set')).toBe(true);
    expect(stageShown('check')).toBe(false);
    expect(dialog().textContent).toContain(PIN_NOTE);

    type('[data-new-pin]', '12');
    type('[data-again-pin]', '12');
    ok();
    await vi.waitFor(() => expect(message()).toBe('A PIN is 4 to 6 numbers.'));

    type('[data-new-pin]', '1234');
    type('[data-again-pin]', '1243');
    ok();
    await vi.waitFor(() => expect(message()).toBe('The two PINs are not the same.'));
    expect(storage.map.size).toBe(0);

    type('[data-new-pin]', '1234');
    type('[data-again-pin]', '1234');
    ok();
    expect(await answer).toBe(true);
    expect(dialog().open).toBe(false);
    expect(readPinHash(storage)).toBe(HASH_1234);
    expect(storage.getItem(PIN_KEY)).not.toContain('"1234"');
    expect(pin.hasPin()).toBe(true);
  });

  it('cancelling the set step stores nothing and answers false', async () => {
    const storage = memoryStorage();
    const pin = createGrownUpPin({ doc: document, storage });
    const answer = pin.askPin('☁️ Connect Google Drive');
    q('[data-cancel]').click();
    expect(await answer).toBe(false);
    expect(storage.map.size).toBe(0);
  });
});

describe('after a PIN is set', () => {
  function withPin(clock = { t: 1_000_000 }) {
    const storage = memoryStorage();
    savePinHash(HASH_1234, storage);
    const pin = createGrownUpPin({ doc: document, storage, now: () => clock.t });
    return { pin, storage, clock };
  }

  it('asks for the PIN with the given title and answers true for the right one', async () => {
    const { pin } = withPin();
    const answer = pin.askPin('Disconnect Google Drive');
    expect(q('h2').textContent).toBe('Disconnect Google Drive');
    expect(stageShown('check')).toBe(true);
    expect(stageShown('set')).toBe(false);
    type('[data-pin]', '1234');
    ok();
    expect(await answer).toBe(true);
    expect(dialog().open).toBe(false);
  });

  it('a wrong PIN keeps the dialog open; three wrong tries lock it', async () => {
    const { pin } = withPin();
    const answer = pin.askPin('☁️ Connect Google Drive');
    for (let i = 1; i <= 2; i += 1) {
      type('[data-pin]', '0000');
      ok();
      await vi.waitFor(() => expect(message()).toBe('That PIN is not right.'));
      expect(q('[data-pin]').value).toBe('');
      expect(dialog().open).toBe(true);
      q('[data-msg]').textContent = '';
    }
    type('[data-pin]', '0000');
    ok();
    await vi.waitFor(() => expect(message()).toMatch(/Too many tried PINs\. Please wait 30 seconds\./));
    expect(q('[data-ok]').disabled).toBe(true);
    q('[data-cancel]').click();
    expect(await answer).toBe(false);
  });

  it('the lock lasts across questions until its time is up', async () => {
    const clock = { t: 1_000_000 };
    const { pin } = withPin(clock);
    let answer = pin.askPin('☁️ Connect Google Drive');
    for (let i = 0; i < 3; i += 1) {
      type('[data-pin]', '9999');
      ok();
      await vi.waitFor(() => expect(q('[data-pin]').value).toBe(''));
    }
    q('[data-cancel]').click();
    await answer;
    clock.t += 1000;
    answer = pin.askPin('☁️ Connect Google Drive');
    expect(q('[data-ok]').disabled).toBe(true);
    expect(message()).toMatch(/Too many tried PINs/);
    q('[data-cancel]').click();
    expect(await answer).toBe(false);
  });

  it('only one question at a time', async () => {
    const { pin } = withPin();
    const first = pin.askPin('One');
    expect(await pin.askPin('Two')).toBe(false);
    expect(q('h2').textContent).toBe('One');
    q('[data-cancel]').click();
    expect(await first).toBe(false);
  });

  it('the lock survives a reload, kept in localStorage', async () => {
    const storage = memoryStorage();
    const lock = memoryStorage();
    const clock = { t: 1_000_000 };
    savePinHash(HASH_1234, storage);
    const first = createGrownUpPin({ doc: document, storage, lockStore: lock, now: () => clock.t });
    const answer = first.askPin('☁️ Connect Google Drive');
    for (let i = 0; i < 3; i += 1) {
      type('[data-pin]', '0000');
      ok();
      await vi.waitFor(() => expect(q('[data-pin]').value).toBe(''));
    }
    q('[data-cancel]').click();
    await answer;
    expect(lock.map.size).toBeGreaterThan(0);
    expect(JSON.parse(lock.getItem(LOCK_KEY)).failures).toBe(3);
    // A page reload: a new dialog reads the same storage.
    document.body.textContent = '';
    const second = createGrownUpPin({ doc: document, storage, lockStore: lock, now: () => clock.t });
    const again = second.askPin('☁️ Connect Google Drive');
    expect(q('[data-ok]').disabled).toBe(true);
    expect(message()).toMatch(/Too many tried PINs/);
    q('[data-cancel]').click();
    expect(await again).toBe(false);
  });

  it('a lock made in another tab applies here too, even to a box opened later', async () => {
    const storage = memoryStorage();
    const lock = memoryStorage(); // the localStorage both tabs share
    const clock = { t: 1_000_000 };
    savePinHash(HASH_1234, storage);
    // This tab was open before the other one used up its tries: it has seen no
    // lock at all, so only a read at the moment of the question can know.
    const otherTab = createGrownUpPin({ doc: document, storage, lockStore: lock, now: () => clock.t });
    const thisTab = createGrownUpPin({ doc: document, storage, lockStore: lock, now: () => clock.t });
    const answer = thisTab.askPin('☁️ Connect Google Drive');
    for (let i = 0; i < 3; i += 1) {
      type('[data-pin]', '0000');
      ok();
      await vi.waitFor(() => expect(q('[data-pin]').value).toBe(''));
    }
    q('[data-cancel]').click();
    await answer;
    // The grown-up now clicks Connect in the other tab.
    document.body.textContent = '';
    const asked = otherTab.askPin('☁️ Connect Google Drive');
    expect(q('[data-ok]').disabled).toBe(true);
    expect(message()).toMatch(/Too many tried PINs/);
    q('[data-cancel]').click();
    expect(await asked).toBe(false);
  });

  it('keeps the lock in localStorage rather than sessionStorage, so a new tab cannot start afresh', async () => {
    const storage = memoryStorage();
    savePinHash(HASH_1234, storage);
    const pin = createGrownUpPin({ doc: document, storage });
    const answer = pin.askPin('☁️ Connect Google Drive');
    for (let i = 0; i < 3; i += 1) {
      type('[data-pin]', '0000');
      ok();
      await vi.waitFor(() => expect(q('[data-pin]').value).toBe(''));
    }
    expect(JSON.parse(localStorage.getItem(LOCK_KEY)).failures).toBe(3);
    expect(sessionStorage.getItem(LOCK_KEY)).toBe(null);
    q('[data-cancel]').click();
    await answer;
  });

  it('the lock lifts by itself when its time is up, and the PIN works again', async () => {
    const clock = { t: 1_000_000 };
    const { pin } = withPin(clock);
    const answer = pin.askPin('☁️ Connect Google Drive');
    for (let i = 0; i < 3; i += 1) {
      type('[data-pin]', '0000');
      ok();
      await vi.waitFor(() => expect(q('[data-pin]').value).toBe(''));
    }
    expect(q('[data-ok]').disabled).toBe(true);
    q('[data-cancel]').click();
    await answer;
    clock.t += FIRST_LOCK_MS + 1;
    const again = pin.askPin('☁️ Connect Google Drive');
    expect(q('[data-ok]').disabled).toBe(false);
    type('[data-pin]', '1234');
    ok();
    expect(await again).toBe(true);
  });

  it('changePin checks the old PIN, then saves the new one', async () => {
    const { pin, storage } = withPin();
    const answer = pin.changePin();
    expect(q('h2').textContent).toBe('🔑 Change the grown-up PIN');
    type('[data-pin]', '1234');
    ok();
    await vi.waitFor(() => expect(stageShown('set')).toBe(true));
    expect(q('h2').textContent).toBe('🔑 Choose a new PIN');
    expect(dialog().open).toBe(true);
    type('[data-new-pin]', '5678');
    type('[data-again-pin]', '5678');
    ok();
    expect(await answer).toBe(true);
    expect(readPinHash(storage)).toBe(await hashPin('5678'));
    const again = pin.askPin('Check');
    type('[data-pin]', '5678');
    ok();
    expect(await again).toBe(true);
  });

  it('Enter in the PIN box is the same as OK', async () => {
    const { pin } = withPin();
    const answer = pin.askPin('Check');
    type('[data-pin]', '1234');
    q('[data-pin]').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    expect(await answer).toBe(true);
  });

  it('Enter anywhere else is not OK', async () => {
    const { pin } = withPin();
    const answer = pin.askPin('Check');
    type('[data-pin]', '1234');
    // Enter on the dialog or on a button must not answer the question.
    dialog().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    q('[data-ok]').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await new Promise((done) => setTimeout(done, 0));
    expect(dialog().open).toBe(true);
    expect(q('[data-pin]').value).toBe('1234');
    q('[data-pin]').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    expect(await answer).toBe(true);
  });
});
