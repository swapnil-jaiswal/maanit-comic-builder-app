import { describe, it, expect } from 'vitest';
import { fitStage, drawFrame, drawGhost, posterSize, GHOST_COLOR, GHOST_ALPHA } from '../../src/packages/flipbook/draw.js';
import { frameAtTime, createPlayer } from '../../src/packages/flipbook/player.js';
import { createFlick, SOUND_KEY } from '../../src/packages/flipbook/sound.js';

/** A fake 2D context that records what is drawn. */
function fakeCtx() {
  const calls = [];
  const state = { globalAlpha: 1, strokeStyle: '', fillStyle: '', lineWidth: 1, lineCap: '', lineJoin: '' };
  const ctx = new Proxy(state, {
    get(target, key) {
      if (key === 'calls') return calls;
      if (key in target) return target[key];
      return (...args) => calls.push([key, ...args]);
    },
    set(target, key, value) {
      target[key] = value;
      calls.push([`set:${String(key)}`, value]);
      return true;
    },
  });
  return ctx;
}

describe('fitStage', () => {
  it('fits the 4:3 stage inside any box without stretching, centred', () => {
    expect(fitStage(400, 300)).toEqual({ x: 0, y: 0, scale: 0.4, width: 400, height: 300 });
    expect(fitStage(800, 300)).toEqual({ x: 200, y: 0, scale: 0.4, width: 400, height: 300 }); // wide box: bars left and right
    expect(fitStage(400, 600)).toEqual({ x: 0, y: 150, scale: 0.4, width: 400, height: 300 }); // tall box: bars top and bottom
  });
});

describe('drawFrame', () => {
  const frame = {
    id: 'f1',
    hold: 1,
    strokes: [
      { color: '#e53935', width: 10, points: [0, 0, 1000, 750] },
      { color: '#1e88e5', width: 20, points: [500, 375] },
    ],
  };

  it('clips to the stage, scales widths and draws a single pair as a dot', () => {
    const ctx = fakeCtx();
    drawFrame(ctx, frame, fitStage(800, 300));
    const names = ctx.calls.map((c) => c[0]);
    expect(names[0]).toBe('save');
    expect(names[names.length - 1]).toBe('restore');
    const rect = ctx.calls.find((c) => c[0] === 'rect');
    expect(rect.slice(1)).toEqual([200, 0, 400, 300]);
    expect(names.indexOf('clip')).toBeGreaterThan(names.indexOf('rect'));
    expect(ctx.calls).toContainEqual(['set:lineWidth', 4]);
    expect(ctx.calls).toContainEqual(['set:strokeStyle', '#e53935']);
    expect(ctx.calls).toContainEqual(['moveTo', 200, 0]);
    expect(ctx.calls).toContainEqual(['lineTo', 600, 300]);
    const arc = ctx.calls.find((c) => c[0] === 'arc');
    expect(arc.slice(1, 4)).toEqual([400, 150, 4]); // centre and radius = width * scale / 2
    expect(ctx.calls).toContainEqual(['set:fillStyle', '#1e88e5']);
    expect(ctx.calls).toContainEqual(['set:lineCap', 'round']);
    expect(ctx.calls).toContainEqual(['set:lineJoin', 'round']);
  });

  it('paints white paper first when asked (for the GIF), only inside the stage', () => {
    const ctx = fakeCtx();
    drawFrame(ctx, frame, fitStage(400, 300), { paper: '#ffffff' });
    const fill = ctx.calls.findIndex((c) => c[0] === 'fillRect');
    expect(ctx.calls[fill]).toEqual(['fillRect', 0, 0, 400, 300]);
    expect(ctx.calls.slice(0, fill)).toContainEqual(['set:fillStyle', '#ffffff']);
  });

  it('draws the ghost in light blue at about 30%', () => {
    expect(GHOST_COLOR).toBe('#64b5f6');
    expect(GHOST_ALPHA).toBe(0.3);
    const ctx = fakeCtx();
    drawGhost(ctx, frame, fitStage(400, 300));
    expect(ctx.calls).toContainEqual(['set:globalAlpha', 0.3]);
    expect(ctx.calls).toContainEqual(['set:strokeStyle', '#64b5f6']);
    expect(ctx.calls).not.toContainEqual(['set:strokeStyle', '#e53935']);
  });

  it('draws nothing for an empty frame and never throws on a missing one', () => {
    const ctx = fakeCtx();
    drawFrame(ctx, { id: 'f1', hold: 1, strokes: [] }, fitStage(400, 300));
    expect(ctx.calls.filter((c) => c[0] === 'stroke' || c[0] === 'fill')).toEqual([]);
    expect(() => drawFrame(fakeCtx(), null, fitStage(400, 300))).not.toThrow();
  });
});

describe('posterSize', () => {
  it('keeps the box shape and caps the longest side', () => {
    expect(posterSize(400, 300, 1240)).toEqual({ width: 400, height: 300 });
    expect(posterSize(2480, 620, 1240)).toEqual({ width: 1240, height: 310 });
    expect(posterSize(0.4, 0.3, 1240)).toEqual({ width: 1, height: 1 });
  });
});

describe('frameAtTime', () => {
  it('shows the right frame at 2, 6 and 12 a second', () => {
    const three = [1, 1, 1];
    expect(frameAtTime(three, 2, 0, true)).toEqual({ index: 0, done: false });
    expect(frameAtTime(three, 2, 499, true).index).toBe(0);
    expect(frameAtTime(three, 2, 500, true).index).toBe(1);
    expect(frameAtTime(three, 6, 166, true).index).toBe(0);
    expect(frameAtTime(three, 6, 167, true).index).toBe(1);
    expect(frameAtTime(three, 6, 334, true).index).toBe(2);
    expect(frameAtTime(three, 6, 500, true).index).toBe(0); // looped
    expect(frameAtTime(three, 12, 83, true).index).toBe(0);
    expect(frameAtTime(three, 12, 84, true).index).toBe(1);
    expect(frameAtTime(three, 12, 1000, true).index).toBe(0); // 12 beats = 4 loops
  });

  it('holds a frame for 2 or 3 beats', () => {
    const holds = [1, 2, 3];
    const at = (beat) => frameAtTime(holds, 2, beat * 500 + 1, true).index;
    expect([0, 1, 2, 3, 4, 5, 6].map(at)).toEqual([0, 1, 1, 2, 2, 2, 0]);
  });

  it('stops on the last frame when Loop is off', () => {
    expect(frameAtTime([1, 1], 2, 999, false)).toEqual({ index: 1, done: false });
    expect(frameAtTime([1, 1], 2, 1000, false)).toEqual({ index: 1, done: true });
    expect(frameAtTime([1, 1], 2, 5000, false)).toEqual({ index: 1, done: true });
  });
});

describe('createPlayer with a fake clock', () => {
  function fakeClock() {
    let t = 0;
    let next = 1;
    const queue = new Map();
    const listeners = new Set();
    const doc = {
      hidden: false,
      addEventListener: (name, fn) => { if (name === 'visibilitychange') listeners.add(fn); },
      removeEventListener: (name, fn) => listeners.delete(fn),
    };
    return {
      doc,
      now: () => t,
      raf: (fn) => { const id = next++; queue.set(id, fn); return id; },
      caf: (id) => queue.delete(id),
      pending: () => queue.size,
      listeners,
      advance(ms) {
        t += ms;
        const due = [...queue.entries()];
        queue.clear();
        for (const [, fn] of due) fn(t);
      },
      hide() { doc.hidden = true; for (const fn of listeners) fn(); },
    };
  }

  function make(clock, { frames = 3, fps = 6, loop = true } = {}) {
    const shown = [];
    let ended = 0;
    const player = createPlayer({
      getHolds: () => Array.from({ length: frames }, () => 1),
      getFps: () => fps,
      getLoop: () => loop,
      onFrame: (i) => shown.push(i),
      onEnd: () => { ended += 1; },
      now: clock.now,
      raf: clock.raf,
      caf: clock.caf,
      doc: clock.doc,
    });
    return { player, shown, ended: () => ended };
  }

  it('plays, keeps the right speed when frames are dropped, and stops', () => {
    const clock = fakeClock();
    const { player, shown } = make(clock);
    player.play();
    expect(player.playing).toBe(true);
    expect(shown).toEqual([0]);
    clock.advance(170);
    expect(shown).toEqual([0, 1]);
    clock.advance(10);
    expect(shown).toEqual([0, 1]); // only changes are reported
    clock.advance(320); // a slow machine: 500 ms since start, frame 3 of the loop is skipped
    expect(shown).toEqual([0, 1, 0]);
    player.stop();
    expect(player.playing).toBe(false);
    expect(clock.pending()).toBe(0);
  });

  it('can start from any frame', () => {
    const clock = fakeClock();
    const { player, shown } = make(clock);
    player.play(2);
    clock.advance(170);
    expect(shown).toEqual([2, 0]);
  });

  it('ends on the last frame when Loop is off', () => {
    const clock = fakeClock();
    const { player, shown, ended } = make(clock, { frames: 2, fps: 2, loop: false });
    player.play();
    clock.advance(600);
    clock.advance(600);
    expect(shown).toEqual([0, 1]);
    expect(player.playing).toBe(false);
    expect(ended()).toBe(1);
    expect(clock.pending()).toBe(0);
  });

  it('stops when the tab is hidden and lets go of the page on destroy', () => {
    const clock = fakeClock();
    const { player } = make(clock);
    player.play();
    clock.hide();
    expect(player.playing).toBe(false);
    expect(clock.pending()).toBe(0);
    player.destroy();
    expect(clock.listeners.size).toBe(0);
  });
});

describe('createFlick', () => {
  function fakeAudio() {
    const made = { contexts: 0, buffers: 0, starts: 0, closes: 0, resumes: 0 };
    const node = () => ({ connect: (n) => n, disconnect() {}, gain: { setValueAtTime() {}, exponentialRampToValueAtTime() {}, linearRampToValueAtTime() {}, value: 1 }, frequency: { value: 0, setValueAtTime() {} }, Q: { value: 0 }, type: '' });
    class Ctx {
      constructor() { made.contexts += 1; this.state = 'suspended'; this.sampleRate = 8000; this.currentTime = 0; this.destination = node(); }
      resume() { made.resumes += 1; this.state = 'running'; return Promise.resolve(); }
      close() { made.closes += 1; this.state = 'closed'; return Promise.resolve(); }
      createBuffer(ch, len) { made.buffers += 1; return { getChannelData: () => new Float32Array(len), length: len }; }
      createBufferSource() { return { ...node(), buffer: null, start() { made.starts += 1; }, stop() {} }; }
      createBiquadFilter() { return node(); }
      createGain() { return node(); }
    }
    return { made, makeContext: () => new Ctx() };
  }

  function memoryStorage() {
    const data = new Map();
    return { getItem: (k) => (data.has(k) ? data.get(k) : null), setItem: (k, v) => data.set(k, String(v)), data };
  }

  it('is silent and makes no audio until the first click unlocks it', () => {
    const audio = fakeAudio();
    const flick = createFlick({ makeContext: audio.makeContext, storage: memoryStorage() });
    expect(flick.enabled).toBe(true);
    expect(flick.flick()).toBe(false);
    expect(audio.made.contexts).toBe(0);
  });

  it('makes one context and one noise buffer, then one flick per call', async () => {
    const audio = fakeAudio();
    const flick = createFlick({ makeContext: audio.makeContext, storage: memoryStorage() });
    flick.unlock();
    flick.unlock();
    await Promise.resolve();
    expect(audio.made.contexts).toBe(1);
    expect(audio.made.buffers).toBe(1);
    expect(audio.made.resumes).toBeGreaterThanOrEqual(1);
    // The settled resume plays one flick of its own, so frame 1 is heard.
    expect(audio.made.starts).toBe(1);
    expect(flick.flick()).toBe(true);
    expect(flick.flick()).toBe(true);
    expect(audio.made.starts).toBe(3);
    flick.close();
    expect(audio.made.closes).toBe(1);
    expect(flick.flick()).toBe(false);
  });

  it('remembers the switch on the device', () => {
    const storage = memoryStorage();
    const audio = fakeAudio();
    const a = createFlick({ makeContext: audio.makeContext, storage });
    a.unlock();
    a.setEnabled(false);
    expect(storage.data.get(SOUND_KEY)).toBe('0');
    expect(a.flick()).toBe(false);
    const b = createFlick({ makeContext: audio.makeContext, storage });
    expect(b.enabled).toBe(false);
    b.setEnabled(true);
    expect(storage.data.get(SOUND_KEY)).toBe('1');
  });

  it('stays silent and never throws when audio is refused or missing', () => {
    const refused = createFlick({ makeContext: () => { throw new Error('no audio'); }, storage: memoryStorage() });
    expect(() => refused.unlock()).not.toThrow();
    expect(refused.flick()).toBe(false);
    const broken = { getItem() { throw new Error('blocked'); }, setItem() { throw new Error('blocked'); } };
    const noStore = createFlick({ makeContext: fakeAudio().makeContext, storage: broken });
    expect(noStore.enabled).toBe(true);
    expect(() => noStore.setEnabled(false)).not.toThrow();
    expect(noStore.enabled).toBe(false);
  });
});
