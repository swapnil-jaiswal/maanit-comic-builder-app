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
import { hashBlob } from '../../core/assets.js';
import { discardIfUnused } from '../../core/castGuard.js';
import { chargeGrowth, guardGrowth, jsonBytes } from '../../core/sizeBudget.js';
import { createObject, newId } from '../../format/comic.js';
import { placement, backIndex } from '../../core/placeInPanel.js';
import { cleanLabel, pictureCharacter, placeSize, withPose, withoutPose } from './poses.js';
import { backgroundPlace, objectPlace, shelfCommand, shelfLabel, shelfOf } from './shelf.js';

/** The clock a picture's `addedAt` is stamped with (an ISO time, as `shelvedAt` is). */
const stampNow = () => new Date().toISOString();

/**
 * A command that stamps one picture with the time it came into the comic.
 *
 * The time is taken once, here, so it lives in the command's own data: undo
 * takes the stamp away and redo puts the SAME time back, never a newer one. A
 * step that adds a picture is therefore one undo, and the order in "🕘 Use
 * again" cannot be rewritten by undoing and redoing.
 * @param {object} comic
 * @param {string} hash
 * @param {string} at ISO time
 * @returns {{ label: string, kind: string, assetHash: string, do: () => void, undo: () => void }}
 */
function stampCommand(comic, hash, at) {
  /** The entry as it was before `do`, kept for undo. */
  let previous = null;
  /** The exact compact-JSON bytes the stamp added. */
  let delta = 0;
  return {
    label: 'stamp picture',
    kind: 'stampAsset',
    assetHash: hash,
    do() {
      const entry = comic && comic.assets ? comic.assets[hash] : null;
      if (!entry) return;
      const next = { ...entry, addedAt: at };
      delta = jsonBytes(next) - jsonBytes(entry);
      guardGrowth(comic, delta);
      previous = entry;
      comic.assets[hash] = next;
      chargeGrowth(comic, delta);
    },
    undo() {
      if (!previous) return;
      comic.assets[hash] = previous;
      chargeGrowth(comic, -delta);
      previous = null;
    },
  };
}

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
  const at = stampNow();
  editor.stack.sealLast();
  editor.stack.transaction(said, () => {
    editor.stack.execute(addAssetCommand(comic, entry));
    // The pose picture came into the comic just now: stamp it, so "🕘 Use
    // again" can put the newest picture first (and undo takes the stamp too).
    editor.stack.execute(stampCommand(comic, entry.hash, at));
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
  const at = stampNow();
  editor.stack.sealLast();
  editor.stack.transaction(`add ${cleanLabel(poseName)} pose`, () => {
    editor.stack.execute(addAssetCommand(comic, entry));
    editor.stack.execute(stampCommand(comic, entry.hash, at));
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
  const at = stampNow();
  editor.stack.sealLast();
  editor.stack.transaction(`keep ${shelfLabel(label) || 'picture'}`, () => {
    editor.stack.execute(addAssetCommand(comic, entry));
    editor.stack.execute(shelfCommand(comic, entry.hash, { shelf, label }));
    // A picture on a shelf is one the child just chose: its `addedAt` is now,
    // so "🕘 Use again" lists it first (a re-kept picture is the newest).
    editor.stack.execute(stampCommand(comic, entry.hash, at));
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
  const at = shelf ? stampNow() : '';
  editor.stack.sealLast();
  editor.stack.transaction(`keep ${shelfLabel(label) || 'picture'}`, () => {
    editor.stack.execute(shelfCommand(comic, hash, { shelf, label }));
    // (Re-)kept now: the picture is the newest one in "🕘 Use again".
    if (at) editor.stack.execute(stampCommand(comic, hash, at));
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

/**
 * A background over the frame the child is working in: the picture is cut to
 * that frame's shape, the cut copy is stored, and both the copy and the object
 * go in behind the panel colours — one undo step, 'put picture'.
 *
 * This is the ONE crop-and-store path: "➕ Put on page" in 🧺 My stuff and
 * "🕘 Use again" both come through it, so a wide background on a tall panel is
 * cut to the panel and never squashed (the format has no crop: the renderer
 * draws the whole picture inside the object's box).
 *
 * `crop` is the browser's canvas work (images/cropCover.js cropToCover), handed
 * in so the maths can be unit-tested in node; `isStale` is asked after every
 * await — a comic, a page or a dialog that changed under the child's hand stops
 * the job and gives back the bytes it wrote.
 * @param {import('../../core/editor.js').Editor} editor
 * @param {string} hash the picture on the shelf (its bytes are not touched)
 * @param {{ selected: object[], rememberedId: string | null }} where
 * @param {{ crop?: (blob: Blob, width: number, height: number, frame: object, type: string) =>
 *           Promise<{ blob: Blob, width: number, height: number }>,
 *           isStale?: () => boolean }} [options]
 * @returns {Promise<object | null>} the new background object, or null when the job was stopped
 */
export async function placeBackgroundOnFrame(editor, hash, where, options = {}) {
  const crop = (options && options.crop) || null;
  const stale = (options && options.isStale) || (() => false);
  const comic = editor.comic;
  if (!editor.assets) throw new Error('Pictures cannot be saved yet. Please try again in a moment.');
  const entry = comic.assets ? comic.assets[hash] : null;
  if (!entry) throw new Error('That picture is not in this comic any more.');
  if (shelfOf(entry) !== 'background') throw new Error('That picture is not in this comic any more.');
  const width = Number(entry.width) > 0 ? Number(entry.width) : 100;
  const height = Number(entry.height) > 0 ? Number(entry.height) : 100;
  const landed = placement(comic, editor.currentPage, 'background', width, height, where);
  const blob = await editor.assets.get(hash);
  if (!blob) throw new Error('That picture could not be read. Please try another one.');
  if (stale()) return null;
  // A JPEG stays a JPEG: a photo re-encoded as a PNG is several times bigger.
  const cut = crop ? await crop(blob, width, height, landed.frame, entry.mime) : { blob, width, height };
  if (stale()) return null;
  if (cut.blob === blob) {
    // The picture already has the panel's shape: no copy to store.
    return placeShelfPicture(editor, hash, null, { where, kind: 'background' });
  }
  const cutHash = await hashBlob(cut.blob);
  if (stale()) return null;
  const fresh = !(await editor.assets.has(cutHash));
  if (stale()) return null;
  const made = await editor.assets.put(cut.blob, { width: cut.width, height: cut.height });
  try {
    if (stale()) {
      // Nobody will see these bytes: take them back out again.
      if (fresh) discardIfUnused(editor.assets, made.hash, comic).catch(() => false);
      return null;
    }
    return placeShelfPicture(editor, made.hash, null, { where, entry: made, kind: 'background' });
  } catch (e) {
    // The object never went in: the bytes this call wrote are not shown by
    // anything, so take them back out (a copy another comic shows stays).
    if (fresh) discardIfUnused(editor.assets, made.hash, comic).catch(() => false);
    throw e;
  }
}
