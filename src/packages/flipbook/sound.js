/**
 * The flipbook's sounds (plan section 9): one paper flick when Play starts, and
 * the sound words a flipbook's cues ask for, made by the browser itself, so
 * there is no sound file and no licence to track.
 *
 * Rules that matter to children and to browsers:
 * - Nothing is opened and nothing is heard until the first click on Play
 *   (browser autoplay rules, and opening the studio stays silent).
 * - One audio context and one noise buffer are made, then reused; the sound
 *   words come from the sounds package's own synth recipes.
 * - If the browser refuses audio the cartoon still plays, silently.
 * - A frame makes no sound of its own: at 12 frames a second a flick per frame
 *   buzzes and drowns out the sound words (plan decision 13).
 */
import { play as playSound } from '../sounds/synth.js';

/** Where the Sound switch is remembered on the device. */
export const SOUND_KEY = 'comic-studio.flipbook.sound';

/** How long one flick lasts, in seconds. */
const FLICK_SECONDS = 0.03;
/** The quietest point a fade may reach (an exponential ramp cannot reach 0). */
const SILENCE = 0.0001;
/** How loud a flick starts: gentle, since it plays several times a second. */
const FLICK_GAIN = 0.15;

/**
 * Make the flick sound player.
 *
 * @param {{ makeContext?: () => any, storage?: object }} [options]
 *   `makeContext` and `storage` are replaced in tests.
 * @returns {{ enabled: boolean, setEnabled: (on: boolean) => void, unlock: () => void,
 *   flick: () => boolean, cue: (sound: string) => boolean, close: () => void }}
 */
export function createFlick({ makeContext, storage } = {}) {
  const make = typeof makeContext === 'function'
    ? makeContext
    : () => new (window.AudioContext || window.webkitAudioContext)();
  const store = storage === undefined ? safeStorage() : storage;

  let enabled = readEnabled(store);
  /** @type {any} */
  let context = null;
  /** @type {any} */
  let noise = null;
  /** How many flicks have started, so unlock() knows whether the first frame made one. */
  let flicks = 0;

  /** @param {boolean} on */
  function setEnabled(on) {
    enabled = !!on;
    writeEnabled(store, enabled);
  }

  /**
   * Called inside a click: make the context and the noise buffer once, and
   * wake a suspended context.
   *
   * Waking happens on a promise, so the flick for the first frame would be
   * lost if it were only played by the caller: after the resume settles, one
   * flick is played here unless the caller's first frame already made one.
   */
  function unlock() {
    if (!context) {
      try {
        context = make();
      } catch {
        context = null;
        return;
      }
    }
    if (!noise) {
      try {
        const rate = Number(context.sampleRate) > 0 ? Number(context.sampleRate) : 44100;
        const length = Math.max(1, Math.round(rate * FLICK_SECONDS));
        const buffer = context.createBuffer(1, length, rate);
        const data = buffer.getChannelData(0);
        for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
        noise = buffer;
      } catch {
        noise = null;
      }
    }
    try {
      if (context.state === 'suspended') {
        const played = flicks;
        const woken = context.resume();
        const playOnce = () => {
          if (flicks === played) flick();
        };
        if (woken && typeof woken.then === 'function') woken.then(playOnce, () => {});
        else playOnce();
      }
    } catch {
      // Refused: the cartoon plays silently.
    }
  }

  /** Play one quiet burst. @returns {boolean} true if a sound started. */
  function flick() {
    if (!enabled || !context || !noise) return false;
    if (context.state !== 'running') return false;
    try {
      const at = Number(context.currentTime) || 0;
      const source = context.createBufferSource();
      source.buffer = noise;
      const filter = context.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.value = 2000;
      filter.Q.value = 0.7;
      const gain = context.createGain();
      gain.gain.setValueAtTime(FLICK_GAIN, at);
      gain.gain.exponentialRampToValueAtTime(SILENCE, at + FLICK_SECONDS);
      source.connect(filter);
      filter.connect(gain);
      gain.connect(context.destination);
      flicks += 1;
      source.start();
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Play one sound word (a flipbook cue) through the sounds package's synth.
   *
   * The cue comes from the clock, not a timer, and a cue the clock skipped as
   * too late never gets here, so a word is never replayed late. Muted means
   * silent, exactly like the flick.
   * @param {string} sound one of the SOUND_IDs
   * @returns {boolean} true if a sound started
   */
  function cue(sound) {
    if (!enabled || !context || !noise) return false;
    if (typeof sound !== 'string' || !sound) return false;
    if (context.state !== 'running') return false;
    try {
      return playSound(context, sound) > 0;
    } catch {
      return false;
    }
  }

  /** Close the audio context once and forget it. */
  function close() {
    const old = context;
    context = null;
    noise = null;
    if (!old) return;
    try {
      const closed = old.close();
      if (closed && typeof closed.catch === 'function') closed.catch(() => {});
    } catch {
      // Already gone.
    }
  }

  return {
    get enabled() {
      return enabled;
    },
    setEnabled,
    unlock,
    flick,
    cue,
    close,
  };
}

/** The page's own storage, or null where it is blocked (private mode). */
function safeStorage() {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

/** @param {object | null} store @returns {boolean} */
function readEnabled(store) {
  try {
    if (!store || typeof store.getItem !== 'function') return true;
    return store.getItem(SOUND_KEY) !== '0';
  } catch {
    return true;
  }
}

/** @param {object | null} store @param {boolean} on */
function writeEnabled(store, on) {
  try {
    if (!store || typeof store.setItem !== 'function') return;
    store.setItem(SOUND_KEY, on ? '1' : '0');
  } catch {
    // Remembering the switch is a nicety; a blocked store is not an error.
  }
}

/** @type {ReturnType<typeof createFlick> | null} */
let shared = null;

/**
 * The one flick player the studio and the viewer share, made on first use.
 * @returns {ReturnType<typeof createFlick>}
 */
export function getFlick() {
  if (!shared) shared = createFlick();
  return shared;
}
