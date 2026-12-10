/**
 * The 4-page adventure kit: a cover and three story pages, painted with the
 * child's own hero and one of their own backgrounds (plan item "4-page
 * adventure kit", piece C2-core).
 *
 * Pure: no DOM, no Fabric.js and no editor, so the page plan and everything it
 * paints can be unit tested. Nothing is shipped art: the hero is a picture
 * character of this comic and the setting is a picture already on the
 * background shelf, so the kit only ever uses what the child made.
 *
 * The pages are planned and painted in two steps, because the words for them
 * do not exist yet: adventureBoard() says how many pages and beats the 4 pages
 * have, with every "What happens?" and every line empty, and kitArt() fills in
 * the pictures once the pages have been made.
 */
import { newBeat } from './plan.js';
import { effectivePanels } from '../panels/effective.js';
import { readingOrder } from '../publish/panelOrder.js';
import { backIndex, coverCrop, placeInFrame } from '../../core/placeInPanel.js';

/**
 * The panels of the 4 pages: a cover, then three story pages (1 + 3 + 3 + 2).
 * Tall-shape layout names, the same ones the Layout tool offers; a Wide or
 * Square comic maps them with layoutFor().
 */
export const KIT_LAYOUTS = Object.freeze(['1', '3', '3', '2']);

/** What each of those pages is: the first is the cover. */
export const KIT_KINDS = Object.freeze(['cover', 'story', 'story', 'story']);

/** How many beats (one per panel) each layout holds. */
const PANELS_IN_LAYOUT = Object.freeze({ '1': 1, '2': 2, '3': 3 });

/** @typedef {{ id: string, what: string, lines: object[], pageIndex?: number, panelIndex?: number }} KitBeat */
/** @typedef {{ type: string, x: number, y: number, w: number, h: number, panelId: string | null }} KitObject */

/**
 * The plan for the 4 pages: one empty beat per panel, so the child types the
 * story into it afterwards and nothing is invented for them.
 *
 * The board also carries the layouts and kinds of its pages: 1, 3, 3 and 2
 * panels do not divide evenly into one `panelsPerPage`, so the caller makes the
 * pages from `layouts` and `kinds` (that number is kept for the storyboard's
 * own normaliseBoard/pagesFromStoryboard shape).
 *
 * @param {{ heroId?: string, settingHash?: string }} [options]
 * @returns {{ panelsPerPage: number, layouts: string[], kinds: string[], heroId: string,
 *             settingHash: string, beats: KitBeat[] }}
 */
export function adventureBoard(options = {}) {
  const opts = options && typeof options === 'object' ? options : {};
  const heroId = typeof opts.heroId === 'string' ? opts.heroId : '';
  const settingHash = typeof opts.settingHash === 'string' ? opts.settingHash : '';
  /** @type {KitBeat[]} */
  const beats = [];
  KIT_LAYOUTS.forEach((layout, pageIndex) => {
    const count = PANELS_IN_LAYOUT[layout] || 1;
    for (let panelIndex = 0; panelIndex < count; panelIndex += 1) {
      // newBeat keeps the shape the storyboard saves and reads back: no words
      // at all, not even an empty "text".
      beats.push({ ...newBeat(), pageIndex, panelIndex });
    }
  });
  return {
    panelsPerPage: 3,
    layouts: [...KIT_LAYOUTS],
    kinds: [...KIT_KINDS],
    heroId,
    settingHash,
    beats,
  };
}

/**
 * A picture in `comic.assets` that can be placed: its hash and its size.
 * @param {object} comic
 * @param {string} hash
 * @returns {{ hash: string, width: number, height: number } | null}
 */
function pictureOf(comic, hash) {
  const assets = comic && comic.assets && typeof comic.assets === 'object' ? comic.assets : {};
  const entry = typeof hash === 'string' && hash ? assets[hash] : null;
  if (!entry || typeof entry !== 'object') return null;
  const width = Number(entry.width);
  const height = Number(entry.height);
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) return null;
  return { hash, width, height };
}

/**
 * The hero's first pose and its picture, so the kit can size the character
 * like any other picture character.
 * @param {object} comic
 * @param {string} heroId
 * @returns {{ characterId: string, poseName: string, picture: { hash: string, width: number, height: number } } | null}
 */
function heroOf(comic, heroId) {
  const characters = comic && Array.isArray(comic.characters) ? comic.characters : [];
  const character = characters.find((c) => c && typeof c.id === 'string' && c.id === heroId);
  if (!character || !Array.isArray(character.poses) || character.poses.length === 0) return null;
  const pose = character.poses[0];
  const poseName = pose && typeof pose.name === 'string' ? pose.name : '';
  const picture = pictureOf(comic, pose && pose.hash);
  if (!picture) return null;
  return { characterId: character.id, poseName, picture };
}

/**
 * One background object for one panel: exactly the panel's box, the pixels
 * centred and cropped to the panel's shape, inserted just above the panel
 * colours so everything else in the panel stays on top.
 *
 * `crop` is the part of the picture to keep and `index` is where to put the
 * object; both are the caller's to use (the crop needs a canvas), and neither
 * is part of the saved object, so it drops them before createObject().
 *
 * @param {object} page
 * @param {{ hash: string, width: number, height: number }} setting
 * @param {{ id: string | null, x: number, y: number, w: number, h: number }} frame
 * @returns {object}
 */
function backgroundSpec(page, setting, frame) {
  const box = placeInFrame('background', setting.width, setting.height, frame);
  return {
    type: 'image',
    assetHash: setting.hash,
    x: box.x,
    y: box.y,
    w: box.w,
    h: box.h,
    panelId: box.panelId,
    crop: coverCrop(setting.width, setting.height, frame),
    index: backIndex(page),
  };
}

/**
 * The hero standing in one panel, the same way a picture character lands
 * there: their first pose, at the character's share of the panel height.
 * @param {{ characterId: string, poseName: string, picture: { width: number, height: number } }} hero
 * @param {{ id: string | null, x: number, y: number, w: number, h: number }} frame
 * @returns {object}
 */
function heroSpec(hero, frame) {
  const box = placeInFrame('character', hero.picture.width, hero.picture.height, frame);
  return {
    type: 'character',
    characterId: hero.characterId,
    expression: hero.poseName,
    x: box.x,
    y: box.y,
    w: box.w,
    h: box.h,
    panelId: box.panelId,
  };
}

/**
 * The pictures for the 4 pages: for each page, one background for every panel
 * and the hero standing in its first panel in reading order.
 *
 * One plain array per page, in the order to add them: the backgrounds first
 * (each at backIndex, so the panel's own fill stays behind it and the hero
 * stays in front), then the hero. No captions and no bubbles — the words are
 * the child's to type.
 *
 * A missing hero or setting is not an error: that page simply gets the other.
 *
 * @param {object} comic
 * @param {object[]} pages the 4 pages, in order
 * @param {{ heroId?: string, settingHash?: string }} [options]
 * @returns {KitObject[][]} one list of objects per page
 */
export function kitArt(comic, pages, options = {}) {
  const opts = options && typeof options === 'object' ? options : {};
  const list = Array.isArray(pages) ? pages : [];
  const setting = pictureOf(comic, opts.settingHash);
  const hero = heroOf(comic, opts.heroId);
  return list.map((page) => {
    const frames = effectivePanels(comic, page);
    /** @type {object[]} */
    const objects = [];
    if (setting) {
      for (const frame of frames) objects.push(backgroundSpec(page, setting, frame));
    }
    if (hero && frames.length) {
      objects.push(heroSpec(hero, frames[readingOrder(frames)[0]]));
    }
    return objects;
  });
}
