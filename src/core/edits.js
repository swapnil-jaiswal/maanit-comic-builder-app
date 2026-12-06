/**
 * Ready-made commands that change a comic (format v1).
 * Every tool should build its changes from these, so undo stays correct.
 * Each function returns a Command for CommandStack.execute().
 *
 * Every command carries `pageId` (and `objectId` where it has one), so the
 * canvas view can redraw only what changed. Patches are deep-copied when the
 * command is made, so changing the caller's object later has no effect.
 */
import { LIMITS } from '../format/comic.js';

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
      if (object.type === 'image' && !Object.prototype.hasOwnProperty.call(comic.assets, object.assetHash)) {
        throw new Error('That picture is no longer in this comic.');
      }
      if (object.type === 'character' && !comic.characters.some((c) => c.id === object.characterId)) {
        throw new Error('That character is no longer in this comic.');
      }
      const at = index === undefined ? page.objects.length : index;
      page.objects.splice(at, 0, object);
      touch(comic);
    },
    undo() {
      const page = findPage(comic, pageId);
      page.objects.splice(findObject(page, object.id), 1);
      touch(comic);
    },
  };
}

/**
 * @param {object} comic
 * @param {string} pageId
 * @param {string} objectId
 */
export function removeObject(comic, pageId, objectId) {
  let removed = null;
  let at = -1;
  return {
    label: 'delete',
    pageId,
    objectId,
    do() {
      const page = findPage(comic, pageId);
      at = findObject(page, objectId);
      [removed] = page.objects.splice(at, 1);
      touch(comic);
    },
    undo() {
      findPage(comic, pageId).objects.splice(at, 0, removed);
      touch(comic);
    },
  };
}

/**
 * Change some properties of an object, for example `{ x, y }` while dragging.
 * Repeated changes to the same keys of the same object merge into one undo step
 * until the stack is sealed (call stack.sealLast() on mouse up).
 * @param {object} comic
 * @param {string} pageId
 * @param {string} objectId
 * @param {object} patch
 * @param {string} [label]
 */
export function updateObject(comic, pageId, objectId, patch, label = 'change') {
  checkPatch(patch);
  const keys = Object.keys(patch);
  let before = null;
  let after = copyPatch(patch);
  return {
    label,
    kind: 'updateObject',
    pageId,
    objectId,
    keys,
    do() {
      const page = findPage(comic, pageId);
      const obj = page.objects[findObject(page, objectId)];
      if (before === null) before = snapshot(obj, keys);
      applyPatch(obj, after);
      touch(comic);
    },
    undo() {
      const page = findPage(comic, pageId);
      restore(page.objects[findObject(page, objectId)], before);
      touch(comic);
    },
    merge(next) {
      if (!next || next.kind !== 'updateObject') return false;
      if (next.pageId !== pageId || next.objectId !== objectId) return false;
      if (next.keys.length !== keys.length || !next.keys.every((k) => keys.includes(k))) return false;
      after = next.patch();
      return true;
    },
    patch: () => copyPatch(after),
  };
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
  return {
    label: 'add page',
    pageId: page.id,
    do() {
      if (comic.pages.length >= LIMITS.maxPages) throw new Error(`A comic can have up to ${LIMITS.maxPages} pages.`);
      if (comic.pages.some((p) => p.id === page.id)) throw new Error(`Page ${page.id} is already in the comic.`);
      comic.pages.splice(index === undefined ? comic.pages.length : index, 0, page);
      touch(comic);
    },
    undo() {
      comic.pages.splice(pageIndex(comic, page.id), 1);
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
  return {
    label: 'delete page',
    pageId,
    do() {
      if (comic.pages.length <= 1) throw new Error('A comic needs at least one page.');
      at = pageIndex(comic, pageId);
      [removed] = comic.pages.splice(at, 1);
      touch(comic);
    },
    undo() {
      comic.pages.splice(at, 0, removed);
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
  return {
    label,
    kind: 'updatePage',
    pageId,
    keys,
    do() {
      const page = findPage(comic, pageId);
      if (Array.isArray(after.objects) && after.objects.length > LIMITS.maxObjectsPerPage) {
        throw new Error(`A page can hold up to ${LIMITS.maxObjectsPerPage} things.`);
      }
      if (before === null) before = snapshot(page, keys);
      applyPatch(page, after);
      touch(comic);
    },
    undo() {
      restore(findPage(comic, pageId), before);
      touch(comic);
    },
    // Typing in the narration box merges into one undo step, like a drag.
    merge(next) {
      if (!next || next.kind !== 'updatePage' || next.pageId !== pageId) return false;
      if (next.keys.length !== keys.length || !next.keys.every((k) => keys.includes(k))) return false;
      after = next.patch();
      return true;
    },
    patch: () => copyPatch(after),
  };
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
        comic.characters.push(copy(character));
      } else {
        before = comic.characters[at];
        comic.characters[at] = copy(character);
      }
      touch(comic);
    },
    undo() {
      const at = comic.characters.findIndex((c) => c.id === character.id);
      if (at < 0) return; // never touch the wrong character
      if (before) comic.characters[at] = before;
      else {
        // A character still shown on a page must stay, or the comic would not open.
        const inUse = comic.pages.some((p) => p.objects.some((o) => o.type === 'character' && o.characterId === character.id));
        if (!inUse) comic.characters.splice(at, 1);
      }
      touch(comic);
    },
  };
}
