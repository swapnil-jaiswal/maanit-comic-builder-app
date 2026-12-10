/**
 * The My cast item: a saved character, object, background or sticker (comic
 * format v1 cast, plan B7).
 *
 * A cast item holds no picture bytes of its own. It names each picture by the
 * SHA-256 hash of its bytes, which is how the shared image store already keys
 * every picture, so the same photo saved in My cast, in a comic and again in
 * another comic is stored on the device only once.
 *
 * The rules a name and a pose name follow live in
 * src/packages/mychars/poses.js, so the dialog the child types into and the
 * check that guards a `.cast` file from another device agree exactly.
 */
import { MAX_POSES, newId } from './comic.js';
import { MAX_NAME, cleanLabel, characterNameProblem, poseNameProblem } from '../packages/mychars/poses.js';

/** The cast item shape this version reads and writes. */
export const CAST_ITEM_VERSION = 1;
/** What a cast item may be saved as. */
export const CAST_KINDS = Object.freeze(['character', 'object', 'background', 'sticker']);
/** How a one-picture item is named in a complaint a child reads. */
const ONE_PICTURE = Object.freeze({
  object: 'An object',
  background: 'A background',
  sticker: 'A sticker',
});
/** The two picture types the image store holds. */
const MIMES = Object.freeze(['image/png', 'image/jpeg']);
/**
 * A cast id is a file name on the way into a backup and a key on the way
 * through Drive, so it is safe letters only.
 */
const CAST_ID_RE = /^[A-Za-z0-9_-]+$/;
const HASH_RE = /^[0-9a-f]{64}$/;
/** The scale a pose may be saved at, matching the flipbook actor limits. */
const MIN_POSE_SCALE = 0.25;
const MAX_POSE_SCALE = 4;

/**
 * An ISO timestamp from whatever the caller has: nothing, a Date, a number of
 * milliseconds or a date string. An unreadable value becomes now, so a broken
 * clock can never make an item that will not validate.
 * @param {Date | number | string | undefined} value
 * @returns {string}
 */
function isoTime(value) {
  const when = value === undefined || value === null ? new Date() : new Date(value);
  return Number.isFinite(when.getTime()) ? when.toISOString() : new Date().toISOString();
}

/** Is this a whole number of pixels, at least one? */
function wholePixels(value) {
  return typeof value === 'number' && Number.isInteger(value) && value >= 1;
}

/**
 * A new cast item.
 *
 * The item is built, not checked: a caller that passes a bad name gets an item
 * that validateCastItem() reports on, so the dialog can show the reason.
 * @param {object} props
 * @param {'character' | 'object' | 'background' | 'sticker'} props.kind
 * @param {string} props.name 1 to 40 letters
 * @param {{ name: string, hash: string, scale?: number }[]} [props.poses] characters only
 * @param {string} [props.hash] the one picture, for an object, a background or a sticker
 * @param {number} [props.width] the picture's width in pixels, for a sticker
 * @param {number} [props.height] the picture's height in pixels, for a sticker
 * @param {Record<string, { mime: string, width: number, height: number }>} props.assets
 * @param {string} [props.castId] keep an existing id (a copy gives a new one)
 * @param {Date | number | string} [props.now] the time to stamp, for a test
 * @returns {object}
 */
export function createCastItem({ kind, name, poses, hash, width, height, assets, castId, now } = {}) {
  const when = isoTime(now);
  const item = {
    version: CAST_ITEM_VERSION,
    castId: typeof castId === 'string' && castId ? castId : newId('cast'),
    kind,
    name: cleanLabel(name),
    assets: assets && typeof assets === 'object' ? { ...assets } : {},
    createdAt: when,
    updatedAt: when,
  };
  if (kind === 'character') {
    const list = Array.isArray(poses) ? poses : [];
    item.poses = list.map((pose) => ({
      ...pose,
      name: cleanLabel(pose && pose.name),
    }));
  } else if (hash !== undefined) {
    item.hash = hash;
  }
  // A sticker keeps the size of its one picture on the item itself, so a card
  // can be laid out without opening the picture store. Nothing else does.
  if (kind === 'sticker') {
    if (width !== undefined) item.width = width;
    if (height !== undefined) item.height = height;
  }
  return item;
}

/**
 * Why a character's poses cannot be used.
 * @param {object} item
 * @param {Record<string, object> | null} assets
 * @returns {string[]}
 */
function poseProblems(item, assets) {
  const poses = item.poses;
  if (!Array.isArray(poses) || poses.length < 1 || poses.length > MAX_POSES) {
    return [`A character needs 1 to ${MAX_POSES} poses.`];
  }
  const problems = [];
  /** Pose names ignore case and spaces, so " Standing " is the same as "standing". */
  const seen = new Set();
  for (let i = 0; i < poses.length; i += 1) {
    const pose = poses[i];
    const at = `Pose ${i + 1}`;
    if (!pose || typeof pose !== 'object' || Array.isArray(pose)) {
      problems.push(`${at} must be a picture with a name.`);
      continue;
    }
    const problem = poseNameProblem(pose.name);
    if (problem) problems.push(problem);
    const key = cleanLabel(pose.name).toLowerCase();
    if (key) {
      if (seen.has(key)) problems.push(`There is already a pose called ${cleanLabel(pose.name)}.`);
      else seen.add(key);
    }
    if (typeof pose.hash !== 'string' || !HASH_RE.test(pose.hash)) {
      problems.push(`${at} needs a picture hash.`);
    } else if (!assets || !assets[pose.hash]) {
      problems.push(`${at} shows a picture the item does not hold.`);
    }
    if (pose.scale !== undefined) {
      const scale = pose.scale;
      if (typeof scale !== 'number' || !Number.isFinite(scale) ||
        scale < MIN_POSE_SCALE || scale > MAX_POSE_SCALE) {
        problems.push(`${at} is drawn too big or too small.`);
      }
    }
  }
  return problems;
}

/**
 * Everything wrong with a cast item; an empty list means it can be saved.
 *
 * The binned and removed stamps are allowed here: they only ever appear on the
 * copy kept in the store, and readCastFile() takes them off a file before it
 * asks, so a `.cast` file can never bring a bin date with it.
 * @param {object} item
 * @returns {string[]}
 */
export function validateCastItem(item) {
  if (!item || typeof item !== 'object' || Array.isArray(item)) {
    return ['A cast item must be a saved character, object, background or sticker.'];
  }
  const problems = [];
  if (item.version !== CAST_ITEM_VERSION) {
    problems.push(`A cast item must be version ${CAST_ITEM_VERSION}.`);
  }
  if (typeof item.castId !== 'string' || !CAST_ID_RE.test(item.castId)) {
    problems.push('A cast item needs an id of safe letters and numbers.');
  }
  const kindOK = CAST_KINDS.includes(item.kind);
  if (!kindOK) problems.push('A cast item must be a character, an object, a background or a sticker.');
  const nameProblem = characterNameProblem(item.name);
  if (nameProblem) problems.push(nameProblem);

  const assets = item.assets && typeof item.assets === 'object' && !Array.isArray(item.assets)
    ? item.assets
    : null;
  if (!assets) {
    problems.push('A cast item needs its pictures.');
  } else {
    const hashes = Object.keys(assets);
    if (!hashes.length) problems.push('A cast item needs at least one picture.');
    for (const hash of hashes) {
      if (!HASH_RE.test(hash)) {
        problems.push(`A picture is named by "${hash}", which is not a picture hash.`);
        continue;
      }
      const entry = assets[hash];
      if (!entry || typeof entry !== 'object') {
        problems.push('A picture needs its type and size.');
        continue;
      }
      if (!MIMES.includes(entry.mime)) problems.push('A picture must be a PNG or a JPEG.');
      if (!wholePixels(entry.width) || !wholePixels(entry.height)) {
        problems.push('A picture needs its size in whole pixels.');
      }
    }
  }

  if (kindOK && item.kind === 'character') {
    problems.push(...poseProblems(item, assets));
  } else if (kindOK) {
    // An object, a background and a sticker are one picture and nothing else.
    if (typeof item.hash !== 'string' || !HASH_RE.test(item.hash) || !assets || !assets[item.hash]) {
      problems.push(`${ONE_PICTURE[item.kind] || 'That'} needs its one picture.`);
    }
    if (item.poses !== undefined && item.poses !== null) problems.push('Only a character has poses.');
    // A sticker says how big its picture is, and a size that is not whole
    // pixels would place it nowhere: it is refused rather than rounded.
    if (item.kind === 'sticker'
      && ((item.width !== undefined && !wholePixels(item.width))
        || (item.height !== undefined && !wholePixels(item.height)))) {
      problems.push('A sticker needs its picture size in whole pixels.');
    }
  }
  return problems;
}

/**
 * The same cast item under a second id, with the suffix added to its name.
 *
 * Used when a copy of an item arrives from a backup or from Drive and the child
 * already has one with that id: keeping both loses nothing, while replacing the
 * one on this device could throw away a newer name or extra poses.
 * @param {object} item
 * @param {string} suffix why the copy came, worded for a name ("from Drive")
 * @param {Date | number | string} [now] the time to stamp, for a test
 * @returns {object} a new item; the one given is never changed
 */
export function keepBothCopy(item, suffix, now) {
  const when = isoTime(now);
  const tail = ` (${cleanLabel(suffix) || 'copy'})`;
  // The name is cut so the suffix still fits inside the 40 letters allowed;
  // a child reads "Zap (from Drive)", never "Zap from Dri".
  const room = Math.max(1, MAX_NAME - tail.length);
  const base = cleanLabel(item && item.name).slice(0, room).trim() || 'My cast item';
  let name = `${base}${tail}`;
  if (name.length > MAX_NAME) name = name.slice(0, MAX_NAME).trim();
  const copy = {
    ...item,
    castId: newId('cast'),
    name,
    assets: item && item.assets && typeof item.assets === 'object' ? { ...item.assets } : {},
    createdAt: when,
    updatedAt: when,
  };
  if (Array.isArray(item && item.poses)) copy.poses = item.poses.map((pose) => ({ ...pose }));
  // A copy is a new item: it is in My cast, not in the bin.
  delete copy.binnedAt;
  delete copy.removedAt;
  delete copy.binSeenMs;
  delete copy.binCountedAt;
  return copy;
}
