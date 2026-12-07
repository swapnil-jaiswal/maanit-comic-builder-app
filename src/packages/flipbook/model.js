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
 * Where one actor sits in its flipbook's actor list.
 * @param {object} object a flipbook object
 * @param {string} actorId
 * @returns {number} the actor's index, or -1 when this flipbook has no such actor
 */
export function findActorIndex(object, actorId) {
  const actors = object && Array.isArray(object.actors) ? object.actors : [];
  for (let i = 0; i < actors.length; i += 1) {
    if (actors[i] && actors[i].id === actorId) return i;
  }
  return -1;
}

/**
 * A new actor id that this flipbook is not using yet: "actor_" and six hex
 * digits, at most 40 characters, and only the letters, digits, - and _ that an
 * actor id may hold (it becomes a file name on the way into a publication).
 * @param {object} object a flipbook object
 * @returns {string}
 */
export function newActorId(object) {
  const taken = new Set();
  const actors = object && Array.isArray(object.actors) ? object.actors : [];
  for (const actor of actors) {
    if (actor && typeof actor.id === 'string') taken.add(actor.id.toLowerCase());
  }
  for (let attempt = 0; attempt < 60; attempt += 1) {
    let hex = '';
    while (hex.length < 6) hex += Math.floor(Math.random() * 16).toString(16);
    const id = `actor_${hex}`;
    if (!taken.has(id)) return id;
  }
  // Six hex digits colliding sixty times over is not going to happen, but an id
  // must never be handed out twice, so fall back to the actor count.
  let n = actors.length + 1;
  while (taken.has(`actor_${n}`)) n += 1;
  return `actor_${n}`;
}

/**
 * Where an actor's key for one frame sits in its key list.
 * @param {object} object a flipbook object (unused, kept for a symmetric API)
 * @param {object} actor
 * @param {string} frameId
 * @returns {number} the key's index, or -1 when the actor has no key on that frame
 */
export function keyForFrame(object, actor, frameId) {
  const keys = actor && Array.isArray(actor.keys) ? actor.keys : [];
  for (let i = 0; i < keys.length; i += 1) {
    if (keys[i] && keys[i].frame === frameId) return i;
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
