/**
 * What a picture turns out to be, before it lands on the page: a character, an
 * object, or the place behind them — and what to call it if it is a character
 * (plan "one door", piece A1).
 *
 * Pure functions only: a picture is RGBA bytes and this comic's cast is plain
 * data, so every rule here is unit-tested without a browser. The code that
 * reads a real picture off the clipboard and draws the kind chips lives in
 * ./index.js and ./pasteCard.js.
 */
import { KINDS } from '../../core/placeInPanel.js';
import { DEFAULT_TOLERANCE, TRIM_ALPHA } from '../mychars/background.js';
import { MAX_NAME, cleanLabel } from '../mychars/poses.js';

/** How many pixels one stats pass reads; a bigger picture is sampled. */
export const SAMPLE_BUDGET = 250000;
/** The plain-border share that makes a picture "a subject on a plain background". */
export const PLAIN_SHARE = 0.9;
/** A subject this much taller than it is wide stands up: it is a character. */
export const TALL_RATIO = 1.1;
/** A busy picture this much wider than it is tall is the place behind the panel. */
export const WIDE_RATIO = 1.2;
/** The name a picture character is offered when the comic has none yet. */
export const NAME_STEM = 'Hero';
/** How many numbers are tried before a suggestion gives up on being free. */
export const NAME_TRIES = 999;

/** The kind chips of the paste card, in the order they are offered. */
export const KIND_LABELS = Object.freeze({
  character: '🧑 Character',
  object: '📦 Object',
  background: '🏞️ Background',
});

/**
 * @typedef {{ x: number, y: number, w: number, h: number }} Box
 * @typedef {{ plainShare: number, border: number[], subject: Box | null }} PictureStats
 */

/** The square of the RGB distance: no square root in a pixel loop. */
const TOLERANCE2 = DEFAULT_TOLERANCE * DEFAULT_TOLERANCE;

/**
 * The stride between the pixels a stats pass reads: every pixel of a picture
 * inside the budget, every 4th one of a 2000 x 2000 (a quarter of a million
 * reads, a few milliseconds, so the paste never waits on this).
 * @param {number} width
 * @param {number} height
 * @returns {number}
 */
export function strideFor(width, height) {
  const total = width * height;
  if (!(total > SAMPLE_BUDGET)) return 1;
  return Math.ceil(Math.sqrt(total / SAMPLE_BUDGET));
}

/** Is this pixel there at all, or already see-through? */
function solid(data, at) {
  return data[at + 3] > TRIM_ALPHA;
}

/** The squared RGB distance between a pixel and a colour. */
function distance2(data, at, colour) {
  const dr = data[at] - colour[0];
  const dg = data[at + 1] - colour[1];
  const db = data[at + 2] - colour[2];
  return dr * dr + dg * dg + db * db;
}

/**
 * The pixels of the four edges, as pixel indexes, `stride` apart and always
 * including the last row and column. Read once and reused by both passes.
 * @param {number} width
 * @param {number} height
 * @param {number} stride
 * @returns {number[]}
 */
function borderPixels(width, height, stride) {
  const columns = [];
  for (let x = 0; x < width; x += stride) columns.push(x);
  if (columns[columns.length - 1] !== width - 1) columns.push(width - 1);
  const rows = [];
  for (let y = 0; y < height; y += stride) rows.push(y);
  if (rows[rows.length - 1] !== height - 1) rows.push(height - 1);
  const out = [];
  for (let i = 0; i < columns.length; i++) {
    const x = columns[i];
    out.push(x);
    if (height > 1) out.push((height - 1) * width + x);
  }
  if (width > 1) {
    for (let i = 1; i < rows.length - 1; i++) {
      out.push(rows[i] * width);
      out.push(rows[i] * width + width - 1);
    }
  }
  return out;
}

/**
 * The colour the border is mostly made of. Every border pixel is cut into 16
 * steps per channel — the same steps the wand fills from — and the fullest
 * step's real average colour is the answer, so a plain border comes back as
 * its exact colour rather than the middle of its step.
 * White stands in for a border that is entirely see-through: there is nothing
 * to call a background then.
 * @param {Uint8ClampedArray | Uint8Array} data
 * @param {number[]} pixels
 * @returns {number[]} `[r, g, b]`, whole numbers
 */
function borderColour(data, pixels) {
  const counts = new Int32Array(16 * 16 * 16);
  const sums = [new Float64Array(16 * 16 * 16), new Float64Array(16 * 16 * 16), new Float64Array(16 * 16 * 16)];
  let best = -1;
  for (let i = 0; i < pixels.length; i++) {
    const at = pixels[i] * 4;
    if (!solid(data, at)) continue;
    const key = ((data[at] >> 4) << 8) | ((data[at + 1] >> 4) << 4) | (data[at + 2] >> 4);
    counts[key] += 1;
    sums[0][key] += data[at];
    sums[1][key] += data[at + 1];
    sums[2][key] += data[at + 2];
    if (best < 0 || counts[key] > counts[best]) best = key;
  }
  if (best < 0) return [255, 255, 255];
  const n = counts[best];
  return [Math.round(sums[0][best] / n), Math.round(sums[1][best] / n), Math.round(sums[2][best] / n)];
}

/**
 * The box around everything that is not the border colour, reading every
 * `stride`th pixel; the box grows by one stride so it covers the pixels a
 * sample stood for. Null when the whole picture is its border colour.
 * @param {Uint8ClampedArray | Uint8Array} data
 * @param {number} width
 * @param {number} height
 * @param {number} stride
 * @param {number[]} border
 * @returns {Box | null}
 */
function subjectBox(data, width, height, stride, border) {
  let left = width;
  let top = height;
  let right = -1;
  let bottom = -1;
  for (let y = 0; y < height; y += stride) {
    const row = y * width;
    for (let x = 0; x < width; x += stride) {
      const at = (row + x) * 4;
      if (!solid(data, at)) continue;
      if (distance2(data, at, border) <= TOLERANCE2) continue;
      if (x < left) left = x;
      if (x > right) right = x;
      if (y < top) top = y;
      if (y > bottom) bottom = y;
    }
  }
  if (right < 0) return null;
  return {
    x: left,
    y: top,
    w: Math.min(width, right + stride) - left,
    h: Math.min(height, bottom + stride) - top,
  };
}

/**
 * Border and subject numbers from RGBA pixels (sampled; fast on 2000 x 2000).
 * `plainShare` is the share of border pixels within DEFAULT_TOLERANCE of the
 * most common border colour; `subject` is the box around the pixels that
 * differ from that colour, or null when none do.
 * @param {Uint8ClampedArray | Uint8Array} data RGBA bytes, 4 per pixel
 * @param {number} width
 * @param {number} height
 * @returns {PictureStats}
 */
export function pictureStats(data, width, height) {
  if (!data || typeof data.length !== 'number') throw new Error('That picture has no pixels to read.');
  if (!(width > 0) || !(height > 0)) throw new Error('That picture has no size to read.');
  const stride = strideFor(width, height);
  const pixels = borderPixels(width, height, stride);
  const border = borderColour(data, pixels);
  let seen = 0;
  let plain = 0;
  for (let i = 0; i < pixels.length; i++) {
    const at = pixels[i] * 4;
    if (!solid(data, at)) continue;
    seen += 1;
    if (distance2(data, at, border) <= TOLERANCE2) plain += 1;
  }
  // A picture that is see-through all round its edge is plain by definition:
  // the wand has nothing to take off, whatever the inside looks like.
  const plainShare = seen === 0 ? 1 : plain / seen;
  return { plainShare, border, subject: subjectBox(data, width, height, stride, border) };
}

/**
 * The best guess at what a new picture is, in words a child would use. The
 * rules, in order (the first that holds wins):
 *
 * 1. a plain border and nothing on it (a plain block)          -> 'object'
 * 2. a plain border and a subject at least TALL_RATIO as tall   -> 'character'
 * 3. a plain border and anything else on it                    -> 'object'
 * 4. no plain border and a picture WIDE_RATIO as wide as tall  -> 'background'
 * 5. no plain border                                           -> 'object'
 *
 * Rule 1 keeps e2e/paste.spec.js and e2e/ai-picture.spec.js as they are: the
 * solid block they paste stays an image object.
 * A wrong guess costs one tap on the card, so these lean on plain, cheap signs.
 * @param {PictureStats} stats
 * @param {number} width
 * @param {number} height
 * @returns {'character'|'object'|'background'}
 */
export function guessKind(stats, width, height) {
  const plainShare = (stats && Number(stats.plainShare)) || 0;
  const subject = (stats && stats.subject) || null;
  if (plainShare >= PLAIN_SHARE) {
    if (subject && subject.h >= TALL_RATIO * subject.w) return 'character';
    return 'object';
  }
  if (width >= WIDE_RATIO * height) return 'background';
  return 'object';
}

/**
 * What the import does for a kind, so the paste, the picker and the tests all
 * follow the same owner defaults: the wand cleans up a subject, only a
 * character becomes a cast member, and a background keeps its pixels.
 * @param {'character'|'object'|'background'} kind
 * @returns {{ wand: boolean, makeCharacter: boolean, shelf: 'object'|'background'|null }}
 * @throws {Error} an unknown kind
 */
export function importSteps(kind) {
  if (!KINDS.includes(kind)) throw new Error(`Unknown kind of picture: ${kind}`);
  if (kind === 'character') return { wand: true, makeCharacter: true, shelf: null };
  if (kind === 'object') return { wand: true, makeCharacter: false, shelf: 'object' };
  return { wand: false, makeCharacter: false, shelf: 'background' };
}

/**
 * The asked-for name with a number on it that fits in MAX_NAME letters.
 * @param {string} stem
 * @param {number} number 1 for the stem itself
 * @returns {string}
 */
function numberedName(stem, number) {
  if (number <= 1) return stem.slice(0, MAX_NAME).trimEnd();
  const suffix = ` ${number}`;
  const room = MAX_NAME - suffix.length;
  if (room < 1) return stem.slice(0, MAX_NAME);
  return `${stem.slice(0, room).trimEnd()}${suffix}`;
}

/**
 * A free name for a new picture character: "Hero", then "Hero 2", "Hero 3"…
 * Names are compared the way characterNameProblem() compares them, so a
 * character called "hero" already holds "Hero". Never longer than MAX_NAME,
 * and never a name the comic already has.
 * @param {{ name: string }[]} [characters] this comic's characters
 * @param {string} [stem] the name to number, "Hero" by default
 * @returns {string}
 */
export function suggestName(characters, stem = NAME_STEM) {
  const list = Array.isArray(characters) ? characters : [];
  const taken = new Set();
  for (let i = 0; i < list.length; i++) {
    const name = cleanLabel(list[i] && list[i].name).toLowerCase();
    if (name) taken.add(name);
  }
  const base = cleanLabel(stem).slice(0, MAX_NAME) || NAME_STEM;
  for (let n = 1; n <= NAME_TRIES; n++) {
    const name = numberedName(base, n);
    if (!taken.has(name.toLowerCase())) return name;
  }
  // Every number up to NAME_TRIES is in use: hand back one past the last, so
  // the dialog still has something short to offer and can report the clash.
  return numberedName(base, NAME_TRIES + 1);
}
