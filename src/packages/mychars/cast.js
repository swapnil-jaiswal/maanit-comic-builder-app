/**
 * 🎭 My cast: saving a comic's own item into My cast, and using a saved item in
 * a comic again (plan B7, wave 2).
 *
 * A cast item (src/format/cast.js) holds no bytes: it names each picture by its
 * hash, and the bytes live once in the shared image store (src/core/assets.js).
 * So saving means "note the hashes and copy the records"; using means "write the
 * picture entries into this comic and put the thing on the page" — one undo
 * step, exactly like a picture the child made in this comic.
 *
 * A copy made from My cast carries the item's `castId`, which is how this file
 * knows later that the copy IS that item: saving it again updates the saved one
 * instead of keeping a second, near-identical item.
 *
 * Every picture is cleaned of its location data on the way in
 * (src/core/stripLocation.js), and a picture whose bytes changed is stored under
 * its new hash, so nothing with a GPS spot ever reaches My cast.
 *
 * No DOM here: the tab and the dialog (./castTab.js, ./index.js) only call
 * these, so the undo behaviour is unit-tested in a node environment.
 */
import { LIMITS, MAX_POSES, createObject, newId } from '../../format/comic.js';
import { CAST_KINDS, createCastItem } from '../../format/cast.js';
import { hashBlob } from '../../core/assets.js';
import { addAssetCommand } from '../../core/assetEdits.js';
import { addObject, putCharacter } from '../../core/edits.js';
import { chargeGrowth, guardGrowth, jsonBytes } from '../../core/sizeBudget.js';
import { stripLocationFromBlob } from '../../core/stripLocation.js';
import { panelForPaste, rememberedPanel } from '../images/paste.js';
import {
  MAX_NAME, MAX_POSE_NAME, PICTURE_STYLE, cleanLabel, characterNameProblem, placeSize,
} from './poses.js';
import { backgroundPlace, objectPlace, shelfCommand, shelfLabel, shelfOf } from './shelf.js';
import { placePictureSticker } from '../stickers/pictureSticker.js';

/** Shown when a picture the item names is not on this device (a damaged row). */
const MISSING_PICTURE = 'One of its pictures is missing, so it cannot be saved.';
/** Shown when the comic has no picture store yet (a very early start-up). */
const NO_PICTURES = 'Pictures cannot be saved yet. Please try again in a moment.';

// ------------------------------------------------------------- pictures ---

/**
 * One pose as My cast keeps it: the picture it stores, the name the comic knew
 * that picture by when its location data was taken out (so the item can tell
 * "this is the same pose" after a save), and its scale when it has one.
 * @param {{ name: string, hash: string, scale?: number }} pose the comic's pose
 * @param {string} hash the hash the item stores the picture under
 * @returns {{ name: string, hash: string, source?: string, scale?: number }}
 */
function castPose(pose, hash) {
  const one = { name: pose.name, hash };
  if (typeof pose.hash === 'string' && pose.hash !== hash) one.source = pose.hash;
  // The scale a pose was saved at comes along, so a round trip keeps the pose
  // the same size as the character's own poses.
  if (typeof pose.scale === 'number' && Number.isFinite(pose.scale)) one.scale = pose.scale;
  return one;
}

/**
 * The entry shape addAssetCommand writes for one stored picture.
 * @param {string} hash
 * @param {{ mime: string, width: number, height: number }} entry
 * @returns {{ hash: string, mime: string, width: number, height: number }}
 */
function assetEntryOf(hash, entry) {
  return { hash, mime: entry.mime, width: entry.width, height: entry.height };
}

/**
 * Put an item's pictures into the shared store with their location data taken
 * out, and say where each one ended up.
 *
 * A picture with nothing to remove keeps its hash and is used as it already is;
 * one that changed is stored again and the item points at the new hash. The size
 * of the bytes that are kept is added up for the 50 MB budget, counting a shared
 * picture once, so a cast item counts the room it really takes on the device.
 * @param {import('../../core/editor.js').Editor} editor
 * @param {{ hash: string, entry: object }[]} pictures
 * @returns {Promise<{ byHash: Map<string, { hash: string, mime: string, width: number, height: number }>, bytes: number }>}
 */
async function storedPictures(editor, pictures) {
  if (!editor.assets) throw new Error(NO_PICTURES);
  const byHash = new Map();
  const charged = new Set();
  let bytes = 0;
  for (const { hash, entry } of pictures) {
    if (byHash.has(hash)) continue;
    const blob = await editor.assets.get(hash);
    if (!blob) throw new Error(MISSING_PICTURE);
    const stripped = await stripLocationFromBlob(blob);
    const strippedHash = await hashBlob(stripped);
    let kept = hash;
    if (strippedHash !== hash) {
      // The cleaned bytes are a different picture: store them, and let the item
      // name the cleaned one. The comic keeps whatever it had.
      const stored = await editor.assets.put(stripped, { width: entry.width, height: entry.height });
      kept = stored.hash;
    }
    byHash.set(hash, assetEntryOf(kept, entry));
    if (!charged.has(kept)) {
      charged.add(kept);
      bytes += stripped.size;
    }
  }
  return { byHash, bytes };
}

// ----------------------------------------------------------------- names ---

/**
 * A name nothing in this comic uses yet: "Zap", else "Zap (2)", and so on, so a
 * copy of an item never makes two characters with one name.
 * @param {string} name the name to keep, when it is free
 * @param {{ name?: string }[]} others the comic's characters
 * @returns {string}
 */
function freeCastName(name, others) {
  const clean = cleanLabel(name).slice(0, MAX_NAME).trim() || 'My character';
  if (!characterNameProblem(clean, others)) return clean;
  for (let n = 2; n <= LIMITS.maxCharacters + 2; n++) {
    const tail = ` (${n})`;
    const stem = clean.length + tail.length > MAX_NAME
      ? clean.slice(0, MAX_NAME - tail.length).trim()
      : clean;
    const candidate = `${stem}${tail}`;
    if (!characterNameProblem(candidate, others)) return candidate;
  }
  throw new Error('There are too many characters with that name.');
}

/**
 * A pose name nothing in the item uses yet. A pose the comic renamed while the
 * saved one kept the old name is still a new pose, so it is added under a name
 * of its own rather than dropped.
 * @param {string} name
 * @param {Set<string>} taken lowercased names already used, updated by the caller
 * @returns {string}
 */
function freePoseCopyName(name, taken) {
  const clean = cleanLabel(name).slice(0, MAX_POSE_NAME).trim() || 'pose';
  if (!taken.has(clean.toLowerCase())) return clean;
  for (let n = 2; n <= MAX_POSES + 2; n++) {
    const tail = ` ${n}`;
    const stem = clean.length + tail.length > MAX_POSE_NAME
      ? clean.slice(0, MAX_POSE_NAME - tail.length).trim()
      : clean;
    const candidate = `${stem}${tail}`;
    if (!taken.has(candidate.toLowerCase())) return candidate;
  }
  return clean.slice(0, MAX_POSE_NAME);
}

// ------------------------------------------------------------------ save ---

/**
 * Save one of the comic's own items in My cast.
 *
 * `kind: 'character'` takes a character id (a character made from pictures
 * only); `'object'` and `'background'` take the hash of a picture kept in My
 * stuff; `'sticker'` takes the hash of a picture sticker's picture (a
 * `{ type: 'sticker', assetHash }` object on the page, or the picture the
 * ChatGPT flow has just placed) and keeps it as a sticker, named by `name` when
 * the caller knows the child's words. A copy that came from My cast already
 * knows its item, so saving it again is an additive update of the saved one,
 * never a second item.
 * @param {import('../../core/editor.js').Editor} editor
 * @param {import('../../core/castStore.js').CastStore} castStore
 * @param {{ kind: 'character' | 'object' | 'background' | 'sticker', id: string,
 *   name?: string }} props
 * @returns {Promise<{ castId: string, created: boolean }>} created is false when
 *   an item already in the store was updated
 * @throws {import('../../core/castStore.js').CastFullError} when My cast is full
 */
export async function saveToCast(editor, castStore, { kind, id, name: givenName } = {}) {
  if (!CAST_KINDS.includes(kind)) {
    throw new Error('My cast keeps characters, objects, backgrounds and stickers.');
  }
  const comic = editor.comic;
  if (kind === 'character') {
    const character = (comic.characters || []).find((c) => c.id === id) || null;
    if (!character || character.style !== PICTURE_STYLE) {
      throw new Error('Only a character made from a picture can be saved.');
    }
    const poses = (Array.isArray(character.poses) ? character.poses : [])
      .filter((pose) => pose && typeof pose.hash === 'string' && pose.hash);
    if (!poses.length) throw new Error('That character has no picture yet.');

    // A copy that came from My cast IS that item: it is an update.
    if (typeof character.castId === 'string' && character.castId && (await castStore.get(character.castId))) {
      await updateSaved(editor, castStore, character.castId);
      return { castId: character.castId, created: false };
    }

    const pictures = poses.map((pose) => ({ hash: pose.hash, entry: comic.assets[pose.hash] }));
    for (const picture of pictures) {
      if (!picture.entry) throw new Error(MISSING_PICTURE);
    }
    const { byHash, bytes } = await storedPictures(editor, pictures);
    const assets = {};
    for (const kept of byHash.values()) {
      assets[kept.hash] = { mime: kept.mime, width: kept.width, height: kept.height };
    }
    const item = createCastItem({
      kind,
      name: character.name,
      poses: poses.map((pose) => castPose(pose, byHash.get(pose.hash).hash)),
      assets,
    });
    await castStore.put(item, { bytes });
    return { castId: item.castId, created: true };
  }

  const entry = comic.assets && Object.prototype.hasOwnProperty.call(comic.assets, id) ? comic.assets[id] : null;
  if (!entry) throw new Error(kind === 'sticker' ? 'That picture is not in this comic.' : 'That picture is not in My stuff.');
  // A sticker is a plain picture on the page, not a shelf item: it is saved by
  // the hash its object shows. Objects and backgrounds must be on their shelf.
  if (kind !== 'sticker' && shelfOf(entry) !== kind) throw new Error('That picture is not in My stuff.');
  if (typeof entry.castId === 'string' && entry.castId && (await castStore.get(entry.castId))) {
    await updateSaved(editor, castStore, entry.castId);
    return { castId: entry.castId, created: false };
  }
  const { byHash, bytes } = await storedPictures(editor, [{ hash: id, entry }]);
  const kept = byHash.get(id);
  const fallback = kind === 'background' ? 'My background' : kind === 'sticker' ? 'My sticker' : 'My object';
  const name = cleanLabel(givenName).slice(0, MAX_NAME).trim() || shelfLabel(entry.label) || fallback;
  const item = createCastItem({
    kind,
    name,
    hash: kept.hash,
    // A sticker keeps its picture's size on the item, so a card lays out
    // without opening the picture store (src/format/cast.js).
    width: kind === 'sticker' ? kept.width : undefined,
    height: kind === 'sticker' ? kept.height : undefined,
    assets: { [kept.hash]: { mime: kept.mime, width: kept.width, height: kept.height } },
  });
  await castStore.put(item, { bytes });
  return { castId: item.castId, created: true };
}

// ------------------------------------------------------------------- use ---

/**
 * The object that shows a picture character on a page, sized to its first pose.
 * The comic's own picture entry is asked first, then the cast item's record: a
 * copy may arrive in a comic that has never held that picture.
 * @param {object} comic
 * @param {object} character
 * @param {object} item
 * @returns {object}
 */
function characterObject(comic, character, item) {
  const pose = (Array.isArray(character.poses) ? character.poses : [])[0];
  if (!pose) throw new Error('That character has no picture yet.');
  const entry = (comic.assets && comic.assets[pose.hash]) || (item.assets ? item.assets[pose.hash] : null) || null;
  const size = placeSize(entry ? entry.width : 0, entry ? entry.height : 0, comic.page);
  return createObject('character', {
    characterId: character.id,
    expression: pose.name,
    x: size.x,
    y: size.y,
    w: size.w,
    h: size.h,
  });
}

/**
 * The object that shows a saved picture on a page.
 * @param {string} hash
 * @param {{ x: number, y: number, w: number, h: number, panelId: string | null }} place
 * @returns {object}
 */
function imageObject(hash, place) {
  return createObject('image', {
    assetHash: hash,
    x: place.x,
    y: place.y,
    w: place.w,
    h: place.h,
    panelId: place.panelId,
  });
}

/**
 * Put a saved character in the comic and on the page, all as one undo step.
 * A comic that already holds a copy of this item gets that copy placed again
 * (one character, whose poses every copy shares), never a second character.
 * @param {import('../../core/editor.js').Editor} editor
 * @param {object} item
 * @param {object} page the page to place it on
 * @returns {string} the id of the object on the page
 */
function placeCastCharacter(editor, item, page) {
  const comic = editor.comic;
  const pictures = item.assets && typeof item.assets === 'object' ? item.assets : {};
  const poses = (Array.isArray(item.poses) ? item.poses : [])
    .filter((pose) => pose && typeof pose.hash === 'string' && pose.hash && pictures[pose.hash]);
  if (!poses.length) throw new Error('That character has no picture yet.');

  const known = (comic.characters || []).find((c) => c.castId === item.castId);
  editor.stack.sealLast();
  if (known) {
    const object = characterObject(comic, known, item);
    editor.stack.transaction(`put ${known.name}`, () => {
      editor.stack.execute(addObject(comic, page.id, object));
    });
    editor.stack.sealLast();
    if (page.id === editor.currentPageId) editor.select([object.id]);
    return object.id;
  }

  const made = {
    id: newId('char'),
    name: freeCastName(item.name, comic.characters || []),
    style: PICTURE_STYLE,
    parts: {},
    colors: {},
    poses: poses.map((pose) => {
      const one = { name: cleanLabel(pose.name) || 'pose', hash: pose.hash };
      // The scale a pose was saved at comes along, so a round trip keeps it.
      if (typeof pose.scale === 'number' && Number.isFinite(pose.scale)) one.scale = pose.scale;
      return one;
    }),
    castId: item.castId,
  };
  const object = characterObject(comic, made, item);
  editor.stack.transaction(`put ${made.name}`, () => {
    // The pictures, the character and the object are ONE undo step, so one
    // Ctrl+Z takes the whole copy away again (docs/FORMAT.md section 2).
    for (const pose of made.poses) {
      editor.stack.execute(addAssetCommand(comic, assetEntryOf(pose.hash, pictures[pose.hash])));
    }
    editor.stack.execute(putCharacter(comic, made, `add ${made.name}`));
    editor.stack.execute(addObject(comic, page.id, object));
  });
  editor.stack.sealLast();
  if (page.id === editor.currentPageId) editor.select([object.id]);
  return object.id;
}

/**
 * The command that marks a picture entry as a copy of a cast item. It replaces
 * the entry with a fresh copy, so undo can put the very same old object back.
 * @param {object} comic
 * @param {string} hash
 * @param {string} castId
 * @returns {{ label: string, kind: string, assetHash: string, do: () => void, undo: () => void }}
 */
function castTagCommand(comic, hash, castId) {
  let previous = null;
  let delta = 0;
  return {
    label: 'remember the cast item',
    kind: 'castTag',
    assetHash: hash,
    do() {
      const entry = comic.assets && Object.prototype.hasOwnProperty.call(comic.assets, hash) ? comic.assets[hash] : null;
      if (!entry) throw new Error('That picture is not in this comic.');
      const next = { ...entry, castId };
      const change = jsonBytes(next) - jsonBytes(entry);
      guardGrowth(comic, change);
      previous = entry;
      delta = change;
      comic.assets[hash] = next;
      chargeGrowth(comic, delta);
      comic.updatedAt = new Date().toISOString();
    },
    undo() {
      if (!previous) return;
      comic.assets[hash] = previous;
      chargeGrowth(comic, -delta);
      previous = null;
      comic.updatedAt = new Date().toISOString();
    },
  };
}

/**
 * Put a saved object or background in the comic: its picture becomes a shelf
 * entry of this comic that carries the item's id, and it lands on the page.
 * @param {import('../../core/editor.js').Editor} editor
 * @param {object} item
 * @param {object} page
 * @returns {string} the id of the object on the page
 */
function placeCastShelfItem(editor, item, page) {
  const comic = editor.comic;
  const entry = item.assets && item.hash ? item.assets[item.hash] : null;
  if (!entry) throw new Error('That picture is missing, so it cannot be put on the page.');
  const hash = item.hash;
  const selected = page.id === editor.currentPageId
    ? editor.selection.map((id) => page.objects.find((o) => o.id === id)).filter(Boolean)
    : [];
  const panel = panelForPaste(page, selected, rememberedPanel(page.id));
  const place = item.kind === 'background'
    ? backgroundPlace(entry.width, entry.height, comic.page, panel)
    : objectPlace(entry.width, entry.height, comic.page, panel);
  const object = imageObject(hash, place);
  editor.stack.sealLast();
  editor.stack.transaction(`put ${item.name}`, () => {
    editor.stack.execute(addAssetCommand(comic, assetEntryOf(hash, entry)));
    editor.stack.execute(shelfCommand(comic, hash, { shelf: item.kind, label: item.name }));
    editor.stack.execute(castTagCommand(comic, hash, item.castId));
    editor.stack.execute(addObject(comic, page.id, object));
  });
  editor.stack.sealLast();
  if (page.id === editor.currentPageId) editor.select([object.id]);
  return object.id;
}

/**
 * Put a saved sticker in the comic: its picture becomes an ordinary picture
 * entry of this comic, and a `{ type: 'sticker', assetHash }` object lands in
 * the panel the child is working in — one undo step, at sticker size, with the
 * same fan-out as the library. No shelf tag is written: a sticker is not a
 * 🧺 My stuff item, it is a sticker.
 * @param {import('../../core/editor.js').Editor} editor
 * @param {object} item
 * @returns {Promise<string>} the id of the object on the page
 */
async function placeCastSticker(editor, item) {
  const entry = item.assets && item.hash ? item.assets[item.hash] : null;
  if (!entry) throw new Error('That picture is missing, so it cannot be put on the page.');
  const object = await placePictureSticker(editor, {
    hash: item.hash,
    mime: entry.mime,
    width: entry.width,
    height: entry.height,
    name: item.name,
  });
  if (!object) throw new Error('The sticker could not be put on the page. Please try again in a moment.');
  return object.id;
}

/**
 * Copy a saved item into the comic and put it on a page, as ONE undo step.
 * @param {import('../../core/editor.js').Editor} editor
 * @param {import('../../core/castStore.js').CastStore} castStore
 * @param {string} castId
 * @param {{ pageId?: string }} [options] the page to place it on (the current
 *   page when left out; a sticker always lands where the child is working)
 * @returns {Promise<string>} the id of the object on the page
 */
export async function useFromCast(editor, castStore, castId, { pageId } = {}) {
  const item = await castStore.get(castId);
  if (!item || item.binnedAt) throw new Error('That is not in My cast any more.');
  const comic = editor.comic;
  const page = (pageId && comic.pages.find((p) => p.id === pageId)) || editor.currentPage;
  if (item.kind === 'character') return placeCastCharacter(editor, item, page);
  if (item.kind === 'sticker') return placeCastSticker(editor, item);
  return placeCastShelfItem(editor, item, page);
}

// ---------------------------------------------------------------- update ---

/**
 * Add the poses the comic's copy has and the saved item lacks. Nothing is ever
 * taken away, so a pose the child removed from the comic stays in My cast.
 * @param {import('../../core/editor.js').Editor} editor
 * @param {import('../../core/castStore.js').CastStore} castStore
 * @param {string} castId
 * @returns {Promise<{ added: number }>} how many poses joined the saved item
 * @throws {import('../../core/castStore.js').CastFullError} when My cast is full
 */
export async function updateSaved(editor, castStore, castId) {
  const item = await castStore.get(castId);
  if (!item) throw new Error('That is not in My cast any more.');
  const comic = editor.comic;
  const character = (comic.characters || []).find((c) => c.castId === castId) || null;
  // An object and a background are one picture, which a copy cannot gain a
  // second of: only a character grows.
  if (!character || item.kind !== 'character') return { added: 0 };

  const poses = (Array.isArray(item.poses) ? item.poses : []).map((pose) => ({ ...pose }));
  // Every picture the saved item already holds, by the hash it stores it under
  // and by the hash the comic knew it by before its location data came out.
  const hashes = new Set();
  for (const pose of poses) {
    if (pose && typeof pose.hash === 'string') hashes.add(pose.hash);
    if (pose && typeof pose.source === 'string') hashes.add(pose.source);
  }
  const names = new Set(poses.map((pose) => cleanLabel(pose.name).toLowerCase()));
  const room = MAX_POSES - poses.length;
  /** Every pose of the comic this item does not hold by either of its hashes. */
  const unknown = [];
  for (const pose of Array.isArray(character.poses) ? character.poses : []) {
    if (!pose || typeof pose.hash !== 'string' || hashes.has(pose.hash)) continue;
    const entry = comic.assets ? comic.assets[pose.hash] : null;
    if (!entry) continue;
    unknown.push({ pose, entry });
  }
  /** The ones there is room for: a full item gains no pose. */
  const candidates = room > 0 ? unknown.slice(0, room) : [];
  if (!unknown.length) return { added: 0 };

  // A FULL item still has work to do: the pictures are looked at even when none
  // can join it, so an item that already holds a pose under the picture's
  // cleaned hash can record the comic's own hash on it below. Returning early on
  // "no room" left "🔄 Update the saved one" on screen for ever (finding 6).
  const looked = candidates.length ? candidates : unknown;
  const { byHash, bytes } = await storedPictures(editor, looked.map(({ pose, entry }) => ({ hash: pose.hash, entry })));
  const assets = { ...(item.assets || {}) };
  for (const kept of byHash.values()) {
    assets[kept.hash] = { mime: kept.mime, width: kept.width, height: kept.height };
  }
  const added = [];
  for (const { pose } of candidates) {
    // The picture the item will really hold: one whose location data came out
    // is stored under a hash of its own, and that is the one that says whether
    // this pose is already saved (a comic keeps the original hash).
    const hash = byHash.get(pose.hash).hash;
    if (hashes.has(hash)) continue;
    const name = freePoseCopyName(pose.name, names);
    names.add(name.toLowerCase());
    hashes.add(hash);
    hashes.add(pose.hash);
    added.push(castPose({ ...pose, name }, hash));
  }
  // The source repair, for every picture that was looked at: an item saved by an
  // earlier version kept the picture's cleaned hash and never recorded the
  // comic's own hash, so the same pose read as new every time and "🔄 Update the
  // saved one" never settled. Now that the cleaned picture is known, record the
  // comic's hash on it, so the badge goes — whether or not a pose was added, and
  // whether or not there was room for one (finding 6).
  let settled = false;
  for (const { pose } of looked) {
    const kept = byHash.get(pose.hash);
    if (!kept) continue;
    const match = poses.find((saved) => saved && (saved.hash === kept.hash || saved.hash === pose.hash));
    if (!match || match.source === pose.hash) continue;
    match.source = pose.hash;
    settled = true;
  }
  if (!added.length) {
    if (settled) await castStore.put({ ...item, poses }, { bytes: Number(item.bytes) || 0 });
    return { added: 0 };
  }
  const next = {
    ...item,
    poses: [...poses, ...added],
    assets,
    updatedAt: new Date().toISOString(),
  };
  // The bytes already kept by the item stay counted, plus the new pictures.
  await castStore.put(next, { bytes: (Number(item.bytes) || 0) + bytes });
  return { added: added.length };
}

// ----------------------------------------------------------------- diff ---

/**
 * Has the comic's copy grown poses the saved item does not have? That is what
 * the "🔄 Update the saved one" badge asks about: a saved item that is behind
 * the copy in this comic. Poses are compared by picture, so renaming one is not
 * a difference.
 *
 * The item keeps its pictures with their location data taken out, while the
 * comic keeps the original bytes, so one pose can be known by two hashes. The
 * item records the comic's hash as `source`, and both count as "already saved":
 * that is what stops every Update adding the same pose again as "waving 2".
 * @param {{ poses?: { hash?: string, source?: string }[] } | null | undefined} item
 * @param {{ poses?: { hash?: string }[] } | null | undefined} character
 * @returns {boolean}
 */
export function castDiffers(item, character) {
  if (!item || !character) return false;
  const saved = new Set();
  for (const pose of Array.isArray(item.poses) ? item.poses : []) {
    if (!pose) continue;
    if (typeof pose.hash === 'string') saved.add(pose.hash);
    if (typeof pose.source === 'string') saved.add(pose.source);
  }
  const comic = Array.isArray(character.poses) ? character.poses : [];
  return comic.some((pose) => pose && typeof pose.hash === 'string' && !saved.has(pose.hash));
}
