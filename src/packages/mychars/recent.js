/**
 * "🕘 Use again": the last few pictures this comic has taken in — picture
 * characters, shelf objects and shelf backgrounds — newest first, so a child
 * can put the hero back on a panel without walking through 🧺 My stuff again.
 *
 * Everything here is read from the comic itself, never from the cast store:
 * - a shelf picture is an asset entry with `shelf` set ('object' or
 *   'background', ./shelf.js) and a `shelvedAt` time;
 * - a picture character is a character of style 'picture' (./poses.js) whose
 *   pose pictures are in `comic.assets`; its time is the asset entry's
 *   `addedAt` (an extra field the validator ignores, as `shelvedAt` is), or
 *   `shelvedAt` when the picture came from a shelf.
 *
 * A missing time sorts as the oldest, exactly as shelfItems() already treats a
 * missing `shelvedAt`, so the order never depends on the sort being stable.
 *
 * Nothing is invented and nothing in the bin comes back: a character that is no
 * longer in `comic.characters`, a picture that is no longer on a shelf and a
 * pose picture that has left `comic.assets` are simply not listed.
 *
 * Putting an item back is one undo step ('use again'), because it is one
 * addObject: the character copy stands where a new character stands
 * (src/core/placeInPanel.js), and a shelf picture lands through
 * placeShelfPicture() so a background goes in behind everything.
 *
 * Pure apart from that one editor call: no DOM, no Fabric, no network.
 */
import { addObject } from '../../core/edits.js';
import { createObject } from '../../format/comic.js';
import { placement } from '../../core/placeInPanel.js';
import { placeShelfPicture } from './save.js';
import { SHELVES, shelfLabel, shelfOf } from './shelf.js';
import { PICTURE_STYLE } from './poses.js';

/** How many pictures the tray shows when the caller does not say. */
export const MAX_RECENT = 8;

/** The undo step a picture taken from the tray makes. */
const LABEL = 'use again';

/**
 * The time an asset entry carries, or '' when it has none: the NEWEST of its
 * `addedAt` (when the picture came into the comic) and its `shelvedAt` (when it
 * was kept in My stuff), so a picture kept on a shelf again is the newest one.
 * Both are ISO times, so the newer is the larger string.
 * @param {{ addedAt?: unknown, shelvedAt?: unknown } | null | undefined} entry
 * @returns {string}
 */
function stampOf(entry) {
  if (!entry) return '';
  const added = typeof entry.addedAt === 'string' ? entry.addedAt : '';
  const shelved = typeof entry.shelvedAt === 'string' ? entry.shelvedAt : '';
  return added > shelved ? added : shelved;
}

/**
 * The picture hashes of a character's poses, in the order the poses are in.
 * @param {object} character
 * @returns {string[]}
 */
function poseHashes(character) {
  const poses = Array.isArray(character && character.poses) ? character.poses : [];
  const hashes = [];
  for (const pose of poses) {
    if (pose && typeof pose.hash === 'string' && pose.hash) hashes.push(pose.hash);
  }
  return hashes;
}

/**
 * The last pictures this comic took in, newest first.
 *
 * @param {{ assets?: Record<string, object>, characters?: object[] } | null | undefined} comic
 * @param {number} [max] how many to list (MAX_RECENT when not given)
 * @returns {{ kind: 'character' | 'object' | 'background', id?: string, hash?: string,
 *             label: string, thumbHash: string, at: string }[]}
 */
export function recentItems(comic, max = MAX_RECENT) {
  const wanted = Number.isFinite(max) ? Math.max(0, Math.floor(max)) : MAX_RECENT;
  if (wanted === 0) return [];
  const assets = comic && comic.assets ? comic.assets : null;
  if (!assets) return [];
  const has = (hash) => typeof hash === 'string' && hash &&
    Object.prototype.hasOwnProperty.call(assets, hash);

  const found = [];
  let key = -1;

  // Shelf pictures: the entry is the picture, so it is there by definition.
  for (const hash of Object.keys(assets)) {
    key += 1;
    const entry = assets[hash];
    if (!entry) continue;
    const shelf = shelfOf(entry);
    if (!shelf || !SHELVES.includes(shelf)) continue;
    const at = stampOf(entry);
    found.push({ at, key, item: { kind: shelf, hash, label: shelfLabel(entry.label), thumbHash: hash, at } });
  }

  // Picture characters: only the ones whose first pose picture is still here
  // can be drawn, and a character without one is left out rather than shown
  // broken. Characters keep no clock of their own, so their time is the newest
  // stamp on a pose picture.
  const characters = Array.isArray(comic && comic.characters) ? comic.characters : [];
  for (const character of characters) {
    key += 1;
    if (!character || character.style !== PICTURE_STYLE) continue;
    if (character.binnedAt || character.removedAt) continue;
    const hashes = poseHashes(character);
    const here = hashes.filter(has);
    if (!here.length) continue;
    let at = '';
    for (const hash of here) {
      const stamp = stampOf(assets[hash]);
      if (stamp > at) at = stamp;
    }
    found.push({
      at,
      key,
      item: {
        kind: 'character',
        id: character.id,
        label: typeof character.name === 'string' ? character.name : '',
        thumbHash: here[0],
        at,
      },
    });
  }

  found.sort((a, b) => {
    if (a.at !== b.at) return a.at < b.at ? 1 : -1;
    return b.key - a.key;
  });
  return found.slice(0, wanted).map((row) => row.item);
}

/** What a picture that has left the comic says, wherever it is noticed. */
const GONE = 'That picture is not in this comic any more.';

/**
 * Put one picture from the tray on the current page, in one undo step.
 *
 * The entry is checked again HERE, just before it is placed — the list was read
 * when the popover opened, and a picture can leave the comic in between (taken
 * off its shelf, moved to the other shelf, a character binned): a row that is
 * no longer what it says is not placed, and the caller says the same "not in
 * this comic any more" line the rest of the app uses.
 *
 * A character copy is a character object (same character, first pose, same
 * flip), standing where a new character stands in the panel that `where` picks.
 * A shelf picture lands through placeShelfPicture() with the same `where`, so a
 * background covers the whole panel at the back (the popover goes through
 * save.js placeBackgroundOnFrame instead, which also crops it to the panel).
 *
 * @param {import('../../core/editor.js').Editor} editor
 * @param {{ kind: 'character' | 'object' | 'background', id?: string, hash?: string }} item
 *        one row of recentItems()
 * @param {{ point?: { x: number, y: number } | null, selected?: object[], rememberedId?: string | null }} [where]
 *        as src/core/placeInPanel.js reads it
 * @returns {object} the new object on the page
 */
export function useRecent(editor, item, where = {}) {
  const comic = editor.comic;
  const kind = item && item.kind;
  if (kind === 'object' || kind === 'background') {
    const hash = item.hash;
    const entry = comic.assets && typeof hash === 'string' ? comic.assets[hash] : null;
    if (!entry || shelfOf(entry) !== kind) throw new Error(GONE);
    return placeShelfPicture(editor, hash, null, { where });
  }
  if (kind !== 'character') throw new Error('That is not a kind of picture I can use again.');

  const character = comic.characters.find((c) => c.id === item.id);
  // A binned or deleted character is not here any more: nothing in the bin
  // comes back (the list leaves it out, and this catches a bin made since).
  if (!character || character.binnedAt || character.removedAt || character.style !== PICTURE_STYLE) {
    throw new Error('That character is not in this comic any more.');
  }
  const hash = poseHashes(character).find((h) => comic.assets && Object.prototype.hasOwnProperty.call(comic.assets, h));
  if (!hash) throw new Error(GONE);
  const entry = comic.assets[hash];
  const width = Number(entry.width) > 0 ? Number(entry.width) : 100;
  const height = Number(entry.height) > 0 ? Number(entry.height) : 100;
  const box = placement(comic, editor.currentPage, 'character', width, height, where).box;
  const pose = character.poses.find((p) => p && p.hash === hash);
  const object = createObject('character', {
    characterId: character.id,
    expression: pose.name,
    x: box.x,
    y: box.y,
    w: box.w,
    h: box.h,
    panelId: box.panelId,
  });
  editor.stack.sealLast();
  editor.stack.transaction(LABEL, () => {
    editor.stack.execute(addObject(comic, editor.currentPageId, object));
  });
  editor.stack.sealLast();
  editor.select([object.id]);
  return object;
}
