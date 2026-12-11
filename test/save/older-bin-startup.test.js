// @vitest-environment jsdom
import { describe, it, expect, vi } from 'vitest';
import { afterFirstPaint, binCheckAtStart } from '../../src/save/binStartup.js';
import { createOpenComics as fromUi } from '../../src/save/ui.js';
import { createOpenComics } from '../../src/save/openComics.js';

const DAY = 24 * 60 * 60 * 1000;

function parts(over = {}) {
  const calls = [];
  return {
    calls,
    now: 100 * DAY,
    readSeen: () => 99 * DAY,
    markSeen: (t) => calls.push(['mark', t]),
    purge: async (t) => { calls.push(['purge', t]); return ['x']; },
    checkCast: async (t) => { calls.push(['cast', t]); return []; },
    ...over,
  };
}

describe('the bin check at app start-up (O2)', () => {
  it('purges, then marks the stamp, then checks the My cast bin, with one clock reading', async () => {
    const p = parts();
    const out = await binCheckAtStart(p);
    expect(out).toEqual({ expired: 1, jumped: false, counted: true });
    expect(p.calls).toEqual([['purge', 100 * DAY], ['mark', 100 * DAY], ['cast', 100 * DAY]]);
  });

  it('leaves the stamp alone when the clock jumped, so My comics can still say so', async () => {
    const p = parts({ readSeen: () => 90 * DAY });
    const out = await binCheckAtStart(p);
    expect(out.jumped).toBe(true);
    expect(p.calls.map((c) => c[0])).toEqual(['purge', 'cast']);
  });

  it('marks nothing for a purge that threw, still checks My cast, and never throws', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const p = parts({ purge: async () => { throw new Error('store shut'); } });
    const out = await binCheckAtStart(p);
    expect(out).toEqual({ expired: 0, jumped: false, counted: false });
    expect(p.calls.map((c) => c[0])).toEqual(['cast']);
    const q = parts({ checkCast: async () => { throw new Error('cast shut'); } });
    await expect(binCheckAtStart(q)).resolves.toMatchObject({ counted: true });
    warn.mockRestore();
  });

  it('with no stamp known counts nothing as a jump', async () => {
    const p = parts({ readSeen: () => null });
    expect((await binCheckAtStart(p)).jumped).toBe(false);
  });
});

describe('ui.js wiring (O2)', () => {
  it('takes createOpenComics from openComics.js and still exports it for the old tests', () => {
    expect(fromUi).toBe(createOpenComics);
  });
});

describe('afterFirstPaint (O2)', () => {
  function fakeWin({ idle = true } = {}) {
    const queue = [];
    const win = {
      requestAnimationFrame: (fn) => queue.push(['raf', fn]),
      setTimeout: (fn) => queue.push(['timeout', fn]),
    };
    if (idle) win.requestIdleCallback = (fn, opts) => queue.push(['idle', fn, opts]);
    const step = () => { const [, fn] = queue.shift(); fn(); };
    return { win, queue, step };
  }

  it('does not run the check synchronously, only after a frame and an idle turn', async () => {
    const { win, queue, step } = fakeWin();
    const check = vi.fn(async () => {});
    const done = afterFirstPaint(check, { win });
    expect(check).not.toHaveBeenCalled();
    expect(queue[0][0]).toBe('raf');
    step();
    expect(check).not.toHaveBeenCalled();
    expect(queue[0][0]).toBe('idle');
    expect(queue[0][2]).toMatchObject({ timeout: 5000 });
    step();
    await done;
    expect(check).toHaveBeenCalledTimes(1);
  });

  it('falls back to setTimeout without requestIdleCallback, and runs once however often it is asked', async () => {
    const { win, queue, step } = fakeWin({ idle: false });
    const check = vi.fn(async () => {});
    const a = afterFirstPaint(check, { win });
    const b = afterFirstPaint(check, { win });
    expect(b).toBe(a);
    step();
    expect(queue[0][0]).toBe('timeout');
    step();
    await a;
    expect(check).toHaveBeenCalledTimes(1);
  });

  it('a check that throws is caught', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { win, step } = fakeWin();
    const done = afterFirstPaint(async () => { throw new Error('boom'); }, { win });
    step(); step();
    await expect(done).resolves.toBeUndefined();
    warn.mockRestore();
  });
});
