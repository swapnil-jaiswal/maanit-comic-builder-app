/**
 * "🔁 Rebuild my cast from my comics": fill 🧺 My cast with the characters,
 * objects and backgrounds that are already saved in the child's comics.
 *
 * Nothing is ever copied twice. Each cast item names its pictures by hash, and
 * the bytes are stored once per hash (src/core/assets.js), so a comic that
 * already holds a picture needs no new bytes at all: the cast item simply
 * points at the same hash. A picture that is not in the store any more, or that
 * is not a PNG or a JPEG, is skipped rather than guessed at.
 *
 * The location strip is part of the way in (src/core/stripLocation.js): a photo
 * that came from a phone still carries EXIF in the comic's bytes, and My cast
 * never keeps a picture with the place it was taken in it. Stripping is
 * byte-exact and deterministic, so the stripped picture has the same hash on
 * every run and a rebuild twice adds nothing the second time.
 *
 * Pure of the DOM and the dialog, so the rules are unit-tested in node.
 */
import { hashBlob } from './assets.js';
import { CastFullError } from './castStore.js';
import { discardHashes } from './castGuard.js';
import { picturesStillUsed } from '../save/comicFile.js';
import { createCastItem } from '../format/cast.js';
import { MAX_POSES, MAX_POSE_NAME } from '../format/comic.js';
import { MAX_NAME, cleanLabel } from '../packages/mychars/poses.js';
import { shelfOf } from '../packages/mychars/shelf.js';
import { assetInUse } from './assetEdits.js';
import { stripLocationFromBlob } from './stripLocation.js';

/** A cast id is a file name on the way into a backup, so it is safe letters only. */
const CAST_ID_RE = /^[A-Za-z0-9_-]+$/;

/** The name an item gets when the comic has none to offer. */
const KIND_NAMES = Object.freeze({
  character: 'My character',
  object: 'Object',
  background: 'Background',
});

/** @returns {boolean} a whole number of pixels, at least one */
function wholePixels(value) {
  return typeof value === 'number' && Number.isInteger(value) && value >= 1;
}

/**
 * A cast id that can be kept, or undefined so a new one is made. A comic copy
 * carries the `castId` of the item it was made from, and keeping it is what
 * makes the rebuilt item and the copy on the page the same character again.
 * @param {unknown} value
 * @returns {string | undefined}
 */
function safeCastId(value) {
  return typeof value === 'string' && CAST_ID_RE.test(value) ? value : undefined;
}

/** @returns {string} the name My cast shows, cleaned and never blank */
function castName(value, kind) {
  const clean = cleanLabel(value);
  return clean.slice(0, MAX_NAME).trim() || KIND_NAMES[kind] || 'My cast item';
}

/**
 * Every picture hash a cast row uses. The same rule CastStore.usedHashes
 * applies (src/core/castStore.js), so "the same set of pictures" is the same
 * question in both places.
 * @param {object} row
 * @returns {Set<string>}
 */
function hashesIn(row) {
  const used = new Set();
  if (typeof row.hash === 'string') used.add(row.hash);
  for (const pose of Array.isArray(row.poses) ? row.poses : []) {
    if (pose && typeof pose.hash === 'string') used.add(pose.hash);
  }
  for (const hash of Object.keys(row.assets || {})) used.add(hash);
  return used;
}

/**
 * What makes two items "the same one": its kind, its name, and the set of
 * pictures it shows. Names are compared the way the format compares them
 * (case and extra spaces ignored), so "Zap" and "zap " are one character.
 * @param {string} kind
 * @param {string} name
 * @param {Iterable<string>} hashes
 * @returns {string}
 */
function sameItemKey(kind, name, hashes) {
  return `${kind}|${cleanLabel(name).toLowerCase()}|${[...hashes].sort().join(' ')}`;
}

/**
 * The picture characters a comic holds: the ones made from a picture, with the
 * poses the comic gives them. A pose with no name, a name too long, a name the
 * character already has, or a picture hash that is not a hash is left out; a
 * character whose every pose is left out is not an item.
 *
 * A comic may name more poses than My cast allows (it is checked on the way
 * into a comic, not out of an older one), so the first MAX_POSES are taken.
 * @param {object} comic
 * @returns {{ kind: 'character', name: string, castId?: string, poses: { name: string, hash: string, scale?: number }[] }[]}
 */
function pictureCharacters(comic) {
  const found = [];
  for (const character of Array.isArray(comic.characters) ? comic.characters : []) {
    if (!character || character.style !== 'picture') continue;
    const poses = [];
    for (const pose of Array.isArray(character.poses) ? character.poses : []) {
      if (!pose || typeof pose.hash !== 'string' || !pose.hash) continue;
      const name = cleanLabel(pose.name);
      if (!name || name.length > MAX_POSE_NAME) continue;
      const lower = name.toLowerCase();
      if (poses.some((kept) => kept.name.toLowerCase() === lower)) continue;
      if (poses.length >= MAX_POSES) break;
      const one = { name, hash: pose.hash };
      if (typeof pose.scale === 'number' && Number.isFinite(pose.scale)) one.scale = pose.scale;
      poses.push(one);
    }
    if (!poses.length) continue;
    found.push({ kind: 'character', name: character.name, castId: character.castId, poses });
  }
  return found;
}

/**
 * The objects and backgrounds a comic keeps in 🧺 My stuff: one picture each,
 * its shelf and the name the child typed.
 *
 * The hash is the key of the asset entry (that is how the picture store names
 * it), so it is read from there rather than from the entry itself: an entry
 * written by an older app or carried in a `.comic` file may not repeat it.
 * @param {object} comic
 * @returns {{ kind: 'object' | 'background', name: string, castId?: string, hash: string }[]}
 */
function shelfPictures(comic) {
  const found = [];
  const assets = comic.assets;
  if (!assets || typeof assets !== 'object') return found;
  for (const hash of Object.keys(assets)) {
    const entry = assets[hash];
    const shelf = shelfOf(entry);
    if (!shelf || !hash) continue;
    found.push({ kind: shelf, name: entry.label, castId: entry.castId, hash });
  }
  return found;
}

/**
 * Put one picture into the store, with its location data taken out, and say
 * what My cast should point at.
 *
 * The bytes are stored once per hash, so a picture the comic already holds is
 * not written again unless stripping changed it. The size and type come from
 * the comic's own asset entry: stripping never changes the shape of a picture.
 * @param {object} assets
 * @param {string} hash the hash the comic knows the picture by
 * @param {object} meta the comic's asset entry (mime, width, height)
 * @returns {Promise<{ hash: string, mime: string, width: number, height: number,
 *   bytes: number, written: boolean } | null>} `written` says whether this call
 *   put the bytes in the store, so a caller that does not keep the item can
 *   take them back out again
 */
async function storePicture(assets, hash, meta) {
  if (!assets || typeof assets.get !== 'function' || typeof assets.put !== 'function') return null;
  if (!meta || !wholePixels(meta.width) || !wholePixels(meta.height)) return null;
  let blob;
  try {
    blob = await assets.get(hash);
  } catch (e) {
    console.warn('Could not read a picture of a comic:', e);
    blob = null;
  }
  if (!blob) return null;
  let clean;
  try {
    clean = await stripLocationFromBlob(blob);
  } catch (e) {
    // My cast keeps PNG and JPEG pictures only.
    console.warn('A picture of a comic was not a PNG or a JPEG:', e);
    return null;
  }
  const kept = await hashBlob(clean);
  const stored = typeof assets.has === 'function' ? await assets.has(kept) : false;
  let written = false;
  if (!stored) {
    try {
      await assets.put(clean, { width: meta.width, height: meta.height });
      written = true;
    } catch (e) {
      console.warn('Could not store a picture for My cast:', e);
      return null;
    }
  }
  const type = clean.type || meta.mime;
  return {
    hash: kept,
    mime: type === 'image/jpeg' ? 'image/jpeg' : 'image/png',
    width: meta.width,
    height: meta.height,
    bytes: Number(clean.size) > 0 ? Number(clean.size) : 0,
    written,
  };
}

/**
 * Turn one thing a comic holds into a cast item, storing the pictures it needs.
 * @param {object} candidate from pictureCharacters / shelfPictures
 * @param {object} comic the comic it came from, for its asset entries
 * @param {object} assets the shared picture store
 * @param {string | number | Date | undefined} now the time to stamp
 * @returns {Promise<{ item: object, bytes: number, wrote: string[] } | null>}
 *   null when a picture cannot be used, so the item is not built at all;
 *   `wrote` lists the pictures this call put in the store, so an item that is
 *   then not kept can have them taken back out
 */
async function buildItem(candidate, comic, assets, now) {
  const wanted = candidate.kind === 'character'
    ? candidate.poses.map((pose) => pose.hash)
    : [candidate.hash];
  /** source hash -> the picture as My cast will point at it */
  const pictures = new Map();
  const wrote = [];
  let bytes = 0;
  for (const hash of wanted) {
    if (pictures.has(hash)) continue;
    const meta = comic.assets ? comic.assets[hash] : null;
    const picture = await storePicture(assets, hash, meta);
    if (!picture) return null;
    pictures.set(hash, picture);
    if (picture.written) wrote.push(picture.hash);
    bytes += picture.bytes;
  }
  const assetsOf = {};
  for (const picture of pictures.values()) {
    assetsOf[picture.hash] = { mime: picture.mime, width: picture.width, height: picture.height };
  }
  const castId = safeCastId(candidate.castId);
  const name = castName(candidate.name, candidate.kind);
  const item = candidate.kind === 'character'
    ? createCastItem({
      kind: 'character',
      name,
      poses: candidate.poses.map((pose) => {
        const one = { name: pose.name, hash: pictures.get(pose.hash).hash };
        if (pose.scale !== undefined) one.scale = pose.scale;
        return one;
      }),
      assets: assetsOf,
      castId,
      now,
    })
    : createCastItem({
      kind: candidate.kind,
      name,
      hash: pictures.get(candidate.hash).hash,
      assets: assetsOf,
      castId,
      now,
    });
  return { item, bytes, wrote };
}

/**
 * Is this the limit, rather than a damaged item? Both the class and the name
 * are checked, because a second copy of the app's modules would make two
 * different classes of the same thing.
 * @param {unknown} error
 * @returns {boolean}
 */
function isCastFull(error) {
  return error instanceof CastFullError || Boolean(error && error.name === 'CastFullError');
}

/**
 * Take back the pictures this rebuild stored for items it did not keep: ONE run
 * of the guard's own delete, so each hash is asked about once and only the bytes
 * nothing wants go. A picture a comic still names, or one My cast holds — the
 * same stripped picture for an item that was already here — stays where it is.
 * An unreadable answer keeps the bytes, as everywhere else.
 *
 * The comics and the comic that is OPEN are read INSIDE the guard's turn (and
 * again on every retry it runs): a comic saved, or opened, while this sweep was
 * waiting for the pictures lock is a comic this run must see, or it would delete
 * a picture that has just been put on a page.
 * @param {Set<string>} hashes
 * @param {{ castStore: object, assets: object, comicStore: object,
 *   getOpenComic?: (() => object | null | Promise<object | null>) | null }} stores
 * @returns {Promise<string[]>} the hashes that were really deleted
 */
async function sweepWritten(hashes, { castStore, assets, comicStore, getOpenComic = null }) {
  if (!hashes || !hashes.size || !assets || typeof assets.delete !== 'function') return [];
  try {
    const held = await castStore.usedHashes();
    // A cast that cannot be read might hold any picture: nothing goes.
    if (!held) return [];
    const free = [...hashes].filter((hash) => !held.has(hash));
    if (!free.length) return [];
    let open = null;
    const readUsed = async () => {
      open = typeof getOpenComic === 'function' ? await getOpenComic() : null;
      return picturesStillUsed(comicStore, open);
    };
    return await discardHashes(assets, free, {
      used: readUsed,
      // The comic that is open may show a picture without naming it in its own
      // `assets`: asked per hash, in the same fresh turn.
      holds: getOpenComic ? (hash) => Boolean(open && assetInUse(open, hash)) : null,
    });
  } catch (e) {
    console.warn('Could not take back the pictures of a skipped item:', e);
    return [];
  }
}

/**
 * Fill 🧺 My cast from the comics already saved on this device.
 *
 * Every comic in My comics (not the ones in the bin: those are on their way
 * out) is walked for picture characters and for the objects and backgrounds on
 * its shelves. Anything My cast already has — the same castId, or the same
 * kind, name and set of pictures — is skipped, so pressing the button twice
 * adds nothing the second time.
 *
 * The lists this reads are a snapshot: another window can add an item while the
 * rebuild is walking the comics. So every write is asked for only when the item
 * is still absent (`onlyIfAbsent`), and a refusal counts as skipped — a row
 * written over another window's item would take that child's character away.
 *
 * A picture is stored before its item exists (stripping the location data can
 * give it a new hash), so an item that is then skipped, refused or never fitted
 * leaves its pictures behind. They are collected and taken back in ONE guard run
 * at the end, which keeps any picture a comic or My cast still uses.
 *
 * My cast has room for 50 items of each kind and 50 MB of pictures. When a
 * limit is reached the walk stops where it is and says so (`full: true`): the
 * items already added stay, and the child is told to put something in the bin
 * to make room. Nothing is ever half-added, because a cast item is written in
 * one go.
 * @param {object} stores
 * @param {object} stores.comicStore the saved comics
 * @param {object} stores.castStore the My cast store
 * @param {object} stores.assets the shared picture store
 * @param {number | Date} [stores.now] the time to stamp, for a test
 * @param {() => object | null | Promise<object | null>} [stores.getOpenComic]
 *   the comic that is open, asked inside the sweep's own turn
 * @returns {Promise<{ added: number, skipped: number, full: boolean }>}
 */
export async function rebuildCastFromComics({ comicStore, castStore, assets, now, getOpenComic = null } = {}) {
  if (!comicStore || !castStore || !assets) {
    throw new Error('My cast cannot be filled in right now. Please try again in a moment.');
  }
  const result = { added: 0, skipped: 0, full: false };
  // What My cast already has, in both the ways the brief calls "already here".
  const known = await castStore.list();
  const binned = typeof castStore.binList === 'function' ? await castStore.binList() : [];
  const ids = new Set();
  const keys = new Set();
  for (const row of [...known, ...binned]) {
    if (!row || typeof row.castId !== 'string') continue;
    ids.add(row.castId);
    keys.add(sameItemKey(row.kind, row.name, hashesIn(row)));
  }
  /** Pictures stored for a candidate that was not kept, swept when the walk ends. */
  const orphans = new Set();
  const orphaned = (built) => {
    for (const hash of built.wrote || []) orphans.add(hash);
  };
  try {
    const rows = await comicStore.list();
    for (const row of rows) {
      if (!row || !row.id) continue;
      const comic = await comicStore.load(row.id);
      if (!comic) continue;
      for (const candidate of [...pictureCharacters(comic), ...shelfPictures(comic)]) {
        // Cheap first: a copy in a comic names the item it came from.
        if (candidate.castId && ids.has(candidate.castId)) {
          result.skipped += 1;
          continue;
        }
        const sourceHashes = candidate.kind === 'character'
          ? candidate.poses.map((pose) => pose.hash)
          : [candidate.hash];
        if (keys.has(sameItemKey(candidate.kind, castName(candidate.name, candidate.kind), sourceHashes))) {
          result.skipped += 1;
          continue;
        }
        let built;
        try {
          built = await buildItem(candidate, comic, assets, now);
        } catch (e) {
          console.warn('Could not make a cast item from a comic:', e);
          built = null;
        }
        if (!built) {
          result.skipped += 1;
          continue;
        }
        const key = sameItemKey(built.item.kind, built.item.name, hashesIn(built.item));
        if (ids.has(built.item.castId) || keys.has(key)) {
          orphaned(built);
          result.skipped += 1;
          continue;
        }
        let saved;
        try {
          // Only when it is still absent: an item another window added while
          // this walk was reading the comics is not written over.
          saved = await castStore.put(built.item, { bytes: built.bytes, onlyIfAbsent: true });
        } catch (e) {
          if (isCastFull(e)) {
            result.full = true;
            orphaned(built);
            return result;
          }
          console.warn('Could not save a rebuild item in My cast:', e);
          orphaned(built);
          result.skipped += 1;
          continue;
        }
        if (!saved) {
          // The store refused: the item appeared meanwhile, and it wins.
          orphaned(built);
          result.skipped += 1;
          continue;
        }
        ids.add(built.item.castId);
        keys.add(key);
        result.added += 1;
      }
    }
  } finally {
    await sweepWritten(orphans, { castStore, assets, comicStore, getOpenComic });
  }
  return result;
}
