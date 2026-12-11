import { describe, it, expect, beforeEach } from 'vitest';
import { createOpenComics, ASK_MS } from '../../src/save/openComics.js';

/** A stand-in for BroadcastChannel (async delivery, never to itself). */
class FakeChannel {
  static all = [];
  constructor(name) {
    this.name = name;
    this.listeners = new Set();
    this.said = [];
    this.closed = false;
    FakeChannel.all.push(this);
  }
  addEventListener(type, fn) { if (type === 'message') this.listeners.add(fn); }
  removeEventListener(type, fn) { if (type === 'message') this.listeners.delete(fn); }
  postMessage(data) {
    this.said.push(data);
    for (const other of FakeChannel.all) {
      if (other === this || other.closed || other.name !== this.name) continue;
      setTimeout(() => { for (const fn of [...other.listeners]) fn({ data: JSON.parse(JSON.stringify(data)) }); }, 0);
    }
  }
  close() { this.closed = true; }
}

const tick = (ms = 5) => new Promise((r) => setTimeout(r, ms));

function windowWith(id, timeoutMs = 60) {
  const w = createOpenComics(() => id, { Channel: FakeChannel, timeoutMs });
  w.start();
  return { w, channel: FakeChannel.all[FakeChannel.all.length - 1] };
}

/** The window stops answering (a frozen or hung tab) without saying goodbye. */
function freeze(channel) { channel.listeners.clear(); }

beforeEach(() => { FakeChannel.all = []; });

describe('an unanswering window (O3)', () => {
  it('keeps the wait it had', () => {
    expect(ASK_MS).toBe(300);
  });

  it('is "maybe open" for the comic it last said it had: risky actions refuse', async () => {
    const one = windowWith('comic-a');
    const two = windowWith('comic-b');
    await tick();
    freeze(one.channel);
    expect(await two.w.ask('comic-a')).toBe(true);
    two.w.stop();
  });

  it('blocks nothing for a comic it did not say it had', async () => {
    const one = windowWith('comic-a');
    const two = windowWith('comic-b');
    await tick();
    freeze(one.channel);
    expect(await two.w.ask('comic-c')).toBe(false);
    two.w.stop();
  });

  it('is known to a window that started after it (hello is answered)', async () => {
    const one = windowWith('comic-a');
    await tick();
    const two = windowWith('comic-b');
    await tick(20);
    freeze(one.channel);
    expect(await two.w.ask('comic-a')).toBe(true);
    two.w.stop();
  });

  it('a window that closed properly blocks nothing', async () => {
    const one = windowWith('comic-a');
    const two = windowWith('comic-b');
    await tick();
    one.w.stop();
    await tick();
    expect(await two.w.ask('comic-a')).toBe(false);
    two.w.stop();
  });

  it('answers false only once the wait is over, though every known window has said "not here"', async () => {
    // A "not here" no longer settles the question at once: a window this one has
    // not discovered yet, or an older copy of the app (which is never a peer
    // here), can still say "it is here" inside the wait, and any yes wins (PR 60
    // review, Sol's blocker). So the answer is false, and it is false at the end
    // of the wait rather than the start of it.
    const one = windowWith('comic-a', 1000);
    const two = windowWith('comic-b', 1000);
    await tick();
    const started = Date.now();
    expect(await two.w.ask('comic-c')).toBe(false);
    const waited = Date.now() - started;
    expect(waited).toBeGreaterThanOrEqual(900);
    expect(waited).toBeLessThan(1500);
    one.w.stop();
    two.w.stop();
  });

  it('still says yes for a window that answers', async () => {
    const one = windowWith('comic-a');
    const two = windowWith('comic-b');
    await tick();
    expect(await two.w.ask('comic-a')).toBe(true);
    one.w.stop();
    two.w.stop();
  });

  it('an older copy of the app (no "from") answering it-is-here still counts', async () => {
    const two = windowWith('comic-b');
    const old = new FakeChannel('comic-studio:open-comic');
    old.addEventListener('message', (e) => {
      if (e.data && e.data.type === 'who-has' && e.data.id === 'comic-a') old.postMessage({ type: 'it-is-here', token: e.data.token });
    });
    expect(await two.w.ask('comic-a')).toBe(true);
    two.w.stop();
  });
});
