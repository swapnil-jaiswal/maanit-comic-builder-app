/**
 * GIF encoding (plan H4, section 8.2).
 *
 * This is the ONLY file that imports gifenc, so the pinned 1.0.3 sitting
 * behind one small module can be replaced without touching the rest. It is
 * pure apart from one `setTimeout` between frames: it runs in node (the
 * tests), in the worker and on the page (the fallback).
 */
import { GIFEncoder, nearestColorIndexWithDistance, quantize } from 'gifenc';
import { usedColors, buildPalette } from './palette.js';
import { frameDelays, gifRepeat, samples } from './gifTiming.js';

/** How long the page thread may breathe between frames. */
const PAUSE_MS = 0;

/**
 * A map from each palette entry's exact 0xRRGGBB value to its index. gifenc's
 * own palette mapping buckets colours in 5-6-5 bits, so two pens a few units
 * apart can collapse onto one entry; exact matches are looked up here first and
 * only the other pixels (the anti-aliased edges) take its nearest-colour
 * search (fix 6).
 * @param {number[][]} palette
 * @returns {Map<number, number>}
 */
function exactIndexes(palette) {
  const map = new Map();
  for (let i = 0; i < palette.length; i += 1) {
    const [r, g, b] = palette[i];
    const key = (r << 16) | (g << 8) | b;
    if (!map.has(key)) map.set(key, i);
  }
  return map;
}

/**
 * Turn one RGBA frame into palette indexes: exact colours first, nearest
 * colour for the rest (remembered per colour, so a frame costs one search per
 * distinct shade).
 * @param {Uint8Array|Uint8ClampedArray} rgba
 * @param {number[][]} palette
 * @param {Map<number, number>} exact
 * @param {Map<number, number>} nearest
 * @returns {Uint8Array}
 */
function indexFrame(rgba, palette, exact, nearest) {
  const count = Math.floor(rgba.length / 4);
  const indexes = new Uint8Array(count);
  for (let i = 0; i < count; i += 1) {
    const at = i * 4;
    const r = rgba[at];
    const g = rgba[at + 1];
    const b = rgba[at + 2];
    const key = (r << 16) | (g << 8) | b;
    let index = exact.get(key);
    if (index === undefined) {
      index = nearest.get(key);
      if (index === undefined) {
        index = nearestColorIndexWithDistance(palette, [r, g, b])[0];
        nearest.set(key, index);
      }
    }
    indexes[i] = index;
  }
  return indexes;
}

/**
 * One GIF stream that frames are added to in order.
 * @param {{ width: number, height: number, palette: number[][], repeat: number }} options
 * @returns {{ addFrame: (rgba: Uint8Array|Uint8ClampedArray, delayMs: number) => void, finish: () => Uint8Array }}
 */
export function createGifWriter({ width, height, palette, repeat }) {
  const encoder = GIFEncoder();
  const exact = exactIndexes(palette);
  /** @type {Map<number, number>} nearest index found for a colour not in the palette */
  const nearest = new Map();
  let finished = false;
  return {
    /**
     * Add one already-painted RGBA frame.
     * @param {Uint8Array|Uint8ClampedArray} rgba width * height * 4 bytes
     * @param {number} delayMs how long it is shown
     */
    addFrame(rgba, delayMs) {
      if (finished) throw new Error('This GIF is already finished.');
      const index = indexFrame(rgba, palette, exact, nearest);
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
 * True when a book needs the sampled path: it has an actor to move, or it
 * plays there and back. A book of drawings that only runs forwards keeps
 * today's exact path, byte for byte.
 * @param {object} book a playbook, or a flipbook object
 * @returns {boolean}
 */
export function moves(book) {
  if (!book) return false;
  const actors = Array.isArray(book.actors) ? book.actors : [];
  return actors.length > 0 || book.pingpong === true;
}

/**
 * The colours a set of sprites needs, chosen by gifenc's quantiser.
 *
 * A pen colour that a sprite uses exactly is left to the palette's own entry
 * (see usedColors), so a drawing keeps its colour; the rest of the picture's
 * shades are quantised together, at most `max` of them, and land after the
 * pens.
 * @param {Array<Uint8Array|Uint8ClampedArray>} pictures RGBA pixels, one per sprite
 * @param {number} [max]
 * @returns {string[]} #rrggbb, lower case
 */
export function spriteColors(pictures, max = 24) {
  const list = Array.isArray(pictures) ? pictures.filter((p) => p && p.length >= 4) : [];
  if (!list.length) return [];
  const pixels = new Uint8ClampedArray(list.length * 256 * 4);
  let at = 0;
  for (const picture of list) {
    const take = Math.min(picture.length, 256 * 4);
    pixels.set(picture.subarray(0, take), at);
    at += take;
  }
  const palette = quantize(pixels.subarray(0, at), Math.max(2, Math.min(255, max)));
  return palette.map(([r, g, b]) => `#${[r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('')}`);
}

/**
 * Encode a whole flipbook on the calling thread: render frame, write frame,
 * report progress. The page uses this when a worker cannot be made; the
 * tests use it directly.
 *
 * A book of drawings that only runs forwards is written one GIF frame per
 * drawing, from frameDelays, exactly as before. A book with an actor, or one
 * that plays there and back, is sampled (see gifTiming.samples): `render` is
 * given a moment `{ ms, f, frame, delay }` and paints the film at `ms` through
 * paintAt, so the GIF shows what Play shows.
 *
 * @param {object} flipbook the flipbook body ({ fps, loop, pingpong, frames, actors })
 * @param {{
 *   width: number,
 *   height: number,
 *   palette?: number[][],
 *   render: (frameOrMoment: object) => (Uint8Array|Uint8ClampedArray|Promise<Uint8Array|Uint8ClampedArray>),
 *   onProgress?: (done: number, total: number) => void,
 *   isCancelled?: () => boolean,
 * }} options
 * @returns {Promise<Uint8Array|null>} the GIF, or null when cancelled
 */
export async function encodeFlipbook(flipbook, options) {
  const { width, height, render, palette: givenPalette, onProgress = () => {}, isCancelled = () => false } = options;
  const frames = flipbook && Array.isArray(flipbook.frames) ? flipbook.frames : [];
  const sampled = moves(flipbook);
  const moments = sampled ? samples(flipbook) : frames;
  const total = moments.length;
  const palette = givenPalette || buildPalette(usedColors(flipbook));
  const delays = sampled ? null : frameDelays(frames.map(holdOf), flipbook && flipbook.fps);
  const repeat = gifRepeat(Boolean(flipbook && flipbook.loop));
  const writer = createGifWriter({ width, height, palette, repeat });

  for (let i = 0; i < total; i += 1) {
    if (isCancelled()) return null;
    const rgba = await render(moments[i]);
    if (isCancelled()) return null;
    writer.addFrame(rgba, sampled ? moments[i].delay : delays[i]);
    onProgress(i + 1, total);
    await breathe();
    if (isCancelled()) return null;
  }
  return writer.finish();
}
