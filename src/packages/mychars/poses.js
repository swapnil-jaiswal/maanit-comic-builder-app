/**
 * The rules a picture character follows, without any DOM: which pose is
 * shown, how a picture is fitted into its box, and what a good name is.
 *
 * Pure, so test/packages/mychars.test.js can check them in a node
 * environment. The dialog and the renderer only wire these to elements.
 */
import { MAX_POSES, MAX_POSE_NAME, PAGE_SIZE, POSE_SCALE_MAX, POSE_SCALE_MIN } from '../../format/comic.js';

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
 * A scale a pose may carry, kept inside 0.25 to 4 so no file can ask for a
 * figure that fills the page or shrinks to a dot.
 * @param {number} value
 * @returns {number}
 */
function clampScale(value) {
  return Math.min(POSE_SCALE_MAX, Math.max(POSE_SCALE_MIN, Math.round(value * 1000) / 1000));
}

/**
 * The height a pose's picture takes when it is simply fitted into a new
 * character's 300 x 600 place box, in page units. 0 when there is no picture
 * (a missing entry, or width and height that are not positive numbers).
 * @param {{ width?: number, height?: number } | null} entry
 * @returns {number}
 */
function fittedHeight(entry) {
  const w = entry ? Number(entry.width) : 0;
  const h = entry ? Number(entry.height) : 0;
  if (!(w > 0) || !(h > 0)) return 0;
  return fitInBox(w, h, PLACE_W, PLACE_H).height;
}

/**
 * How much bigger one pose's picture has to be drawn than the plain fit, so
 * the figure keeps the height it has in the character's first pose. A picture
 * as tall as the first one gets 1; a wider one gets more than 1, which is what
 * stops a pose with the arms out from making the child look smaller.
 * Clamped to 0.25 to 4, and 1 whenever either picture's size is unknown.
 * @param {{ width?: number, height?: number } | null} baseEntry pose 1's picture entry
 * @param {{ width?: number, height?: number } | null} poseEntry this pose's picture entry
 * @returns {number}
 */
export function poseScale(baseEntry, poseEntry) {
  const base = fittedHeight(baseEntry);
  const pose = fittedHeight(poseEntry);
  if (!(base > 0) || !(pose > 0)) return 1;
  return clampScale(base / pose);
}

/**
 * The scale a stored pose asks to be drawn at: its own `scale`, and 1 when it
 * has none (every pose saved before the field existed, and every first pose).
 * @param {{ scale?: number } | null} pose
 * @returns {number}
 */
function poseFactor(pose) {
  const scale = pose ? Number(pose.scale) : NaN;
  return Number.isFinite(scale) && scale > 0 ? clampScale(scale) : 1;
}

/**
 * Where a character goes on a fresh page: fitted into PLACE_W x PLACE_H,
 * centred, like the character tool does. A pose that has to be drawn bigger
 * than that fit (a wide pose) gets a box that is bigger by the same amount, so
 * the figure is the height of the first pose.
 * @param {number} width  the pose picture's width in pixels
 * @param {number} height the pose picture's height in pixels
 * @param {{ width: number, height: number }} [page]
 * @param {number} [scale] the pose's own scale, 1 when it has none
 * @returns {{ x: number, y: number, w: number, h: number }}
 */
export function placeSize(width, height, page = PAGE_SIZE, scale = 1) {
  const size = fitInBox(width, height, PLACE_W, PLACE_H);
  const factor = poseFactor({ scale });
  const w = Math.max(1, Math.round(size.width * factor));
  const h = Math.max(1, Math.round(size.height * factor));
  return {
    x: Math.round((page.width - w) / 2),
    y: Math.round((page.height - h) / 2),
    w,
    h,
  };
}

/**
 * The box an object showing one pose of a character should have, so the figure
 * is the same height in every pose. This is the call a place that switches a
 * placed object's pose makes.
 * @param {{ hash: string, scale?: number }} pose
 * @param {Record<string, { width?: number, height?: number }>} [assets] the
 *   comic's picture entries
 * @param {{ width: number, height: number }} [page]
 * @returns {{ w: number, h: number }}
 */
export function poseBox(pose, assets = {}, page = PAGE_SIZE) {
  const entry = assets && pose ? assets[pose.hash] : null;
  const size = placeSize(entry ? entry.width : 0, entry ? entry.height : 0, page, poseFactor(pose));
  return { w: size.w, h: size.h };
}

/**
 * The scale one pose of a character is drawn at: its own stored `scale` when
 * the file has one, and otherwise the one worked out against the character's
 * first pose (poseScale), so a pose added by this version gets the same size as
 * the others even when nothing stored a number for it.
 * @param {{ poses?: { hash: string, scale?: number }[] } | null} character
 * @param {{ hash: string, scale?: number } | null} pose
 * @param {Record<string, { width?: number, height?: number }>} [assets]
 * @returns {number}
 */
export function poseFactorFor(character, pose, assets = {}) {
  if (pose && pose.scale !== undefined && pose.scale !== null && Number.isFinite(Number(pose.scale))) {
    return poseFactor(pose);
  }
  const poses = character && Array.isArray(character.poses) ? character.poses : [];
  const first = poses[0];
  if (!pose || !first || !pose.hash || pose.hash === first.hash) return 1;
  return poseScale(assets ? assets[first.hash] : null, assets ? assets[pose.hash] : null);
}

/**
 * The box one pose of a character needs, so the figure is the same height in
 * every pose: the stored scale when the pose has one, else the one poseScale
 * gives it against the first pose. This is what a place that switches a placed
 * character's pose calls.
 * @param {{ poses?: { hash: string, scale?: number }[] } | null} character
 * @param {{ hash: string, scale?: number } | null} pose
 * @param {Record<string, { width?: number, height?: number }>} [assets]
 * @param {{ width: number, height: number }} [page]
 * @returns {{ w: number, h: number }}
 */
export function poseBoxFor(character, pose, assets = {}, page = PAGE_SIZE) {
  const hash = pose && typeof pose.hash === 'string' ? pose.hash : '';
  return poseBox({ hash, scale: poseFactorFor(character, pose, assets) }, assets, page);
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
    const box = poseBox(pose, assets, page);
    return { expression: pose.name, w: box.w, h: box.h };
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
  const added = { name: cleanLabel(pose.name), hash: pose.hash };
  // The same size in every pose: a scale worked out with poseScale() comes
  // along, and a pose without one is drawn exactly as it always was.
  if (pose.scale !== undefined) added.scale = poseFactor(pose);
  return { ...character, poses: [...poses, added] };
}

/**
 * The same character without one pose. The last pose stays: a character with
 * no picture could not be drawn. The first pose is the one every other pose is
 * measured against, so the pose that becomes first loses its own scale.
 * @param {object} character
 * @param {string} poseName
 * @returns {object}
 */
export function withoutPose(character, poseName) {
  const poses = Array.isArray(character.poses) ? character.poses : [];
  const at = poses.findIndex((pose) => pose.name === poseName);
  if (at < 0) throw new Error('That pose is not on this character.');
  if (poses.length <= 1) throw new Error('A character needs at least one pose.');
  const kept = poses.filter((_pose, i) => i !== at);
  if (at === 0 && kept[0] && kept[0].scale !== undefined) {
    kept[0] = { name: kept[0].name, hash: kept[0].hash };
  }
  return { ...character, poses: kept };
}
