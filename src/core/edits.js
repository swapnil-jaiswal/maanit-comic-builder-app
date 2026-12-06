/**
 * Ready-made commands that change a comic (format v1).
 * Every tool should build its changes from these, so undo stays correct.
 * Each function returns a Command for CommandStack.execute().
 */

function findPage(comic, pageId) {
  const page = comic.pages.find((p) => p.id === pageId);
  if (!page) throw new Error(`No page ${pageId}`);
  return page;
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
  return {
    label: `add ${object.type}`,
    do() {
      const page = findPage(comic, pageId);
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
  const keys = Object.keys(patch);
  let before = null;
  let after = { ...patch };
  const cmd = {
    label,
    pageId,
    objectId,
    keys,
    do() {
      const page = findPage(comic, pageId);
      const obj = page.objects[findObject(page, objectId)];
      if (before === null) {
        before = {};
        for (const k of keys) before[k] = structuredCloneSafe(obj[k]);
      }
      Object.assign(obj, structuredCloneSafe(after));
      touch(comic);
    },
    undo() {
      const page = findPage(comic, pageId);
      Object.assign(page.objects[findObject(page, objectId)], structuredCloneSafe(before));
      touch(comic);
    },
    merge(next) {
      if (next.pageId !== pageId || next.objectId !== objectId) return false;
      if (next.keys.length !== keys.length || !next.keys.every((k) => keys.includes(k))) return false;
      after = next.after();
      return true;
    },
    after: () => ({ ...after }),
  };
  return cmd;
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
  return {
    label: 'add page',
    do() {
      comic.pages.splice(index === undefined ? comic.pages.length : index, 0, page);
      touch(comic);
    },
    undo() {
      comic.pages.splice(comic.pages.findIndex((p) => p.id === page.id), 1);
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
    do() {
      if (comic.pages.length <= 1) throw new Error('A comic needs at least one page.');
      at = comic.pages.findIndex((p) => p.id === pageId);
      if (at < 0) throw new Error(`No page ${pageId}`);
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
    do() {
      from = comic.pages.findIndex((p) => p.id === pageId);
      if (from < 0) throw new Error(`No page ${pageId}`);
      const [p] = comic.pages.splice(from, 1);
      comic.pages.splice(clamp(toIndex, 0, comic.pages.length), 0, p);
      touch(comic);
    },
    undo() {
      const [p] = comic.pages.splice(comic.pages.findIndex((x) => x.id === pageId), 1);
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
  let before = null;
  return {
    label,
    do() {
      const page = findPage(comic, pageId);
      if (before === null) {
        before = {};
        for (const k of Object.keys(patch)) before[k] = structuredCloneSafe(page[k]);
      }
      Object.assign(page, structuredCloneSafe(patch));
      touch(comic);
    },
    undo() {
      Object.assign(findPage(comic, pageId), structuredCloneSafe(before));
      touch(comic);
    },
  };
}

function clamp(n, lo, hi) {
  return Math.max(lo, Math.min(hi, n));
}

/** Deep copy of plain JSON data, so undo snapshots cannot be changed later. */
function structuredCloneSafe(v) {
  return v === undefined ? undefined : JSON.parse(JSON.stringify(v));
}
