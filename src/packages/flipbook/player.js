/**
 * The flipbook clock: which frame is on screen at a given moment, and a
 * requestAnimationFrame player that draws it.
 *
 * Timing works in "beats": a frame is on screen for `hold` beats and there are
 * `fps` beats a second. The frame is worked out from the elapsed time, never
 * counted up frame by frame, so a slow machine skips frames and still keeps
 * the right speed (plan section 7).
 */

/**
 * Which frame is showing `elapsedMs` after the start.
 *
 * `beat = Math.floor(elapsedMs * fps / 1000)` keeps the speed exact for any
 * fps: an accumulating counter would drift at 6 and 12 frames a second.
 *
 * @param {number[]} holds how many beats each frame stays up (1 to 3)
 * @param {number} fps frames (beats) a second
 * @param {number} elapsedMs milliseconds since the cartoon started
 * @param {boolean} loop true to repeat for ever, false to finish on the last frame
 * @returns {{ index: number, done: boolean }} `done` means it has finished
 */
export function frameAtTime(holds, fps, elapsedMs, loop) {
  const list = Array.isArray(holds) && holds.length ? holds : [1];
  const last = list.length - 1;
  let total = 0;
  for (const hold of list) total += Math.max(1, Number(hold) || 1);
  const speed = Number(fps) > 0 ? Number(fps) : 1;
  let beat = Math.floor((Math.max(0, elapsedMs) * speed) / 1000);
  if (loop) {
    beat %= total;
  } else if (beat >= total) {
    return { index: last, done: true };
  }
  let walked = 0;
  for (let i = 0; i < list.length; i++) {
    walked += Math.max(1, Number(list[i]) || 1);
    if (beat < walked) return { index: i, done: false };
  }
  return { index: last, done: false };
}

/**
 * The holds of a flipbook, made safe: at least one frame, each held 1 to 3
 * beats. The clock reads every list through this, so a broken file cannot
 * freeze or divide by zero.
 * @param {unknown} holds
 * @returns {number[]}
 */
function holdsOf(holds) {
  const list = Array.isArray(holds) && holds.length ? holds : [1];
  return list.map((hold) => Math.max(1, Number(hold) || 1));
}

/**
 * Where each frame starts in the film, counted in beats: frame 0 starts at 0,
 * frame 1 at frame 0's hold, and so on. Actors tween by these numbers, so a
 * held frame gives its actor more time to move.
 * @param {number[]} holds
 * @returns {number[]}
 */
function startsOf(holds) {
  const list = holdsOf(holds);
  const starts = [];
  let walked = 0;
  for (const hold of list) {
    starts.push(walked);
    walked += hold;
  }
  return starts;
}

/**
 * The whole beats that have passed: `Math.floor(elapsedMs * fps / 1000)`.
 *
 * Counting beats from the elapsed time (not adding one a frame) keeps the
 * speed exact at every fps, and lets a slow machine skip frames and still stay
 * in time.
 *
 * @param {number} fps beats a second
 * @param {number} elapsedMs milliseconds since the cartoon started
 * @returns {number} whole beats, never negative
 */
export function beat(fps, elapsedMs) {
  const speed = Number(fps);
  const ms = Number(elapsedMs);
  if (!(speed > 0) || !(ms > 0)) return 0;
  return Math.floor((ms * speed) / 1000);
}

/**
 * The frames one cycle shows, in order, and how many beats that cycle lasts.
 *
 * Playing once through gives `[0, 1, .. n-1]`. There-and-back gives
 * `[0, 1, .. n-1, n-2, .. 1]`: the end frames are NOT shown twice, because the
 * next cycle starts with frame 0 again. A one-frame cartoon is one frame, and
 * a cycle is never zero beats long.
 *
 * @param {number[]} holds
 * @param {boolean} [pingpong]
 * @returns {{ frames: number[], beats: number }}
 */
export function playOrder(holds, pingpong) {
  const list = holdsOf(holds);
  const last = list.length - 1;
  let total = 0;
  for (const hold of list) total += hold;
  const frames = [];
  for (let i = 0; i <= last; i += 1) frames.push(i);
  if (pingpong !== true || last === 0) return { frames, beats: total };
  for (let i = last - 1; i >= 1; i -= 1) frames.push(i);
  return { frames, beats: 2 * total - list[0] - list[last] };
}

/**
 * The frames of one cycle with the beat each one starts on, and which way the
 * film time runs during it (forwards on the way out, backwards on the way back).
 * @param {number[]} holds
 * @param {boolean} pingpong
 */
function playSegments(holds, pingpong) {
  const list = holdsOf(holds);
  const order = playOrder(list, pingpong);
  const segments = [];
  let at = 0;
  order.frames.forEach((frame, place) => {
    segments.push({
      f: frame,
      start: at,
      len: list[frame],
      back: pingpong === true && place >= list.length,
    });
    at += list[frame];
  });
  return { segments, beats: Math.max(at, order.beats) };
}

/**
 * A hair less than a beat: the widest a reversed frame's film time may get
 * before it would land on the NEXT frame's start.
 */
const FRAME_EDGE_BEATS = 1e-6;

/**
 * Which frame is on screen `elapsedMs` after the start, and where the film's
 * own time is at that moment.
 *
 * `index` walks the play order (there-and-back goes back through the middle
 * frames). `beat` counts whole beats since the start, one cycle long when
 * looping. `filmBeat` and `filmMs` are the time in the film's FORWARD
 * timeline: the same as the wall clock when pingpong is off, and mirrored on
 * the way back when it is on, so a there-and-back cartoon runs backwards
 * exactly as it ran forwards, actors included.
 *
 * On the way back the film time always stays INSIDE the frame `index` names:
 * every painter works out which frame to draw from this number, so a reversed
 * frame whose time sat exactly on the next frame's start would be drawn as
 * that next frame (the painter and the clock would disagree for one tick).
 *
 * `done` is true once a cartoon that does not loop has finished; the frame it
 * stops on is the last one the play order shows.
 *
 * @param {number[]} holds
 * @param {number} fps
 * @param {number} elapsedMs
 * @param {{ loop?: boolean, pingpong?: boolean }} [options]
 * @returns {{ index: number, beat: number, filmBeat: number, filmMs: number, done: boolean }}
 */
export function atTime(holds, fps, elapsedMs, { loop = true, pingpong = false } = {}) {
  const list = holdsOf(holds);
  const starts = startsOf(list);
  const speed = Number(fps) > 0 ? Number(fps) : 1;
  const plan = playSegments(list, pingpong);
  const cycle = Math.max(1, plan.beats);
  const raw = (Math.max(0, Number(elapsedMs) || 0) * speed) / 1000;
  const perBeatMs = 1000 / speed;

  /** Where the film time is, inside one segment. */
  function filmBeatOf(segment, offset) {
    const from = starts[segment.f];
    if (!segment.back) return from + offset;
    // Backwards through this frame's own span: [from, from + len), never the
    // next frame's first beat.
    return Math.min(from + segment.len - FRAME_EDGE_BEATS, from + segment.len - offset);
  }

  if (!loop && raw >= cycle) {
    const segment = plan.segments[plan.segments.length - 1];
    const filmBeat = filmBeatOf(segment, segment.len);
    return { index: segment.f, beat: cycle, filmBeat, filmMs: filmBeat * perBeatMs, done: true };
  }

  const q = loop ? raw % cycle : raw;
  const wholeBeat = Math.min(cycle - 1, Math.floor(q));
  let segment = plan.segments[plan.segments.length - 1];
  for (const candidate of plan.segments) {
    if (wholeBeat < candidate.start + candidate.len) {
      segment = candidate;
      break;
    }
  }
  const offset = Math.max(0, Math.min(segment.len, q - segment.start));
  const filmBeat = filmBeatOf(segment, offset);
  return { index: segment.f, beat: wholeBeat, filmBeat, filmMs: filmBeat * perBeatMs, done: false };
}

/**
 * Every sound word in a playbook, as the moments the clock must announce.
 *
 * One cue for each key that goes from hidden to showing, because that is when
 * somebody should hear the word. A first key that is not hidden counts too: the
 * word was not there before it. A hide key makes no sound of its own, and the
 * list covers one pass forwards only, so a there-and-back cartoon says its word
 * once a cycle.
 *
 * @param {{ fps?: number, frames?: object[], actors?: object[] } | null} book
 * @returns {Array<{ filmBeat: number, filmMs: number, sound: string, actor: number }>}
 */
export function cues(book) {
  const out = [];
  if (!book || !Array.isArray(book.actors)) return out;
  const frames = Array.isArray(book.frames) ? book.frames : [];
  const starts = startsOf(frames.map((frame) => (frame && frame.hold) || 1));
  const speed = Number(book.fps) > 0 ? Number(book.fps) : 12;
  book.actors.forEach((actor, index) => {
    if (!actor || typeof actor.sound !== 'string' || !actor.sound) return;
    const keys = Array.isArray(actor.keys) ? actor.keys : [];
    let hidden = true;
    for (const key of keys) {
      if (!key) continue;
      const showing = key.hide !== true;
      if (showing && hidden) {
        const f = Math.max(0, Math.min(starts.length - 1, Math.floor(Number(key.f) || 0)));
        const filmBeat = starts[f];
        out.push({ filmBeat, filmMs: (filmBeat * 1000) / speed, sound: actor.sound, actor: index });
      }
      hidden = !showing;
    }
  });
  out.sort((a, b) => a.filmMs - b.filmMs);
  return out;
}

/** How late a cue may be before it is skipped rather than sounded. */
const CUE_LATE_MS = 250;

/**
 * Play a flipbook: call `onFrame(index)` when the frame changes.
 *
 * Holds, speed, looping, pingpong and the cue list are read on every tick, so
 * changing any of them while it plays works at once. Playback is not an edit
 * and never touches the undo stack. `now`, `raf`, `caf` and `doc` can be
 * replaced by a fake clock in tests.
 *
 * @param {object} options
 * @param {() => number[]} options.getHolds
 * @param {() => number} options.getFps
 * @param {() => boolean} options.getLoop
 * @param {() => boolean} [options.getPingpong]
 * @param {() => Array<{ filmMs: number, sound: string }>} [options.getCues] the sound words, from `cues(book)`
 * @param {(index: number) => void} options.onFrame
 * @param {(at: object) => void} [options.onTick] every animation frame, with
 *   `atTime`'s numbers plus `elapsedMs`; this is what draws actors smoothly.
 * @param {(cue: { sound: string, filmMs: number }) => void} [options.onCue] a
 *   cue boundary was crossed
 * @param {() => void} [options.onEnd]
 * @param {() => void} [options.onStop] called whenever playback stops, by
 *   Stop, by finishing, or because the tab was hidden, so the studio and the
 *   viewer can put their own button, stage and ghost back. Never called twice
 *   for one stop (a stop from inside it does not call it again).
 * @param {() => number} [options.now]
 * @param {(fn: () => void) => number} [options.raf]
 * @param {(id: number) => void} [options.caf]
 * @param {object} [options.doc]
 * @returns {{ play: (fromIndex?: number) => void, stop: () => void, playing: boolean, destroy: () => void }}
 */
export function createPlayer({
  getHolds,
  getFps,
  getLoop,
  getPingpong = () => false,
  getCues = () => [],
  onFrame,
  onTick = () => {},
  onCue = () => {},
  onEnd = () => {},
  onStop = () => {},
  now = () => performance.now(),
  raf = (fn) => requestAnimationFrame(fn),
  caf = (id) => cancelAnimationFrame(id),
  doc = typeof document === 'undefined' ? null : document,
} = {}) {
  let playing = false;
  let handle = 0;
  let startedAt = 0;
  let lastIndex = -1;
  let destroyed = false;
  /** The film time at the last tick, and its beat, for spotting cue crossings. */
  let lastFilmMs = null;
  let lastBeat = -1;
  /** Set while onStop runs, so a stop() from inside it cannot call it again. */
  let stopping = false;

  function cancel() {
    if (handle) {
      caf(handle);
      handle = 0;
    }
  }

  /** Tell the owner that playback has stopped, once per stop. */
  function notifyStopped() {
    if (stopping) return;
    stopping = true;
    try {
      onStop();
    } catch (e) {
      console.error(e);
    } finally {
      stopping = false;
    }
  }

  function finish() {
    const wasPlaying = playing;
    playing = false;
    cancel();
    try {
      onEnd();
    } catch (e) {
      console.error(e);
    }
    if (wasPlaying) notifyStopped();
  }

  /**
   * Sound the cues the clock has just crossed.
   *
   * A cue sounds when the film time passes it going forwards, so a there-and-
   * back cartoon says its word once a cycle. One that is more than a quarter of
   * a second late (a stalled tab) is skipped: hearing it late is worse than not
   * hearing it.
   * @param {object} at
   * @param {number} cycleMs one cycle's length
   */
  function fireCues(at, cycleMs) {
    if (lastFilmMs === null) return;
    const list = getCues();
    if (!Array.isArray(list) || !list.length) return;
    const wrapped = at.beat < lastBeat;
    const forward = at.filmMs > lastFilmMs;
    const crossed = [];
    for (const cue of list) {
      if (!cue || typeof cue.filmMs !== 'number') continue;
      let late;
      if (forward) {
        if (!(cue.filmMs > lastFilmMs && cue.filmMs <= at.filmMs)) continue;
        late = at.filmMs - cue.filmMs;
      } else if (wrapped) {
        // The cycle turned over: the tail of the old one, then the start of the new.
        if (cue.filmMs > lastFilmMs) late = at.filmMs + cycleMs - cue.filmMs;
        else if (cue.filmMs <= at.filmMs) late = at.filmMs - cue.filmMs;
        else continue;
      } else {
        continue;
      }
      if (late > CUE_LATE_MS) continue;
      crossed.push(cue);
    }
    crossed.sort((a, b) => a.filmMs - b.filmMs);
    for (const cue of crossed) {
      try {
        onCue({ sound: cue.sound, filmMs: cue.filmMs });
      } catch (e) {
        console.error(e);
      }
    }
  }

  function tick() {
    handle = 0;
    if (!playing) return;
    // Read the settings every tick: a speed, Loop or pingpong change applies at once.
    const holds = getHolds();
    const fps = getFps();
    const loop = getLoop();
    const pingpong = getPingpong();
    const elapsedMs = Math.max(0, now() - startedAt);
    const at = atTime(holds, fps, elapsedMs, { loop, pingpong });
    if (at.index !== lastIndex) {
      lastIndex = at.index;
      try {
        onFrame(at.index);
      } catch (e) {
        console.error(e);
      }
    }
    const cycleMs = (Math.max(1, playOrder(holds, pingpong).beats) * 1000) / (Number(fps) > 0 ? Number(fps) : 1);
    fireCues(at, cycleMs);
    lastFilmMs = at.filmMs;
    lastBeat = at.beat;
    try {
      onTick({ ...at, elapsedMs });
    } catch (e) {
      console.error(e);
    }
    if (at.done) {
      finish();
      return;
    }
    if (playing) handle = raf(tick);
  }

  /**
   * Start playing, from the beginning or from any frame.
   * @param {number} [fromIndex]
   */
  function play(fromIndex = 0) {
    if (destroyed) return;
    cancel();
    const holds = getHolds();
    const count = Array.isArray(holds) ? holds.length : 0;
    if (!count) return;
    const start = Math.max(0, Math.min(count - 1, Math.floor(Number(fromIndex) || 0)));
    // Start the clock as if the cartoon had already run up to this frame.
    let beats = 0;
    for (let i = 0; i < start; i++) beats += Math.max(1, Number(holds[i]) || 1);
    const fps = Number(getFps()) > 0 ? Number(getFps()) : 1;
    startedAt = now() - (beats * 1000) / fps;
    playing = true;
    lastIndex = -1;
    // Just before the starting frame, so a word on it still makes its sound.
    lastFilmMs = (beats * 1000) / fps - 1e-6;
    lastBeat = beats;
    tick();
  }

  function stop() {
    const wasPlaying = playing;
    playing = false;
    cancel();
    if (wasPlaying) notifyStopped();
  }

  function onVisibility() {
    if (doc && doc.hidden) stop();
  }

  if (doc) doc.addEventListener('visibilitychange', onVisibility);

  return {
    play,
    stop,
    get playing() {
      return playing;
    },
    destroy() {
      stop();
      destroyed = true;
      if (doc) doc.removeEventListener('visibilitychange', onVisibility);
    },
  };
}
