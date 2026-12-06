/**
 * The rules a picture character follows, without any DOM: which pose is
 * shown, how a picture is fitted into its box, and what a good name is.
 *
 * Pure, so test/packages/mychars.test.js can check them in a node
 * environment. The dialog and the renderer only wire these to elements.
 */
import { MAX_POSES, MAX_POSE_NAME, PAGE_SIZE } from '../../format/comic.js';

/** A character made outside the packs. */
export const PICTURE_STYLE = 'picture';
/** The pose name offered first, so a child can press Save straight away. */
export const DEFAULT_POSE = 'standing';
/** The box a new picture character is given on the page, in page units. */
export const PLACE_W = 300;
export const PLACE_H = 600;
/** The longest character name, in characters. */
export const MAX_NAME = 40;
// The pose name limit lives in the format, so the dialog and the file check
// agree on it; the dialog imports it from here with the rest of the rules.
export { MAX_POSE_NAME };

/** A real page copy of a name: one space between words, no ends. */
export function cleanLabel(value) {
  return typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '';
}

/** Does the text hold a control character a name should never have? */
function hasControl(value) {
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (code < 32 || code === 127) return true;
  }
  return false;
}

/**
 * Why a character name cannot be used, or null when it is fine.
 * @param {string} name
 * @param {{ id?: string }[]} [others] other characters, to catch a clash
 * @returns {string | null}
 */
export function characterNameProblem(name, others = []) {
  const clean = cleanLabel(name);
  if (!clean) return 'Give your character a name.';
  if (clean.length > MAX_NAME) return `Please keep the name to ${MAX_NAME} letters or fewer.`;
  if (hasControl(clean)) return 'Please use letters and numbers in the name.';
  if (others.some((c) => cleanLabel(c.name).toLowerCase() === clean.toLowerCase())) {
    return `There is already a character called ${clean}.`;
  }
  return null;
}

/**
 * Why a pose name cannot be used, or null when it is fine.
 * @param {string} name
 * @param {{ poses?: { name: string }[] } | null} character the character it is added to
 * @returns {string | null}
 */
export function poseNameProblem(name, character = null) {
  const clean = cleanLabel(name);
  if (!clean) return 'Give this pose a name.';
  if (clean.length > MAX_POSE_NAME) return `Please keep the pose name to ${MAX_POSE_NAME} letters or fewer.`;
  if (hasControl(clean)) return 'Please use letters and numbers in the pose name.';
  const poses = (character && Array.isArray(character.poses)) ? character.poses : [];
  if (poses.some((pose) => cleanLabel(pose.name).toLowerCase() === clean.toLowerCase())) {
    return `This character already has a ${clean} pose.`;
  }
  return null;
}

/**
 * The pose to draw: the one named by the object's expression, else the first
 * one (a pose may have been removed since the object was placed).
 * @param {{ poses?: { name: string, hash: string }[] } | null} character
 * @param {string} [expression]
 * @returns {{ name: string, hash: string } | null}
 */
export function poseFor(character, expression) {
  const poses = character && Array.isArray(character.poses) ? character.poses : [];
  if (!poses.length) return null;
  if (typeof expression === 'string') {
    const wanted = poses.find((pose) => pose.name === expression);
    if (wanted) return wanted;
  }
  return poses[0];
}

/**
 * The size to draw a picture at inside a box, keeping its shape.
 * @param {number} width  the picture's own width
 * @param {number} height the picture's own height
 * @param {number} boxW
 * @param {number} boxH
 * @returns {{ width: number, height: number }} whole page units, at least 1
 */
export function fitInBox(width, height, boxW, boxH) {
  const w = Number(width);
  const h = Number(height);
  const bw = Number(boxW);
  const bh = Number(boxH);
  if (!(w > 0) || !(h > 0)) return { width: Math.max(1, Math.round(bw) || 1), height: Math.max(1, Math.round(bh) || 1) };
  const scale = Math.min(bw / w, bh / h);
  return {
    width: Math.min(Math.max(1, Math.round(bw)), Math.max(1, Math.round(w * scale))),
    height: Math.min(Math.max(1, Math.round(bh)), Math.max(1, Math.round(h * scale))),
  };
}

/**
 * Where a character goes on a fresh page: fitted into PLACE_W x PLACE_H,
 * centred, like the character tool does.
 * @param {number} width  the pose picture's width in pixels
 * @param {number} height the pose picture's height in pixels
 * @param {{ width: number, height: number }} [page]
 * @returns {{ x: number, y: number, w: number, h: number }}
 */
export function placeSize(width, height, page = PAGE_SIZE) {
  const size = fitInBox(width, height, PLACE_W, PLACE_H);
  return {
    x: Math.round((page.width - size.width) / 2),
    y: Math.round((page.height - size.height) / 2),
    w: size.width,
    h: size.height,
  };
}

/**
 * The first name a new pose can take: "standing", else "standing 2", and so
 * on, so an added pose arrives with a usable name already in the field.
 * @param {{ poses?: { name: string }[] } | null} character
 * @returns {string}
 */
export function freePoseName(character) {
  const poses = character && Array.isArray(character.poses) ? character.poses : [];
  const taken = new Set(poses.map((pose) => cleanLabel(pose.name).toLowerCase()));
  if (!taken.has(DEFAULT_POSE.toLowerCase())) return DEFAULT_POSE;
  for (let n = 2; n <= MAX_POSES + 1; n++) {
    const name = `${DEFAULT_POSE} ${n}`;
    if (!taken.has(name.toLowerCase())) return name;
  }
  return DEFAULT_POSE;
}

/**
 * What a character looks like when it is placed from the library: the pose it
 * starts in and the box it starts in. A picture character starts in its first
 * pose (never in a pack expression it does not have) and keeps the picture's
 * own shape, so it does not arrive stretched.
 * @param {object} character
 * @param {Record<string, { width?: number, height?: number }>} [assets] the
 *   comic's picture entries, for the first pose's size
 * @param {{ width: number, height: number }} [page]
 * @returns {{ expression: string, w: number, h: number }}
 */
export function libraryPlacement(character, assets = {}, page = PAGE_SIZE) {
  const poses = character && Array.isArray(character.poses) ? character.poses : [];
  if (poses.length) {
    const pose = poses[0];
    const entry = assets && pose ? assets[pose.hash] : null;
    const size = placeSize(entry ? entry.width : 0, entry ? entry.height : 0, page);
    return { expression: pose.name, w: size.w, h: size.h };
  }
  return { expression: 'happy', w: PLACE_W, h: PLACE_H };
}

/**
 * A new picture character holding one pose.
 * @param {{ id: string, name: string, hash: string, poseName?: string }} props
 * @returns {{ id: string, name: string, style: string, parts: object, colors: object, poses: { name: string, hash: string }[] }}
 */
export function pictureCharacter({ id, name, hash, poseName = DEFAULT_POSE }) {
  if (typeof id !== 'string' || !id) throw new Error('A character needs an id.');
  if (typeof hash !== 'string' || !hash) throw new Error('A pose needs a picture hash.');
  return {
    id,
    name: cleanLabel(name) || 'My character',
    style: PICTURE_STYLE,
    parts: {},
    colors: {},
    poses: [{ name: cleanLabel(poseName) || DEFAULT_POSE, hash }],
  };
}

/**
 * The same character with one more pose. Never changes the one it is given.
 * @param {object} character
 * @param {{ name: string, hash: string }} pose
 * @returns {object}
 */
export function withPose(character, pose) {
  const poses = Array.isArray(character.poses) ? character.poses : [];
  if (poses.length >= MAX_POSES) throw new Error(`A character can have up to ${MAX_POSES} poses.`);
  const problem = poseNameProblem(pose && pose.name, character);
  if (problem) throw new Error(problem);
  if (!pose || typeof pose.hash !== 'string' || !pose.hash) throw new Error('A pose needs a picture hash.');
  return { ...character, poses: [...poses, { name: cleanLabel(pose.name), hash: pose.hash }] };
}

/**
 * The same character without one pose. The last pose stays: a character with
 * no picture could not be drawn.
 * @param {object} character
 * @param {string} poseName
 * @returns {object}
 */
export function withoutPose(character, poseName) {
  const poses = Array.isArray(character.poses) ? character.poses : [];
  const at = poses.findIndex((pose) => pose.name === poseName);
  if (at < 0) throw new Error('That pose is not on this character.');
  if (poses.length <= 1) throw new Error('A character needs at least one pose.');
  return { ...character, poses: poses.filter((_pose, i) => i !== at) };
}
