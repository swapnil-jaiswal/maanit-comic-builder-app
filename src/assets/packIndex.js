/**
 * Asset pack index v1: the shape of `public/packs/<pack-id>/pack.json`.
 *
 * A pack refers to its art by plain file name; the bytes sit beside the index
 * in the same pack folder. SVG sanitising is not done here: it happens when a
 * file is loaded, so a pack index can be checked before anything is rendered.
 * See docs/FORMAT.md, section 4.
 */

export const PACK_FORMAT_VERSION = 1;

export const PACK_KINDS = Object.freeze(['part', 'sticker', 'background', 'font']);
export const PART_SLOTS = Object.freeze(['head', 'eyes', 'mouth', 'body', 'legs', 'accessory', 'hair-back', 'bottoms', 'shoes', 'shirt', 'ears', 'eyebrows', 'nose', 'hair-front', 'glasses', 'back', 'arms', 'neck', 'hat', 'held']);
export const PACK_STYLES = Object.freeze(['blocky', 'cartoon', 'modern', 'blockworld', 'shaded', 'any']);
export const ALLOWED_LICENCES = Object.freeze(['CC0-1.0', 'CC-BY-4.0', 'OFL-1.1', 'MIT']);

const IMAGE_EXTENSIONS = Object.freeze(['.svg', '.png', '.jpg']);
const FONT_EXTENSIONS = Object.freeze(['.woff2', '.woff']);

/** Limits that protect the 32-bit laptop's memory. */
const LIMITS = Object.freeze({
  maxSide: 1600,
  maxTagLength: 24,
  maxItems: 500,
  maxNameLength: 80,
});

/** A plain file name: no folders, no "%", "?", "#" or spaces, one or more dots only between parts. */
const FILE_RE = /^[a-z0-9][a-z0-9_-]*(\.[a-z0-9_-]+)*$/i;

const ID_RE = /^[a-z0-9-]+$/;
const TAG_RE = /^[a-z0-9-]+$/;
/** A colour the art can be drawn in: the same shape a placed sticker's tint has. */
const COLOUR_RE = /^#[0-9a-fA-F]{6}$/;

/**
 * Check a pack index against format v1.
 * Returns every problem found, not just the first, so a broken pack can be
 * reported in one go.
 * @param {unknown} pack parsed pack.json
 * @returns {{ ok: boolean, errors: string[] }}
 */
export function validatePackIndex(pack) {
  const errors = [];
  const err = (path, msg) => errors.push(`${path}: ${msg}`);

  if (!isObj(pack)) return { ok: false, errors: ['pack: not an object'] };

  if (pack.formatVersion !== PACK_FORMAT_VERSION) {
    err('formatVersion', `expected ${PACK_FORMAT_VERSION}`);
  }
  checkId(pack.id, 'id', err);
  // The display name has no rule of its own in the format doc; when it is
  // present it must be text, so the UI never shows "undefined".
  if (pack.name !== undefined) {
    checkStr(pack.name, 'name', err);
    if (typeof pack.name === 'string' && pack.name.length > LIMITS.maxNameLength) {
      err('name', `longer than ${LIMITS.maxNameLength} characters`);
    }
  }
  if (!PACK_STYLES.includes(pack.style)) err('style', 'unknown style');
  validateLicence(pack.licence, err);

  if (!Array.isArray(pack.items)) err('items', 'must be an array');
  else if (pack.items.length > LIMITS.maxItems) err('items', `more than ${LIMITS.maxItems} items`);
  else {
    const ids = new Set();
    pack.items.forEach((item, i) => validateItem(item, `items[${i}]`, ids, err));
  }

  return { ok: errors.length === 0, errors };
}

/**
 * Group a pack's part items by slot, in pack order.
 * Every slot is present, so a caller can draw an empty slot without checking.
 * @param {unknown} pack parsed pack.json
 * @returns {Record<string, object[]>}
 */
export function itemsBySlot(pack) {
  const slots = {};
  for (const slot of PART_SLOTS) slots[slot] = [];
  const items = isObj(pack) && Array.isArray(pack.items) ? pack.items : [];
  for (const item of items) {
    if (!isObj(item) || item.kind !== 'part') continue;
    if (!PART_SLOTS.includes(item.slot)) continue;
    slots[item.slot].push(item);
  }
  return slots;
}

function validateLicence(licence, err) {
  if (!isObj(licence)) return err('licence', 'must be an object with id and author');
  if (!ALLOWED_LICENCES.includes(licence.id)) {
    err('licence.id', `must be one of ${ALLOWED_LICENCES.join(', ')}`);
  }
  checkStr(licence.author, 'licence.author', err);
  // The credits screen shows this as a link, so only https links are allowed.
  if (licence.url !== undefined && !isHttpsUrl(licence.url)) err('licence.url', 'must be an https:// link');
}

function isHttpsUrl(v) {
  if (typeof v !== 'string') return false;
  try {
    return new URL(v).protocol === 'https:';
  } catch {
    return false;
  }
}

function validateItem(item, p, ids, err) {
  if (!isObj(item)) return err(p, 'not an object');

  checkId(item.id, `${p}.id`, err);
  if (ids.has(item.id)) err(`${p}.id`, 'duplicate id');
  ids.add(item.id);

  const knownKind = PACK_KINDS.includes(item.kind);
  if (!knownKind) err(`${p}.kind`, 'unknown kind');

  if (item.kind === 'part') {
    if (!PART_SLOTS.includes(item.slot)) {
      err(`${p}.slot`, `part items need a slot from ${PART_SLOTS.join(', ')}`);
    }
  } else if (item.kind && item.slot !== undefined && item.slot !== null) {
    err(`${p}.slot`, `must be absent or null for a ${item.kind}`);
  }

  checkFileName(item.file, `${p}.file`, item.kind, err);

  // Fonts are sized by the browser, so they carry no box.
  if (item.kind !== 'font') {
    checkSide(item.width, `${p}.width`, err);
    checkSide(item.height, `${p}.height`, err);
  }

  if (!Array.isArray(item.tags)) err(`${p}.tags`, 'must be an array of lowercase words');
  else item.tags.forEach((tag, k) => checkTag(tag, `${p}.tags[${k}]`, err));

  if (item.recolourable !== undefined && typeof item.recolourable !== 'boolean') {
    err(`${p}.recolourable`, 'must be true or false');
  }

  // The colour an item is drawn in before the child picks one. Optional: art
  // that has no natural colour keeps drawing the way it always has.
  if (item.colour !== undefined) checkColour(item.colour, `${p}.colour`, err);
}

function checkFileName(file, path, kind, err) {
  if (typeof file !== 'string') return err(path, 'must be text');
  if (file.length === 0) return err(path, 'must not be empty');
  if (!FILE_RE.test(file)) {
    return err(path, 'must be a plain file name');
  }
  // An unknown kind is already reported; the extension rule would only repeat it.
  if (kind !== 'font' && !PACK_KINDS.includes(kind)) return;
  const ext = file.slice(file.lastIndexOf('.')).toLowerCase();
  if (kind === 'font') {
    if (!FONT_EXTENSIONS.includes(ext)) err(path, 'font files must end in .woff2 or .woff');
  } else if (!IMAGE_EXTENSIONS.includes(ext)) {
    err(path, 'must end in .svg, .png or .jpg');
  }
}

function checkSide(v, path, err) {
  if (!isPosNum(v)) return err(path, 'must be a positive number');
  if (v > LIMITS.maxSide) err(path, `must be at most ${LIMITS.maxSide}`);
}

function checkTag(v, path, err) {
  if (typeof v !== 'string') return err(path, 'must be text');
  if (!TAG_RE.test(v)) return err(path, 'must be lowercase letters, digits or dashes');
  if (v.length > LIMITS.maxTagLength) err(path, `longer than ${LIMITS.maxTagLength} characters`);
}

function checkId(v, path, err) {
  if (typeof v !== 'string') return err(path, 'must be text');
  if (!ID_RE.test(v)) err(path, 'must use lowercase letters, digits and dashes');
}

function checkColour(v, path, err) {
  if (typeof v !== 'string' || !COLOUR_RE.test(v)) err(path, 'must be #rrggbb');
}

function checkStr(v, path, err) {
  if (typeof v !== 'string') err(path, 'must be text');
  else if (v.trim().length === 0) err(path, 'must not be empty');
}

function isObj(v) {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}
function isNum(v) {
  return typeof v === 'number' && Number.isFinite(v);
}
function isPosNum(v) {
  return isNum(v) && v > 0;
}
