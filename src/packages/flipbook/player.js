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
 * Play a flipbook: call `onFrame(index)` when the frame changes.
 *
 * Holds, speed and looping are read on every tick, so changing the speed or
 * Loop while it plays works at once. Playback is not an edit and never touches
 * the undo stack. `now`, `raf`, `caf` and `doc` can be replaced by a fake clock
 * in tests.
 *
 * @param {object} options
 * @param {() => number[]} options.getHolds
 * @param {() => number} options.getFps
 * @param {() => boolean} options.getLoop
 * @param {(index: number) => void} options.onFrame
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
  onFrame,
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

  function tick() {
    handle = 0;
    if (!playing) return;
    // Read the settings every tick: a speed or Loop change applies at once.
    const holds = getHolds();
    const fps = getFps();
    const loop = getLoop();
    const at = frameAtTime(holds, fps, now() - startedAt, loop);
    if (at.index !== lastIndex) {
      lastIndex = at.index;
      try {
        onFrame(at.index);
      } catch (e) {
        console.error(e);
      }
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
