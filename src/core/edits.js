/**
 * Ready-made commands that change a comic (format v2).
 * Every tool should build its changes from these, so undo stays correct.
 * Each function returns a Command for CommandStack.execute().
 *
 * Every command carries `pageId` (and `objectId` where it has one), so the
 * canvas view can redraw only what changed. Patches are deep-copied when the
 * command is made, so changing the caller's object later has no effect.
 *
 * Every command that can grow the comic runs the same pre-check first
 * (FLIPBOOK-PLAN.md 6.3): the flipbook limits in plain words, then the exact
 * compact-JSON byte budget. `guardGrowth` throws before anything changes, so a
 * refused change leaves the comic and the undo history exactly as they were.
 */
import { LIMITS } from '../format/comic.js';
import { flipbookProblem, pageFlipbookProblem, inkProblem, actorCharacterIds } from '../format/flipbook.js';
import {
  jsonBytes, patchDelta, insertDelta, removeDelta, keyRemoveDelta, guardGrowth, chargeGrowth,
} from './sizeBudget.js';

/**
 * Throw the first plain-words flipbook reason a new object cannot join a page.
 * @param {object} comic
 * @param {object} page
 * @param {object} object the object about to be added
 */
function checkFlipbookAdd(comic, page, object) {
  if (!object || object.type !== 'flipbook') return;
  const problem = flipbookProblem(object)
    || pageFlipbookProblem([...page.objects, object])
    || inkProblem(comic, [], [object]);
  if (problem) throw new Error(problem);
}

/**
 * Throw the first plain-words flipbook reason one object cannot change to
 * `after`. Only called when the patch replaces `frames`.
 * @param {object} comic
 * @param {object} before the object as it is now
 * @param {object} after the object as the patch would leave it
 */
function checkFlipbookUpdate(comic, before, after) {
  if (!before || before.type !== 'flipbook') return;
  const problem = flipbookProblem(after) || inkProblem(comic, [before], [after]);
  if (problem) throw new Error(problem);
}

/**
 * Throw the first plain-words flipbook reason a whole objects list cannot
 * replace a page's own list (updatePage can swap every object at once).
 * @param {object} comic
 * @param {object} page the page as it is now
 * @param {object[]} after the objects the page would hold
 */
function checkPageObjects(comic, page, after) {
  let problem = pageFlipbookProblem(after);
  if (!problem) {
    for (const object of after) {
      if (!object || object.type !== 'flipbook') continue;
      problem = flipbookProblem(object);
      if (problem) break;
    }
  }
  if (!problem) problem = inkProblem(comic, page.objects, after);
  if (problem) throw new Error(problem);
}

/**
 * The same three checks for a page that is about to join the comic.
 * @param {object} comic
 * @param {object} page the page about to be added
 */
function checkFlipbookPage(comic, page) {
  const objects = Array.isArray(page.objects) ? page.objects : [];
  let problem = pageFlipbookProblem(objects);
  if (!problem) {
    for (const object of objects) {
      if (!object || object.type !== 'flipbook') continue;
      problem = flipbookProblem(object);
      if (problem) break;
    }
  }
  if (!problem) problem = inkProblem(comic, [], objects);
  if (problem) throw new Error(problem);
}

function findPage(comic, pageId) {
  const page = comic.pages.find((p) => p.id === pageId);
  if (!page) throw new Error(`No page ${pageId}`);
  return page;
}

function pageIndex(comic, pageId) {
  const index = comic.pages.findIndex((p) => p.id === pageId);
  if (index < 0) throw new Error(`No page ${pageId}`);
  return index;
}

function findObject(page, objectId) {
  const index = page.objects.findIndex((o) => o.id === objectId);
  if (index < 0) throw new Error(`No object ${objectId}`);
  return index;
}

function touch(comic) {
  comic.updatedAt = new Date().toISOString();
}

/**
 * Add an object to a page. By default it goes on top.
 * @param {object} comic
 * @param {string} pageId
 * @param {object} object a complete format v1 object
 * @param {number} [index]
 */
export function addObject(comic, pageId, object, index) {
  object = copy(object);
  /** The exact compact-JSON bytes this command's last do() added. */
  let delta = 0;
  return {
    label: `add ${object.type}`,
    pageId,
    objectId: object.id,
    do() {
      const page = findPage(comic, pageId);
      if (page.objects.length >= LIMITS.maxObjectsPerPage) {
        throw new Error(`A page can hold up to ${LIMITS.maxObjectsPerPage} things.`);
      }
      if (page.objects.some((o) => o.id === object.id)) throw new Error(`Object ${object.id} is already on this page.`);
      // A dangling picture or character would make the whole comic fail to open.
      // A picture sticker holds its picture the same way an image does.
      if (object.type === 'image' && !Object.prototype.hasOwnProperty.call(comic.assets, object.assetHash)) {
        throw new Error('That picture is no longer in this comic.');
      }
      if (object.type === 'sticker' && typeof object.assetHash === 'string' && object.assetHash &&
          !Object.prototype.hasOwnProperty.call(comic.assets, object.assetHash)) {
        throw new Error('That picture is no longer in this comic.');
      }
      if (object.type === 'character' && !comic.characters.some((c) => c.id === object.characterId)) {
        throw new Error('That character is no longer in this comic.');
      }
      checkFlipbookAdd(comic, page, object);
      const at = index === undefined ? page.objects.length : index;
      delta = insertDelta(page.objects, object);
      guardGrowth(comic, delta);
      page.objects.splice(at, 0, object);
      chargeGrowth(comic, delta);
      touch(comic);
    },
    undo() {
      const page = findPage(comic, pageId);
      page.objects.splice(findObject(page, object.id), 1);
      chargeGrowth(comic, -delta);
      touch(comic);
    },
  };
}

/**
 * Remove one object from a page.
 *
 * If it was part of a join and the group is left with a single bubble, that
 * bubble's joinId is dropped in the same undo step: a join of one is not a
 * join, and leaving it would make the comic look damaged to the next open.
 * @param {object} comic
 * @param {string} pageId
 * @param {string} objectId
 */
export function removeObject(comic, pageId, objectId) {
  let removed = null;
  let at = -1;
  let delta = 0;
  /** The lone bubble left behind, and the join it had, so undo can put it back. */
  let lone = null;
  let loneJoinId;
  return {
    label: 'delete',
    pageId,
    objectId,
    do() {
      const page = findPage(comic, pageId);
      at = findObject(page, objectId);
      delta = removeDelta(page.objects, page.objects[at]);
      [removed] = page.objects.splice(at, 1);
      lone = null;
      if (removed.joinId !== undefined) {
        const left = page.objects.filter((o) => o.joinId === removed.joinId);
        if (left.length === 1) {
          lone = left[0];
          loneJoinId = lone.joinId;
          delta += keyRemoveDelta(lone, 'joinId');
          delete lone.joinId;
        }
      }
      chargeGrowth(comic, delta);
      touch(comic);
    },
    undo() {
      const page = findPage(comic, pageId);
      if (lone) {
        const still = page.objects.find((o) => o.id === lone.id);
        if (still) still.joinId = loneJoinId;
      }
      page.objects.splice(at, 0, removed);
      chargeGrowth(comic, -delta);
      touch(comic);
    },
  };
}

/**
 * Change some properties of an object, for example `{ x, y }` while dragging.
 * Repeated changes to the same keys of the same object merge into one undo step
 * until the stack is sealed (call stack.sealLast() on mouse up).
 *
 * The byte delta is counted key by key inside `patchDelta`, never by
 * stringifying the object twice, so dragging a 40,000-point flipbook stays
 * cheap (a drag is not allowed to walk every point on every mouse move).
 * @param {object} comic
 * @param {string} pageId
 * @param {string} objectId
 * @param {object} patch
 * @param {string} [label]
 */
export function updateObject(comic, pageId, objectId, patch, label = 'change') {
  checkPatch(patch);
  const keys = Object.keys(patch);
  const replacesFrames = Object.prototype.hasOwnProperty.call(patch, 'frames');
  let before = null;
  let after = copyPatch(patch);
  /** Bytes charged for the change as it stands (a merge adds to it). */
  let charged = 0;
  const command = {
    label,
    kind: 'updateObject',
    pageId,
    objectId,
    keys,
    do() {
      const page = findPage(comic, pageId);
      const obj = page.objects[findObject(page, objectId)];
      // Dragging must stay cheap: only a patch that replaces frames is copied.
      if (replacesFrames) checkFlipbookUpdate(comic, obj, { ...obj, frames: after.frames });
      const delta = patchDelta(obj, after);
      guardGrowth(comic, delta);
      if (before === null) before = snapshot(obj, keys);
      applyPatch(obj, after);
      charged += delta;
      chargeGrowth(comic, delta);
      touch(comic);
    },
    undo() {
      const page = findPage(comic, pageId);
      restore(page.objects[findObject(page, objectId)], before);
      chargeGrowth(comic, -charged);
      charged = 0;
      touch(comic);
    },
    merge(next) {
      if (!next || next.kind !== 'updateObject') return false;
      if (next.pageId !== pageId || next.objectId !== objectId) return false;
      if (next.keys.length !== keys.length || !next.keys.every((k) => keys.includes(k))) return false;
      after = next.patch();
      charged += next.chargedBytes || 0;
      return true;
    },
    patch: () => copyPatch(after),
  };
  /** How many bytes the absorbed command charged, so one undo takes them all back. */
  Object.defineProperty(command, 'chargedBytes', { get: () => charged });
  return command;
}

/**
 * Move an object in the stacking order (bring forward or send back).
 * @param {object} comic
 * @param {string} pageId
 * @param {string} objectId
 * @param {number} toIndex
 */
export function reorderObject(comic, pageId, objectId, toIndex) {
  let from = -1;
  return {
    label: 'reorder',
    pageId,
    objectId,
    do() {
      const page = findPage(comic, pageId);
      from = findObject(page, objectId);
      const [o] = page.objects.splice(from, 1);
      page.objects.splice(clamp(toIndex, 0, page.objects.length), 0, o);
      touch(comic);
    },
    undo() {
      const page = findPage(comic, pageId);
      const [o] = page.objects.splice(findObject(page, objectId), 1);
      page.objects.splice(from, 0, o);
      touch(comic);
    },
  };
}

/**
 * @param {object} comic
 * @param {object} page a complete format v1 page
 * @param {number} [index]
 */
export function addPage(comic, page, index) {
  page = copy(page);
  let delta = 0;
  return {
    label: 'add page',
    pageId: page.id,
    do() {
      if (comic.pages.length >= LIMITS.maxPages) throw new Error(`A comic can have up to ${LIMITS.maxPages} pages.`);
      if (comic.pages.some((p) => p.id === page.id)) throw new Error(`Page ${page.id} is already in the comic.`);
      checkFlipbookPage(comic, page);
      delta = insertDelta(comic.pages, page);
      guardGrowth(comic, delta);
      comic.pages.splice(index === undefined ? comic.pages.length : index, 0, page);
      chargeGrowth(comic, delta);
      touch(comic);
    },
    undo() {
      comic.pages.splice(pageIndex(comic, page.id), 1);
      chargeGrowth(comic, -delta);
      touch(comic);
    },
  };
}

/**
 * Remove a page. The UI must ask for confirmation first (plan B3).
 * The last page cannot be removed.
 * @param {object} comic
 * @param {string} pageId
 */
export function removePage(comic, pageId) {
  let removed = null;
  let at = -1;
  let delta = 0;
  return {
    label: 'delete page',
    pageId,
    do() {
      if (comic.pages.length <= 1) throw new Error('A comic needs at least one page.');
      at = pageIndex(comic, pageId);
      delta = removeDelta(comic.pages, comic.pages[at]);
      [removed] = comic.pages.splice(at, 1);
      chargeGrowth(comic, delta);
      touch(comic);
    },
    undo() {
      comic.pages.splice(at, 0, removed);
      chargeGrowth(comic, -delta);
      touch(comic);
    },
  };
}

/**
 * @param {object} comic
 * @param {string} pageId
 * @param {number} toIndex
 */
export function movePage(comic, pageId, toIndex) {
  let from = -1;
  return {
    label: 'move page',
    pageId,
    do() {
      from = pageIndex(comic, pageId);
      const [p] = comic.pages.splice(from, 1);
      comic.pages.splice(clamp(toIndex, 0, comic.pages.length), 0, p);
      touch(comic);
    },
    undo() {
      const [p] = comic.pages.splice(pageIndex(comic, pageId), 1);
      comic.pages.splice(from, 0, p);
      touch(comic);
    },
  };
}

/**
 * Change page-level fields such as layout, titleBar, narration or dialogue.
 * @param {object} comic
 * @param {string} pageId
 * @param {object} patch
 * @param {string} [label]
 */
export function updatePage(comic, pageId, patch, label = 'change page') {
  checkPatch(patch);
  const keys = Object.keys(patch);
  let before = null;
  let after = copyPatch(patch);
  /** Bytes charged for the change as it stands (a merge adds to it). */
  let charged = 0;
  const command = {
    label,
    kind: 'updatePage',
    pageId,
    keys,
    do() {
      const page = findPage(comic, pageId);
      if (Array.isArray(after.objects) && after.objects.length > LIMITS.maxObjectsPerPage) {
        throw new Error(`A page can hold up to ${LIMITS.maxObjectsPerPage} things.`);
      }
      if (Array.isArray(after.objects)) checkPageObjects(comic, page, after.objects);
      const delta = patchDelta(page, after);
      guardGrowth(comic, delta);
      if (before === null) before = snapshot(page, keys);
      applyPatch(page, after);
      charged += delta;
      chargeGrowth(comic, delta);
      touch(comic);
    },
    undo() {
      restore(findPage(comic, pageId), before);
      chargeGrowth(comic, -charged);
      charged = 0;
      touch(comic);
    },
    // Typing in the narration box merges into one undo step, like a drag.
    merge(next) {
      if (!next || next.kind !== 'updatePage' || next.pageId !== pageId) return false;
      if (next.keys.length !== keys.length || !next.keys.every((k) => keys.includes(k))) return false;
      after = next.patch();
      charged += next.chargedBytes || 0;
      return true;
    },
    patch: () => copyPatch(after),
  };
  Object.defineProperty(command, 'chargedBytes', { get: () => charged });
  return command;
}

/** Patches may not change ids: undo finds things by id. */
function checkPatch(patch) {
  if (!patch || typeof patch !== 'object') throw new TypeError('A patch must be an object.');
  if (Object.prototype.hasOwnProperty.call(patch, 'id')) throw new Error('A patch cannot change an id.');
}

/** Deep copy of a patch that keeps keys set to undefined (they mean "remove"). */
function copyPatch(patch) {
  const out = {};
  for (const [k, v] of Object.entries(patch)) out[k] = copy(v);
  return out;
}

/** Remember the current values of `keys`, including which keys were absent. */
function snapshot(target, keys) {
  const values = {};
  const absent = [];
  for (const k of keys) {
    if (Object.prototype.hasOwnProperty.call(target, k)) values[k] = copy(target[k]);
    else absent.push(k);
  }
  return { values, absent };
}

/** Put back a snapshot: restore values and delete keys that were absent. */
function restore(target, snap) {
  Object.assign(target, copy(snap.values));
  for (const k of snap.absent) delete target[k];
}

/** Apply a patch. A key set to undefined is deleted. */
function applyPatch(target, patch) {
  for (const [k, v] of Object.entries(patch)) {
    if (v === undefined) delete target[k];
    else target[k] = copy(v);
  }
}

function clamp(n, lo, hi) {
  return Math.max(lo, Math.min(hi, n));
}

/** Deep copy of plain JSON data, so undo snapshots cannot be changed later. */
function copy(v) {
  return v === undefined ? undefined : JSON.parse(JSON.stringify(v));
}

/**
 * Is a character still needed by this comic? A page may show it, and a
 * flipbook's actor may move it (format v5: `flipbook.actors`). Either way the
 * character must stay, or the saved file names a character that is not there
 * and will not open again.
 * @param {object} comic
 * @param {string} characterId
 * @returns {boolean}
 */
export function characterInUse(comic, characterId) {
  const pages = comic && Array.isArray(comic.pages) ? comic.pages : [];
  return pages.some((page) => {
    const objects = page && Array.isArray(page.objects) ? page.objects : [];
    return objects.some((object) => {
      if (!object) return false;
      if (object.type === 'character' && object.characterId === characterId) return true;
      return actorCharacterIds(object).includes(characterId);
    });
  });
}

/**
 * Add a character to the comic, or replace the one with the same id (a new
 * look from the character builder). Every page that shows the character
 * changes, so the command has no pageId.
 * @param {object} comic
 * @param {object} character a complete format v1 character
 * @param {string} [label]
 */
export function putCharacter(comic, character, label) {
  character = copy(character);
  let before = null;
  let delta = 0;
  return {
    label: label || 'change character',
    affectsAllPages: true,
    do() {
      const at = comic.characters.findIndex((c) => c.id === character.id);
      if (at < 0) {
        if (comic.characters.length >= LIMITS.maxCharacters) {
          throw new Error(`A comic can have up to ${LIMITS.maxCharacters} characters.`);
        }
        before = null;
        delta = insertDelta(comic.characters, character);
        guardGrowth(comic, delta);
        comic.characters.push(copy(character));
        chargeGrowth(comic, delta);
      } else {
        before = comic.characters[at];
        delta = jsonBytes(character) - jsonBytes(before);
        guardGrowth(comic, delta);
        comic.characters[at] = copy(character);
        chargeGrowth(comic, delta);
      }
      touch(comic);
    },
    undo() {
      const at = comic.characters.findIndex((c) => c.id === character.id);
      if (at < 0) return; // never touch the wrong character
      if (before) comic.characters[at] = before;
      else {
        // A character still shown on a page — or moving as a flipbook actor —
        // must stay, or the comic would not open.
        if (characterInUse(comic, character.id)) {
          touch(comic);
          return;
        }
        comic.characters.splice(at, 1);
      }
      chargeGrowth(comic, -delta);
      touch(comic);
    },
  };
}
