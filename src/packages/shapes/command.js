/**
 * Change shape: one undo step that converts a whole comic to another page shape.
 *
 * `planConversion` (convert.js) works out what every page and object becomes;
 * this module turns that plan into a single command, so the child can undo the
 * whole conversion with one Ctrl+Z. Pieces 14 and 15 only ever call
 * `editor.stack.execute(changeShapeCommand(editor.comic, plan))`.
 *
 * Three promises hold here (plan v2 section 4, "Command"):
 *
 * 1. One net byte check, before anything changes. The compact-JSON delta of the
 *    page, every layout, every panels list and every object patch is added up
 *    first and passed to `guardGrowth` once. If the comic would pass the limit,
 *    `ComicFullError` is thrown with the comic and both stacks untouched - a
 *    conversion never half-happens.
 * 2. The byte total is charged once (and reversed on undo), so `comicBytes`
 *    stays equal to a fresh recount.
 * 3. Execute, undo and redo each stamp a fresh `updatedAt`, strictly newer than
 *    the one before it: Drive's sync treats an equal `updatedAt` as "same"
 *    (save/drive/sync.js), and an undo right after a change can land in the
 *    same millisecond.
 *
 * The history entry keeps only old and new field values (page size, layouts,
 * panels lists, patched object fields) - never pages, objects, frames or
 * strokes, so a 60-object conversion costs a few kilobytes, not a copy of the
 * comic. Each object's change is stored as `[objectId, before, after]`: a field
 * that is in `after` was set, one that is only in `before` was removed, and a
 * key in neither is left alone.
 *
 * @typedef {object} ShapePlan
 * @property {{ width: number, height: number }} pageSize
 * @property {Array<{ pageId: string, layout: string, panels: object[], objects: Array<{ id: string, patch: object }> }>} pages
 * @property {object[]} [warnings]
 *
 * @typedef {object} PageChange
 * @property {string} pageId
 * @property {[string, string]} layout  before, after
 * @property {[object[], object[]]} panels  before, after (deep copies)
 * @property {Array<[string, object, object]>} objects  [objectId, before, after]
 */

import { chargeGrowth, comicBytes, guardGrowth, jsonBytes, patchDelta } from '../../core/sizeBudget.js';

/** Deep copy of plain JSON data, so the comic never shares it with the plan or the history. */
function copy(value) {
  return value === undefined ? undefined : JSON.parse(JSON.stringify(value));
}

/** Does this object own the key with a written value? */
function has(object, key) {
  return Object.prototype.hasOwnProperty.call(object, key) && object[key] !== undefined;
}

/**
 * Set an object's fields to `desired`: every key of `desired` is set, every key
 * that only the other side has is deleted. This restores "the key was never
 * there" as an absence, not as a key whose value is undefined.
 * @param {object} object
 * @param {object} desired
 * @param {object} other
 */
function setFields(object, desired, other) {
  const keys = new Set(Object.keys(desired).concat(Object.keys(other)));
  for (const key of keys) {
    if (Object.prototype.hasOwnProperty.call(desired, key)) object[key] = copy(desired[key]);
    else delete object[key];
  }
}

/**
 * A fresh `updatedAt` that is always later than the one already there.
 * The clock alone is not enough: with a frozen or coarse clock (fake timers,
 * an old laptop) two steps can fall in the same millisecond, and Drive would
 * then call the two saves "the same".
 * @param {object} comic
 */
function touch(comic) {
  const now = Date.now();
  const previous = Date.parse(comic.updatedAt);
  const stamp = Number.isFinite(previous) && now <= previous ? previous + 1 : now;
  comic.updatedAt = new Date(stamp).toISOString();
}

/**
 * Build the command that converts `comic` exactly as `plan` says.
 *
 * The plan is checked against the comic here, before anything changes: a page
 * or object the plan names but the comic does not have is a programming error,
 * not something to skip over half-way through a conversion.
 *
 * @param {object} comic the live comic (it is changed by `do()`)
 * @param {ShapePlan} plan from `planConversion`
 * @returns {{ label: string, affectsAllPages: boolean, delta: number, changes: object, do: () => void, undo: () => void }}
 */
export function changeShapeCommand(comic, plan) {
  if (!comic || typeof comic !== 'object' || !comic.page || !Array.isArray(comic.pages)) {
    throw new TypeError('changeShapeCommand needs a comic with a page size and pages.');
  }
  if (!plan || typeof plan !== 'object' || !Array.isArray(plan.pages)) {
    throw new TypeError('changeShapeCommand needs a conversion plan.');
  }
  const target = plan.pageSize;
  if (!target || typeof target.width !== 'number' || typeof target.height !== 'number') {
    throw new TypeError('The plan has no page size.');
  }

  const fromSize = { width: comic.page.width, height: comic.page.height };
  const toSize = { width: target.width, height: target.height };

  /**
   * The net compact-JSON change of the whole conversion, counted before any of
   * it is applied. Everything below patches a different part of the comic, so
   * the parts add up exactly.
   */
  let delta = patchDelta(comic.page, toSize);

  /** @type {PageChange[]} */
  const pages = plan.pages.map((entry) => {
    if (!entry || typeof entry !== 'object') throw new TypeError('The plan has a page entry that is not an object.');
    const page = comic.pages.find((p) => p.id === entry.pageId);
    if (!page) throw new Error(`The plan names page ${entry.pageId}, which this comic does not have.`);
    if (typeof entry.layout !== 'string') throw new TypeError(`The plan gives page ${entry.pageId} no layout.`);
    if (!Array.isArray(entry.panels)) throw new TypeError(`The plan gives page ${entry.pageId} no panels list.`);

    delta += patchDelta(page, { layout: entry.layout });
    delta += jsonBytes(entry.panels) - jsonBytes(page.panels);

    const objects = (entry.objects || []).map((change) => {
      const object = page.objects.find((o) => o.id === change.id);
      if (!object) throw new Error(`The plan names object ${change.id}, which page ${entry.pageId} does not have.`);
      const patch = change.patch || {};
      delta += patchDelta(object, patch);

      /** The fields the patch writes, and the fields it removes. Only these are history. */
      const before = {};
      const after = {};
      for (const key of Object.keys(patch)) {
        if (has(object, key)) before[key] = copy(object[key]);
        if (patch[key] !== undefined) after[key] = copy(patch[key]);
      }
      return [object.id, before, after];
    });

    return {
      pageId: page.id,
      layout: [page.layout, entry.layout],
      panels: [copy(page.panels), copy(entry.panels)],
      objects,
    };
  });

  const changes = { pageSize: [copy(fromSize), copy(toSize)], pages };

  /** @param {string} pageId */
  const findPage = (pageId) => {
    const page = comic.pages.find((p) => p.id === pageId);
    if (!page) throw new Error(`No page ${pageId}`);
    return page;
  };

  /**
   * Count the comic and refuse a conversion that would pass the byte ceiling.
   * `do()` calls this itself, so a refusal never half-happens; the Change shape
   * dialog calls it before it writes the kept copy, so a comic that cannot
   * change leaves no copy behind either (review fix 2).
   * @throws {ComicFullError}
   */
  const check = () => {
    // Count the comic before anything moves. A total that was never built is
    // recounted lazily by chargeGrowth from the comic as it is *then*, which
    // after a shrinking conversion would be wrong by the whole delta.
    comicBytes(comic);
    // One refusal, before the first change: the comic and both stacks stay as they were.
    guardGrowth(comic, delta);
  };

  return {
    label: 'Change shape',
    affectsAllPages: true,
    delta,
    changes,
    check,
    do() {
      check();
      comic.page.width = toSize.width;
      comic.page.height = toSize.height;
      for (const entry of pages) {
        const page = findPage(entry.pageId);
        page.layout = entry.layout[1];
        page.panels = copy(entry.panels[1]);
        for (const [objectId, before, after] of entry.objects) {
          setFields(page.objects.find((o) => o.id === objectId), after, before);
        }
      }
      chargeGrowth(comic, delta);
      touch(comic);
    },
    undo() {
      comic.page.width = fromSize.width;
      comic.page.height = fromSize.height;
      for (const entry of pages) {
        const page = findPage(entry.pageId);
        page.layout = entry.layout[0];
        page.panels = copy(entry.panels[0]);
        for (const [objectId, before, after] of entry.objects) {
          setFields(page.objects.find((o) => o.id === objectId), before, after);
        }
      }
      chargeGrowth(comic, -delta);
      touch(comic);
    },
  };
}
