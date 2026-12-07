/**
 * Filling in between two hand-drawn frames.
 *
 * A flipbook frame is a list of strokes, and a stroke is a colour, a width and a
 * flat list of x, y points. Two strokes can be blended when they are the same
 * pen, the same width and have the same number of points: then every point
 * slides from where it is to where it will be, and the drawing looks like it
 * moved. Anything else cannot be blended honestly, so it switches at the
 * halfway point instead of sliding.
 *
 * The frames it works out are REAL frames: they are put into the flipbook by
 * edits.insertFrames, so they are editable, they use ink like any other frame,
 * and Play, the GIF and the published reader need to know nothing about
 * tweens. One press of Fill in between is one command and one Undo.
 *
 * Pure: no DOM, no Fabric.js, no ids of its own (the caller owns id generation).
 */

import { FLIP_LIMITS, STAGE } from '../../format/flipbook.js';
import { insertFrames } from './edits.js';

/**
 * Would these two strokes blend? Same pen, same width, same number of points.
 * @param {{ color?: string, width?: number, points?: number[] }} a
 * @param {{ color?: string, width?: number, points?: number[] }} b
 * @returns {boolean}
 */
export function canTween(a, b) {
  if (!a || !b) return false;
  if (a.color !== b.color || a.width !== b.width) return false;
  if (!Array.isArray(a.points) || !Array.isArray(b.points)) return false;
  return a.points.length === b.points.length && a.points.length >= 2;
}

/**
 * One stroke part of the way from a to b: the colour and width of a, and every
 * point interpolated. Points stay whole numbers inside the stage, because that
 * is what a saved frame may hold.
 * @param {object} a
 * @param {object} b
 * @param {number} t 0 is a, 1 is b
 * @returns {{ color: string, width: number, points: number[] }}
 */
export function tweenStroke(a, b, t) {
  const k = Math.max(0, Math.min(1, Number.isFinite(t) ? t : 0));
  const points = new Array(a.points.length);
  for (let i = 0; i + 1 < points.length; i += 2) {
    points[i] = unit(a.points[i] + (b.points[i] - a.points[i]) * k, STAGE.width);
    points[i + 1] = unit(a.points[i + 1] + (b.points[i + 1] - a.points[i + 1]) * k, STAGE.height);
  }
  return { color: a.color, width: a.width, points };
}

/**
 * @param {number} value
 * @param {number} max
 * @returns {number} a whole number inside 0 to max
 */
function unit(value, max) {
  return Math.max(0, Math.min(max, Math.round(value)));
}

/**
 * @param {unknown} value
 * @returns {object} an independent copy of plain data
 */
function copy(value) {
  return JSON.parse(JSON.stringify(value));
}

/**
 * The frames strictly between two frames: `count` of them, each a real frame
 * `{ id, hold: 1, strokes }`. Strokes are matched in drawing order; a stroke
 * that cannot blend switches to its next self at the halfway point, and a
 * stroke that is only in one of the two frames appears or goes there too.
 * @param {object} from the frame it starts at
 * @param {object} to the frame it ends at
 * @param {number} count how many frames to make
 * @param {(i: number) => string} idFor gives frame i's id (1 to count)
 * @returns {{ id: string, hold: number, strokes: object[] }[]}
 */
export function betweenFrames(from, to, count, idFor) {
  const a = from && Array.isArray(from.strokes) ? from.strokes : [];
  const b = to && Array.isArray(to.strokes) ? to.strokes : [];
  const total = Math.max(0, Math.min(Number.isFinite(count) ? Math.floor(count) : 0, FLIP_LIMITS.maxFrames));
  const pairs = Math.max(a.length, b.length);
  const out = [];
  for (let i = 1; i <= total; i += 1) {
    // Never 0 or 1: `count` frames split the gap into count + 1 equal steps.
    const t = i / (total + 1);
    const early = t < 0.5;
    const strokes = [];
    for (let k = 0; k < pairs; k += 1) {
      const first = a[k];
      const second = b[k];
      if (first && second) {
        if (canTween(first, second)) strokes.push(tweenStroke(first, second, t));
        else strokes.push(copy(early ? first : second));
      } else if (first) {
        if (early) strokes.push(copy(first));
      } else if (second && !early) {
        strokes.push(copy(second));
      }
    }
    out.push({ id: idFor(i), hold: 1, strokes });
  }
  return out;
}

/**
 * The flipbook a command would change, or null.
 * @param {object} comic
 * @param {string} pageId
 * @param {string} objectId
 * @returns {object|null}
 */
function flipbookOf(comic, pageId, objectId) {
  const page = comic && Array.isArray(comic.pages) ? comic.pages.find((p) => p.id === pageId) : null;
  if (!page || !Array.isArray(page.objects)) return null;
  return page.objects.find((o) => o.id === objectId) || null;
}

/**
 * Fill in between two frames: work out `count` frames and put them in as real
 * frames, in one command with one Undo. It refuses, in plain words and leaving
 * the comic exactly as it was, when the flipbook is out of frames or out of ink
 * (the same words a new frame would give), when the two frames are not given in
 * play order, and when there is no room for even one frame.
 * @param {object} comic
 * @param {string} pageId
 * @param {string} objectId
 * @param {string} fromFrameId
 * @param {string} toFrameId
 * @param {number} count how many frames to make, 1 or more
 * @returns {object} a Command; `newFrameIds` are the frames it will add
 */
export function fillInBetween(comic, pageId, objectId, fromFrameId, toFrameId, count) {
  const object = flipbookOf(comic, pageId, objectId);
  const frames = object && Array.isArray(object.frames) ? object.frames : [];
  const fromAt = frames.findIndex((frame) => frame && frame.id === fromFrameId);
  const toAt = frames.findIndex((frame) => frame && frame.id === toFrameId);
  if (fromAt < 0 || toAt < 0) throw new Error('Choose the two frames to fill in between.');
  if (toAt <= fromAt) throw new Error('Fill in between needs two frames, in the order they play.');
  if (!Number.isInteger(count) || count < 1) throw new Error('Fill in between needs at least one new frame.');
  if (frames.length + count > FLIP_LIMITS.maxFrames) {
    throw new Error(`That is the last frame you can add (${FLIP_LIMITS.maxFrames}).`);
  }

  const used = new Set(frames.map((frame) => frame && frame.id));
  const idFor = () => {
    let n = 1;
    while (used.has(`f${n}`)) n += 1;
    const id = `f${n}`;
    used.add(id);
    return id;
  };
  const made = betweenFrames(frames[fromAt], frames[toAt], count, idFor);
  const command = insertFrames(comic, pageId, objectId, fromFrameId, made);
  command.label = 'fill in between';
  return command;
}
