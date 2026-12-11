/**
 * A "not here" is not the answer (PR 60 review, Sol's blocker).
 *
 * src/save/openComics.js asks the other windows of the app which comic they have
 * open, and the bin refuses a comic another window is working on. A window that
 * answered "not here" used to settle the question at once - so a window that had
 * not been discovered yet, or an older copy of the app (which has no `from`, so
 * it is never a peer here), could say "it is here" a moment later and the comic
 * was already in the bin. The negative is provisional until the deadline now,
 * and any "it is here" inside that wait wins.
 *
 * The window that must still answer after it is put away for the back/forward
 * cache is the other half of this file's story and lives in
 * test/save/older-window-restored.test.js, which drives src/save/ui.js's own
 * pagehide handler.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { createOpenComics, ASK_MS } from '../../src/save/openComics.js';

/** A stand-in for BroadcastChannel (async delivery, never to itself). */
class FakeChannel {
  static all = [];
  constructor(name) {
    this.name = name;
    this.listeners = new Set();
    this.closed = false;
    FakeChannel.all.push(this);
  }
  addEventListener(type, fn) { if (type === 'message') this.listeners.add(fn); }
  removeEventListener(type, fn) { if (type === 'message') this.listeners.delete(fn); }
  postMessage(data) {
    for (const other of FakeChannel.all) {
      if (other === this || other.closed || other.name !== this.name) continue;
      setTimeout(() => { for (const fn of [...other.listeners]) fn({ data: JSON.parse(JSON.stringify(data)) }); }, 0);
    }
  }
  close() { this.closed = true; }
}

const tick = (ms = 5) => new Promise((r) => setTimeout(r, ms));

function windowWith(id, timeoutMs = ASK_MS) {
  const w = createOpenComics(() => id, { Channel: FakeChannel, timeoutMs });
  w.start();
  return { w };
}

/**
 * The channel of two older windows: the first answers "not here" at once (it is
 * a peer, so its answer counts), and `yesFrom` says whether the second, which
 * says "it is here" a little later, is an older copy of the app (no `from`) or a
 * window this one knows.
 * @param {{ lateMs?: number, yesFrom?: boolean }} [options]
 */
function notHereThenLateYes({ lateMs = 10, yesFrom = false } = {}) {
  return class LaterYes {
    constructor() { this.listeners = new Set(); }
    addEventListener(type, fn) { if (type === 'message') this.listeners.add(fn); }
    removeEventListener(type, fn) { if (type === 'message') this.listeners.delete(fn); }
    close() { this.listeners.clear(); }
    postMessage(data) {
      if (!data || data.type !== 'who-has') return;
      setTimeout(() => this.say({ type: 'not-here', token: data.token, from: 'older-window' }), 0);
      setTimeout(() => this.say({
        type: 'it-is-here',
        token: data.token,
        ...(yesFrom ? { from: 'older-window' } : {}),
      }), lateMs);
    }
    say(message) { for (const fn of [...this.listeners]) fn({ data: message }); }
  };
}

beforeEach(() => { FakeChannel.all = []; });

describe('a "not here" that is not the last word (PR 60 review)', () => {
  it('keeps the wait open for a window with no `from` that says "it is here" 10 ms later', async () => {
    const mine = createOpenComics(() => 'comic-b', { Channel: notHereThenLateYes({ lateMs: 10 }), timeoutMs: 100 });
    mine.start();
    expect(await mine.ask('comic-a')).toBe(true);
    mine.stop();
  });

  it('keeps the wait open for a known peer that says "it is here" 10 ms later', async () => {
    const mine = createOpenComics(() => 'comic-b', { Channel: notHereThenLateYes({ lateMs: 10, yesFrom: true }), timeoutMs: 100 });
    mine.start();
    expect(await mine.ask('comic-a')).toBe(true);
    mine.stop();
  });

  it('still answers false, at the deadline, when nobody says "it is here"', async () => {
    const mine = createOpenComics(() => 'comic-b', { Channel: notHereThenLateYes({ lateMs: 1000 }), timeoutMs: 60 });
    mine.start();
    const started = Date.now();
    expect(await mine.ask('comic-a')).toBe(false);
    // The wait is the question: a negative is not settled before it.
    expect(Date.now() - started).toBeGreaterThanOrEqual(50);
    mine.stop();
  });

  it('a yes from a window that answers at once still settles it at once', async () => {
    const one = windowWith('comic-a', 1000);
    const two = windowWith('comic-b', 1000);
    await tick();
    const started = Date.now();
    expect(await two.w.ask('comic-a')).toBe(true);
    expect(Date.now() - started).toBeLessThan(200);
    one.w.stop();
    two.w.stop();
  });

  it('a window that said "not here" never counts as "maybe open"', async () => {
    const one = windowWith('comic-b', 60);
    const two = windowWith('comic-c', 60);
    await tick();
    // Both hold another comic, so both answer "not here": neither may keep the
    // bin waiting by looking silent, and the answer is still false.
    expect(await two.w.ask('comic-a')).toBe(false);
    one.w.stop();
    two.w.stop();
  });
});
