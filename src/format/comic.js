/**
 * Comic format v1: the saved shape of a comic.
 *
 * The format is plain JSON in page coordinates and does not depend on
 * Fabric.js. Image bytes are never stored inside the JSON: an image object
 * refers to an entry in `assets` by its SHA-256 hash, and the bytes live in
 * IndexedDB (or in the `.comic` zip). See docs/FORMAT.md.
 */

export const FORMAT_NAME = 'comic-studio';
export const FORMAT_VERSION = 1;

/** Page size in page units (A4 at 150 dpi). Every coordinate uses these units. */
export const PAGE_SIZE = Object.freeze({ width: 1240, height: 1754 });

export const PAGE_KINDS = Object.freeze(['cover', 'credits', 'story', 'recap']);
export const LAYOUTS = Object.freeze(['splash', '1', '2', '3', '4']);
export const BUBBLE_STYLES = Object.freeze(['speech', 'thought', 'shout']);
export const CHARACTER_STYLES = Object.freeze(['blocky', 'cartoon']);
export const OBJECT_TYPES = Object.freeze([
  'bubble',
  'caption',
  'sfx',
  'image',
  'character',
  'sticker',
  'drawing',
]);

/** Limits that protect the 32-bit laptop's memory. */
export const LIMITS = Object.freeze({
  maxPages: 60,
  maxObjectsPerPage: 200,
  maxTextLength: 2000,
  maxImageSide: 1600,
});

const HASH_RE = /^[0-9a-f]{64}$/;
const COLOR_RE = /^#[0-9a-fA-F]{6}$/;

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
 * @returns {object} a new comic with one empty cover page
 */
export function createComic(title = 'My comic') {
  const now = new Date().toISOString();
  return {
    format: FORMAT_NAME,
    version: FORMAT_VERSION,
    id: newId('comic'),
    title,
    createdAt: now,
    updatedAt: now,
    page: { ...PAGE_SIZE },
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

/**
 * Check a comic object against format v1.
 * Returns every problem found, not just the first, so a broken file can be
 * reported clearly.
 * @param {unknown} doc
 * @returns {{ ok: boolean, errors: string[] }}
 */
export function validateComic(doc) {
  const errors = [];
  const err = (path, msg) => errors.push(`${path}: ${msg}`);

  if (!isObj(doc)) return { ok: false, errors: ['comic: not an object'] };
  if (doc.format !== FORMAT_NAME) err('format', `expected "${FORMAT_NAME}"`);
  if (doc.version !== FORMAT_VERSION) err('version', `expected ${FORMAT_VERSION}`);
  checkStr(doc.id, 'id', err);
  checkStr(doc.title, 'title', err, true);
  if (!isObj(doc.page) || !isPosNum(doc.page.width) || !isPosNum(doc.page.height)) {
    err('page', 'needs positive width and height');
  }
  if (!Array.isArray(doc.credits)) err('credits', 'must be an array');
  else doc.credits.forEach((c, i) => checkStr(c, `credits[${i}]`, err, true));

  const characterIds = new Set();
  if (!Array.isArray(doc.characters)) err('characters', 'must be an array');
  else {
    doc.characters.forEach((c, i) => {
      const p = `characters[${i}]`;
      if (!isObj(c)) return err(p, 'not an object');
      checkStr(c.id, `${p}.id`, err);
      if (characterIds.has(c.id)) err(`${p}.id`, 'duplicate id');
      characterIds.add(c.id);
      checkStr(c.name, `${p}.name`, err, true);
      if (!CHARACTER_STYLES.includes(c.style)) err(`${p}.style`, 'unknown style');
      if (!isObj(c.parts)) err(`${p}.parts`, 'must be an object of slot to asset id');
      if (!isObj(c.colors)) err(`${p}.colors`, 'must be an object');
      else for (const [k, v] of Object.entries(c.colors)) {
        if (!COLOR_RE.test(v)) err(`${p}.colors.${k}`, 'must be #rrggbb');
      }
    });
  }

  if (!isObj(doc.assets)) err('assets', 'must be an object keyed by hash');
  else {
    for (const [hash, a] of Object.entries(doc.assets)) {
      const p = `assets.${hash.slice(0, 12)}`;
      if (!HASH_RE.test(hash)) err(p, 'key must be a lowercase SHA-256 hex hash');
      if (!isObj(a)) { err(p, 'not an object'); continue; }
      if (a.hash !== hash) err(`${p}.hash`, 'must match its key');
      if (a.mime !== 'image/png' && a.mime !== 'image/jpeg') err(`${p}.mime`, 'must be image/png or image/jpeg');
      if (!isPosNum(a.width) || !isPosNum(a.height)) err(p, 'needs positive width and height');
      else if (Math.max(a.width, a.height) > LIMITS.maxImageSide) err(p, `longest side over ${LIMITS.maxImageSide} px`);
    }
  }

  if (!Array.isArray(doc.pages) || doc.pages.length === 0) {
    err('pages', 'must be a non-empty array');
  } else {
    if (doc.pages.length > LIMITS.maxPages) err('pages', `more than ${LIMITS.maxPages} pages`);
    const ids = new Set();
    doc.pages.forEach((pg, i) => validatePage(pg, `pages[${i}]`, ids, characterIds, doc, err));
  }

  return { ok: errors.length === 0, errors };
}

function validatePage(pg, p, ids, characterIds, doc, err) {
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
      if (!COLOR_RE.test(pg.titleBar.color)) err(`${p}.titleBar.color`, 'must be #rrggbb');
    }
  }
  checkStr(pg.narration, `${p}.narration`, err, true);
  if (!Array.isArray(pg.dialogue)) err(`${p}.dialogue`, 'must be an array');
  else pg.dialogue.forEach((d, j) => {
    if (!isObj(d)) return err(`${p}.dialogue[${j}]`, 'not an object');
    checkStr(d.speaker, `${p}.dialogue[${j}].speaker`, err, true);
    checkStr(d.text, `${p}.dialogue[${j}].text`, err, true);
  });

  const panelIds = new Set();
  if (!Array.isArray(pg.panels)) err(`${p}.panels`, 'must be an array');
  else pg.panels.forEach((pn, j) => {
    const q = `${p}.panels[${j}]`;
    if (!isObj(pn)) return err(q, 'not an object');
    checkStr(pn.id, `${q}.id`, err);
    panelIds.add(pn.id);
    checkBox(pn, q, err);
  });

  if (!Array.isArray(pg.objects)) return err(`${p}.objects`, 'must be an array');
  if (pg.objects.length > LIMITS.maxObjectsPerPage) err(`${p}.objects`, `more than ${LIMITS.maxObjectsPerPage} objects`);
  const objIds = new Set();
  pg.objects.forEach((o, j) => {
    const q = `${p}.objects[${j}]`;
    if (!isObj(o)) return err(q, 'not an object');
    checkStr(o.id, `${q}.id`, err);
    if (objIds.has(o.id)) err(`${q}.id`, 'duplicate id');
    objIds.add(o.id);
    if (!OBJECT_TYPES.includes(o.type)) return err(`${q}.type`, 'unknown type');
    checkBox(o, q, err);
    if (typeof o.rotation !== 'number' || !Number.isFinite(o.rotation)) err(`${q}.rotation`, 'must be a number');
    if (typeof o.flipX !== 'boolean') err(`${q}.flipX`, 'must be true or false');
    if (typeof o.locked !== 'boolean') err(`${q}.locked`, 'must be true or false');
    if (o.panelId !== null && !panelIds.has(o.panelId)) err(`${q}.panelId`, 'must be null or a panel on this page');
    switch (o.type) {
      case 'bubble':
        if (!BUBBLE_STYLES.includes(o.style)) err(`${q}.style`, 'unknown bubble style');
        checkStr(o.text, `${q}.text`, err, true);
        if (!isObj(o.tail) || !isNum(o.tail.x) || !isNum(o.tail.y)) err(`${q}.tail`, 'needs x and y');
        break;
      case 'caption':
        checkStr(o.text, `${q}.text`, err, true);
        break;
      case 'sfx':
        checkStr(o.text, `${q}.text`, err, true);
        if (!COLOR_RE.test(o.fill)) err(`${q}.fill`, 'must be #rrggbb');
        if (!COLOR_RE.test(o.stroke)) err(`${q}.stroke`, 'must be #rrggbb');
        break;
      case 'image':
        if (!HASH_RE.test(o.assetHash) || !isObj(doc.assets) || !doc.assets[o.assetHash]) {
          err(`${q}.assetHash`, 'must name an entry in assets');
        }
        break;
      case 'character':
        if (!characterIds.has(o.characterId)) err(`${q}.characterId`, 'unknown character');
        checkStr(o.expression, `${q}.expression`, err);
        break;
      case 'sticker':
        checkStr(o.assetId, `${q}.assetId`, err);
        if (o.tint !== null && !COLOR_RE.test(o.tint)) err(`${q}.tint`, 'must be null or #rrggbb');
        break;
      case 'drawing':
        if (!Array.isArray(o.strokes)) err(`${q}.strokes`, 'must be an array');
        else o.strokes.forEach((s, k) => {
          const r = `${q}.strokes[${k}]`;
          if (!isObj(s)) return err(r, 'not an object');
          if (!COLOR_RE.test(s.color)) err(`${r}.color`, 'must be #rrggbb');
          if (!isPosNum(s.width)) err(`${r}.width`, 'must be positive');
          if (!Array.isArray(s.points) || s.points.length % 2 !== 0 || !s.points.every(isNum)) {
            err(`${r}.points`, 'must be a flat array of x, y numbers');
          }
        });
        break;
    }
  });
}

/**
 * Bring an older comic up to the current version. v1 is the first version,
 * so this only rejects files from a newer app.
 * @param {object} doc
 * @returns {object}
 */
export function migrateComic(doc) {
  if (!isObj(doc) || doc.format !== FORMAT_NAME) throw new Error('This is not a comic file.');
  if (typeof doc.version !== 'number') throw new Error('This comic file has no version.');
  if (doc.version > FORMAT_VERSION) {
    throw new Error('This comic was made with a newer version of the app. Please update the app.');
  }
  return doc;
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
function checkStr(v, path, err, allowEmpty = false) {
  if (typeof v !== 'string') return err(path, 'must be text');
  if (!allowEmpty && v.length === 0) err(path, 'must not be empty');
  if (v.length > LIMITS.maxTextLength) err(path, `longer than ${LIMITS.maxTextLength} characters`);
}
function checkBox(o, path, err) {
  if (!isNum(o.x) || !isNum(o.y)) err(path, 'needs numeric x and y');
  if (!isPosNum(o.w) || !isPosNum(o.h)) err(path, 'needs positive w and h');
}
