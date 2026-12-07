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
  EASE_STEPS, FLIP_LIMITS, FPS_STEPS, MAX_HOLD, STAGE, flipbookProblem, inkProblem, nextFrameId,
  validateFlipbook,
} from '../../format/flipbook.js';
import { checkObjectBody, checkObjectFields } from '../../format/comic.js';
import { findActorIndex, keyForFrame } from './model.js';
import {
  chargeGrowth, guardGrowth, insertDelta, jsonBytes, patchDelta,
} from '../../core/sizeBudget.js';

/** A stroke colour, the same rule the comic format checks. */
const STROKE_COLOR_RE = /^#[0-9a-f]{6}$/;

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
 * The flipbook itself, or null when it cannot be found. Used only while the
 * command is being built.
 * @param {object} comic
 * @param {string} pageId
 * @param {string} objectId
 * @returns {object|null}
 */
function peekObject(comic, pageId, objectId) {
  const page = comic.pages.find((p) => p.id === pageId);
  if (!page) return null;
  return page.objects.find((o) => o.id === objectId) || null;
}

/**
 * The compact bytes this flipbook would have with `patch` applied, without
 * touching it. A `undefined` value in the patch means "the key is not there".
 * @param {object} object
 * @param {object} patch
 * @returns {number}
 */
function projectedBytes(object, patch) {
  const probe = { ...object };
  for (const key of Object.keys(patch)) {
    if (patch[key] === undefined) delete probe[key];
    else probe[key] = patch[key];
  }
  return jsonBytes(probe);
}

/**
 * Put every actor's keys back in frame order. A key names a frame id, and the
 * format wants keys in the same order as the frames; moving a frame around must
 * not leave an actor's keys out of step.
 *
 * Sorts a COPY: another command (deleteFrame) keeps the actor list it changed
 * so one Undo can put it back, and those actors share their key arrays with the
 * live ones. Reordering the live list in place would quietly reorder the saved
 * one too, and the Undo would restore keys the format refuses.
 * @param {object} object the flipbook
 */
function keysInFrameOrder(object) {
  const frames = Array.isArray(object.frames) ? object.frames : [];
  const place = new Map();
  frames.forEach((frame, i) => {
    if (frame && typeof frame.id === 'string' && !place.has(frame.id)) place.set(frame.id, i);
  });
  for (const actor of Array.isArray(object.actors) ? object.actors : []) {
    if (!actor || !Array.isArray(actor.keys)) continue;
    actor.keys = actor.keys.slice().sort((a, b) => {
      const ai = a && place.has(a.frame) ? place.get(a.frame) : Number.MAX_SAFE_INTEGER;
      const bi = b && place.has(b.frame) ? place.get(b.frame) : Number.MAX_SAFE_INTEGER;
      return ai - bi;
    });
  }
}

/**
 * What the first picture looks like as far as the actors go: for each actor that
 * is on it, in paint order, its picture and the key it has on frame 1. An actor
 * with no key on frame 1 — or a hidden one — is not drawn there at all, so it
 * does not change the picture. Two of these being equal is what lets a command
 * skip the page redraw.
 * @param {object} object the flipbook
 * @returns {string}
 */
function firstPictureOf(object) {
  const frames = Array.isArray(object.frames) ? object.frames : [];
  const firstId = frames.length && frames[0] ? frames[0].id : null;
  const parts = [];
  for (const actor of Array.isArray(object.actors) ? object.actors : []) {
    if (!actor || typeof actor !== 'object') continue;
    const keys = Array.isArray(actor.keys) ? actor.keys : [];
    const key = keys.find((k) => k && k.frame === firstId);
    if (!key || key.hide === true) continue;
    parts.push([actor.obj, key]);
  }
  return JSON.stringify(parts);
}

/**
 * The shared object check, bound to a comic: an actor's object is checked by
 * exactly the rules a page object is — its common fields first, then its type's
 * own fields (comic.checkObjectFields and comic.checkObjectBody's ctx).
 * @param {object} comic
 * @returns {(obj: object, path: string, err: Function) => void}
 */
function objectChecker(comic) {
  const characterIds = new Set();
  for (const character of Array.isArray(comic.characters) ? comic.characters : []) {
    if (character && typeof character.id === 'string') characterIds.add(character.id);
  }
  const panelIds = new Set();
  for (const page of Array.isArray(comic.pages) ? comic.pages : []) {
    for (const panel of page && Array.isArray(page.panels) ? page.panels : []) {
      if (panel && typeof panel.id === 'string') panelIds.add(panel.id);
    }
  }
  const ctx = { characterIds, panelIds, assets: isPlainObject(comic.assets) ? comic.assets : {} };
  return (obj, path, err) => {
    checkObjectFields(obj, path, err, ctx);
    checkObjectBody(obj, path, err, ctx);
  };
}

/** @param {unknown} value @returns {boolean} */
function isPlainObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * The first plain-words reason a whole flipbook would not open, or null. Every
 * actor change is checked against the format before anything moves, so a comic
 * the studio writes always passes validateComic.
 * @param {object} comic
 * @param {object} candidate the flipbook as it would be after the change
 * @returns {string|null}
 */
function flipbookCandidateProblem(comic, candidate) {
  const problems = [];
  validateFlipbook(
    candidate,
    'flipbook',
    (path, message) => { if (problems.length < 5) problems.push(`${path}: ${message}`); },
    objectChecker(comic),
  );
  return problems.length ? problems[0] : null;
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
 * The first plain-words reason a frame id cannot be used, or null. Two frames
 * with the same id would make every later lookup ambiguous, so a command whose
 * id was taken while it waited is refused (fix 3).
 * @param {Frame[]} frames
 * @param {string} frameId
 * @returns {string|null}
 */
function takenIdProblem(frames, frameId) {
  return frameIndexIn(frames, frameId) >= 0 ? 'That frame is already here.' : null;
}

/**
 * The first plain-words reason a stroke does not follow the format's stroke
 * rules, or null: a #rrggbb colour (the studio offers eight pens, and the format
 * accepts any hex colour a saved comic may hold), a whole width from 1 to
 * FLIP_LIMITS.maxStrokeWidth, and an even list of whole x, y points inside the
 * stage (fix 2).
 * @param {object} stroke
 * @returns {string|null}
 */
function strokeProblem(stroke) {
  if (!stroke || typeof stroke !== 'object' || Array.isArray(stroke)) {
    return 'A stroke needs a colour, a width and some points.';
  }
  const color = typeof stroke.color === 'string' ? stroke.color.toLowerCase() : '';
  if (!STROKE_COLOR_RE.test(color)) return 'A stroke must use a colour like #e53935.';
  if (!Number.isInteger(stroke.width) || stroke.width < 1 || stroke.width > FLIP_LIMITS.maxStrokeWidth) {
    return `A stroke line must be a whole number from 1 to ${FLIP_LIMITS.maxStrokeWidth}.`;
  }
  const { points } = stroke;
  if (!Array.isArray(points) || points.length < 2 || points.length % 2 !== 0) {
    return 'A stroke needs its points in pairs (x then y).';
  }
  for (let i = 0; i < points.length; i += 2) {
    const x = points[i];
    const y = points[i + 1];
    if (!Number.isInteger(x) || !Number.isInteger(y) || x < 0 || x > STAGE.width || y < 0 || y > STAGE.height) {
      return `Stroke points must be whole numbers inside ${STAGE.width} x ${STAGE.height}.`;
    }
  }
  return null;
}

/**
 * Build a command whose do() returns the exact byte delta and whose undo()
 * reverses the change. The delta is charged to the comic's running size after
 * the change lands, and taken back on undo.
 *
 * Every flipbook change marks the comic as changed (`updatedAt`), exactly as
 * the core commands do with `touch`. Without it a backup taken after drawing
 * could look newer than the saved comic, and opening that backup would throw
 * the newer work away (save/projects.js prepareImport).
 *
 * A revert() may return the exact byte delta it made, for a command whose undo
 * is not the mirror image of its do() (an actor list whose last entry takes its
 * `actors` key with it, say); otherwise -delta is charged.
 * @param {object} comic
 * @param {{
 *   label: string, pageId: string, objectId: string, frameIds: string[],
 *   noRedraw: boolean, newFrameId?: string,
 *   apply: () => number, revert: () => (void | number),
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
      comic.updatedAt = new Date().toISOString();
    },
    undo() {
      const undone = spec.revert();
      chargeGrowth(comic, typeof undone === 'number' ? undone : -delta);
      comic.updatedAt = new Date().toISOString();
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
      const taken = takenIdProblem(object.frames, frame.id);
      if (taken) throw new Error(taken);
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
  /** @type {{ actorId: string, key: object }[] | null} the actors' keys on that frame, copied */
  let keyCopies = null;
  return flipCommand(comic, {
    label: 'copy frame',
    pageId,
    objectId,
    frameIds: [newFrameId],
    noRedraw: true,
    newFrameId,
    apply() {
      const object = findFlipbook(comic, pageId, objectId);
      const taken = takenIdProblem(object.frames, newFrameId);
      if (taken) throw new Error(taken);
      const at = frameIndexOrThrow(object, frameId);
      if (copyFrameBody === null) {
        copyFrameBody = /** @type {Frame} */ (copy(object.frames[at]));
        copyFrameBody.id = newFrameId;
        // A copied frame brings its actors along: the same pose on the new frame.
        keyCopies = [];
        for (const actor of Array.isArray(object.actors) ? object.actors : []) {
          const keyAt = keyForFrame(object, actor, frameId);
          if (keyAt < 0 || !actor.id) continue;
          const key = /** @type {object} */ (copy(actor.keys[keyAt]));
          key.frame = newFrameId;
          keyCopies.push({ actorId: actor.id, key });
        }
      }
      const framesAfter = object.frames.slice(0, at + 1).concat([copyFrameBody], object.frames.slice(at + 1));
      checkLimits(comic, object, framesAfter);
      // The frames array gains one entry, and each actor that was on the frame
      // gains one key; every one of those arrays already has its first entry.
      let delta = insertDelta(object.frames, copyFrameBody);
      for (const entry of /** @type {{key: object}[]} */ (keyCopies)) delta += jsonBytes(entry.key) + 1;
      guardGrowth(comic, delta);
      object.frames.splice(at + 1, 0, copyFrameBody);
      for (const { actorId, key } of /** @type {{actorId: string, key: object}[]} */ (keyCopies)) {
        const actor = object.actors[findActorIndex(object, actorId)];
        if (!actor) continue;
        const atKey = keyForFrame(object, actor, frameId);
        actor.keys.splice(atKey >= 0 ? atKey + 1 : actor.keys.length, 0, key);
      }
      return delta;
    },
    revert() {
      const object = findFlipbook(comic, pageId, objectId);
      object.frames.splice(frameIndexOrThrow(object, newFrameId), 1);
      for (const { actorId } of /** @type {{actorId: string}[]} */ (keyCopies) || []) {
        const index = findActorIndex(object, actorId);
        if (index < 0) continue;
        const actor = object.actors[index];
        const atKey = keyForFrame(object, actor, newFrameId);
        if (atKey >= 0) actor.keys.splice(atKey, 1);
      }
    },
  });
}

/**
 * The actors as they would be without the keys on one frame. An actor that is
 * left with no keys at all goes too: an actor always has at least one key, and
 * one that did not would stop the comic opening. null means "no actors field".
 * @param {unknown} actors
 * @param {string} frameId
 * @returns {object[] | null}
 */
function actorsWithoutFrame(actors, frameId) {
  if (!Array.isArray(actors)) return null;
  const next = [];
  for (const actor of actors) {
    if (!actor || !Array.isArray(actor.keys)) {
      next.push(actor);
      continue;
    }
    const keys = actor.keys.filter((key) => key && key.frame !== frameId);
    if (keys.length === 0) continue;
    next.push(keys.length === actor.keys.length ? actor : { ...actor, keys });
  }
  return next.length ? next : null;
}

/**
 * The actors as they would be with a whole new frame list: a key whose frame is
 * still in the film stays, a key whose frame went goes, and an actor left with
 * no keys at all goes with it (an actor always has at least one key, or the
 * comic will not open). The keys end up in the new film's order. null means
 * "no actors field", exactly as a flipbook with no actors stores it.
 * @param {unknown} actors
 * @param {Frame[]} frames the frames the flipbook would have
 * @returns {object[] | null}
 */
function actorsForFrames(actors, frames) {
  if (!Array.isArray(actors)) return null;
  const place = new Map();
  frames.forEach((frame, i) => {
    if (frame && typeof frame.id === 'string' && !place.has(frame.id)) place.set(frame.id, i);
  });
  const next = [];
  for (const actor of actors) {
    if (!actor || !Array.isArray(actor.keys)) {
      next.push(actor);
      continue;
    }
    const keys = actor.keys.filter((key) => key && place.has(key.frame));
    if (keys.length === 0) continue;
    // `filter` made a new list, so this sort cannot touch the actor's own keys.
    keys.sort((a, b) => place.get(a.frame) - place.get(b.frame));
    next.push({ ...actor, keys });
  }
  return next.length ? next : null;
}

/**
 * Remove one frame. The last remaining frame cannot be removed: it is cleared
 * instead, and the command says "clear frame". Deleting a frame other than
 * frame 1 leaves frame 1 alone, so the page needs no redraw. Every actor's key
 * on that frame goes with it, and an actor left with no keys goes too.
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
  /** @type {object[] | undefined} the actors as they were, before the keys went */
  let savedActors;
  let hadActors = false;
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
      const nextFrames = object.frames.slice(0, index).concat(object.frames.slice(index + 1));
      const nextActors = actorsWithoutFrame(object.actors, frameId);
      const produced = projectedBytes(object, { frames: nextFrames, actors: nextActors });
      guardGrowth(comic, produced - jsonBytes(object));
      hadActors = Array.isArray(object.actors);
      savedActors = object.actors;
      const wasBytes = jsonBytes(object);
      removedAt = index;
      removed = frame;
      object.frames = nextFrames;
      if (nextActors) object.actors = nextActors;
      else delete object.actors;
      return jsonBytes(object) - wasBytes;
    },
    revert() {
      const object = findFlipbook(comic, pageId, objectId);
      if (removed) {
        const wasBytes = jsonBytes(object);
        object.frames.splice(removedAt, 0, removed);
        if (hadActors) object.actors = savedActors;
        else delete object.actors;
        return jsonBytes(object) - wasBytes;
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
  const neighbourId = to >= 0 && to < before.length ? before[to].id : null;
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
    // The frames changed places, so each actor's keys must follow their frames.
    keysInFrameOrder(object);
  };
  return flipCommand(comic, {
    label: 'move frame',
    pageId,
    objectId,
    // Both swapped frames change their picture, so both thumbnails are stale.
    frameIds: neighbourId ? [frameId, neighbourId] : [frameId],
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
      const problem = strokeProblem(added);
      if (problem) throw new Error(problem);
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
 * Change the playback speed, the loop switch and/or the there-and-back switch.
 * A speed that is not one of the steps is refused at once, when the command is
 * made. Playback settings are not frames, so frame 1 never changes and the page
 * needs no redraw.
 *
 * `pingpong: false` removes the field rather than writing it: absent already
 * means "plays once through", and a field at its default is never written.
 * @param {object} comic
 * @param {string} pageId
 * @param {string} objectId
 * @param {{ fps?: number, loop?: boolean, pingpong?: boolean }} settings
 * @returns {object} a Command
 */
export function setPlayback(comic, pageId, objectId, settings) {
  const { fps, loop, pingpong } = settings || {};
  if (fps !== undefined && !FPS_STEPS.includes(fps)) {
    throw new Error(`That speed is not one of ours (${FPS_STEPS.join(', ')} a second).`);
  }
  if (loop !== undefined && typeof loop !== 'boolean') {
    throw new Error('Loop must be true or false.');
  }
  if (pingpong !== undefined && typeof pingpong !== 'boolean') {
    throw new Error('There and back must be true or false.');
  }
  /** @type {object} */
  const patch = {};
  if (fps !== undefined) patch.fps = fps;
  if (loop !== undefined) patch.loop = loop;
  if (pingpong !== undefined) patch.pingpong = pingpong === true ? true : undefined;
  const keys = Object.keys(patch);
  /** @type {object} the values each key held before the last do() */
  let before = {};
  return flipCommand(comic, {
    label: fps === undefined && loop === undefined ? 'change playback' : 'change speed',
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
      for (const key of keys) {
        if (patch[key] === undefined) delete object[key];
        else object[key] = patch[key];
      }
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
 *
 * The actors came with the old frames, so they are carried over rather than
 * left pointing at frames that are gone: a key stays in the film when its frame
 * id is still there, and an actor with no keys left goes too. Without that the
 * comic would no longer open, and a child who ran the starter after adding an
 * actor would lose the whole comic. The actors as they were are kept for Undo,
 * so one Undo restores the frames and the actors exactly.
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
  const book = peekObject(comic, pageId, objectId);
  const actorsAfter = book ? actorsForFrames(book.actors, next) : null;
  /** @type {Frame[] | null} */
  let previous = null;
  /** @type {object[] | undefined} the actors as they were, before the swap */
  let savedActors;
  let hadActors = false;
  return flipCommand(comic, {
    label: 'bouncing ball',
    pageId,
    objectId,
    frameIds: next.map((frame) => frame.id),
    noRedraw: sameFrame(current[0], next[0]) &&
      (!book || firstPictureOf(book) === firstPictureOf({ ...book, actors: actorsAfter || [] })),
    apply() {
      const object = findFlipbook(comic, pageId, objectId);
      // The frames the starter would leave must pass every limit first.
      checkLimits(comic, object, next);
      // The actors follow the frames they still have, and the whole flipbook
      // must still pass the format before anything moves.
      const nextActors = actorsForFrames(object.actors, next);
      const candidate = { ...object, frames: next };
      if (nextActors) candidate.actors = nextActors;
      else delete candidate.actors;
      const problem = flipbookCandidateProblem(comic, candidate);
      if (problem) throw new Error(problem);
      const wasBytes = jsonBytes(object);
      const delta = jsonBytes(candidate) - wasBytes;
      guardGrowth(comic, delta);
      hadActors = Array.isArray(object.actors);
      previous = object.frames;
      savedActors = object.actors;
      object.frames = next;
      if (nextActors) object.actors = nextActors;
      else delete object.actors;
      return jsonBytes(object) - wasBytes;
    },
    revert() {
      const object = findFlipbook(comic, pageId, objectId);
      const wasBytes = jsonBytes(object);
      object.frames = previous;
      if (hadActors) object.actors = savedActors;
      else delete object.actors;
      return jsonBytes(object) - wasBytes;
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

/**
 * Put several frames in at once, right after the one given. This is how "Fill in
 * between" lands: the frames it worked out arrive here together, so the whole
 * fill is ONE command and ONE Undo.
 * @param {object} comic
 * @param {string} pageId
 * @param {string} objectId
 * @param {string} afterFrameId
 * @param {Frame[]} frames the frames to add, in order
 * @returns {object} a Command; its `newFrameIds` are the frames it will add
 */
export function insertFrames(comic, pageId, objectId, afterFrameId, frames) {
  /** @type {Frame[]} */
  const list = [];
  const seen = new Set();
  for (const frame of Array.isArray(frames) ? frames : []) {
    if (!isPlainObject(frame)) throw new Error('A new frame needs an id, a hold and some strokes.');
    const id = typeof frame.id === 'string' ? frame.id : '';
    if (!id) throw new Error('A new frame needs an id.');
    if (seen.has(id)) throw new Error('That frame is already here.');
    seen.add(id);
    const hold = frame.hold === undefined ? 1 : frame.hold;
    if (!Number.isInteger(hold) || hold < 1 || hold > MAX_HOLD) {
      throw new Error(`A frame can be held 1 to ${MAX_HOLD} times.`);
    }
    const strokes = Array.isArray(frame.strokes) ? frame.strokes : [];
    for (const stroke of strokes) {
      const problem = strokeProblem(stroke);
      if (problem) throw new Error(problem);
    }
    list.push(/** @type {Frame} */ (copy({ id, hold, strokes })));
  }
  if (list.length === 0) throw new Error('There is nothing to add.');
  const ids = list.map((frame) => frame.id);
  const command = flipCommand(comic, {
    label: list.length === 1 ? 'add frame' : 'add frames',
    pageId,
    objectId,
    frameIds: ids,
    noRedraw: true,
    newFrameId: ids[0],
    apply() {
      const object = findFlipbook(comic, pageId, objectId);
      for (const frame of list) {
        const taken = takenIdProblem(object.frames, frame.id);
        if (taken) throw new Error(taken);
      }
      const at = frameIndexOrThrow(object, afterFrameId);
      const framesAfter = object.frames.slice(0, at + 1).concat(list, object.frames.slice(at + 1));
      checkLimits(comic, object, framesAfter);
      const wasBytes = jsonBytes(object);
      guardGrowth(comic, projectedBytes(object, { frames: framesAfter }) - wasBytes);
      object.frames = framesAfter;
      return jsonBytes(object) - wasBytes;
    },
    revert() {
      const object = findFlipbook(comic, pageId, objectId);
      const wasBytes = jsonBytes(object);
      for (const frame of list) {
        const index = frameIndexIn(object.frames, frame.id);
        if (index >= 0) object.frames.splice(index, 1);
      }
      return jsonBytes(object) - wasBytes;
    },
  });
  command.newFrameIds = ids.slice();
  return command;
}

/**
 * How many beats one frame is held: 1, 2 or 3. A hold changes timing only, so
 * the still picture is the same and the page needs no redraw.
 * @param {object} comic
 * @param {string} pageId
 * @param {string} objectId
 * @param {string} frameId
 * @param {number} hold 1 to MAX_HOLD
 * @returns {object} a Command
 */
export function setHold(comic, pageId, objectId, frameId, hold) {
  if (!Number.isInteger(hold) || hold < 1 || hold > MAX_HOLD) {
    throw new Error(`A frame can be held 1 to ${MAX_HOLD} times.`);
  }
  const before = peekFrames(comic, pageId, objectId);
  const at = frameIndexIn(before, frameId);
  /** @type {number | undefined} */
  let previous;
  return flipCommand(comic, {
    label: 'hold frame',
    pageId,
    objectId,
    frameIds: [frameId],
    noRedraw: at > 0,
    apply() {
      const object = findFlipbook(comic, pageId, objectId);
      const frame = object.frames[frameIndexOrThrow(object, frameId)];
      previous = frame.hold;
      const delta = patchDelta(frame, { hold });
      guardGrowth(comic, delta);
      frame.hold = hold;
      return delta;
    },
    revert() {
      const object = findFlipbook(comic, pageId, objectId);
      const frame = object.frames[frameIndexOrThrow(object, frameId)];
      if (previous === undefined) delete frame.hold;
      else frame.hold = previous;
    },
  });
}

/**
 * Whole stroke indexes, lowest first, no duplicates and none out of range.
 * The move tool keeps the strokes in the order they were drawn.
 * @param {number[]} indexes
 * @param {number} length
 * @returns {number[]}
 */
function pickedIndexes(indexes, length) {
  const seen = new Set();
  const out = [];
  for (const index of Array.isArray(indexes) ? indexes : []) {
    if (!Number.isInteger(index) || index < 0 || index >= length || seen.has(index)) continue;
    seen.add(index);
    out.push(index);
  }
  out.sort((a, b) => a - b);
  return out;
}

/**
 * Round to a whole stage unit and keep it inside the stage.
 * @param {number} value
 * @param {number} max
 * @returns {number}
 */
function stageUnit(value, max) {
  return Math.max(0, Math.min(max, Math.round(value)));
}

/**
 * The point a move tool works about: the one it was given, or the middle of the
 * strokes it picked.
 * @param {object} frame
 * @param {number[]} picked
 * @param {unknown} about
 * @returns {{ x: number, y: number }}
 */
function aboutPoint(frame, picked, about) {
  if (isPlainObject(about) && Number.isFinite(about.x) && Number.isFinite(about.y)) {
    return { x: about.x, y: about.y };
  }
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const index of picked) {
    const points = frame.strokes[index].points;
    for (let i = 0; i + 1 < points.length; i += 2) {
      minX = Math.min(minX, points[i]);
      maxX = Math.max(maxX, points[i]);
      minY = Math.min(minY, points[i + 1]);
      maxY = Math.max(maxY, points[i + 1]);
    }
  }
  if (!Number.isFinite(minX)) return { x: 0, y: 0 };
  return { x: (minX + maxX) / 2, y: (minY + maxY) / 2 };
}

/**
 * The move tool: slide and/or resize some strokes of one frame. It never
 * changes a stroke's point COUNT or their order — that is what keeps a drawn
 * in-between matching its neighbours — and every point stays a whole number
 * inside the stage.
 * @param {object} comic
 * @param {string} pageId
 * @param {string} objectId
 * @param {string} frameId
 * @param {number[]} indexes stroke indexes in that frame
 * @param {{ x?: number, y?: number }} [move] how far to slide, in stage units
 * @param {{ x?: number, y?: number }} [scale] how much to grow or shrink about `about`
 * @param {{ x: number, y: number }} [about] the point that does not move
 * @returns {object} a Command
 */
export function transformStrokes(comic, pageId, objectId, frameId, indexes, move, scale, about) {
  const dx = isPlainObject(move) && Number.isFinite(move.x) ? move.x : 0;
  const dy = isPlainObject(move) && Number.isFinite(move.y) ? move.y : 0;
  const sx = isPlainObject(scale) && scale.x !== undefined ? Number(scale.x) : 1;
  const sy = isPlainObject(scale) && scale.y !== undefined ? Number(scale.y) : 1;
  if (!Number.isFinite(sx) || !Number.isFinite(sy) || sx <= 0 || sy <= 0) {
    throw new Error('The size must be more than zero.');
  }
  const before = peekFrames(comic, pageId, objectId);
  const at = frameIndexIn(before, frameId);
  /** @type {{ index: number, stroke: object }[]} */
  const taken = [];
  return flipCommand(comic, {
    label: 'move drawing',
    pageId,
    objectId,
    frameIds: [frameId],
    noRedraw: at > 0,
    apply() {
      const object = findFlipbook(comic, pageId, objectId);
      const frame = object.frames[frameIndexOrThrow(object, frameId)];
      const picked = pickedIndexes(indexes, frame.strokes.length);
      const centre = aboutPoint(frame, picked, about);
      /** @type {object[]} */
      const made = [];
      taken.length = 0;
      for (const index of picked) {
        const stroke = frame.strokes[index];
        taken.push({ index, stroke });
        const points = new Array(stroke.points.length);
        for (let i = 0; i + 1 < points.length; i += 2) {
          points[i] = stageUnit(centre.x + (stroke.points[i] - centre.x) * sx + dx, STAGE.width);
          points[i + 1] = stageUnit(centre.y + (stroke.points[i + 1] - centre.y) * sy + dy, STAGE.height);
        }
        made.push({ color: stroke.color, width: stroke.width, points });
      }
      // Same strokes in the same places, so the commas do not change: only the
      // points themselves cost bytes.
      const delta = jsonBytes(made) - jsonBytes(taken.map((entry) => entry.stroke));
      guardGrowth(comic, delta);
      for (let i = 0; i < picked.length; i += 1) frame.strokes[picked[i]] = made[i];
      return delta;
    },
    revert() {
      const object = findFlipbook(comic, pageId, objectId);
      const frame = object.frames[frameIndexOrThrow(object, frameId)];
      for (const entry of taken) frame.strokes[entry.index] = entry.stroke;
    },
  });
}

/**
 * Add one actor to a flipbook. The actor arrives as a whole actor: an id, an
 * easing, a real character, sticker or sound-word object, and at least one key.
 * It is checked by the format's own rules first, so the comic always opens.
 * @param {object} comic
 * @param {string} pageId
 * @param {string} objectId
 * @param {object} actor
 * @returns {object} a Command
 */
export function addActor(comic, pageId, objectId, actor) {
  if (typeof actor?.id !== 'string' || actor.id.length === 0) {
    throw new Error('An actor needs an id.');
  }
  const added = /** @type {object} */ (copy(actor));
  const current = peekObject(comic, pageId, objectId);
  const actors = current && Array.isArray(current.actors) ? current.actors : [];
  const noRedraw = current ? firstPictureOf(current) === firstPictureOf({ ...current, actors: actors.concat([added]) }) : true;
  let hadActors = false;
  return flipCommand(comic, {
    label: 'add actor',
    pageId,
    objectId,
    frameIds: [],
    noRedraw,
    apply() {
      const object = findFlipbook(comic, pageId, objectId);
      const now = Array.isArray(object.actors) ? object.actors : [];
      if (now.length >= FLIP_LIMITS.maxActors) {
        throw new Error(`A flipbook can have up to ${FLIP_LIMITS.maxActors} actors.`);
      }
      if (findActorIndex(object, added.id) >= 0) throw new Error('That actor is already here.');
      const next = now.concat([added]);
      const problem = flipbookCandidateProblem(comic, { ...object, actors: next });
      if (problem) throw new Error(`That actor cannot go in this flipbook (${problem}).`);
      const wasBytes = jsonBytes(object);
      guardGrowth(comic, projectedBytes(object, { actors: next }) - wasBytes);
      hadActors = Array.isArray(object.actors);
      object.actors = next;
      return jsonBytes(object) - wasBytes;
    },
    revert() {
      const object = findFlipbook(comic, pageId, objectId);
      const wasBytes = jsonBytes(object);
      const index = findActorIndex(object, added.id);
      if (hadActors && Array.isArray(object.actors) && index >= 0) object.actors.splice(index, 1);
      else if (index >= 0) {
        object.actors = object.actors.filter((entry) => entry && entry.id !== added.id);
        if (object.actors.length === 0) delete object.actors;
      }
      return jsonBytes(object) - wasBytes;
    },
  });
}

/**
 * One actor with a patch applied, the way the format wants it written: `squash`
 * is only ever true, so switching the soft landing off DELETES the field rather
 * than writing `false` (a field at its default is never stored).
 * @param {object} actor
 * @param {object} changes
 * @returns {object}
 */
function withActorChanges(actor, changes) {
  const next = { ...actor };
  for (const key of Object.keys(changes)) {
    if (key === 'squash') {
      if (changes.squash === true) next.squash = true;
      else delete next.squash;
    } else {
      next[key] = changes[key];
    }
  }
  return next;
}

/**
 * Change one actor: its easing, its object, its whole key list, or its soft
 * landing. A `keys` patch replaces every key (the bar hands over the list it
 * worked out); the result is checked by the format before anything moves.
 * @param {object} comic
 * @param {string} pageId
 * @param {string} objectId
 * @param {string} actorId
 * @param {{ ease?: string, obj?: object, keys?: object[], squash?: boolean }} patch
 * @returns {object} a Command
 */
export function setActor(comic, pageId, objectId, actorId, patch) {
  const allowed = ['ease', 'obj', 'keys', 'squash'];
  /** @type {object} */
  const changes = {};
  for (const key of Object.keys(isPlainObject(patch) ? patch : {})) {
    if (!allowed.includes(key)) {
      throw new Error('An actor can change how it moves, what it is, or where it goes.');
    }
    if (key === 'squash' && patch.squash !== undefined && typeof patch.squash !== 'boolean') {
      throw new Error('A bouncy landing is either on or off.');
    }
    if (patch[key] !== undefined) changes[key] = copy(patch[key]);
  }
  if (Object.keys(changes).length === 0) throw new Error('There is nothing to change.');
  if (changes.ease !== undefined && !EASE_STEPS.includes(changes.ease)) {
    throw new Error(`An actor moves ${EASE_STEPS.join(' or ')}.`);
  }
  if (changes.keys !== undefined && !Array.isArray(changes.keys)) {
    throw new Error('An actor needs a list of keys.');
  }
  const current = peekObject(comic, pageId, objectId);
  const before = current && Array.isArray(current.actors) ? current.actors : [];
  const at = before.findIndex((actor) => actor && actor.id === actorId);
  const noRedraw = current && at >= 0
    ? firstPictureOf(current) === firstPictureOf({
      ...current,
      actors: before.map((actor, i) => (i === at ? withActorChanges(actor, changes) : actor)),
    })
    : true;
  /** @type {object | null} */
  let saved = null;
  let savedAt = -1;
  return flipCommand(comic, {
    label: 'change actor',
    pageId,
    objectId,
    frameIds: [],
    noRedraw,
    apply() {
      const object = findFlipbook(comic, pageId, objectId);
      const index = findActorIndex(object, actorId);
      if (index < 0) throw new Error('That actor is not here any more.');
      const actor = object.actors[index];
      const next = withActorChanges(actor, changes);
      const list = object.actors.slice();
      list[index] = next;
      const problem = flipbookCandidateProblem(comic, { ...object, actors: list });
      if (problem) throw new Error(`That actor cannot go in this flipbook (${problem}).`);
      // `squash: false` deletes the field, so the byte count must see a removal.
      const delta = patchDelta(actor, changes.squash === false ? { ...changes, squash: undefined } : changes);
      guardGrowth(comic, delta);
      saved = actor;
      savedAt = index;
      object.actors[index] = next;
      return delta;
    },
    revert() {
      const object = findFlipbook(comic, pageId, objectId);
      if (saved) object.actors[savedAt] = saved;
    },
  });
}

/**
 * Take one actor out. The character or sticker it used is freed with it (the
 * caller only has to remove it once nothing else uses it), and the last actor
 * going leaves no empty `actors` field behind.
 * @param {object} comic
 * @param {string} pageId
 * @param {string} objectId
 * @param {string} actorId
 * @returns {object} a Command
 */
export function removeActor(comic, pageId, objectId, actorId) {
  const current = peekObject(comic, pageId, objectId);
  const actors = current && Array.isArray(current.actors) ? current.actors : [];
  const at = actors.findIndex((actor) => actor && actor.id === actorId);
  const rest = at < 0 ? actors : actors.slice(0, at).concat(actors.slice(at + 1));
  const noRedraw = current ? firstPictureOf(current) === firstPictureOf({ ...current, actors: rest }) : true;
  /** @type {object | null} */
  let removed = null;
  let removedAt = -1;
  let hadActors = false;
  return flipCommand(comic, {
    label: 'remove actor',
    pageId,
    objectId,
    frameIds: [],
    noRedraw,
    apply() {
      const object = findFlipbook(comic, pageId, objectId);
      const index = findActorIndex(object, actorId);
      if (index < 0) throw new Error('That actor is not here any more.');
      hadActors = Array.isArray(object.actors);
      const list = object.actors.slice(0, index).concat(object.actors.slice(index + 1));
      const wasBytes = jsonBytes(object);
      guardGrowth(comic, projectedBytes(object, { actors: list.length ? list : undefined }) - wasBytes);
      removed = object.actors[index];
      removedAt = index;
      if (list.length) object.actors = list;
      else delete object.actors;
      return jsonBytes(object) - wasBytes;
    },
    revert() {
      const object = findFlipbook(comic, pageId, objectId);
      if (!hadActors) return 0;
      const wasBytes = jsonBytes(object);
      const list = Array.isArray(object.actors) ? object.actors.slice() : [];
      list.splice(Math.min(removedAt, list.length), 0, removed);
      object.actors = list;
      return jsonBytes(object) - wasBytes;
    },
  });
}
