/**
 * Saving a picture character, in one undo step.
 *
 * A new character needs its picture in `comic.assets`, the character itself and
 * the object on the page: addObject refuses a character that is not in the
 * comic yet, and the character refuses a pose whose picture is not in the
 * assets, so all three go into one transaction. Undo then takes the object, the
 * character and the picture entry away together (docs/FORMAT.md section 2).
 *
 * No DOM here, so the undo behaviour is unit-tested in a node environment.
 */
import { addObject, putCharacter } from '../../core/edits.js';
import { addAssetCommand, assetInUse, removeAssetCommand } from '../../core/assetEdits.js';
import { createObject, newId } from '../../format/comic.js';
import { placement, backIndex } from '../../core/placeInPanel.js';
import { cleanLabel, pictureCharacter, placeSize, withPose, withoutPose } from './poses.js';
import { backgroundPlace, objectPlace, shelfCommand, shelfLabel, shelfOf } from './shelf.js';

/**
 * Add a picture character and put it on the current page.
 *
 * With `where` ({ point, selected, rememberedId } — the rules of
 * src/core/placeInPanel.js) the character stands on the floor of the panel it
 * belongs in and remembers that panel; without it the character lands where it
 * always has, centred on the page. `label` names the undo step, so a paste can
 * call it 'paste picture' (the protected e2e specs ask for exactly that).
 * @param {import('../../core/editor.js').Editor} editor
 * @param {{ name: string, poseName: string, entry: { hash: string, mime: string, width: number, height: number },
 *           where?: { point?: { x: number, y: number } | null, selected?: object[], rememberedId?: string | null },
 *           label?: string }} props
 * @returns {object} the new character object on the page
 */
export function addPictureCharacter(editor, { name, poseName, entry, where = null, label = '' }) {
  const comic = editor.comic;
  const pageId = editor.currentPageId;
  const made = pictureCharacter({
    id: newId('char'),
    name: cleanLabel(name),
    hash: entry.hash,
    poseName: cleanLabel(poseName),
  });
  const said = label || `add ${made.name}`;
  const size = where
    ? placement(comic, editor.currentPage, 'character', entry.width, entry.height, where).box
    : { ...placeSize(entry.width, entry.height, comic.page), panelId: null };
  const object = createObject('character', {
    characterId: made.id,
    expression: made.poses[0].name,
    x: size.x,
    y: size.y,
    w: size.w,
    h: size.h,
    panelId: size.panelId === undefined ? null : size.panelId,
  });
  editor.stack.sealLast();
  editor.stack.transaction(said, () => {
    editor.stack.execute(addAssetCommand(comic, entry));
    editor.stack.execute(putCharacter(comic, made, said));
    editor.stack.execute(addObject(comic, pageId, object));
  });
  editor.stack.sealLast();
  editor.select([object.id]);
  return object;
}

/**
 * Add one more pose to a picture character.
 * @param {import('../../core/editor.js').Editor} editor
 * @param {string} characterId
 * @param {{ poseName: string, entry: { hash: string, mime: string, width: number, height: number } }} props
 * @returns {object} the changed character
 */
export function addCharacterPose(editor, characterId, { poseName, entry }) {
  const comic = editor.comic;
  const fresh = comic.characters.find((c) => c.id === characterId);
  if (!fresh) throw new Error('That character is not in this comic any more.');
  const updated = withPose(fresh, { name: cleanLabel(poseName), hash: entry.hash });
  editor.stack.sealLast();
  editor.stack.transaction(`add ${cleanLabel(poseName)} pose`, () => {
    editor.stack.execute(addAssetCommand(comic, entry));
    editor.stack.execute(putCharacter(comic, updated, `change ${updated.name}`));
  });
  editor.stack.sealLast();
  return updated;
}

/**
 * Take one pose off a picture character, and take its picture out of
 * `comic.assets` with it when nothing else shows that picture — all in one
 * undo step, so Ctrl+Z brings the pose and its bytes back together.
 * @param {import('../../core/editor.js').Editor} editor
 * @param {string} characterId
 * @param {string} poseName
 * @returns {object} the changed character
 */
export function removeCharacterPose(editor, characterId, poseName) {
  const comic = editor.comic;
  const fresh = comic.characters.find((c) => c.id === characterId);
  if (!fresh) throw new Error('That character is not in this comic any more.');
  const pose = (Array.isArray(fresh.poses) ? fresh.poses : []).find((p) => p.name === poseName) || null;
  const updated = withoutPose(fresh, poseName);
  editor.stack.sealLast();
  editor.stack.transaction(`remove ${poseName} pose`, () => {
    // The character first: after that the picture is free to go.
    editor.stack.execute(putCharacter(comic, updated, `change ${updated.name}`));
    // A picture that is on a shelf is still wanted, even when nothing on the
    // page shows it: My stuff keeps it, and assetInUse knows (lead step L4).
    if (pose && pose.hash && !assetInUse(comic, pose.hash)) {
      editor.stack.execute(removeAssetCommand(comic, pose.hash, `remove ${poseName} picture`));
    }
  });
  editor.stack.sealLast();
  return updated;
}

/**
 * Keep a picture in My stuff: the bytes go into `comic.assets` and the entry is
 * tagged with its shelf, in one undo step. The same bytes again (the same
 * hash) are not copied twice — the one entry is re-tagged.
 * @param {import('../../core/editor.js').Editor} editor
 * @param {{ shelf: 'object' | 'background', label: string, entry: { hash: string, mime: string, width: number, height: number } }} props
 * @returns {object} the asset entry now on the shelf
 */
export function addShelfPicture(editor, { shelf, label, entry }) {
  const comic = editor.comic;
  editor.stack.sealLast();
  editor.stack.transaction(`keep ${shelfLabel(label) || 'picture'}`, () => {
    editor.stack.execute(addAssetCommand(comic, entry));
    editor.stack.execute(shelfCommand(comic, entry.hash, { shelf, label }));
  });
  editor.stack.sealLast();
  return comic.assets[entry.hash];
}

/**
 * Put a picture that is already in the comic (one pasted with Ctrl+V, say) on
 * a shelf, without storing its bytes again.
 * @param {import('../../core/editor.js').Editor} editor
 * @param {string} hash
 * @param {{ shelf: 'object' | 'background' | null, label?: string }} props
 * @returns {object} the asset entry
 */
export function shelveAsset(editor, hash, { shelf, label }) {
  const comic = editor.comic;
  editor.stack.sealLast();
  editor.stack.transaction(`keep ${shelfLabel(label) || 'picture'}`, () => {
    editor.stack.execute(shelfCommand(comic, hash, { shelf, label }));
  });
  editor.stack.sealLast();
  return comic.assets[hash];
}

/**
 * Take a picture off its shelf. When nothing shows it any more its bytes go
 * too — in the same undo step, so one Ctrl+Z brings the item back.
 * @param {import('../../core/editor.js').Editor} editor
 * @param {string} hash
 */
export function removeShelfPicture(editor, hash) {
  const comic = editor.comic;
  editor.stack.sealLast();
  editor.stack.transaction('remove picture', () => {
    editor.stack.execute(shelfCommand(comic, hash, { shelf: null }));
    if (!assetInUse(comic, hash)) {
      editor.stack.execute(removeAssetCommand(comic, hash, 'remove picture'));
    }
  });
  editor.stack.sealLast();
}

/**
 * Put a picture from My stuff on the current page as an ordinary image object:
 * an object inside the middle half of the target panel, a background over the
 * whole panel. It moves, resizes and deletes like any picture.
 *
 * With `where` ({ point, selected, rememberedId } — the rules of
 * src/core/placeInPanel.js) the picture lands in the frame that rule picks: an
 * object on that panel's floor, a background exactly over the panel and behind
 * everything but the panel colours. Without it, the picture lands as it always
 * has (inside the middle half of the panel it was tapped on).
 *
 * `entry` stores one more picture in the same undo step: the cropped copy a
 * background fills a panel with (mychars/index.js reads the bytes and crops
 * them, because only a browser has a canvas). `kind` says which shape the
 * picture is, so a copy with no shelf tag of its own is still a background.
 * @param {import('../../core/editor.js').Editor} editor
 * @param {string} hash
 * @param {{ id: string, x: number, y: number, w: number, h: number } | null} panel
 * @param {{ where?: { point?: { x: number, y: number } | null, selected?: object[], rememberedId?: string | null },
 *           entry?: { hash: string, mime: string, width: number, height: number } | null,
 *           kind?: 'object' | 'background' | null }} [options]
 * @returns {object} the new image object on the page
 */
export function placeShelfPicture(editor, hash, panel, options = {}) {
  const comic = editor.comic;
  const where = (options && options.where) || null;
  const extra = (options && options.entry) || null;
  const key = extra && typeof extra.hash === 'string' && extra.hash ? extra.hash : hash;
  const entry = extra || (comic.assets ? comic.assets[hash] : null);
  if (!entry) throw new Error('That picture is not in this comic any more.');
  const width = Number(entry.width) > 0 ? Number(entry.width) : 100;
  const height = Number(entry.height) > 0 ? Number(entry.height) : 100;
  const said = options && (options.kind === 'background' || options.kind === 'object') ? options.kind : null;
  const kind = said || (shelfOf(entry) === 'background' ? 'background' : 'object');
  const landed = where
    ? placement(comic, editor.currentPage, kind, width, height, where)
    : null;
  const place = landed
    ? landed.box
    : kind === 'background'
      ? backgroundPlace(width, height, comic.page, panel)
      : objectPlace(width, height, comic.page, panel);
  const object = createObject('image', {
    assetHash: key,
    x: place.x,
    y: place.y,
    w: place.w,
    h: place.h,
    panelId: place.panelId,
  });
  // A background belongs behind everything, even when no panel was chosen.
  const index = landed ? landed.index : kind === 'background' ? backIndex(editor.currentPage) : undefined;
  editor.stack.sealLast();
  editor.stack.transaction('put picture', () => {
    if (extra) editor.stack.execute(addAssetCommand(comic, extra));
    editor.stack.execute(addObject(comic, editor.currentPageId, object, index));
  });
  editor.stack.sealLast();
  editor.select([object.id]);
  return object;
}
