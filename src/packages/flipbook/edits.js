/**
 * Commands that change one flipbook: frames, strokes and playback settings.
 *
 * Every function returns a Command for editor.stack.execute(cmd). A command
 * looks its page, object and frame up by id inside do() and undo(), so undo
 * keeps working after other commands moved things around. A command never
 * keeps a copy of a whole flipbook: it keeps only the frame or the strokes it
 * changed. replaceFrames is the one exception, because it swaps the whole list.
 *
 * Every command carries { label, kind: 'flipbook', pageId, objectId, frameIds,
 * noRedraw }. `noRedraw` is true exactly when frame index 0 is the same frame
 * with the same strokes before and after, so the canvas can skip its redraw.
 *
 * Growth is refused in do() before anything changes: first the flipbook limits
 * (friendly words from flipbookProblem and inkProblem), then the exact byte
 * budget from src/core/sizeBudget.js. A refused command leaves the comic, the
 * byte total and the history exactly as they were.
 */

import {
  FPS_STEPS, flipbookProblem, inkProblem, nextFrameId,
} from '../../format/flipbook.js';
import {
  chargeGrowth, guardGrowth, insertDelta, jsonBytes, patchDelta, removeDelta,
} from '../../core/sizeBudget.js';

/** @typedef {{ id: string, hold: number, strokes: object[] }} Frame */

/**
 * @param {object} comic
 * @param {string} pageId
 * @returns {object} the page
 */
function findPage(comic, pageId) {
  const page = comic.pages.find((p) => p.id === pageId);
  if (!page) throw new Error(`No page ${pageId}`);
  return page;
}

/**
 * @param {object} comic
 * @param {string} pageId
 * @param {string} objectId
 * @returns {object} the flipbook object
 */
function findFlipbook(comic, pageId, objectId) {
  const page = findPage(comic, pageId);
  const object = page.objects.find((o) => o.id === objectId);
  if (!object) throw new Error(`No object ${objectId}`);
  return object;
}

/**
 * The frames of a flipbook, or an empty list when it cannot be found. Used
 * only while the command is being built; do() looks things up again and
 * throws if they are gone.
 * @param {object} comic
 * @param {string} pageId
 * @param {string} objectId
 * @returns {Frame[]}
 */
function peekFrames(comic, pageId, objectId) {
  const page = comic.pages.find((p) => p.id === pageId);
  if (!page) return [];
  const object = page.objects.find((o) => o.id === objectId);
  return object && Array.isArray(object.frames) ? object.frames : [];
}

/**
 * @param {Frame[]} frames
 * @param {string} frameId
 * @returns {number}
 */
function frameIndexIn(frames, frameId) {
  for (let i = 0; i < frames.length; i += 1) {
    if (frames[i] && frames[i].id === frameId) return i;
  }
  return -1;
}

/**
 * @param {object} object
 * @param {string} frameId
 * @returns {number}
 */
function frameIndexOrThrow(object, frameId) {
  const at = frameIndexIn(object.frames, frameId);
  if (at < 0) throw new Error(`No frame ${frameId}`);
  return at;
}

/**
 * Deep copy of plain JSON data, so a command never holds the caller's object.
 * @param {unknown} value
 * @returns {unknown}
 */
function copy(value) {
  return value === undefined ? undefined : JSON.parse(JSON.stringify(value));
}

/**
 * The flipbook limits, checked on the frames a command would leave behind.
 * Frame count comes first (flipbookProblem's own order), then per-frame and
 * per-flipbook ink, then the comic-wide ink budget.
 * @param {object} comic
 * @param {object} object the flipbook as it is now
 * @param {Frame[]} framesAfter the frames the command would leave
 */
function checkLimits(comic, object, framesAfter) {
  const problem = flipbookProblem({ ...object, frames: framesAfter });
  if (problem) throw new Error(problem);
  const ink = inkProblem(comic, [object], [{ ...object, frames: framesAfter }]);
  if (ink) throw new Error(ink);
}

/**
 * Build a command whose do() returns the exact byte delta and whose undo()
 * reverses the change. The delta is charged to the comic's running size after
 * the change lands, and taken back on undo.
 * @param {object} comic
 * @param {{
 *   label: string, pageId: string, objectId: string, frameIds: string[],
 *   noRedraw: boolean, newFrameId?: string,
 *   apply: () => number, revert: () => void,
 * }} spec
 * @returns {object} a Command for CommandStack.execute()
 */
function flipCommand(comic, spec) {
  let delta = 0;
  /** @type {object} */
  const command = {
    label: spec.label,
    kind: 'flipbook',
    pageId: spec.pageId,
    objectId: spec.objectId,
    frameIds: spec.frameIds.slice(),
    noRedraw: spec.noRedraw === true,
    do() {
      delta = spec.apply();
      chargeGrowth(comic, delta);
    },
    undo() {
      spec.revert();
      chargeGrowth(comic, -delta);
    },
  };
  if (spec.newFrameId !== undefined) command.newFrameId = spec.newFrameId;
  return command;
}

/**
 * Add a blank frame right after the one given. Inserting after any frame
 * leaves frame 1 alone, so the page needs no redraw.
 * @param {object} comic
 * @param {string} pageId
 * @param {string} objectId
 * @param {string} afterFrameId
 * @returns {object} a Command; its `newFrameId` is the frame it will add
 */
export function addFrame(comic, pageId, objectId, afterFrameId) {
  const before = peekFrames(comic, pageId, objectId);
  /** @type {Frame} */
  const frame = { id: nextFrameId(before), hold: 1, strokes: [] };
  return flipCommand(comic, {
    label: 'add frame',
    pageId,
    objectId,
    frameIds: [frame.id],
    noRedraw: true,
    newFrameId: frame.id,
    apply() {
      const object = findFlipbook(comic, pageId, objectId);
      const at = frameIndexOrThrow(object, afterFrameId);
      const framesAfter = object.frames.slice(0, at + 1).concat([frame], object.frames.slice(at + 1));
      checkLimits(comic, object, framesAfter);
      const delta = insertDelta(object.frames, frame);
      guardGrowth(comic, delta);
      object.frames.splice(at + 1, 0, frame);
      return delta;
    },
    revert() {
      const object = findFlipbook(comic, pageId, objectId);
      object.frames.splice(frameIndexOrThrow(object, frame.id), 1);
    },
  });
}

/**
 * Put a deep copy of a frame right after it, with a new id. Copying frame 1
 * leaves frame 1 itself alone, so the page needs no redraw.
 * @param {object} comic
 * @param {string} pageId
 * @param {string} objectId
 * @param {string} frameId
 * @returns {object} a Command; its `newFrameId` is the copy's id
 */
export function copyFrame(comic, pageId, objectId, frameId) {
  const before = peekFrames(comic, pageId, objectId);
  const newFrameId = nextFrameId(before);
  /** @type {Frame | null} built once, on the first do(), so redo is exact */
  let copyFrameBody = null;
  return flipCommand(comic, {
    label: 'copy frame',
    pageId,
    objectId,
    frameIds: [newFrameId],
    noRedraw: true,
    newFrameId,
    apply() {
      const object = findFlipbook(comic, pageId, objectId);
      const at = frameIndexOrThrow(object, frameId);
      if (copyFrameBody === null) {
        copyFrameBody = /** @type {Frame} */ (copy(object.frames[at]));
        copyFrameBody.id = newFrameId;
      }
      const framesAfter = object.frames.slice(0, at + 1).concat([copyFrameBody], object.frames.slice(at + 1));
      checkLimits(comic, object, framesAfter);
      const delta = insertDelta(object.frames, copyFrameBody);
      guardGrowth(comic, delta);
      object.frames.splice(at + 1, 0, copyFrameBody);
      return delta;
    },
    revert() {
      const object = findFlipbook(comic, pageId, objectId);
      object.frames.splice(frameIndexOrThrow(object, newFrameId), 1);
    },
  });
}

/**
 * Remove one frame. The last remaining frame cannot be removed: it is cleared
 * instead, and the command says "clear frame". Deleting a frame other than
 * frame 1 leaves frame 1 alone, so the page needs no redraw.
 * @param {object} comic
 * @param {string} pageId
 * @param {string} objectId
 * @param {string} frameId
 * @returns {object} a Command
 */
export function deleteFrame(comic, pageId, objectId, frameId) {
  const before = peekFrames(comic, pageId, objectId);
  const at = frameIndexIn(before, frameId);
  /** @type {Frame | null} */
  let removed = null;
  let removedAt = -1;
  /** @type {object[] | null} */
  let clearedStrokes = null;
  return flipCommand(comic, {
    label: before.length > 1 ? 'delete frame' : 'clear frame',
    pageId,
    objectId,
    frameIds: [frameId],
    noRedraw: at > 0,
    apply() {
      const object = findFlipbook(comic, pageId, objectId);
      const index = frameIndexOrThrow(object, frameId);
      const frame = object.frames[index];
      if (object.frames.length <= 1) {
        // The one and only frame: clear it, so a flipbook always has a frame.
        clearedStrokes = frame.strokes;
        const delta = jsonBytes([]) - jsonBytes(clearedStrokes);
        guardGrowth(comic, delta);
        frame.strokes = [];
        removed = null;
        removedAt = -1;
        return delta;
      }
      removedAt = index;
      removed = frame;
      const delta = removeDelta(object.frames, frame);
      guardGrowth(comic, delta);
      object.frames.splice(index, 1);
      return delta;
    },
    revert() {
      const object = findFlipbook(comic, pageId, objectId);
      if (removed) {
        object.frames.splice(removedAt, 0, removed);
        return;
      }
      object.frames[frameIndexOrThrow(object, frameId)].strokes = clearedStrokes;
    },
  });
}

/**
 * Swap a frame with its neighbour. A move past either end is refused with
 * "That frame cannot move any further."; a swap that does not involve frame 1
 * leaves frame 1 alone, so the page needs no redraw.
 * @param {object} comic
 * @param {string} pageId
 * @param {string} objectId
 * @param {string} frameId
 * @param {number} step -1 (towards the start) or +1 (towards the end)
 * @returns {object} a Command
 */
export function moveFrame(comic, pageId, objectId, frameId, step) {
  const before = peekFrames(comic, pageId, objectId);
  const at = frameIndexIn(before, frameId);
  const to = at < 0 ? -1 : at + step;
  /**
   * Swap the frame one place in `direction` (the way do() moves it, or back).
   * @param {object} object
   * @param {number} direction
   */
  const swap = (object, direction) => {
    const index = frameIndexOrThrow(object, frameId);
    const neighbour = index + direction;
    if (neighbour < 0 || neighbour >= object.frames.length) {
      throw new Error('That frame cannot move any further.');
    }
    const frame = object.frames[index];
    object.frames[index] = object.frames[neighbour];
    object.frames[neighbour] = frame;
  };
  return flipCommand(comic, {
    label: 'move frame',
    pageId,
    objectId,
    frameIds: [frameId],
    noRedraw: at > 0 && to !== 0,
    apply() {
      swap(findFlipbook(comic, pageId, objectId), step);
      return 0; // the same frames in another order hold the same bytes
    },
    revert() {
      swap(findFlipbook(comic, pageId, objectId), -step);
    },
  });
}

/**
 * Empty one frame. Clearing frame 1 changes frame 1, so the page is redrawn.
 * @param {object} comic
 * @param {string} pageId
 * @param {string} objectId
 * @param {string} frameId
 * @returns {object} a Command
 */
export function clearFrame(comic, pageId, objectId, frameId) {
  const before = peekFrames(comic, pageId, objectId);
  const at = frameIndexIn(before, frameId);
  /** @type {object[] | null} */
  let saved = null;
  return flipCommand(comic, {
    label: 'clear frame',
    pageId,
    objectId,
    frameIds: [frameId],
    noRedraw: at > 0,
    apply() {
      const object = findFlipbook(comic, pageId, objectId);
      const frame = object.frames[frameIndexOrThrow(object, frameId)];
      saved = frame.strokes;
      const delta = jsonBytes([]) - jsonBytes(saved);
      guardGrowth(comic, delta);
      frame.strokes = [];
      return delta;
    },
    revert() {
      const object = findFlipbook(comic, pageId, objectId);
      object.frames[frameIndexOrThrow(object, frameId)].strokes = saved;
    },
  });
}

/**
 * Add one stroke to the end of a frame. The stroke is copied when the command
 * is made, so the caller may reuse or change its own object.
 * @param {object} comic
 * @param {string} pageId
 * @param {string} objectId
 * @param {string} frameId
 * @param {object} stroke { color, width, points }
 * @returns {object} a Command
 */
export function addStroke(comic, pageId, objectId, frameId, stroke) {
  const before = peekFrames(comic, pageId, objectId);
  const at = frameIndexIn(before, frameId);
  /** @type {object} */
  const added = /** @type {object} */ (copy(stroke));
  return flipCommand(comic, {
    label: 'draw',
    pageId,
    objectId,
    frameIds: [frameId],
    noRedraw: at > 0,
    apply() {
      const object = findFlipbook(comic, pageId, objectId);
      const index = frameIndexOrThrow(object, frameId);
      const frame = object.frames[index];
      const framesAfter = object.frames.map((f, i) => (i === index ? { ...f, strokes: f.strokes.concat([added]) } : f));
      checkLimits(comic, object, framesAfter);
      const delta = insertDelta(frame.strokes, added);
      guardGrowth(comic, delta);
      frame.strokes.push(added);
      return delta;
    },
    revert() {
      const object = findFlipbook(comic, pageId, objectId);
      const frame = object.frames[frameIndexOrThrow(object, frameId)];
      const at2 = frame.strokes.lastIndexOf(added);
      if (at2 >= 0) frame.strokes.splice(at2, 1);
    },
  });
}

/**
 * The eraser: remove the strokes at the given indexes of one frame. Undo puts
 * each stroke back where it was, in the same order.
 * @param {object} comic
 * @param {string} pageId
 * @param {string} objectId
 * @param {string} frameId
 * @param {number[]} indexes stroke indexes in that frame
 * @returns {object} a Command
 */
export function removeStrokes(comic, pageId, objectId, frameId, indexes) {
  const before = peekFrames(comic, pageId, objectId);
  const at = frameIndexIn(before, frameId);
  /** @type {{ index: number, stroke: object }[]} */
  const taken = [];
  return flipCommand(comic, {
    label: 'rub out',
    pageId,
    objectId,
    frameIds: [frameId],
    noRedraw: at > 0,
    apply() {
      const object = findFlipbook(comic, pageId, objectId);
      const frame = object.frames[frameIndexOrThrow(object, frameId)];
      const sorted = uniqueIndexes(indexes, frame.strokes.length);
      // Count the bytes the way the array shrinks: highest index first, so the
      // last stroke removed loses its comma only when the frame becomes empty.
      let delta = 0;
      let remaining = frame.strokes.length;
      for (const index of sorted) {
        delta -= jsonBytes(frame.strokes[index]) + (remaining > 1 ? 1 : 0);
        remaining -= 1;
      }
      guardGrowth(comic, delta);
      taken.length = 0;
      for (const index of sorted) {
        taken.push({ index, stroke: frame.strokes[index] });
        frame.strokes.splice(index, 1);
      }
      return delta;
    },
    revert() {
      const object = findFlipbook(comic, pageId, objectId);
      const frame = object.frames[frameIndexOrThrow(object, frameId)];
      // `taken` is in descending index order; putting them back in ascending
      // order restores every stroke to its own place.
      for (let i = taken.length - 1; i >= 0; i -= 1) {
        frame.strokes.splice(taken[i].index, 0, taken[i].stroke);
      }
    },
  });
}

/**
 * Whole stroke indexes inside 0 to length-1, highest first, no duplicates.
 * @param {number[]} indexes
 * @param {number} length
 * @returns {number[]}
 */
function uniqueIndexes(indexes, length) {
  const seen = new Set();
  const out = [];
  for (const index of Array.isArray(indexes) ? indexes : []) {
    if (!Number.isInteger(index) || index < 0 || index >= length || seen.has(index)) continue;
    seen.add(index);
    out.push(index);
  }
  out.sort((a, b) => b - a);
  return out;
}

/**
 * Change the playback speed and/or the loop switch. A speed that is not one of
 * the steps is refused at once, when the command is made. Playback settings are
 * not frames, so frame 1 never changes and the page needs no redraw.
 * @param {object} comic
 * @param {string} pageId
 * @param {string} objectId
 * @param {{ fps?: number, loop?: boolean }} settings
 * @returns {object} a Command
 */
export function setPlayback(comic, pageId, objectId, settings) {
  const { fps, loop } = settings || {};
  if (fps !== undefined && !FPS_STEPS.includes(fps)) {
    throw new Error(`That speed is not one of ours (${FPS_STEPS.join(', ')} a second).`);
  }
  if (loop !== undefined && typeof loop !== 'boolean') {
    throw new Error('Loop must be true or false.');
  }
  /** @type {object} */
  const patch = {};
  if (fps !== undefined) patch.fps = fps;
  if (loop !== undefined) patch.loop = loop;
  const keys = Object.keys(patch);
  /** @type {object} the values each key held before the last do() */
  let before = {};
  return flipCommand(comic, {
    label: 'change speed',
    pageId,
    objectId,
    frameIds: [],
    noRedraw: true,
    apply() {
      const object = findFlipbook(comic, pageId, objectId);
      const previous = {};
      for (const key of keys) previous[key] = object[key];
      const delta = patchDelta(object, patch);
      guardGrowth(comic, delta);
      before = previous;
      for (const key of keys) object[key] = patch[key];
      return delta;
    },
    revert() {
      const object = findFlipbook(comic, pageId, objectId);
      for (const key of keys) {
        if (before[key] === undefined) delete object[key];
        else object[key] = before[key];
      }
    },
  });
}

/**
 * Swap a flipbook's whole frame list, for the starter. The new frames are
 * copied when the command is made, and the old list is kept so undo puts it
 * back in one step.
 * @param {object} comic
 * @param {string} pageId
 * @param {string} objectId
 * @param {Frame[]} frames the new frames
 * @returns {object} a Command
 */
export function replaceFrames(comic, pageId, objectId, frames) {
  /** @type {Frame[]} */
  const next = /** @type {Frame[]} */ (copy(frames)) || [];
  const current = peekFrames(comic, pageId, objectId);
  /** @type {Frame[] | null} */
  let previous = null;
  return flipCommand(comic, {
    label: 'bouncing ball',
    pageId,
    objectId,
    frameIds: next.map((frame) => frame.id),
    noRedraw: sameFrame(current[0], next[0]),
    apply() {
      const object = findFlipbook(comic, pageId, objectId);
      previous = object.frames;
      const delta = jsonBytes(next) - jsonBytes(previous);
      guardGrowth(comic, delta);
      object.frames = next;
      return delta;
    },
    revert() {
      const object = findFlipbook(comic, pageId, objectId);
      object.frames = previous;
    },
  });
}

/**
 * Would the still picture (frame 1) look the same either way?
 * @param {Frame | undefined} a
 * @param {Frame | undefined} b
 * @returns {boolean}
 */
function sameFrame(a, b) {
  if (a === b) return true;
  if (!a || !b) return false;
  return a.id === b.id && jsonBytes(a) === jsonBytes(b) && JSON.stringify(a) === JSON.stringify(b);
}
