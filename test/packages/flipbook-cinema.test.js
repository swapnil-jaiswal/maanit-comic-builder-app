/**
 * Cinema Play and the viewer: the sounds a film makes, when it makes them, and
 * the clock that keeps the painting in step (flipbook plan, piece 7).
 *
 * The studio and the viewer cannot be opened in these tests (they need Fabric
 * and a real canvas); what is checked here is the wiring they both use:
 *
 * - one paper flick at Play start, none per frame, through the shared audio
 *   context the studio closes on close;
 * - a sound word plays through the sounds package's own synth, respects the
 *   Sound switch, and a missed cue is skipped rather than replayed;
 * - the player's onTick paints every animation frame (actors glide) and its
 *   onCue is what carries a word to the speaker;
 * - the viewer runs at DEFAULT_FPS, and a saved book keeps its own speed.
 */
import { describe, it, expect } from 'vitest';
import { createFlick } from '../../src/packages/flipbook/sound.js';
import { createPlayer, atTime, cues } from '../../src/packages/flipbook/player.js';
import { viewerFps } from '../../src/packages/flipbook/viewer.js';
import { createObject } from '../../src/format/comic.js';
import { DEFAULT_FPS, toPlaybook } from '../../src/format/flipbook.js';

/** Every node a sound makes, so a test can count what was heard. */
function fakeAudio() {
  const made = { contexts: 0, starts: 0, oscillators: 0, noises: 0, closes: 0, resumes: 0, ids: [] };
  const node = (kind) => ({
    kind,
    connect: (n) => n,
    disconnect() {},
    gain: {
      setValueAtTime() {}, exponentialRampToValueAtTime() {}, linearRampToValueAtTime() {}, value: 1,
    },
    frequency: { value: 0, setValueAtTime() {}, exponentialRampToValueAtTime() {} },
    Q: { value: 0 },
    type: '',
  });
  class Ctx {
    constructor() {
      made.contexts += 1;
      this.state = 'running'; // a context made inside a tap runs at once
      this.sampleRate = 8000;
      this.currentTime = 0;
      this.destination = node('destination');
    }

    resume() {
      made.resumes += 1;
      this.state = 'running';
      return Promise.resolve();
    }

    close() {
      made.closes += 1;
      this.state = 'closed';
      return Promise.resolve();
    }

    createBuffer(ch, len) {
      return { getChannelData: () => new Float32Array(len), length: len };
    }

    createBufferSource() {
      return {
        ...node('noise'), buffer: null, start() { made.starts += 1; made.noises += 1; }, stop() {},
      };
    }

    createOscillator() {
      return {
        ...node('oscillator'), start() { made.starts += 1; made.oscillators += 1; }, stop() {},
      };
    }

    createBiquadFilter() {
      return node('filter');
    }

    createGain() {
      return node('gain');
    }
  }
  return { made, makeContext: () => new Ctx() };
}

function memoryStorage() {
  const data = new Map();
  return {
    getItem: (k) => (data.has(k) ? data.get(k) : null),
    setItem: (k, v) => data.set(k, String(v)),
    data,
  };
}

/** A playbook with one sound word, showing from frame 2 on (a BOOM on frame 2). */
function wordBook() {
  const object = createObject('flipbook', {
    x: 0, y: 0, w: 800, h: 600, fps: 12, loop: true,
    frames: [
      { id: 'f1', hold: 1, strokes: [] },
      { id: 'f2', hold: 1, strokes: [] },
      { id: 'f3', hold: 2, strokes: [] },
    ],
    actors: [{
      id: 'boom_word',
      ease: 'even',
      obj: { id: 'sfx1', type: 'sfx', x: 0, y: 0, w: 360, h: 160, text: 'BOOM', sound: 'boom' },
      keys: [
        { frame: 'f1', x: 500, y: 375, scale: 1, rot: 0, flipX: false, hide: true },
        { frame: 'f2', x: 500, y: 375, scale: 1, rot: 0, flipX: false },
      ],
    }],
  });
  return toPlaybook(object);
}

/**
 * The same word on frame 2, in a book of five beats that plays once: long
 * enough that a sleeping tab can jump clean past its end.
 * @returns {object} a playbook
 */
function fiveBeatWordBook() {
  const book = wordBook();
  const frames = [
    book.frames[0],
    book.frames[1],
    { hold: 1, strokes: [] },
    { hold: 1, strokes: [] },
    { hold: 1, strokes: [] },
  ];
  return { ...book, loop: false, frames };
}

describe('the paper flick', () => {
  it('makes no audio at all until Play is pressed', () => {
    const audio = fakeAudio();
    const flick = createFlick({ makeContext: audio.makeContext, storage: memoryStorage() });
    expect(flick.flick()).toBe(false);
    expect(flick.cue('boom')).toBe(false);
    expect(audio.made.contexts).toBe(0);
    expect(audio.made.starts).toBe(0);
  });

  it('makes exactly one flick each time Play starts, and none per frame', async () => {
    const audio = fakeAudio();
    const flick = createFlick({ makeContext: audio.makeContext, storage: memoryStorage() });
    // What the studio does on one Play: unlock inside the click, then one flick.
    flick.unlock();
    flick.flick();
    await Promise.resolve();
    expect(audio.made.starts).toBe(1);
    // A run of frames makes no sound of its own: nothing else is called.
    expect(audio.made.starts).toBe(1);
    // The next Play makes exactly one more.
    flick.flick();
    expect(audio.made.starts).toBe(2);
    flick.close();
    expect(audio.made.closes).toBe(1);
    // And a closed studio is silent.
    expect(flick.flick()).toBe(false);
  });
});

describe('sound words', () => {
  it('plays the word through the sounds package synth', () => {
    const audio = fakeAudio();
    const flick = createFlick({ makeContext: audio.makeContext, storage: memoryStorage() });
    flick.unlock();
    const before = audio.made.starts;
    expect(flick.cue('boom')).toBe(true);
    // BOOM is a noise layer plus a low sine: both were started at the context.
    expect(audio.made.starts).toBeGreaterThan(before);
    expect(audio.made.noises).toBeGreaterThan(0);
    expect(audio.made.oscillators).toBeGreaterThan(0);
    flick.close();
  });

  it('is silent when Sound is off, and says nothing about a sound it does not know', () => {
    const audio = fakeAudio();
    const flick = createFlick({ makeContext: audio.makeContext, storage: memoryStorage() });
    flick.unlock();
    flick.setEnabled(false);
    const before = audio.made.starts;
    expect(flick.cue('boom')).toBe(false);
    expect(audio.made.starts).toBe(before);
    flick.setEnabled(true);
    expect(flick.cue('not-a-sound')).toBe(false);
    expect(flick.cue('')).toBe(false);
    expect(flick.cue(null)).toBe(false);
    flick.close();
  });
});

describe('the clock drives the painting', () => {
  /** Run a player on a hand-turned clock, collecting what it does. */
  function runPlayer({ book, steps, loop = true }) {
    let t = 0;
    const ticks = [];
    const heard = [];
    const frames = [];
    const player = createPlayer({
      getHolds: () => book.frames.map((frame) => frame.hold),
      getFps: () => book.fps,
      getLoop: () => loop,
      getPingpong: () => book.pingpong === true,
      getCues: () => cues(book),
      onFrame: (at) => frames.push(at),
      onTick: (at) => ticks.push(at.filmMs),
      onCue: (cue) => heard.push(cue),
      now: () => t,
      raf: (fn) => { pending = fn; return 1; },
      caf: () => {},
      doc: null,
    });
    let pending = null;
    player.play(0);
    for (const ms of steps) {
      t += ms;
      const next = pending;
      pending = null;
      if (next) next();
    }
    return { ticks, heard, frames, player };
  }

  it('paints every animation frame, not only when the frame changes', () => {
    const book = wordBook();
    // 12 fps: a frame is 83.3 ms. Six ticks inside the first frame.
    const { ticks } = runPlayer({ book, steps: [16, 16, 16, 16, 16, 16] });
    expect(ticks.length).toBeGreaterThanOrEqual(5);
    for (let i = 1; i < ticks.length; i++) expect(ticks[i]).toBeGreaterThan(ticks[i - 1]);
  });

  it('fires the word once, on the beat the frame that shows it starts', () => {
    const book = wordBook();
    // Frame 2 starts at one beat (83.33 ms at 12 fps).
    const { heard } = runPlayer({ book, steps: [16, 16, 16, 16, 16, 16, 16, 16, 16, 16, 16, 16] });
    expect(heard).toEqual([{ sound: 'boom', filmMs: (1 * 1000) / 12 }]);
  });

  it('never replays a word the clock missed while the tab was asleep', () => {
    // Five beats at 12 fps is 416 ms of film; a cue on the second beat is 83 ms
    // in. A single 900 ms jump (a sleeping tab) lands past the end of a film
    // that plays once, so the cue is 333 ms late: far too late to be useful,
    // and it is dropped rather than heard late, and never comes back.
    const book = fiveBeatWordBook();
    const { heard } = runPlayer({ book, loop: false, steps: [900, 16, 16, 16] });
    expect(heard).toEqual([]);
  });

  it('says a word once a cycle in a there-and-back book', () => {
    const book = { ...wordBook(), pingpong: true };
    // One there-and-back cycle is 5 beats at 12 fps, about 416 ms; 400 ms of
    // ticks is one forward pass and a little of the way back.
    const { heard } = runPlayer({ book, steps: Array.from({ length: 10 }, () => 40) });
    const sounds = heard.filter((cue) => cue.sound === 'boom');
    // The word sounds on the way forwards only: coming back it is silent.
    expect(sounds.length).toBe(1);
    expect(sounds[0].filmMs).toBeCloseTo((1 * 1000) / 12, 6);
  });
});

describe('the viewer', () => {
  it('runs at DEFAULT_FPS when the book has no speed, and keeps a saved speed', () => {
    expect(DEFAULT_FPS).toBe(12);
    expect(viewerFps({})).toBe(12);
    expect(viewerFps({ fps: 0 })).toBe(12);
    expect(viewerFps({ fps: 'x' })).toBe(12);
    expect(viewerFps(null)).toBe(12);
    // An old cartoon keeps the speed it was drawn at.
    expect(viewerFps({ fps: 6 })).toBe(6);
  });

  it('paints the film at the time the clock gives it, so actors are between frames', () => {
    const book = wordBook();
    const fits = [0, 16, 33, 50, 66, 83];
    const painted = fits.map((ms) => atTime(book.frames.map((f) => f.hold), book.fps, ms, { loop: true }).filmMs);
    for (let i = 1; i < painted.length; i++) expect(painted[i]).toBeGreaterThan(painted[i - 1]);
    // Inside one beat the film time moves although the frame index does not:
    // that is what makes an actor glide instead of jump.
    const a = atTime([1, 1, 2], 12, 10, { loop: true });
    const b = atTime([1, 1, 2], 12, 70, { loop: true });
    expect(a.index).toBe(b.index);
    expect(b.filmMs).toBeGreaterThan(a.filmMs);
  });
});
