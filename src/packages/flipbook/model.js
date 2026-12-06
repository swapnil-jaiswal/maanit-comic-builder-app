/**
 * Flipbook model helpers: finding a frame, how much ink is left, and turning
 * a raw pointer path into a stroke the comic can keep.
 *
 * Pure: no DOM, no Fabric.js, so the studio, the page and the tests all use it.
 * Every limit comes from src/format/flipbook.js.
 */

import { FLIP_LIMITS, STAGE, flipbookInk } from '../../format/flipbook.js';

/**
 * Where a frame sits in its flipbook.
 * @param {object} object a flipbook object
 * @param {string} frameId
 * @returns {number} the frame's index, or -1 when this flipbook has no such frame
 */
export function findFrameIndex(object, frameId) {
  const frames = object && Array.isArray(object.frames) ? object.frames : [];
  for (let i = 0; i < frames.length; i += 1) {
    if (frames[i] && frames[i].id === frameId) return i;
  }
  return -1;
}

/**
 * How much of the flipbook's point budget is used, left, and the share left
 * (1 is a blank flipbook, 0 is full). The studio draws this as "ink left".
 * @param {object} object a flipbook object
 * @returns {{ used: number, left: number, fraction: number }}
 */
export function inkLeft(object) {
  const used = flipbookInk(object).points;
  const left = Math.max(0, FLIP_LIMITS.maxPointsPerFlipbook - used);
  return { used, left, fraction: left / FLIP_LIMITS.maxPointsPerFlipbook };
}

/**
 * Keep a number inside a range.
 * @param {number} n
 * @param {number} lo
 * @param {number} hi
 * @returns {number}
 */
function clamp(n, lo, hi) {
  return Math.max(lo, Math.min(hi, n));
}

/**
 * Make a stroke that a flipbook frame can hold: lower-case colour, a whole
 * pen width inside 1 to maxStrokeWidth, and whole-number points inside the
 * stage. An odd last number is dropped, so `points` is always x, y pairs.
 * @param {number[]} flatPoints the pointer path, flat [x, y, ...]
 * @param {string} color #rrggbb
 * @param {number} width pen width in stage units
 * @returns {{ color: string, width: number, points: number[] }}
 */
export function makeStroke(flatPoints, color, width) {
  const points = [];
  const list = Array.isArray(flatPoints) ? flatPoints : [];
  for (let i = 0; i + 1 < list.length; i += 2) {
    points.push(
      clamp(Math.round(list[i]), 0, STAGE.width),
      clamp(Math.round(list[i + 1]), 0, STAGE.height),
    );
  }
  return {
    color: String(color).toLowerCase(),
    width: clamp(Math.round(width), 1, FLIP_LIMITS.maxStrokeWidth),
    points,
  };
}
