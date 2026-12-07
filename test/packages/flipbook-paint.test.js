import { describe, it, expect } from 'vitest';
import { fitStage, drawFrame, poseAt, paintAt } from '../../src/packages/flipbook/draw.js';
import { frameAtTime, atTime, beat, playOrder, cues, createPlayer } from '../../src/packages/flipbook/player.js';

/** A fake 2D context that records what is drawn, like flipbook-playback's. */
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

/** A stand-in for a rasterised sprite: the painters only draw it. */
function sprite(name) {
  return { name, width: 160, height: 160 };
}

/**
 * Four frames of drawings: pen strokes on frames 0 and 2, holds 1 1 2 1 at
 * 6 a second, so the film is 833 ms long.
 */
function book(over = {}) {
  return {
    fps: 6,
    loop: true,
    pingpong: false,
    frames: [
      { hold: 1, strokes: [{ color: '#e53935', width: 10, points: [0, 0, 1000, 750] }] },
      { hold: 1, strokes: [] },
      { hold: 2, strokes: [{ color: '#1e88e5', width: 4, points: [500, 375] }] },
      { hold: 1, strokes: [] },
    ],
    actors: [],
    ...over,
  };
}

function sticker(over = {}) {
  return {
    w: 160,
    h: 160,
    ease: 'even',
    sound: null,
    keys: [
      { f: 0, x: 100, y: 600, scale: 1, rot: 0, flipX: false, sprite: 'a1:art' },
      { f: 3, x: 800, y: 600, scale: 1, rot: 0, flipX: false, sprite: 'a1:art' },
    ],
    ...over,
  };
}

function spritesFor(map) {
  return (key) => (Object.prototype.hasOwnProperty.call(map, key) ? map[key] : null);
}

describe('beat', () => {
  it('counts whole beats from the elapsed time, so the speed is exact', () => {
    expect(beat(6, 0)).toBe(0);
    expect(beat(6, 166)).toBe(0);
    expect(beat(6, 167)).toBe(1);
    expect(beat(6, 333)).toBe(1);
    expect(beat(6, 833)).toBe(4);
    expect(beat(12, 83)).toBe(0);
    expect(beat(12, 84)).toBe(1);
    expect(beat(2, 1000)).toBe(2);
  });

  it('never goes backwards for a negative or missing time', () => {
    expect(beat(6, -50)).toBe(0);
    expect(beat(6)).toBe(0);
  });
});

describe('playOrder', () => {
  it('plays the frames straight through when pingpong is off', () => {
    expect(playOrder([1, 1, 1, 1], false)).toEqual({ frames: [0, 1, 2, 3], beats: 4 });
    expect(playOrder([1, 2, 3], false)).toEqual({ frames: [0, 1, 2], beats: 6 });
  });

  it('goes there and back without repeating the end frames', () => {
    expect(playOrder([1, 1, 1, 1], true)).toEqual({ frames: [0, 1, 2, 3, 2, 1], beats: 6 });
    expect(playOrder([1, 2, 1], true)).toEqual({ frames: [0, 1, 2, 1], beats: 6 });
    expect(playOrder([1, 3, 1, 2], true)).toEqual({ frames: [0, 1, 2, 3, 2, 1], beats: 11 });
  });

  it('a one-frame cartoon is one frame, and it is never zero beats long', () => {
    expect(playOrder([2], true)).toEqual({ frames: [0], beats: 2 });
    expect(playOrder([1], false)).toEqual({ frames: [0], beats: 1 });
    expect(playOrder([], true)).toEqual({ frames: [0], beats: 1 });
  });
});

describe('atTime', () => {
  const holds = [1, 1, 2, 1];

  it('reads the acceptance cartoon: 0, 100, 250, 400, 600, 700 and 833 ms', () => {
    const at = (ms) => atTime(holds, 6, ms, { loop: false });
    expect([0, 100, 250, 400, 600, 700, 833].map((ms) => at(ms).index)).toEqual([0, 0, 1, 2, 2, 3, 3]);
    // The held frame is in the same place at 400 and 600 ms.
    expect(at(400).filmMs).toBeCloseTo(400, 6);
    expect(at(600).filmMs).toBeCloseTo(600, 6);
    expect(at(833).done).toBe(false);
    expect(at(900).done).toBe(true);
    expect(at(900).index).toBe(3);
  });

  it('gives the whole film time, not just the frame time, so actors move smoothly', () => {
    expect(atTime(holds, 6, 100, { loop: false }).filmMs).toBeCloseTo(100, 6);
    expect(atTime(holds, 6, 100, { loop: false }).filmBeat).toBeCloseTo(0.6, 6);
    expect(atTime(holds, 6, 100, { loop: false }).beat).toBe(0);
    expect(atTime(holds, 6, 250, { loop: false }).filmMs).toBeCloseTo(250, 6);
  });

  it('loops round after the last frame and starts again at the beginning', () => {
    const after = atTime(holds, 6, 900, { loop: true });
    expect(after.index).toBe(0);
    expect(after.filmMs).toBeCloseTo(66.6667, 3);
    expect(after.done).toBe(false);
  });

  it('runs there and back exactly as it ran forwards', () => {
    const four = [1, 1, 1, 1];
    const at = (ms) => atTime(four, 4, ms, { loop: true, pingpong: true });
    expect([0, 250, 500, 750].map((ms) => at(ms).index)).toEqual([0, 1, 2, 3]);
    expect([0, 250, 500, 750].map((ms) => Math.round(at(ms).filmMs))).toEqual([0, 250, 500, 750]);
    // The way back shows the same middle frames with the film time mirrored.
    expect([1000, 1250].map((ms) => at(ms).index)).toEqual([2, 1]);
    expect(Math.round(at(1000).filmMs)).toBe(750);
    expect(Math.round(at(1250).filmMs)).toBe(500);
    expect(at(1500).index).toBe(0);
    expect(at(1500).filmMs).toBeCloseTo(0, 6);
  });

  it('finishes a there-and-back cartoon once when Loop is off', () => {
    const at = atTime([1, 1, 1, 1], 4, 1500, { loop: false, pingpong: true });
    expect(at.done).toBe(true);
    expect(at.index).toBe(1); // the last frame the way back shows
  });

  it('agrees with frameAtTime frame for frame when pingpong is off', () => {
    const lists = [[1, 1, 1], [1, 2, 3], [3, 1], [1, 1, 1, 1, 1]];
    for (const list of lists) {
      for (const loop of [true, false]) {
        for (let ms = 0; ms <= 3000; ms += 17) {
          for (const fps of [2, 6, 12]) {
            const old = frameAtTime(list, fps, ms, loop);
            const now = atTime(list, fps, ms, { loop });
            expect({ index: now.index, done: now.done }).toEqual(old);
          }
        }
      }
    }
  });
});

describe('cues', () => {
  it('makes one cue for a sound word that goes from hidden to shown', () => {
    const word = {
      w: 120,
      h: 60,
      ease: 'even',
      sound: 'boom',
      keys: [
        { f: 0, x: 500, y: 200, scale: 1, rot: 0, flipX: false, hide: true, sprite: 'a2:word' },
        { f: 2, x: 500, y: 200, scale: 1, rot: 0, flipX: false, sprite: 'a2:word' },
        { f: 3, x: 500, y: 200, scale: 1, rot: 0, flipX: false, hide: true, sprite: 'a2:word' },
      ],
    };
    const list = cues(book({ actors: [word] }));
    expect(list).toHaveLength(1);
    expect(list[0].sound).toBe('boom');
    expect(list[0].actor).toBe(0);
    expect(list[0].filmBeat).toBe(2);
    expect(list[0].filmMs).toBeCloseTo(333.333, 3); // frame 3 starts at 333 ms
  });

  it('counts a word that is already showing on the first frame, and ignores silent actors', () => {
    const word = {
      w: 120,
      h: 60,
      ease: 'even',
      sound: 'pop',
      keys: [
        { f: 0, x: 500, y: 200, scale: 1, rot: 0, flipX: false, sprite: 'a3:word' },
        { f: 3, x: 500, y: 200, scale: 1, rot: 0, flipX: false, hide: true, sprite: 'a3:word' },
      ],
    };
    const list = cues(book({ actors: [word, sticker()] }));
    expect(list).toHaveLength(1);
    expect(list[0].sound).toBe('pop');
    expect(list[0].filmMs).toBe(0);
  });

  it('a word hidden the whole time makes no cue, and a broken book makes none either', () => {
    const word = {
      w: 120,
      h: 60,
      ease: 'even',
      sound: 'boom',
      keys: [{ f: 0, x: 500, y: 200, scale: 1, rot: 0, flipX: false, hide: true, sprite: 'a2:word' }],
    };
    expect(cues(book({ actors: [word] }))).toEqual([]);
    expect(cues(null)).toEqual([]);
    expect(cues(book())).toEqual([]);
  });
});

describe('poseAt', () => {
  const moving = book({
    actors: [sticker({ keys: [
      { f: 0, x: 100, y: 600, scale: 1, rot: 0, flipX: false, sprite: 'a1:art' },
      { f: 3, x: 800, y: 600, scale: 2, rot: 90, flipX: true, sprite: 'a1:art' },
    ] })],
  });

  it('tweens by time, holds included: straight for a key every frame', () => {
    expect(poseAt(moving, 0, 0).x).toBeCloseTo(100, 6);
    // Keys on frames 0 and 3, so 4 beats at 6 a second: halfway is 333 ms.
    expect(poseAt(moving, 0, 333.3333).x).toBeCloseTo(450, 3);
    expect(poseAt(moving, 0, 666.6667).x).toBeCloseTo(800, 6);
    expect(poseAt(moving, 0, 333.3333).scale).toBeCloseTo(1.5, 3);
    expect(poseAt(moving, 0, 333.3333).rot).toBeCloseTo(45, 3);
  });

  it('switches the picture and the mirroring at the key, not halfway', () => {
    const two = book({ actors: [sticker({ keys: [
      { f: 0, x: 100, y: 600, scale: 1, rot: 0, flipX: false, sprite: 'a1:art' },
      { f: 2, x: 700, y: 600, scale: 1, rot: 0, flipX: true, sprite: 'a1:happy' },
    ] })] });
    expect(poseAt(two, 0, 100).sprite).toBe('a1:art');
    expect(poseAt(two, 0, 100).flipX).toBe(false);
    expect(poseAt(two, 0, 400).sprite).toBe('a1:happy');
    expect(poseAt(two, 0, 400).flipX).toBe(true);
  });

  it('eases evenly or gently', () => {
    const even = book({ actors: [sticker()] });
    const gentle = book({ actors: [sticker({ ease: 'gentle' })] });
    // A quarter of the way along four beats is 167 ms; gentle eases with a smooth step.
    expect(poseAt(even, 0, 166.6667).x).toBeCloseTo(275, 0);
    expect(poseAt(gentle, 0, 166.6667).x).toBeCloseTo(100 + 700 * 0.15625, 0);
  });

  it('hides an actor before its first key, and after a hide key until the next one', () => {
    const late = book({ actors: [sticker({ keys: [
      { f: 1, x: 100, y: 600, scale: 1, rot: 0, flipX: false, sprite: 'a1:art' },
      { f: 2, x: 800, y: 600, scale: 1, rot: 0, flipX: false, sprite: 'a1:art' },
    ] })] });
    expect(poseAt(late, 0, 0).hide).toBe(true);
    expect(poseAt(late, 0, 167).hide).toBe(false);

    const blink = book({ actors: [sticker({ keys: [
      { f: 0, x: 100, y: 600, scale: 1, rot: 0, flipX: false, sprite: 'a1:art' },
      { f: 1, x: 400, y: 600, scale: 1, rot: 0, flipX: false, hide: true, sprite: 'a1:art' },
      { f: 3, x: 800, y: 600, scale: 1, rot: 0, flipX: false, sprite: 'a1:art' },
    ] })] });
    expect(poseAt(blink, 0, 300).hide).toBe(true); // no tweening across the gap
    expect(poseAt(blink, 0, 650).hide).toBe(true); // right up to the next key
    expect(poseAt(blink, 0, 667).hide).toBe(false); // frame 4 starts at beat 4
  });

  it('always hands back usable numbers, even for a missing actor', () => {
    const nothing = poseAt(book(), 0, 0);
    expect(nothing.hide).toBe(true);
    for (const field of ['x', 'y', 'scale', 'rot']) expect(Number.isFinite(nothing[field])).toBe(true);
    expect(nothing.flipX).toBe(false);
    expect(() => poseAt(null, 3, 500)).not.toThrow();
  });
});

describe('paintAt', () => {
  it('paints a drawings-only book exactly as drawFrame does', () => {
    const one = book();
    const fit = fitStage(800, 300);
    const plain = fakeCtx();
    drawFrame(plain, one.frames[2], fit, { paper: '#ffffff' });
    const painted = fakeCtx();
    paintAt(painted, one, 400, fit, { paper: '#ffffff' });
    expect(painted.calls).toEqual(plain.calls);
  });

  it('paints the paper, then the frame showing, then the actors, clipped to the stage', () => {
    const withActor = book({ actors: [sticker()] });
    const ctx = fakeCtx();
    const fit = fitStage(400, 300);
    paintAt(ctx, withActor, 0, fit, { paper: '#ffffff', sprites: spritesFor({ 'a1:art': sprite('a1:art') }) });
    const names = ctx.calls.map((c) => c[0]);
    expect(ctx.calls[0]).toEqual(['save']);
    expect(ctx.calls[names.indexOf('fillRect')]).toEqual(['fillRect', 0, 0, 400, 300]);
    const drawn = names.indexOf('drawImage');
    expect(drawn).toBeGreaterThan(names.lastIndexOf('stroke'));
    // The actor's clip comes after the drawings.
    expect(names.indexOf('rect', names.lastIndexOf('restore') - 20)).toBeLessThan(drawn);
    // Centred on (100, 600) in stage units, 160 x 160 * 0.4 fit scale.
    expect(ctx.calls).toContainEqual(['translate', 40, 240]);
    expect(ctx.calls).toContainEqual(['drawImage', expect.anything(), -32, -32, 64, 64]);
  });

  it('skips an actor with no picture or a hidden pose, and draws later actors over earlier ones', () => {
    const actors = [
      sticker({ keys: [{ f: 0, x: 100, y: 600, scale: 1, rot: 0, flipX: false, sprite: 'a1:art' }] }),
      sticker({ keys: [{ f: 0, x: 200, y: 600, scale: 1, rot: 0, flipX: false, hide: true, sprite: 'a2:art' }] }),
      sticker({ keys: [{ f: 0, x: 300, y: 600, scale: 1, rot: 0, flipX: false, sprite: 'a3:art' }] }),
    ];
    const withActors = book({ actors });
    const ctx = fakeCtx();
    const fit = fitStage(400, 300);
    paintAt(ctx, withActors, 0, fit, { sprites: spritesFor({ 'a1:art': sprite('a1:art'), 'a3:art': sprite('a3:art') }) });
    const images = ctx.calls.filter((c) => c[0] === 'drawImage');
    expect(images).toHaveLength(2);
    expect(images[0][1].name).toBe('a1:art');
    expect(images[1][1].name).toBe('a3:art');

    const none = fakeCtx();
    paintAt(none, withActors, 0, fit, { sprites: () => null });
    expect(none.calls.filter((c) => c[0] === 'drawImage')).toEqual([]);

    const noSprites = fakeCtx();
    paintAt(noSprites, withActors, 0, fit);
    expect(noSprites.calls.filter((c) => c[0] === 'drawImage')).toEqual([]);
  });

  it('never draws the actor over the letterbox bars', () => {
    const withActor = book({ actors: [sticker({ keys: [{ f: 0, x: 500, y: 375, scale: 4, rot: 0, flipX: false, sprite: 'a1:art' }] })] });
    const ctx = fakeCtx();
    paintAt(ctx, withActor, 0, fitStage(800, 300), { sprites: spritesFor({ 'a1:art': sprite('a1:art') }) });
    const names = ctx.calls.map((c) => c[0]);
    const lastClip = names.lastIndexOf('clip');
    expect(names.indexOf('drawImage')).toBeGreaterThan(lastClip);
    expect(ctx.calls[names.indexOf('rect', lastClip - 1)]).toEqual(['rect', 200, 0, 400, 300]);
  });
});

describe('squash and stretch (parent-approved extra, off by default)', () => {
  /** A ball that falls onto the ground and bounces back up. */
  function ball(over = {}) {
    return book({
      actors: [sticker({
        w: 100,
        h: 100,
        keys: [
          { f: 0, x: 500, y: 100, scale: 1, rot: 0, flipX: false, sprite: 'b:art' },
          { f: 1, x: 500, y: 400, scale: 1, rot: 0, flipX: false, sprite: 'b:art' },
          { f: 2, x: 500, y: 700, scale: 1, rot: 0, flipX: false, sprite: 'b:art' },
          { f: 3, x: 500, y: 400, scale: 1, rot: 0, flipX: false, sprite: 'b:art' },
        ],
        ...over,
      })],
    });
  }

  /** The squash scale the painter used, from the recorded canvas calls. */
  function scaleOf(ctx) {
    const scales = ctx.calls.filter((c) => c[0] === 'scale');
    return scales.length ? { x: scales[scales.length - 1][1], y: scales[scales.length - 1][2] } : null;
  }

  function paint(theBook, filmMs) {
    const ctx = fakeCtx();
    paintAt(ctx, theBook, filmMs, fitStage(400, 300), { sprites: spritesFor({ 'b:art': sprite('b:art') }) });
    return ctx;
  }

  it('squashes on the beat it lands, about the bottom centre, and eases back over two beats', () => {
    // Frame 2 starts at beat 2 = 333 ms at 6 a second: the ball stops falling there.
    const contact = scaleOf(paint(ball({ squash: true }), 333.34));
    expect(contact.x).toBeCloseTo(1.15, 2);
    expect(contact.y).toBeCloseTo(0.85, 2);

    const quarter = scaleOf(paint(ball({ squash: true }), 333.34 + 83.33));
    expect(quarter.y).toBeGreaterThan(0.85);
    expect(quarter.y).toBeLessThan(1);

    const settled = scaleOf(paint(ball({ squash: true }), 333.34 + 400));
    expect(settled.y).toBeCloseTo(1, 2);
    expect(settled.x).toBeCloseTo(1, 2);
  });

  it('the bottom of the actor stays put while it squashes', () => {
    const ctx = paint(ball({ squash: true }), 333.34);
    const names = ctx.calls.map((c) => c[0]);
    const bottom = names.indexOf('translate', names.indexOf('scale'));
    // 100 x 100 at fit scale 0.4 is 40 tall, so its bottom centre is 20 below the centre.
    expect(ctx.calls[bottom]).toEqual(['translate', 0, 20]);
    // The pivot is undone before the picture is drawn, so the ground stays put.
    expect(ctx.calls[names.indexOf('drawImage') - 1]).toEqual(['translate', 0, -20]);
  });

  it('stretches a little while it moves fast, and never more than 1.1', () => {
    // Halfway between two keys: 300 stage units a beat.
    const fast = scaleOf(paint(ball({ squash: true }), 250));
    expect(fast.y).toBeGreaterThan(1);
    expect(fast.y).toBeLessThanOrEqual(1.1 + 1e-9);
    expect(fast.x).toBeLessThan(1);
  });

  it('changes nothing at all when the flag is off or absent', () => {
    for (const filmMs of [0, 100, 250, 333.34, 500, 700]) {
      const off = paint(ball(), filmMs);
      const missing = paint(ball({ squash: undefined }), filmMs);
      const on = paint(ball({ squash: true }), filmMs);
      expect(scaleOf(off)).toEqual({ x: 1, y: 1 }); // only the flip scale is drawn
      expect(off.calls).toEqual(missing.calls);
      if (filmMs === 0) expect(on.calls.length).toBeGreaterThan(off.calls.length);
    }
  });
});

describe('createPlayer with cues and ticks', () => {
  function fakeClock() {
    let t = 0;
    let next = 1;
    const queue = new Map();
    return {
      doc: { hidden: false, addEventListener() {}, removeEventListener() {} },
      now: () => t,
      raf: (fn) => { const id = next++; queue.set(id, fn); return id; },
      caf: (id) => queue.delete(id),
      pending: () => queue.size,
      advance(ms) {
        t += ms;
        const due = [...queue.entries()];
        queue.clear();
        for (const [, fn] of due) fn(t);
      },
    };
  }

  const holds = [1, 1, 2, 1];
  const word = {
    w: 120, h: 60, ease: 'even', sound: 'boom',
    keys: [
      { f: 0, x: 500, y: 200, scale: 1, rot: 0, flipX: false, hide: true, sprite: 'w:word' },
      { f: 2, x: 500, y: 200, scale: 1, rot: 0, flipX: false, sprite: 'w:word' },
      { f: 3, x: 500, y: 200, scale: 1, rot: 0, flipX: false, hide: true, sprite: 'w:word' },
    ],
  };
  const withWord = book({ actors: [word] });

  function makePlayer(clock, { loop = false, pingpong = false } = {}) {
    const shown = [];
    const ticks = [];
    const fired = [];
    const player = createPlayer({
      getHolds: () => holds,
      getFps: () => 6,
      getLoop: () => loop,
      getPingpong: () => pingpong,
      getCues: () => cues(withWord),
      onFrame: (i) => shown.push(i),
      onTick: (at) => ticks.push(at),
      onCue: (cue) => fired.push(cue),
      now: clock.now,
      raf: clock.raf,
      caf: clock.caf,
      doc: clock.doc,
    });
    return { player, shown, ticks, fired };
  }

  it('draws on every tick and reports the frame changes as before', () => {
    const clock = fakeClock();
    const { player, shown, ticks } = makePlayer(clock);
    player.play();
    clock.advance(100);
    clock.advance(100);
    expect(shown).toEqual([0, 1]);
    expect(ticks.length).toBeGreaterThanOrEqual(3);
    expect(ticks[ticks.length - 1].filmMs).toBeCloseTo(200, 6);
    expect(ticks[ticks.length - 1].elapsedMs).toBeCloseTo(200, 6);
    expect(ticks[ticks.length - 1].index).toBe(1);
    player.stop();
  });

  it('fires the sound word once, on the beat the word appears', () => {
    const clock = fakeClock();
    const { player, fired } = makePlayer(clock);
    player.play();
    for (let i = 0; i < 20; i++) clock.advance(20);
    expect(fired).toHaveLength(1);
    expect(fired[0].sound).toBe('boom');
    expect(fired[0].filmMs).toBeCloseTo(333.333, 3);
    player.stop();
  });

  it('skips a cue that is more than a quarter second late', () => {
    const clock = fakeClock();
    const { player, fired } = makePlayer(clock);
    player.play();
    clock.advance(700); // one long stall: the 333 ms cue is 367 ms late
    expect(fired).toEqual([]);
    player.stop();
  });

  it('a there-and-back cartoon sounds its word once a cycle, on the way forward', () => {
    const clock = fakeClock();
    const { player, fired } = makePlayer(clock, { loop: true, pingpong: true });
    player.play();
    for (let i = 0; i < 80; i++) clock.advance(20); // 1.6 s: one full 1.33 s cycle
    expect(fired).toHaveLength(1);
    for (let i = 0; i < 40; i++) clock.advance(20); // on to 2.4 s: the second cycle's word
    expect(fired).toHaveLength(2);
    player.stop();
  });
});
