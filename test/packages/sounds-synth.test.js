// @vitest-environment jsdom
/**
 * Piece 6: the sound synth (plan section 2.3).
 *
 * Every SOUND_ID is a short recipe built from oscillators and a seeded noise
 * buffer, so the reader plays sound words with no audio files and no network.
 * The same recipes are exported as an ES5 string (`SYNTH_SOURCE`) that the
 * published reader inlines, so that copy is checked here too: it must compile,
 * stay small, avoid anything a strict CSP or an old browser dislikes, and make
 * the same nodes as the module version.
 *
 * `SOUND_IDS` lives in src/format/look.js (piece 1). Until that piece merges we
 * compare against a stub copy of the same list; once look.js exists the test
 * uses the real one.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it, expect } from 'vitest';
import { RECIPES, play, SYNTH_SOURCE } from '../../src/packages/sounds/synth.js';

/** The SOUND_IDS list from the plan, used until src/format/look.js is merged. */
const STUB_SOUND_IDS = [
  'boom', 'zap', 'crash', 'pow', 'whoosh',
  'splat', 'ding', 'boing', 'zoom', 'pop',
];

/**
 * The real SOUND_IDS when piece 1 (format v4) has merged, else the stub.
 * The specifier is a variable so Vite does not try to resolve the missing file.
 * @returns {Promise<string[]>}
 */
async function soundIds() {
  const path = '../../src/format/look.js';
  try {
    const look = await import(/* @vite-ignore */ path);
    if (Array.isArray(look.SOUND_IDS) && look.SOUND_IDS.length > 0) return look.SOUND_IDS;
  } catch {
    // look.js is not on this base yet: fall back to the stub copy.
  }
  return STUB_SOUND_IDS;
}

/**
 * The only waveforms an OscillatorNode accepts. A browser throws a TypeError
 * for anything else, so the fake does too: a recipe that says 'saw' makes no
 * sound at all, and a mock that took any string would hide that.
 */
const WAVEFORMS = ['sine', 'square', 'sawtooth', 'triangle'];

/**
 * A fake AudioContext that records every node it makes. Nodes remember their
 * start/stop times and whether they were connected and disconnected, so the
 * tests can check the schedule and the cleanup without real audio.
 * @returns {{ ctx: object, created: object[] }}
 */
function fakeContext() {
  /** @type {object[]} */
  const created = [];

  /** @returns {object} an AudioParam stand-in that records nothing */
  function param(value) {
    return {
      value: value === undefined ? 1 : value,
      setValueAtTime() {},
      linearRampToValueAtTime() {},
      exponentialRampToValueAtTime() {},
    };
  }

  /**
   * Give a node the connect/disconnect surface and register it.
   * @param {object} node
   * @returns {object}
   */
  function track(node) {
    node.connected = [];
    node.disconnected = false;
    node.connect = (target) => { node.connected.push(target); };
    node.disconnect = () => { node.disconnected = true; };
    created.push(node);
    return node;
  }

  const ctx = {
    currentTime: 0,
    sampleRate: 44100,
    destination: { connect() {}, disconnect() {} },
    createOscillator() {
      const node = track({
        kind: 'oscillator',
        frequency: param(),
        onended: null,
        startTime: null,
        stopTime: null,
        start(time) { this.startTime = time; },
        stop(time) { this.stopTime = time; },
      });
      // `type` is a WebAudio enum: a browser refuses a name it does not know.
      let waveform = 'sine';
      Object.defineProperty(node, 'type', {
        get() { return waveform; },
        set(value) {
          if (!WAVEFORMS.includes(value)) throw new TypeError(`OscillatorNode.type: '${value}' is not a valid waveform`);
          waveform = value;
        },
      });
      return node;
    },
    createBufferSource() {
      return track({
        kind: 'buffer',
        buffer: null,
        onended: null,
        startTime: null,
        stopTime: null,
        start(time) { this.startTime = time; },
        stop(time) { this.stopTime = time; },
      });
    },
    createGain() {
      return track({ kind: 'gain', gain: param(1) });
    },
    createBiquadFilter() {
      return track({ kind: 'filter', type: '', frequency: param(), Q: param(1) });
    },
    createBuffer(channels, length, sampleRate) {
      const data = new Float32Array(length);
      return {
        numberOfChannels: channels,
        length,
        sampleRate,
        getChannelData() { return data; },
      };
    },
  };

  return { ctx, created };
}

/** @param {object[]} created @returns {object[]} */
function sourcesOf(created) {
  return created.filter((node) => node.kind === 'oscillator' || node.kind === 'buffer');
}

/** The volume the plan's UI taps use when none is given, as synth.js says. */
const MASTER_VOLUME = 0.6;

/**
 * The loudest the layers of one recipe are together, before the master: the
 * sum of the gains of the layers that are on at the same instant. A layer
 * attacks in 6 ms and only decays from there, so its own peak is its gain at
 * its start, and two layers peak together when their spans overlap.
 * @param {object} recipe
 * @returns {number}
 */
function peakGain(recipe) {
  const edges = [];
  for (const layer of recipe.layers) {
    const at = layer.at || 0;
    const dur = typeof layer.dur === 'number' ? layer.dur : recipe.dur - at;
    edges.push({ t: at, gain: layer.gain });
    edges.push({ t: at + dur, gain: -layer.gain });
  }
  // Two layers that merely touch are not on together: at one instant the one
  // that ends is counted as gone, so the ends (negative) are read first.
  edges.sort((a, b) => a.t - b.t || a.gain - b.gain);
  let now = 0;
  let peak = 0;
  for (const edge of edges) {
    now += edge.gain;
    if (now > peak) peak = now;
  }
  return peak;
}

describe('sound recipes', () => {
  it('has exactly one recipe per SOUND_ID', async () => {
    const ids = await soundIds();
    // Sorted, so this checks the set of ids, not the order look.js lists them in.
    expect(Object.keys(RECIPES).sort()).toEqual([...ids].sort());
  });

  it('never uses Math.random: the noise is a seeded LCG', () => {
    const text = readFileSync(join(process.cwd(), 'src/packages/sounds/synth.js'), 'utf8');
    expect(text).not.toMatch(/Math\s*\.\s*random/);
  });

  it('names every tone with a waveform an OscillatorNode accepts', () => {
    // 'saw' is the name of the Python idea of a sawtooth, not WebAudio's: a
    // recipe that says it throws inside createOscillator and plays nothing.
    for (const [id, recipe] of Object.entries(RECIPES)) {
      for (const layer of recipe.layers) {
        if (layer.src === 'noise') continue;
        expect(WAVEFORMS, `${id} layer uses '${layer.src}'`).toContain(layer.src);
      }
    }
  });

  it('keeps the layers of every recipe inside the master, so nothing clips', () => {
    // The master gain is 0.6: whatever the layers add up to is quieter by that
    // much. A summed peak above 1 / 0.6 (1.667) is past full scale, and a
    // laptop speaker turns that into a crackle instead of a sound. WHOOSH used
    // to sum to 3 (1.8 through the master) and clipped on the review's laptop.
    const ceiling = 1 / MASTER_VOLUME;
    for (const [id, recipe] of Object.entries(RECIPES)) {
      expect(peakGain(recipe), id).toBeLessThanOrEqual(ceiling);
      // And through the master the peak the speaker sees is inside full scale.
      expect(peakGain(recipe) * MASTER_VOLUME, id).toBeLessThanOrEqual(1);
    }
  });

  it('gives no single layer more gain than the whole scale', () => {
    for (const [id, recipe] of Object.entries(RECIPES)) {
      for (const layer of recipe.layers) expect(layer.gain, id).toBeLessThanOrEqual(1);
    }
  });

  it('inlines the same recipe table into the reader, so both copies clip alike', () => {
    // The ES5 copy is made from this table, so a layer lowered here is lowered
    // there too: there is one set of recipes, pasted twice.
    expect(SYNTH_SOURCE).toContain(JSON.stringify(RECIPES));
  });
});

describe('play', () => {
  it('plays every recipe for at most 1.2 s and stops every node', () => {
    for (const id of Object.keys(RECIPES)) {
      const { ctx, created } = fakeContext();
      const duration = play(ctx, id, { volume: 0.5 });

      expect(duration).toBeGreaterThan(0);
      expect(duration).toBeLessThanOrEqual(1.2);

      const sources = sourcesOf(created);
      expect(sources.length).toBeGreaterThan(0);
      // Every node that makes sound is started and stopped inside the recipe.
      for (const source of sources) {
        expect(source.startTime).not.toBeNull();
        expect(source.stopTime).not.toBeNull();
        expect(source.stopTime).toBeGreaterThanOrEqual(source.startTime);
        expect(source.stopTime - source.startTime).toBeLessThanOrEqual(1.2 + 1e-9);
      }

      // Gains and filters cannot stop, so running the sources' ends must free them.
      for (const source of sources) source.onended();
      for (const node of created) expect(node.disconnected).toBe(true);
    }
  });

  it('returns 0 and creates nothing for an unknown id', () => {
    const { ctx, created } = fakeContext();
    expect(play(ctx, 'not-a-sound')).toBe(0);
    expect(created).toHaveLength(0);
  });

  it('gives ZAP its sawtooth oscillator, the waveform a browser can make', () => {
    const { ctx, created } = fakeContext();
    expect(play(ctx, 'zap')).toBeGreaterThan(0);
    const oscillators = sourcesOf(created).filter((node) => node.kind === 'oscillator');
    expect(oscillators).toHaveLength(1);
    expect(oscillators[0].type).toBe('sawtooth');
  });

  it('returns 0 for a name that only Object.prototype has', () => {
    // A plain `RECIPES[id]` finds Object.prototype's own keys, so 'constructor'
    // would be a "recipe" with no layers and throw instead of returning 0.
    for (const id of ['constructor', 'toString', 'hasOwnProperty', '__proto__', 'valueOf']) {
      const { ctx, created } = fakeContext();
      expect(play(ctx, id)).toBe(0);
      expect(created).toHaveLength(0);
    }
  });
});

describe('SYNTH_SOURCE', () => {
  it('compiles as a function body', () => {
    expect(() => new Function(SYNTH_SOURCE)).not.toThrow();
  });

  it('is ES5 only and fetches nothing', () => {
    expect(SYNTH_SOURCE).not.toMatch(/=>|\blet\b|\bconst\b|class |fetch|XMLHttpRequest|https?:/);
  });

  it('is shorter than 6000 characters', () => {
    expect(SYNTH_SOURCE.length).toBeLessThan(6000);
  });

  it('defines csPlaySound and plays boom', () => {
    const win = {};
    new Function('window', SYNTH_SOURCE)(win);
    expect(typeof win.csPlaySound).toBe('function');

    const { ctx, created } = fakeContext();
    expect(win.csPlaySound(ctx, 'boom')).toBeGreaterThan(0);
    expect(created.length).toBeGreaterThan(0);
    expect(sourcesOf(created).length).toBeGreaterThan(0);
  });

  it('plays every id in the reader, ZAP included, with a waveform a browser accepts', () => {
    const win = {};
    new Function('window', SYNTH_SOURCE)(win);
    for (const id of Object.keys(RECIPES)) {
      expect(() => win.csPlaySound(fakeContext().ctx, id), id).not.toThrow();
    }
    const { ctx, created } = fakeContext();
    win.csPlaySound(ctx, 'zap');
    const oscillators = sourcesOf(created).filter((node) => node.kind === 'oscillator');
    expect(oscillators).toHaveLength(1);
    expect(oscillators[0].type).toBe('sawtooth');
  });

  it('gives every id the same duration as the module', () => {
    const win = {};
    new Function('window', SYNTH_SOURCE)(win);
    for (const id of Object.keys(RECIPES)) {
      const { ctx } = fakeContext();
      expect(win.csPlaySound(ctx, id)).toBe(play(fakeContext().ctx, id));
    }
  });

  it('returns 0 in the reader for a name that only Object.prototype has', () => {
    const win = {};
    new Function('window', SYNTH_SOURCE)(win);
    for (const id of ['constructor', 'toString', 'hasOwnProperty', '__proto__', 'valueOf']) {
      const { ctx, created } = fakeContext();
      expect(win.csPlaySound(ctx, id)).toBe(0);
      expect(created).toHaveLength(0);
    }
  });
});
