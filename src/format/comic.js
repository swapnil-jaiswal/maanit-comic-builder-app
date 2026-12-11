/**
 * Comic format v6: the saved shape of a comic.
 *
 * The format is plain JSON in page coordinates and does not depend on
 * Fabric.js. Image bytes are never stored inside the JSON: an image object
 * refers to an entry in `assets` by its SHA-256 hash, and the bytes live in
 * IndexedDB (or in the `.comic` zip). See docs/FORMAT.md.
 *
 * Version 2 adds the `flipbook` object. Version 3 adds page shapes (a page is
 * Tall, Wide or Square) and the Wide/Square layouts. Version 4 adds looks and
 * sounds: four more bubble styles, joined and curved-tail bubbles, bold/italic
 * letters, a letter outline, a box line and box shape, sound-word art, a second
 * fill and a sound, and a fill on a closed drawing stroke. Version 5 adds actor
 * puppets to a flipbook: `pingpong` and `actors`. Version 6 adds two more turns
 * to a sticker, `turnY` and `tipX`: degrees around the up-down line and
 * forwards/back, so a sticker can lean and tip as well as be mirrored. Every
 * version 6 field is optional and absent at its default (flat), so no existing
 * object is reinterpreted and an old comic keeps its bytes. Version 7 adds the
 * character's own turns (the same `turnY`/`tipX`, at 45 degrees), the read-only
 * motion names (`move`, `moveSpeed`, `slideFrom`, `camera` and a page's
 * `reveal`), the caption's "No box" (`box: 'none'`) and a caption's `fancy`
 * title. Every one of them is optional and absent at its default too, so a
 * version 6 comic upgraded to 7 keeps every byte of its pages. A version 1 to 6
 * comic is upgraded in place by migrateComic; the rules of the new fields are in
 * look.js, motion.js, flipbook.js and (for a fancy title) here.
 */

import {
  FLIP_LIMITS, flipbookDefaults, comicInk, validateFlipbook,
} from './flipbook.js';
import {
  SHAPES, PAGE_SIZES, shapeOf, isKnownPageSize, pageSizeChoices,
} from './shapes.js';
import { BOX_SHAPES, validateLook, validateJoins, validateFill } from './look.js';
import { validateScene, validateArtLook } from './continuity.js';
import { validateChatgpt } from './chatgpt.js';
import { turnLimitFor, validateMotion, validatePageReveal } from './motion.js';

export { SHAPES, PAGE_SIZES, shapeOf, isKnownPageSize, pageSizeChoices };

export const FORMAT_NAME = 'comic-studio';
export const FORMAT_VERSION = 7;
/**
 * The two extra turns an object can have (format 6 for a sticker, format 7 for
 * a character too), in degrees: `turnY` is around the up-down line and `tipX`
 * is forwards/back. Absent means flat.
 */
export const STICKER_TURNS = Object.freeze(['turnY', 'tipX']);
/** The most a sticker may turn or tip either way, in degrees. */
export const STICKER_TURN_LIMIT = 60;
/** One press of the Turn or Tip button moves a sticker by this many degrees. */
export const STICKER_TURN_STEP = 15;

/**
 * The default page size in page units (A4 at 150 dpi), kept under its old name
 * because most code still draws against Tall. Every coordinate uses these
 * units whatever the shape is.
 */
export const PAGE_SIZE = PAGE_SIZES.tall;

export const PAGE_KINDS = Object.freeze(['cover', 'credits', 'story', 'recap']);
/** Layouts of every shape; any known layout validates on any page. */
export const LAYOUTS = Object.freeze(['splash', '1', '2', '3', '4', 'w2', 'w3', 'w3b', 's2']);
export const BUBBLE_STYLES = Object.freeze([
  'speech', 'thought', 'shout', 'whisper', 'scream', 'robot', 'narrator',
]);
export const CHARACTER_STYLES = Object.freeze(['blocky', 'cartoon', 'picture', 'modern', 'blockworld']);
/** A picture character (style 'picture') has 1 to this many poses. */
export const MAX_POSES = 12;
/** The longest pose name, in characters (the same rule the dialog applies). */
export const MAX_POSE_NAME = 24;
/**
 * The smallest and largest `pose.scale`: how much bigger a pose's picture is
 * drawn than the plain fit, so a wide pose keeps the figure height of the
 * character's first pose. A pose without one is drawn at 1.
 */
export const POSE_SCALE_MIN = 0.25;
export const POSE_SCALE_MAX = 4;
export const OBJECT_TYPES = Object.freeze([
  'bubble',
  'caption',
  'sfx',
  'image',
  'character',
  'sticker',
  'drawing',
  'flipbook',
]);

export const TEXT_ALIGNS = Object.freeze(['left', 'center', 'right']);

/**
 * A caption may sit on NO paper at all (format 7): "No box" draws no paper and
 * no box line, so the words lie straight on the picture. Only a caption has it;
 * a story box (the narrator bubble) keeps the three paper shapes in look.js.
 */
export const NO_BOX = 'none';
/** Every `box` value a caption may carry: the three papers, then "No box". */
export const CAPTION_BOXES = Object.freeze([...BOX_SHAPES, NO_BOX]);

/**
 * A caption's fancy comic-cover title (format 7). Every part is a name from a
 * fixed set — the drawing is decided by those names alone, so a print or a PNG
 * draws exactly what the screen drew, and an unknown name is refused rather than
 * guessed at. A caption without `fancy` is an ordinary caption.
 */
export const FANCY_LOOK_IDS = Object.freeze(['hero', 'ribbon', 'spooky', 'cool']);
export const FANCY_COLOUR_IDS = Object.freeze(['red', 'blue', 'green', 'purple', 'gold']);
export const FANCY_CURVES = Object.freeze([0, 1, 2]);
/** The parts of `fancy`, and their defaults when a part is absent. */
export const FANCY_KEYS = Object.freeze(['look', 'colours', 'curve', 'pop']);
export const FANCY_DEFAULTS = Object.freeze({ colours: 'red', curve: 0, pop: false });

/**
 * The picture an object shows, when it shows one of the comic's own assets: an
 * image object, or a sticker holding the child's own sticker (`assetHash`,
 * format v6). Everything that collects used pictures — the paste, the clean-up,
 * the export, the next episode — asks this, so a picture sticker counts exactly
 * like a picture.
 * @param {object} object
 * @returns {string | null} the hash, or null when the object shows no picture
 */
export function pictureHash(object) {
  if (!object) return null;
  if (object.type !== 'image' && object.type !== 'sticker') return null;
  const hash = object.assetHash;
  return typeof hash === 'string' && hash ? hash : null;
}

/**
 * EVERY picture one object uses: its own (an image, or a picture sticker) and
 * the picture of each of a flipbook's actors (`actor.obj` may be an image or a
 * picture sticker too). One helper, so a copy, a paste, the clean-up and the
 * export cannot disagree about what an object needs — a flipbook whose actor
 * is a picture sticker used to look like an object with no picture at all, so
 * its picture was left behind and the pasted comic would not validate.
 * @param {object} object
 * @returns {string[]} the hashes, in the order they are drawn
 */
export function objectPictureHashes(object) {
  const out = [];
  const own = pictureHash(object);
  if (own) out.push(own);
  if (object && object.type === 'flipbook' && Array.isArray(object.actors)) {
    for (const actor of object.actors) {
      const hash = pictureHash(actor && actor.obj);
      if (hash) out.push(hash);
    }
  }
  return out;
}

export const PART_SLOTS = Object.freeze(['head', 'eyes', 'mouth', 'body', 'legs', 'accessory', 'hair-back', 'bottoms', 'shoes', 'shirt', 'ears', 'eyebrows', 'nose', 'hair-front', 'glasses', 'back', 'arms', 'neck', 'hat', 'held']);

/** The bundled font used when a text object does not name one. */
export const DEFAULT_FONT = 'core/comic-body';

/** Limits that protect the 32-bit laptop's memory. */
export const LIMITS = Object.freeze({
  maxPages: 60,
  maxObjectsPerPage: 200,
  maxPanelsPerPage: 12,
  maxDialogueLines: 40,
  maxCharacters: 50,
  maxStrokesPerDrawing: 500,
  maxPointsPerDrawing: 20000,
  maxTextLength: 2000,
  maxImageSide: 1600,
  maxAssets: 300,
  minFontSize: 8,
  maxFontSize: 400,
});

/** How many problems one validation reports before it stops collecting. */
export const MAX_ERRORS = 20;

const HASH_RE = /^[0-9a-f]{64}$/;
const COLOR_RE = /^#[0-9a-fA-F]{6}$/;
/** An asset reference is "<pack-id>/<item-id>", so two packs can reuse an item id. */
const ASSET_REF_RE = /^[a-z0-9-]+\/[a-z0-9-]+$/;
/** The two shelves of 🧺 My stuff: an optional `shelf` tag on a picture entry. */
export const SHELF_TAGS = Object.freeze(['object', 'background']);
/** The longest name a shelf item can have, in letters. */
export const MAX_SHELF_LABEL = 40;

/**
 * Make a short random id. Uses crypto.getRandomValues, which both baseline
 * browsers support (crypto.randomUUID needs a secure context).
 * @param {string} prefix
 * @returns {string}
 */
export function newId(prefix) {
  const bytes = new Uint8Array(8);
  crypto.getRandomValues(bytes);
  let hex = '';
  for (const b of bytes) hex += b.toString(16).padStart(2, '0');
  return `${prefix}_${hex}`;
}

/**
 * @param {string} [title]
 * @param {'tall'|'wide'|'square'} [shape] the page shape; a name this version
 *   does not know falls back to Tall rather than inventing a size
 * @returns {object} a new comic with one empty cover page
 */
export function createComic(title = 'My comic', shape = 'tall') {
  const now = new Date().toISOString();
  return {
    format: FORMAT_NAME,
    version: FORMAT_VERSION,
    id: newId('comic'),
    title,
    createdAt: now,
    updatedAt: now,
    page: { ...(PAGE_SIZES[shape] || PAGE_SIZES.tall) },
    credits: [],
    characters: [],
    assets: {},
    pages: [createPage('cover', 'splash')],
  };
}

/**
 * @param {string} kind one of PAGE_KINDS
 * @param {string} layout one of LAYOUTS
 * @returns {object}
 */
export function createPage(kind = 'story', layout = '1') {
  return {
    id: newId('page'),
    kind,
    layout,
    titleBar: null,
    narration: '',
    dialogue: [],
    panels: [],
    objects: [],
  };
}

const TEXT_DEFAULTS = Object.freeze({ font: DEFAULT_FONT, fontSize: null, color: '#000000', align: 'center' });

const TYPE_DEFAULTS = Object.freeze({
  bubble: { style: 'speech', text: '', tail: { x: 0, y: 0 }, fill: '#ffffff', stroke: '#000000', ...TEXT_DEFAULTS },
  caption: { text: '', fill: '#fff6c8', stroke: '#000000', ...TEXT_DEFAULTS, align: 'left' },
  sfx: { text: 'BANG!', fill: '#ffdd00', stroke: '#000000', ...TEXT_DEFAULTS },
  image: { assetHash: '' },
  character: { characterId: '', expression: 'happy' },
  sticker: { assetRef: '', tint: null },
  drawing: { strokes: [] },
  // createObject deep-copies this, so two flipbooks never share frames.
  flipbook: flipbookDefaults(),
});

/**
 * Make a complete object of one type with every field set to its default.
 * Packages should build objects with this, then override what they need.
 * @param {string} type one of OBJECT_TYPES
 * @param {object} [props] fields to set
 * @returns {object}
 */
export function createObject(type, props = {}) {
  if (!OBJECT_TYPES.includes(type)) throw new Error(`Unknown object type "${type}"`);
  return {
    id: newId('obj'),
    type,
    x: 0,
    y: 0,
    w: 200,
    h: 120,
    rotation: 0,
    flipX: false,
    flipY: false,
    locked: false,
    panelId: null,
    ...JSON.parse(JSON.stringify(TYPE_DEFAULTS[type])),
    ...props,
  };
}

/**
 * Check a comic object against format v2.
 * Returns every problem found, not just the first, so a broken file can be
 * reported clearly. The two optional private fields (`chatgpt`, and each
 * asset's `scene`) are the exception: a bad one is dropped from the object
 * (with a console.warn) instead of refusing the comic.
 * @param {unknown} doc
 * @returns {{ ok: boolean, errors: string[] }}
 */
export function validateComic(doc) {
  const errors = [];
  // Stop at the cap: a file with thousands of broken objects must not make
  // thousands of messages (or walk the whole file) before it is refused.
  const err = (path, msg) => { if (errors.length < MAX_ERRORS) errors.push(`${path}: ${msg}`); };
  const full = () => errors.length >= MAX_ERRORS;

  if (!isObj(doc)) return { ok: false, errors: ['comic: not an object'] };
  if (doc.format !== FORMAT_NAME) err('format', `expected "${FORMAT_NAME}"`);
  if (doc.version !== FORMAT_VERSION) err('version', `expected ${FORMAT_VERSION}`);
  checkStr(doc.id, 'id', err);
  checkStr(doc.title, 'title', err, true);
  checkTime(doc.createdAt, 'createdAt', err);
  checkTime(doc.updatedAt, 'updatedAt', err);
  // A page is Tall, Wide or Square, and nothing else: a fixed set of sizes
  // keeps canvas and export memory predictable.
  if (!isKnownPageSize(doc.page)) {
    err('page', `must be ${pageSizeChoices()}`);
  }
  if (!Array.isArray(doc.credits)) err('credits', 'must be an array');
  else doc.credits.forEach((c, i) => checkStr(c, `credits[${i}]`, err, true));

  const characterIds = new Set();
  if (!Array.isArray(doc.characters)) err('characters', 'must be an array');
  else if (doc.characters.length > LIMITS.maxCharacters) err('characters', `more than ${LIMITS.maxCharacters}`);
  else {
    doc.characters.forEach((c, i) => {
      const p = `characters[${i}]`;
      if (!isObj(c)) return err(p, 'not an object');
      checkStr(c.id, `${p}.id`, err);
      if (characterIds.has(c.id)) err(`${p}.id`, 'duplicate id');
      characterIds.add(c.id);
      checkStr(c.name, `${p}.name`, err, true);
      if (!CHARACTER_STYLES.includes(c.style)) err(`${p}.style`, 'unknown style');
      if (c.style === 'picture') {
        // A character drawn or made anywhere: each pose is a stored picture.
        if (!Array.isArray(c.poses) || c.poses.length < 1 || c.poses.length > MAX_POSES) {
          err(`${p}.poses`, `must hold 1 to ${MAX_POSES} poses`);
        } else {
          // A pose name is a label the child types: the dialog and the file
          // agree on what a usable one is.
          const seen = new Set();
          c.poses.forEach((pose, j) => {
            if (!isObj(pose)) return err(`${p}.poses[${j}]`, 'not an object');
            const where = `${p}.poses[${j}].name`;
            checkStr(pose.name, where, err, true);
            if (typeof pose.name === 'string') checkPoseName(pose.name, where, seen, err);
            if (typeof pose.hash !== 'string' || !HASH_RE.test(pose.hash)) err(`${p}.poses[${j}].hash`, 'must be a picture hash');
            else if (!isObj(doc.assets) || !doc.assets[pose.hash]) err(`${p}.poses[${j}].hash`, 'picture missing from assets');
            // Optional, and absent when it is 1: how much bigger this pose's
            // picture is drawn than the plain fit, so a wide pose keeps the
            // figure height of the first pose. A file without it draws the
            // pose exactly as it did before the field existed.
            if (pose.scale !== undefined && !(isNum(pose.scale) && pose.scale >= POSE_SCALE_MIN && pose.scale <= POSE_SCALE_MAX)) {
              err(`${p}.poses[${j}].scale`, `must be ${POSE_SCALE_MIN} to ${POSE_SCALE_MAX}`);
            }
          });
        }
      } else if (c.poses !== undefined) err(`${p}.poses`, 'only picture characters have poses');
      if (!isObj(c.parts)) err(`${p}.parts`, 'must be an object of slot to asset reference');
      else for (const [slot, ref] of Object.entries(c.parts)) {
        if (!PART_SLOTS.includes(slot)) err(`${p}.parts.${slot}`, 'unknown slot');
        checkRef(ref, `${p}.parts.${slot}`, err);
      }
      if (!isObj(c.colors)) err(`${p}.colors`, 'must be an object');
      else for (const [k, v] of Object.entries(c.colors)) checkColor(v, `${p}.colors.${k}`, err);
    });
  }

  // The comic's saved look for ChatGPT scenes (optional, version 6).
  if (doc.artLook !== undefined) validateArtLook(doc.artLook, err);
  // The comic's own chat and each picture's remembered scene are OPTIONAL and
  // not worth a whole comic: a bad one is dropped here (warned, then removed
  // from the loaded object) instead of refusing the file. A newer build that
  // widens either gate, or a hand-edited file, must still open the comic; a
  // comic without the field behaves exactly as it did before the field existed
  // (every ChatGPT button goes home, no scene is carried on). validateChatgpt
  // and validateScene stay strict for the writers that must not create one.
  if (doc.chatgpt !== undefined && !fieldIsGood(doc.chatgpt, validateChatgpt)) {
    delete doc.chatgpt;
    console.warn('This comic\'s saved ChatGPT chat was not readable, so it was left out.');
  }
  if (!isObj(doc.assets)) err('assets', 'must be an object keyed by hash');
  else if (Object.keys(doc.assets).length > LIMITS.maxAssets) err('assets', `more than ${LIMITS.maxAssets}`);
  else {
    for (const [hash, a] of Object.entries(doc.assets)) {
      const p = `assets.${hash.slice(0, 12)}`;
      if (!HASH_RE.test(hash)) err(p, 'key must be a lowercase SHA-256 hex hash');
      if (!isObj(a)) { err(p, 'not an object'); continue; }
      if (a.hash !== hash) err(`${p}.hash`, 'must match its key');
      if (a.mime !== 'image/png' && a.mime !== 'image/jpeg') err(`${p}.mime`, 'must be image/png or image/jpeg');
      if (!isPosInt(a.width) || !isPosInt(a.height)) err(p, 'needs positive whole-number width and height');
      else if (Math.max(a.width, a.height) > LIMITS.maxImageSide) err(p, `longest side over ${LIMITS.maxImageSide} px`);
      // 🧺 My stuff (plan section 3a, lead step L4): three optional fields on a
      // picture entry. None of them is ever required, so a comic saved before
      // the shelf existed still validates, and an old app keeps them untouched.
      // Each field is checked whenever it is present, even without the others.
      if (a.shelf !== undefined && !SHELF_TAGS.includes(a.shelf)) {
        err(`${p}.shelf`, `must be ${SHELF_TAGS.join(' or ')}`);
      }
      if (a.label !== undefined && (typeof a.label !== 'string' || a.label.length > MAX_SHELF_LABEL)) {
        err(`${p}.label`, `must be a name of at most ${MAX_SHELF_LABEL} letters`);
      }
      if (a.shelvedAt !== undefined) checkTime(a.shelvedAt, `${p}.shelvedAt`, err);
      // Scene continuity (optional, version 6): where this picture came from.
      // A bad record is dropped here, not a reason to refuse the comic.
      if (a.scene !== undefined && !fieldIsGood(a.scene, (scene, report) => validateScene(scene, p, report))) {
        delete a.scene;
        console.warn(`The remembered scene of ${p} was not readable, so it was left out.`);
      }
    }
  }

  if (!Array.isArray(doc.pages) || doc.pages.length === 0) {
    err('pages', 'must be a non-empty array');
    return { ok: false, errors };
  }
  if (doc.pages.length > LIMITS.maxPages) {
    // A structural limit: report it and stop, without walking every page.
    err('pages', `more than ${LIMITS.maxPages} pages`);
    return { ok: false, errors };
  }
  const ids = new Set();
  for (let i = 0; i < doc.pages.length && !full(); i += 1) {
    validatePage(doc.pages[i], `pages[${i}]`, ids, characterIds, doc, err, full);
  }

  // The comic-wide flipbook ink budget (plan 6.3). Byte size is not checked
  // here: an older comic over the edit limit must still open, so it can shrink.
  if (!full()) {
    const ink = comicInk(doc);
    if (ink.points > FLIP_LIMITS.maxPointsPerComic) {
      err('pages', `more than ${FLIP_LIMITS.maxPointsPerComic} flipbook points`);
    }
    if (ink.strokes > FLIP_LIMITS.maxStrokesPerComic) {
      err('pages', `more than ${FLIP_LIMITS.maxStrokesPerComic} flipbook strokes`);
    }
  }

  return { ok: errors.length === 0, errors };
}

function validatePage(pg, p, ids, characterIds, doc, err, full) {
  if (!isObj(pg)) return err(p, 'not an object');
  checkStr(pg.id, `${p}.id`, err);
  if (ids.has(pg.id)) err(`${p}.id`, 'duplicate id');
  ids.add(pg.id);
  if (!PAGE_KINDS.includes(pg.kind)) err(`${p}.kind`, 'unknown page kind');
  if (!LAYOUTS.includes(pg.layout)) err(`${p}.layout`, 'unknown layout');
  if (pg.titleBar !== null) {
    if (!isObj(pg.titleBar)) err(`${p}.titleBar`, 'must be null or an object');
    else {
      checkStr(pg.titleBar.text, `${p}.titleBar.text`, err, true);
      checkColor(pg.titleBar.color, `${p}.titleBar.color`, err);
    }
  }
  checkStr(pg.narration, `${p}.narration`, err, true);
  if (!Array.isArray(pg.dialogue)) err(`${p}.dialogue`, 'must be an array');
  else if (pg.dialogue.length > LIMITS.maxDialogueLines) err(`${p}.dialogue`, `more than ${LIMITS.maxDialogueLines} lines`);
  else if (!full()) pg.dialogue.forEach((d, j) => {
    if (!isObj(d)) return err(`${p}.dialogue[${j}]`, 'not an object');
    checkStr(d.speaker, `${p}.dialogue[${j}].speaker`, err, true);
    checkStr(d.text, `${p}.dialogue[${j}].text`, err, true);
  });

  const panelIds = new Set();
  if (!Array.isArray(pg.panels)) err(`${p}.panels`, 'must be an array');
  else if (pg.panels.length > LIMITS.maxPanelsPerPage) err(`${p}.panels`, `more than ${LIMITS.maxPanelsPerPage} panels`);
  else if (!full()) pg.panels.forEach((pn, j) => {
    const q = `${p}.panels[${j}]`;
    if (!isObj(pn)) return err(q, 'not an object');
    checkStr(pn.id, `${q}.id`, err);
    if (panelIds.has(pn.id)) err(`${q}.id`, 'duplicate id');
    panelIds.add(pn.id);
    checkBox(pn, q, err);
  });

  if (!Array.isArray(pg.objects)) return err(`${p}.objects`, 'must be an array');
  if (pg.objects.length > LIMITS.maxObjectsPerPage) {
    // A structural limit: one message, and no walk over every object.
    return err(`${p}.objects`, `more than ${LIMITS.maxObjectsPerPage} objects`);
  }
  const flipbooks = pg.objects.filter((o) => isObj(o) && o.type === 'flipbook').length;
  if (flipbooks > FLIP_LIMITS.maxFlipbooksPerPage) {
    err(`${p}.objects`, `more than ${FLIP_LIMITS.maxFlipbooksPerPage} flipbooks`);
  }
  const objIds = new Set();
  for (let j = 0; j < pg.objects.length && !full(); j += 1) {
    const o = pg.objects[j];
    const q = `${p}.objects[${j}]`;
    if (!isObj(o)) { err(q, 'not an object'); continue; }
    checkObjectFields(o, q, err, { panelIds });
    if (objIds.has(o.id)) err(`${q}.id`, 'duplicate id');
    objIds.add(o.id);
    if (!OBJECT_TYPES.includes(o.type)) { err(`${q}.type`, 'unknown type'); continue; }
    // `full` goes with the ctx, so the shared check stops walking a broken file
    // at MAX_ERRORS too (see checkObjectBody).
    checkObjectBody(o, q, err, { characterIds, panelIds, assets: doc.assets, full });
  }
  // Version 4: joined bubbles are a rule of the page, not of one object.
  if (!full()) validateJoins(pg, p, err);
  // Version 7: how the page is uncovered in Read ('panels', or absent for the
  // whole page at once). A viewer setting is never saved, so this is the only
  // page field the round adds.
  validatePageReveal(pg, p, err);
}

/**
 * The fields every object has, whichever its type is: its name, its box, its
 * turn, its mirrors, its lock and the panel it sits in. A page object is
 * checked by validatePage, and an actor's object by flipbook.js through the
 * checkObj argument, so the rules are written once here and both get them.
 * @param {object} o the object
 * @param {string} q the object's path
 * @param {(path: string, msg: string) => void} err
 * @param {{ panelIds: Set<string> }} ctx
 */
export function checkObjectFields(o, q, err, ctx) {
  checkStr(o.id, `${q}.id`, err);
  checkBox(o, q, err);
  if (typeof o.rotation !== 'number' || !Number.isFinite(o.rotation)) err(`${q}.rotation`, 'must be a number');
  if (typeof o.flipX !== 'boolean') err(`${q}.flipX`, 'must be true or false');
  if (typeof o.flipY !== 'boolean') err(`${q}.flipY`, 'must be true or false');
  if (typeof o.locked !== 'boolean') err(`${q}.locked`, 'must be true or false');
  if (o.panelId !== null && !ctx.panelIds.has(o.panelId)) err(`${q}.panelId`, 'must be null or a panel on this page');
  // Version 6 gave a sticker two more turns; version 7 gives a character the
  // same pair, at a smaller limit (motion.js says how far each kind may go).
  // Both are absent when the object is flat, so an object that never turned
  // saves exactly as it did.
  const turnLimit = turnLimitFor(o.type);
  for (const key of STICKER_TURNS) {
    if (o[key] === undefined) continue;
    if (turnLimit === 0) {
      // Characters turn too, but a message that names only the sticker is what
      // the existing format 6 test pins, and this branch is reached only by the
      // types that can turn neither way.
      err(`${q}.${key}`, 'only a sticker turns this way');
    } else if (!isNum(o[key])) {
      err(`${q}.${key}`, 'must be a number');
    } else if (o[key] < -turnLimit || o[key] > turnLimit) {
      err(`${q}.${key}`, `must be between -${turnLimit} and ${turnLimit} degrees`);
    }
  }
  // Version 7: the read-only motion names. Never a moving position, never an
  // unknown name (see motion.js), and only on the kinds that can move.
  validateMotion(o, q, err);
  // Version 7: a caption's `fancy` title. Checked here for every type, so a
  // stray one on a bubble or sticker is refused the way a stray box 'none' is.
  validateFancy(o, q, err);
}

/**
 * Check the fields that belong to one object's type. The common fields (id,
 * box, rotation, flips, locked, panelId) and the type's own name are checked by
 * the caller — checkObjectFields does the common ones — and this is the one
 * type switch, shared by the page objects and by a flipbook's actors, so both
 * accept exactly the same objects.
 * @param {object} o the object
 * @param {string} q the object's path
 * @param {(path: string, msg: string) => void} err
 * @param {{ characterIds: Set<string>, panelIds: Set<string>, assets: object, full?: () => boolean }} ctx
 */
export function checkObjectBody(o, q, err, ctx) {
  const full = ctx.full || (() => false);
  switch (o.type) {
    case 'bubble':
      if (!BUBBLE_STYLES.includes(o.style)) err(`${q}.style`, 'unknown bubble style');
      if (!isObj(o.tail) || !isNum(o.tail.x) || !isNum(o.tail.y)) err(`${q}.tail`, 'needs x and y');
      checkText(o, q, err);
      // The version 4 look fields, and the joined bubbles a page can hold.
      validateLook(o, q, err);
      break;
    case 'caption':
      checkText(o, q, err);
      // Version 7: "No box" — the caption's words lie straight on the picture.
      // look.js knows the three paper shapes and refuses anything else, and it
      // is not this round's file to change, so the fourth value is checked here
      // and handed to look.js without it.
      if (o.box === NO_BOX) validateLook({ ...o, box: undefined }, q, err);
      else validateLook(o, q, err);
      break;
    case 'sfx':
      checkText(o, q, err);
      validateLook(o, q, err);
      break;
    case 'image':
      if (typeof o.assetHash !== 'string' || !HASH_RE.test(o.assetHash) || !isObj(ctx.assets) ||
          !Object.prototype.hasOwnProperty.call(ctx.assets, o.assetHash)) {
        err(`${q}.assetHash`, 'must name an entry in assets');
      }
      break;
    case 'character':
      if (!ctx.characterIds.has(o.characterId)) err(`${q}.characterId`, 'unknown character');
      checkStr(o.expression, `${q}.expression`, err);
      break;
    case 'sticker': {
      // A sticker holds either a pack item (`assetRef`) or the child's own
      // picture (`assetHash`, a picture in this comic's assets, the same way an
      // image object names its picture) — exactly one of the two. This is
      // format v6 with no new version, because a pack sticker saves exactly the
      // bytes it did.
      const hasRef = typeof o.assetRef === 'string' && o.assetRef !== '';
      const hasHash = typeof o.assetHash === 'string' && o.assetHash !== '';
      if (o.assetHash !== undefined && typeof o.assetHash !== 'string') {
        err(`${q}.assetHash`, 'must name an entry in assets');
      }
      if (hasRef && hasHash) {
        err(`${q}.assetHash`, 'a sticker has a pack item or a picture, not both');
      } else if (!hasRef && !hasHash) {
        err(`${q}.assetRef`, 'must name a pack item or a picture in assets');
      } else if (hasRef) {
        checkRef(o.assetRef, `${q}.assetRef`, err);
      } else if (!HASH_RE.test(o.assetHash) || !isObj(ctx.assets) ||
          !Object.prototype.hasOwnProperty.call(ctx.assets, o.assetHash)) {
        err(`${q}.assetHash`, 'must name an entry in assets');
      }
      // Recolour is pack art only: a picture sticker ignores `tint`, but a
      // bad colour is still a mistake in the file.
      if (o.tint !== null) checkColor(o.tint, `${q}.tint`, err);
      break;
    }
    case 'drawing': {
      if (!Array.isArray(o.strokes)) { err(`${q}.strokes`, 'must be an array'); break; }
      if (o.strokes.length > LIMITS.maxStrokesPerDrawing) {
        err(`${q}.strokes`, `more than ${LIMITS.maxStrokesPerDrawing}`);
        break;
      }
      let points = 0;
      for (let k = 0; k < o.strokes.length && !full(); k += 1) {
        const s = o.strokes[k];
        const r = `${q}.strokes[${k}]`;
        if (!isObj(s)) { err(r, 'not an object'); continue; }
        if (Array.isArray(s.points)) points += s.points.length / 2;
        checkColor(s.color, `${r}.color`, err);
        if (!isPosNum(s.width)) err(`${r}.width`, 'must be positive');
        if (!Array.isArray(s.points) || s.points.length % 2 !== 0 || !s.points.every(isNum)) {
          err(`${r}.points`, 'must be a flat array of x, y numbers');
        }
        // A version 4 fill, which only a closed stroke can hold.
        validateFill(s, r, err);
      }
      if (points > LIMITS.maxPointsPerDrawing) err(`${q}.strokes`, `more than ${LIMITS.maxPointsPerDrawing} points`);
      break;
    }
    case 'flipbook':
      // Version 5: an actor's object may not hold a flipbook of its own, and
      // this is exactly the call that would allow one, so the caller checks it.
      // An actor's object gets a page object's whole check: the common fields,
      // then its type's own fields.
      validateFlipbook(o, q, err, (obj, bodyPath, bodyErr) => {
        checkObjectFields(obj, bodyPath, bodyErr, ctx);
        checkObjectBody(obj, bodyPath, bodyErr, ctx);
      });
      break;
  }
}

/**
 * Bring an older comic up to the current version, IN PLACE: it sets
 * `doc.version` and returns the same object (Editor.loadComic and
 * readComicFile ignore the return value). Each step only raises the version,
 * because no added version reinterprets an existing field: v2 added the
 * flipbook type (new objects only), v3 added page shapes (the page size was
 * already saved, and a Tall page keeps its size), v4 added optional looks and
 * sounds, v5 optional flipbook actors, v6 optional sticker turns, and v7
 * optional character turns, motion names, a page's reveal, the caption's "No
 * box" and a caption's fancy title, all absent at their defaults.
 * @param {object} doc
 * @returns {object} the same document
 */
export function migrateComic(doc) {
  if (!isObj(doc) || doc.format !== FORMAT_NAME) throw new Error('This is not a comic file.');
  if (!Number.isInteger(doc.version) || doc.version < 1) throw new Error('This comic file has no valid version.');
  if (doc.version > FORMAT_VERSION) {
    throw new Error('This comic was made with a newer version of the app. Please update the app.');
  }
  if (doc.version < 2) doc.version = 2;
  if (doc.version < 3) doc.version = 3;
  if (doc.version < 4) doc.version = 4;
  if (doc.version < 5) doc.version = 5;
  if (doc.version < 6) doc.version = 6;
  if (doc.version < 7) doc.version = 7;
  // A turn of 0 is flat, and the app never saves a flat turn (turnPatch takes
  // the field off again at 0). A hand-made or older file that keeps the 0
  // would otherwise save different bytes for the same picture, so the 0 goes
  // here and every file reads the same as a fresh one.
  for (const page of Array.isArray(doc.pages) ? doc.pages : []) {
    const objects = page && Array.isArray(page.objects) ? page.objects : [];
    for (const object of objects) flattenTurns(object);
  }
  return doc;
}

/**
 * Take the flat (0) turns off one object, and off every flipbook actor's own
 * object: an actor is a real object, so it follows the same rule. It reads the
 * field names, not the type, so a character's turns flatten here too.
 * @param {object} object
 * @returns {object} the same object
 */
function flattenTurns(object) {
  if (!object || typeof object !== 'object') return object;
  for (const key of STICKER_TURNS) {
    if (object[key] === 0) delete object[key];
  }
  if (object.type === 'flipbook' && Array.isArray(object.actors)) {
    for (const actor of object.actors) flattenTurns(actor && actor.obj);
  }
  return object;
}

/**
 * Check a caption's optional `fancy` comic-cover title (format 7). Absent means
 * an ordinary caption, exactly as before; present, each part must be a name the
 * draw code knows, because the drawing is decided by those names and nothing
 * else. `look` is required (there is nothing to draw without one); `colours`,
 * `curve` and `pop` are optional and fall back to FANCY_DEFAULTS.
 * @param {object} o a caption or another object
 * @param {string} q its path
 * @param {(path: string, msg: string) => void} err collects one problem
 */
export function validateFancy(o, q, err) {
  if (!isObj(o) || o.fancy === undefined) return;
  if (o.type !== 'caption') return err(`${q}.fancy`, 'only a caption has a fancy title');
  const f = o.fancy;
  if (!isObj(f)) return err(`${q}.fancy`, 'must be an object');
  for (const key of Object.keys(f)) {
    if (!FANCY_KEYS.includes(key)) err(`${q}.fancy.${key}`, `unknown part; use ${FANCY_KEYS.join(', ')}`);
  }
  if (!FANCY_LOOK_IDS.includes(f.look)) {
    err(`${q}.fancy.look`, f.look === undefined ? 'needs a look' : `must be ${FANCY_LOOK_IDS.join(', ')}`);
  }
  if (f.colours !== undefined && !FANCY_COLOUR_IDS.includes(f.colours)) {
    err(`${q}.fancy.colours`, `must be ${FANCY_COLOUR_IDS.join(', ')}`);
  }
  if (f.curve !== undefined && !FANCY_CURVES.includes(f.curve)) {
    err(`${q}.fancy.curve`, `must be ${FANCY_CURVES.join(', ')}`);
  }
  if (f.pop !== undefined && typeof f.pop !== 'boolean') {
    err(`${q}.fancy.pop`, 'must be true or false');
  }
}

function isObj(v) {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}
/**
 * True when an optional field passes its own checker. The checker's reports are
 * collected here and thrown away: the field is dropped instead (see
 * validateComic), so its problems must not become the comic's problems.
 * @param {unknown} value
 * @param {(value: unknown, report: (path: string, msg: string) => void) => void} check
 * @returns {boolean}
 */
function fieldIsGood(value, check) {
  let good = true;
  check(value, () => { good = false; });
  return good;
}
function isNum(v) {
  return typeof v === 'number' && Number.isFinite(v);
}
function isPosNum(v) {
  return isNum(v) && v > 0;
}
function isPosInt(v) {
  return Number.isInteger(v) && v > 0;
}
function checkColor(v, path, err) {
  if (typeof v !== 'string' || !COLOR_RE.test(v)) err(path, 'must be #rrggbb');
}
function checkRef(v, path, err) {
  if (typeof v !== 'string' || !ASSET_REF_RE.test(v)) err(path, 'must be "<pack-id>/<item-id>"');
}
function checkTime(v, path, err) {
  if (typeof v !== 'string' || Number.isNaN(Date.parse(v))) err(path, 'must be an ISO date and time');
}
/** Shared fields of bubble, caption and sfx. fontSize null means "shrink to fit". */
function checkText(o, q, err) {
  checkStr(o.text, `${q}.text`, err, true);
  checkRef(o.font, `${q}.font`, err);
  if (o.fontSize !== null && !(isNum(o.fontSize) && o.fontSize >= LIMITS.minFontSize && o.fontSize <= LIMITS.maxFontSize)) {
    err(`${q}.fontSize`, `must be null (fit) or ${LIMITS.minFontSize} to ${LIMITS.maxFontSize}`);
  }
  checkColor(o.color, `${q}.color`, err);
  if (!TEXT_ALIGNS.includes(o.align)) err(`${q}.align`, 'must be left, center or right');
  checkColor(o.fill, `${q}.fill`, err);
  checkColor(o.stroke, `${q}.stroke`, err);
}
/**
 * Check one pose name the way the dialog does: it is a label the child types,
 * so it must not be blank, must fit the field, must not carry control
 * characters, and must differ from the character's other poses (ignoring
 * case and the spaces around it).
 * @param {string} name
 * @param {string} path
 * @param {Set<string>} seen names already used by this character, lower case
 * @param {(path: string, msg: string) => void} err
 */
function checkPoseName(name, path, seen, err) {
  // A real control character is a broken file, not a label.
  for (let i = 0; i < name.length; i++) {
    const code = name.charCodeAt(i);
    if (code < 32 || code === 127) return err(path, 'must not hold control characters');
  }
  const clean = name.replace(/\s+/g, ' ').trim();
  if (!clean) return err(path, 'must not be blank');
  if (clean.length > MAX_POSE_NAME) return err(path, `longer than ${MAX_POSE_NAME} characters`);
  const key = clean.toLowerCase();
  if (seen.has(key)) return err(path, `duplicate pose name "${clean}"`);
  seen.add(key);
}

function checkStr(v, path, err, allowEmpty = false) {
  if (typeof v !== 'string') return err(path, 'must be text');
  if (!allowEmpty && v.length === 0) err(path, 'must not be empty');
  if (v.length > LIMITS.maxTextLength) err(path, `longer than ${LIMITS.maxTextLength} characters`);
}
function checkBox(o, path, err) {
  if (!isNum(o.x) || !isNum(o.y)) err(path, 'needs numeric x and y');
  if (!isPosNum(o.w) || !isPosNum(o.h)) err(path, 'needs positive w and h');
}
