/**
 * GIF timing and file names (plan H4, section 8.2).
 *
 * A GIF delay is in steps of 10 ms, so a 12 a second cartoon cannot use a
 * constant 80 ms (that plays at 12.5 a second and slowly runs ahead). The
 * running total is rounded instead, and each frame gets the difference, so the
 * cartoon lasts the right time at every speed.
 *
 * Pure functions only: no DOM, no imports.
 */

/** GIF delays are written in hundredths of a second. */
const DELAY_STEP_MS = 10;

/**
 * Milliseconds to show each frame, honouring `hold`.
 * @param {number[]} holds each frame's hold, in beats (1 to 3)
 * @param {number} fps frames a second
 * @returns {number[]} one delay per frame, multiples of 10 ms
 */
export function frameDelays(holds, fps) {
  const out = [];
  const list = Array.isArray(holds) ? holds : [];
  const speed = Number.isFinite(fps) && fps > 0 ? fps : 1;
  let beats = 0;
  let before = 0;
  for (const hold of list) {
    const step = Number.isFinite(hold) && hold > 0 ? hold : 1;
    beats += step;
    const total = Math.round((beats * 1000) / speed / DELAY_STEP_MS) * DELAY_STEP_MS;
    out.push(total - before);
    before = total;
  }
  return out;
}

/**
 * The GIF's frame list for a book that moves: one entry per GIF frame, in play
 * order.
 *
 * A beat is sampled `min(4, floor(24 / fps))` times, so at 12 a second two
 * samples land in a beat and every frame change still falls on a GIF frame.
 * There-and-back books come back through the middle frames (the end frames are
 * not repeated), and `ms` is always in the film's own forward timeline, the
 * same number `paintAt` is given, so the GIF matches what Play shows.
 *
 * Delays are rounded on the running total (a GIF counts hundredths of a
 * second), so the file lasts the cartoon's length within 10 ms.
 *
 * @param {{ fps?: number, pingpong?: boolean, frames?: object[] }} book
 * @returns {Array<{ ms: number, delay: number, f: number }>} in play order
 */
export function samples(book) {
  const frames = book && Array.isArray(book.frames) ? book.frames : [];
  if (!frames.length) return [];
  const holds = frames.map((frame) => {
    const hold = Number(frame && frame.hold);
    return Number.isFinite(hold) && hold >= 1 ? Math.round(hold) : 1;
  });
  const speed = Number.isFinite(book.fps) && book.fps > 0 ? book.fps : 1;
  const perBeat = Math.max(1, Math.min(4, Math.floor(24 / speed)));
  const last = holds.length - 1;

  // Play order: out through every frame, then back through the middle ones.
  const order = [];
  for (let i = 0; i <= last; i += 1) order.push({ f: i, back: false });
  if (book.pingpong === true && last > 0) {
    for (let i = last - 1; i >= 1; i -= 1) order.push({ f: i, back: true });
  }

  const starts = [];
  let walked = 0;
  for (const hold of holds) {
    starts.push(walked);
    walked += hold;
  }

  const out = [];
  let beat = 0; // where the wall clock is, in beats, as the film plays
  const beatMs = 1000 / speed;
  const sampleBeats = 1 / perBeat;
  const round = (ms) => Math.round(ms / DELAY_STEP_MS) * DELAY_STEP_MS;
  let shown = 0;
  for (const segment of order) {
    const len = holds[segment.f];
    const from = starts[segment.f];
    for (let k = 0; k < len * perBeat; k += 1) {
      const offset = k * sampleBeats;
      // On the way back the film time runs down through this frame's own span.
      // Step back one sample at the start of it, so the first reversed sample
      // is still inside this frame instead of exactly on the next one's first
      // beat (which paints the wrong drawing).
      const filmBeat = segment.back ? from + len - sampleBeats - offset : from + offset;
      const end = round((beat + sampleBeats) * beatMs);
      out.push({ ms: filmBeat * beatMs, delay: end - shown, f: segment.f });
      shown = end;
      beat += sampleBeats;
    }
  }
  return out;
}

/**
 * The GIF's loop setting: 0 loops forever, -1 plays once.
 * @param {boolean} loop the flipbook's Loop switch
 * @returns {number}
 */
export function gifRepeat(loop) {
  return loop ? 0 : -1;
}

/**
 * The name the GIF downloads as: `<slug>-flipbook.gif`.
 * @param {string} title the comic's title
 * @returns {string}
 */
export function gifFileName(title) {
  const text = typeof title === 'string' ? title : '';
  const slug = text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
    .replace(/-+$/g, '');
  return `${slug || 'comic'}-flipbook.gif`;
}
