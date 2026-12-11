// @vitest-environment jsdom
/**
 * The bin and another window (src/save/ui.js createOpenComics).
 *
 * The channel is injected, so this is the real wiring with a stand-in network:
 * a message goes to every other channel of the same name and never back to the
 * one that sent it, as BroadcastChannel does. The point of the test is what a
 * window will and will not say: only "yes, that is the comic I have open".
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { createOpenComics } from '../../src/save/ui.js';

/** A stand-in for BroadcastChannel, delivering asynchronously like the real one. */
class FakeChannel {
  /** @type {FakeChannel[]} */
  static all = [];
  /** @param {string} name */
  constructor(name) {
    /** @type {string} */
    this.name = name;
    /** @type {Set<(event: { data: unknown }) => void>} */
    this.listeners = new Set();
    /** @type {unknown[]} what this channel has said, for the tests to read */
    this.said = [];
    this.closed = false;
    FakeChannel.all.push(this);
  }

  /** @param {string} type @param {(event: { data: unknown }) => void} fn */
  addEventListener(type, fn) {
    if (type === 'message') this.listeners.add(fn);
  }

  /** @param {string} type @param {(event: { data: unknown }) => void} fn */
  removeEventListener(type, fn) {
    if (type === 'message') this.listeners.delete(fn);
  }

  /** @param {any} data */
  postMessage(data) {
    this.said.push(data);
    for (const other of FakeChannel.all) {
      if (other === this || other.closed || other.name !== this.name) continue;
      setTimeout(() => {
        for (const fn of [...other.listeners]) fn({ data: JSON.parse(JSON.stringify(data)) });
      }, 0);
    }
  }

  close() {
    this.closed = true;
  }
}

/** A window with that comic open, answering the others. @param {string} id */
function windowWith(id) {
  const window = createOpenComics(() => id, { Channel: FakeChannel, timeoutMs: 40 });
  window.start();
  return window;
}

beforeEach(() => {
  FakeChannel.all = [];
});

describe('which comic the other windows have open', () => {
  it('says yes for a comic another window has open', async () => {
    const one = windowWith('comic-a');
    const two = windowWith('comic-b');
    expect(await two.ask('comic-a')).toBe(true);
    one.stop();
    two.stop();
  });

  it('says nothing about any other comic', async () => {
    const one = windowWith('comic-a');
    const two = windowWith('comic-b');
    // two asks about the comic it has itself: one must not answer.
    expect(await two.ask('comic-b')).toBe(false);
    expect(await two.ask('comic-neither')).toBe(false);
    one.stop();
    two.stop();
  });

  it('stops answering when the window closes, so a comic can be binned after', async () => {
    const one = windowWith('comic-a');
    const two = windowWith('comic-b');
    expect(await two.ask('comic-a')).toBe(true);
    one.stop();
    expect(await two.ask('comic-a')).toBe(false);
    two.stop();
  });

  it('waits only briefly for an answer that never comes', async () => {
    const one = windowWith('comic-a');
    const started = Date.now();
    // No window has this comic, so nothing answers: the bin must not hang.
    expect(await one.ask('comic-nobody-has')).toBe(false);
    expect(Date.now() - started).toBeLessThan(2000);
    one.stop();
  });

  it('refuses nothing at all when the browser has no channel', async () => {
    // A browser without BroadcastChannel: the bin behaves as it always did.
    const window = createOpenComics(() => 'comic-a', { Channel: null, timeoutMs: 10 });
    expect(window.start()).toBe(false);
    expect(await window.ask('comic-a')).toBe(false);
    window.stop();
  });

  it('tells the other windows which comic it opens, and that it has none on close', () => {
    const one = windowWith('comic-a');
    const [channel] = FakeChannel.all;
    one.announce('comic-b');
    one.stop();
    // start() said hello and announced comic-a, then comic-b, then none. A
    // message now also carries the window's own `from` token (older follow-up
    // O3), which the other windows use to tell who is still listening.
    expect(channel.said.filter((message) => message.type !== 'hello')).toMatchObject([
      { type: 'open', id: 'comic-a' },
      { type: 'open', id: 'comic-b' },
      { type: 'open', id: null },
    ]);
  });
});
