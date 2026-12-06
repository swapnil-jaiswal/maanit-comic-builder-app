/**
 * GIF encoding (plan H4, section 8.2).
 *
 * This is the ONLY file that imports gifenc, so the pinned 1.0.3 sitting
 * behind one small module can be replaced without touching the rest. It is
 * pure apart from one `setTimeout` between frames: it runs in node (the
 * tests), in the worker and on the page (the fallback).
 */
import { GIFEncoder, applyPalette } from 'gifenc';
import { usedColors, buildPalette } from './palette.js';
import { frameDelays, gifRepeat } from './gifTiming.js';

/** How long the page thread may breathe between frames. */
const PAUSE_MS = 0;

/**
 * One GIF stream that frames are added to in order.
 * @param {{ width: number, height: number, palette: number[][], repeat: number }} options
 * @returns {{ addFrame: (rgba: Uint8Array|Uint8ClampedArray, delayMs: number) => void, finish: () => Uint8Array }}
 */
export function createGifWriter({ width, height, palette, repeat }) {
  const encoder = GIFEncoder();
  let finished = false;
  return {
    /**
     * Add one already-painted RGBA frame.
     * @param {Uint8Array|Uint8ClampedArray} rgba width * height * 4 bytes
     * @param {number} delayMs how long it is shown
     */
    addFrame(rgba, delayMs) {
      if (finished) throw new Error('This GIF is already finished.');
      const index = applyPalette(rgba, palette);
      encoder.writeFrame(index, width, height, { palette, delay: delayMs, repeat });
    },
    /**
     * Close the stream and hand back the file.
     * @returns {Uint8Array}
     */
    finish() {
      if (!finished) {
        encoder.finish();
        finished = true;
      }
      return encoder.bytes();
    },
  };
}

/**
 * The hold of one frame, as a whole number of beats.
 * @param {object} frame
 * @returns {number}
 */
function holdOf(frame) {
  const hold = frame && frame.hold;
  return Number.isFinite(hold) && hold >= 1 ? Math.round(hold) : 1;
}

/**
 * A zero-length pause, so a long render on the page thread lets clicks through.
 * @returns {Promise<void>}
 */
function breathe() {
  return new Promise((resolve) => {
    setTimeout(resolve, PAUSE_MS);
  });
}

/**
 * Encode a whole flipbook on the calling thread: render frame, write frame,
 * report progress. The page uses this when a worker cannot be made; the
 * tests use it directly.
 * @param {object} flipbook the flipbook body ({ fps, loop, frames })
 * @param {{
 *   width: number,
 *   height: number,
 *   render: (frame: object) => (Uint8Array|Uint8ClampedArray|Promise<Uint8Array|Uint8ClampedArray>),
 *   onProgress?: (done: number, total: number) => void,
 *   isCancelled?: () => boolean,
 * }} options
 * @returns {Promise<Uint8Array|null>} the GIF, or null when cancelled
 */
export async function encodeFlipbook(flipbook, options) {
  const { width, height, render, onProgress = () => {}, isCancelled = () => false } = options;
  const frames = flipbook && Array.isArray(flipbook.frames) ? flipbook.frames : [];
  const total = frames.length;
  const palette = buildPalette(usedColors(flipbook));
  const delays = frameDelays(frames.map(holdOf), flipbook && flipbook.fps);
  const repeat = gifRepeat(Boolean(flipbook && flipbook.loop));
  const writer = createGifWriter({ width, height, palette, repeat });

  for (let i = 0; i < total; i += 1) {
    if (isCancelled()) return null;
    const rgba = await render(frames[i]);
    if (isCancelled()) return null;
    writer.addFrame(rgba, delays[i]);
    onProgress(i + 1, total);
    await breathe();
    if (isCancelled()) return null;
  }
  return writer.finish();
}
