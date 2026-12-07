/**
 * Copy one page of a comic into a new comic of the picked shape (change shape,
 * F2; hermes/convert/PLAN.md, D3-D5).
 *
 * The child is on page 7 of a Tall comic and wants that page as a Wide comic of
 * its own. This module makes that comic: a one-page copy with the whole comic's
 * characters, credits and assets (assets are hash references, so keeping them
 * costs nothing and a missing picture would cost the child), a title that names
 * the page and the shape, and every object re-fitted to the new page by the
 * same conversion the Change shape tool uses.
 *
 * Nothing here touches the open comic, an editor or an undo stack: the copy is
 * cloned first and the conversion runs on the clone with a throw-away
 * CommandStack, so the size check (`command.check`) still refuses a page too big
 * to convert, and Undo is never involved. A refused conversion throws
 * ComicFullError before anything is saved, and the clone is simply dropped.
 *
 * Pure apart from `crypto` ids and the clock.
 */

import { CommandStack } from '../../core/commands.js';
import { ComicFullError, recount } from '../../core/sizeBudget.js';
import { newId } from '../../format/comic.js';
import { FLIP_LIMITS } from '../../format/flipbook.js';
import { shapeOf } from '../../format/shapes.js';
import { changeShapeCommand } from './command.js';
import { planConversion } from './convert.js';

/** How long a copied comic's title may be, in letters. */
export const COPY_TITLE_MAX = 120;

/** How the child reads each shape's name. */
const SHAPE_LABELS = Object.freeze({ tall: 'Tall', wide: 'Wide', square: 'Square' });

/** The name a comic with a blank title is copied under. */
const UNTITLED = 'My comic';

/**
 * The title of a page's copy: "Dragon Day - page 2 (Wide)".
 *
 * The page and the shape at the end are the point of the name, so they are never
 * cut; the comic's own title gives way first, and the space a cut leaves behind
 * is trimmed off.
 * @param {{ title?: string, page?: { width: number, height: number } }} comic
 * @param {number} pageNumber
 * @param {'tall'|'wide'|'square'} shape
 * @returns {string}
 */
export function pageCopyTitle(comic, pageNumber, shape) {
  // A shape this version does not know is named after the page it is really on.
  const name = SHAPE_LABELS[shape] || SHAPE_LABELS[shapeOf(comic && comic.page)];
  const tail = ` - page ${Number(pageNumber) || 1} (${name})`;
  const raw = comic && typeof comic.title === 'string' ? comic.title.trim() : '';
  let head = raw || UNTITLED;
  const room = COPY_TITLE_MAX - tail.length;
  if (head.length > room) head = head.slice(0, Math.max(0, room)).replace(/\s+$/, '');
  if (!head) head = UNTITLED.slice(0, Math.max(0, room));
  return `${head}${tail}`;
}

/**
 * A new comic that holds one page of `comic`, and nothing else of it but the
 * comic-wide parts: characters, credits and the assets map.
 *
 * Page and object ids are kept (they are per comic); only the comic id is new,
 * and both dates are fresh. The original is not touched.
 * @param {object} comic
 * @param {string} pageId
 * @returns {object} the one-page comic, still in the original's shape
 * @throws {Error} 'No such page' when the comic has no page with that id
 */
export function onePageComic(comic, pageId) {
  const pages = comic && Array.isArray(comic.pages) ? comic.pages : [];
  const index = pages.findIndex((page) => page && page.id === pageId);
  if (index < 0) throw new Error('No such page');
  const copy = structuredClone(comic);
  const now = new Date().toISOString();
  copy.id = newId('comic');
  copy.pages = [copy.pages[index]];
  copy.createdAt = now;
  copy.updatedAt = now;
  return copy;
}

/**
 * Make the one-page comic of `pageId` in `toShape`, ready to be saved.
 *
 * A shape other than the page's own is converted exactly as Change shape would
 * convert it (same plan, same command, same size check), on the copy: the open
 * comic is never read as a place to write. The picked shape may be the page's
 * own, which makes a plain one-page copy with no conversion and no warnings
 * (PLAN.md D3).
 * @param {object} comic
 * @param {string} pageId
 * @param {'tall'|'wide'|'square'} toShape
 * @param {{ check?: (context: object) => object[] }} [options] the overflow
 *   checker of shapes/overflow.js, as Change shape uses it
 * @returns {{ comic: object, warnings: object[] }}
 * @throws {ComicFullError} when the converted page would pass the byte ceiling
 * @throws {Error} 'No such page'
 */
export function makePageCopy(comic, pageId, toShape, { check } = {}) {
  const pageNumber = (comic.pages || []).findIndex((page) => page && page.id === pageId) + 1;
  const copy = onePageComic(comic, pageId);
  let warnings = [];
  if (shapeOf(copy.page) !== toShape) {
    const plan = planConversion(copy, toShape, check);
    if (plan) {
      // Its own stack: the conversion really happens (so the byte check refuses
      // a page that is too big), and none of it can be undone into the comic
      // the child has open.
      new CommandStack().execute(changeShapeCommand(copy, plan));
      warnings = plan.warnings || [];
    }
  }
  copy.title = pageCopyTitle(comic, pageNumber || 1, toShape);
  // The copy is a comic of its own, so it must not pass the limit the editor
  // refuses to write past: the conversion's own check counts the page before the
  // new title, and a plain copy (the page's own shape) has no check at all. A
  // full one-page comic plus " - page N (Wide)" is exactly how a copy lands a
  // few bytes over. `recount` also leaves the copy's cached total equal to a
  // fresh count, so nothing later reads a total that forgot the title.
  if (recount(copy) > FLIP_LIMITS.maxComicBytes) throw new ComicFullError();
  return { comic: copy, warnings };
}
