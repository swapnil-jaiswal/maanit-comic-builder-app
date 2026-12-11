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
import { PICTURE_STYLE, cleanLabel } from '../mychars/poses.js';
import { shelfItems } from '../mychars/shelf.js';
import {
  FLOOR_GAP, SIDE_SHARE, backIndex, coverCrop, placeInFrame,
} from '../../core/placeInPanel.js';
import { assetInUse } from '../../core/assetEdits.js';
import { discardHashes } from '../../core/castGuard.js';
import { picturesStillUsed } from '../../save/comicFile.js';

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
 * The first pose of a character whose picture this comic can draw. A picture
 * that was taken away cannot be drawn, so that pose is passed over instead of
 * being used (a character whose poses are all gone has no hero at all).
 * @param {object} comic
 * @param {object} character
 * @returns {{ pose: object, picture: { hash: string, width: number, height: number } } | null}
 */
function firstPicturePose(comic, character) {
  const poses = character && Array.isArray(character.poses) ? character.poses : [];
  for (const pose of poses) {
    const picture = pictureOf(comic, pose && pose.hash);
    if (picture) return { pose, picture };
  }
  return null;
}

/**
 * The hero the kit will draw: the character and the pose picture the pages get.
 * Null when the character is not in this comic, or has no picture in it.
 * @param {object} comic
 * @param {string} heroId
 * @returns {{ characterId: string, poseName: string, picture: { hash: string, width: number, height: number } } | null}
 */
export function kitHeroOf(comic, heroId) {
  const characters = comic && Array.isArray(comic.characters) ? comic.characters : [];
  const character = characters.find((c) => c && typeof c.id === 'string' && c.id === heroId);
  if (!character) return null;
  const found = firstPicturePose(comic, character);
  if (!found) return null;
  const poseName = found.pose && typeof found.pose.name === 'string' ? found.pose.name : '';
  return { characterId: character.id, poseName, picture: found.picture };
}

/**
 * The heroes this comic offers the kit: its picture characters that still have
 * a picture the pages can draw. A character whose pictures were all taken away
 * is left out, so a pick can never be a hero that paints nothing (review C2-2).
 * @param {object} comic
 * @returns {{ id: string, name: string }[]}
 */
export function kitHeroes(comic) {
  const characters = comic && Array.isArray(comic.characters) ? comic.characters : [];
  const found = [];
  for (const character of characters) {
    if (!character || character.style !== PICTURE_STYLE) continue;
    if (!kitHeroOf(comic, character.id)) continue;
    found.push({ id: character.id, name: cleanLabel(character.name) || 'Hero' });
  }
  return found;
}

/**
 * Is this My cast character one the kit can copy in? Its pictures live in the
 * cast item itself, so its own poses are the ones to check.
 * @param {object | null | undefined} item  a My cast character
 * @returns {boolean}
 */
export function readableCastHero(item) {
  if (!item || typeof item !== 'object') return false;
  const pictures = item.assets && typeof item.assets === 'object' ? item.assets : {};
  const poses = Array.isArray(item.poses) ? item.poses : [];
  return poses.some((pose) => {
    const hash = pose && pose.hash;
    if (typeof hash !== 'string' || !hash) return false;
    const entry = pictures[hash];
    if (!entry || typeof entry !== 'object') return false;
    return Number(entry.width) > 0 && Number(entry.height) > 0;
  });
}

/**
 * Is this picture object painted over a whole panel? That is what a background
 * is in a comic: exactly the panel's box, the pixels cropped to its shape.
 * @param {object} object
 * @param {{ x: number, y: number, w: number, h: number }[]} frames
 * @returns {boolean}
 */
export function coversFrame(object, frames) {
  const x = Number(object && object.x);
  const y = Number(object && object.y);
  const w = Number(object && object.w);
  const h = Number(object && object.h);
  if (![x, y, w, h].every(Number.isFinite)) return false;
  return frames.some((frame) => Math.abs(frame.x - x) <= 1 && Math.abs(frame.y - y) <= 1
    && Math.abs(frame.w - w) <= 1 && Math.abs(frame.h - h) <= 1);
}

/** The name a picture was given, or '' when it has none. */
function nameOf(entry) {
  return entry && typeof entry === 'object' ? cleanLabel(entry.label) : '';
}

/**
 * The places the kit offers: every background on the background shelf, and
 * every background already in this comic (a picture painted over a whole
 * panel), once each by its hash. The shelf's own pictures are used as they are
 * — no copy is made here; the kit cuts them to each panel's shape when the
 * pages are made.
 * @param {object} comic
 * @returns {{ hash: string, width: number, height: number, label: string }[]}
 */
export function kitPlaces(comic) {
  if (!comic || typeof comic !== 'object') return [];
  /** @type {{ hash: string, width: number, height: number, label: string }[]} */
  const places = [];
  const seen = new Set();
  for (const entry of shelfItems(comic, 'background')) {
    const picture = pictureOf(comic, entry && entry.hash);
    if (!picture || seen.has(picture.hash)) continue;
    seen.add(picture.hash);
    places.push({ ...picture, label: nameOf(entry) });
  }
  /** The backgrounds already drawn in this comic, in page order, once each. */
  const drawn = [];
  const pages = Array.isArray(comic.pages) ? comic.pages : [];
  for (const page of pages) {
    const frames = effectivePanels(comic, page);
    const objects = page && Array.isArray(page.objects) ? page.objects : [];
    for (const object of objects) {
      if (!object || object.type !== 'image') continue;
      if (!coversFrame(object, frames)) continue;
      const picture = pictureOf(comic, object.assetHash);
      if (!picture || seen.has(picture.hash)) continue;
      if (drawn.some((one) => one.hash === picture.hash)) continue;
      const entry = comic.assets && comic.assets[picture.hash];
      drawn.push({ ...picture, label: nameOf(entry) });
    }
  }
  // A picture with no name of its own is named by where it came from, and
  // numbered only when there is more than one of them to tell apart.
  let unnamed = 0;
  for (const one of drawn) {
    if (!one.label) unnamed += 1;
  }
  let number = 0;
  for (const one of drawn) {
    if (!one.label) {
      number += 1;
      one.label = unnamed > 1 ? `In this comic ${number}` : 'In this comic';
    }
    places.push(one);
  }
  return places;
}

/**
 * How much taller the hero of a 3-panel page's third panel stands than the
 * first one: the child sees the same hero, near the camera, on the last beat.
 */
export const HERO_BIGGER = 1.15;

/**
 * A hero grown to `wantHeight`, shape kept, still on the panel's floor and
 * inside it: the frame's height (minus the floor gap) and its widest share cap
 * the growth, so a hero can never stand outside their panel.
 * @param {{ x: number, y: number, w: number, h: number }} box  the hero as placed
 * @param {{ x: number, y: number, w: number, h: number }} frame
 * @param {number} wantHeight
 * @returns {{ x: number, y: number, w: number, h: number }}
 */
function growBox(box, frame, wantHeight) {
  const aspect = box.h > 0 ? box.w / box.h : 0;
  const floor = frame.h * (1 - FLOOR_GAP);
  const widest = frame.w * SIDE_SHARE;
  let h = Math.min(Number(wantHeight) || 0, floor);
  let w = h * aspect;
  if (w > widest) {
    w = widest;
    h = aspect > 0 ? w / aspect : h;
  }
  return {
    x: Math.round(frame.x + (frame.w - w) / 2),
    y: Math.round(frame.y + frame.h - h - frame.h * FLOOR_GAP),
    w: Math.round(w),
    h: Math.round(h),
  };
}

/**
 * The hero standing in one panel, the same way a picture character lands
 * there: their first pose, at the character's share of the panel height.
 * `flipX` is the spec's own flag, so the caller can hand it straight to the
 * saved object; `height` grows the hero for the last panel of a 3-panel page.
 * @param {{ characterId: string, poseName: string, picture: { width: number, height: number } }} hero
 * @param {{ id: string | null, x: number, y: number, w: number, h: number }} frame
 * @param {{ flipX?: boolean, height?: number }} [look]
 * @returns {object}
 */
function heroSpec(hero, frame, look = {}) {
  const placed = placeInFrame('character', hero.picture.width, hero.picture.height, frame);
  const look2 = look && typeof look === 'object' ? look : {};
  const want = Number(look2.height);
  const box = Number.isFinite(want) && want > placed.h ? growBox(placed, frame, want) : placed;
  return {
    type: 'character',
    characterId: hero.characterId,
    expression: hero.poseName,
    x: box.x,
    y: box.y,
    w: box.w,
    h: box.h,
    panelId: placed.panelId,
    flipX: look2.flipX === true,
  };
}

/**
 * The pictures for the 4 pages: for each page, one background for every panel
 * and one hero standing in every panel, in reading order.
 *
 * The hero is the same character in every panel, so a made page reads as a
 * story: the second panel of a page with two or more panels has the hero
 * mirrored (turned to face the other way), and the third panel of a 3-panel
 * page has them HERO_BIGGER times the first one's height, as if nearer.
 *
 * One plain array per page, in the order to add them: the backgrounds first
 * (each at backIndex, so the panel's own fill stays behind it and the heroes
 * stay in front), then the heroes. No captions and no bubbles — the words are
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
  const hero = kitHeroOf(comic, opts.heroId);
  return list.map((page) => {
    const frames = effectivePanels(comic, page);
    /** @type {object[]} */
    const objects = [];
    if (setting) {
      for (const frame of frames) objects.push(backgroundSpec(page, setting, frame));
    }
    const order = readingOrder(frames).map((i) => frames[i]);
    if (hero && order.length) {
      // The third panel of a 3-panel page gets a hero 1.15x the first one, and
      // the growth is measured on what the first hero really got, so the two
      // panels' own shapes can never make it smaller than the rule asks.
      const first = placeInFrame('character', hero.picture.width, hero.picture.height, order[0]);
      const taller = order.length >= 3 ? first.h * HERO_BIGGER : 0;
      order.forEach((frame, at) => {
        objects.push(heroSpec(hero, frame, {
          flipX: at === 1,
          height: at === 2 ? taller : 0,
        }));
      });
    }
    return objects;
  });
}

/**
 * Take the crop bytes one press stored out of the store again, for a run that
 * stopped before the comic kept them: no page shows them, so the bytes would
 * only take room (review C2-3).
 *
 * Pictures are stored once per hash and shared by every comic, by 🧺 My cast
 * and by saved comics, and a kit crop is deterministic — the same place at the
 * same panel size gives the same hash — so a raw delete could break a comic
 * that is not even open. Two things keep that from happening:
 * - `ledger` holds only the hashes THIS press itself stored, and only those
 *   that were not in the store before its own put (the caller checks `has`
 *   before every put and records nothing else; a hash that was already there
 *   belongs to someone else, or to an earlier press that committed);
 * - the bytes go through the shared-picture guards save/comicFile.js uses:
 *   every other saved comic (and the bin) is read, then My cast, then the
 *   comics the caller already holds.
 *
 * @param {{ has?: Function, delete?: Function } | null} assets
 * @param {Iterable<string>} ledger the hashes this press stored itself
 * @param {{ comic?: object | null, store?: object | null, openComic?: object | null }} [where]
 *   `comic` is the comic the crops were made for, `store` its saved comics
 *   (read for the hashes they show), `openComic` the comic open right now
 * @returns {Promise<string[]>} the hashes whose bytes were taken away
 */
export async function freeKitCrops(assets, ledger, where = {}) {
  const { comic = null, store = null, openComic = null } = where && typeof where === 'object' ? where : {};
  const hashes = [...new Set(ledger || [])].filter((hash) => typeof hash === 'string' && hash);
  if (!assets || typeof assets.delete !== 'function' || !hashes.length) return [];
  // The saved comics are what answers "does another comic show this picture?".
  // A store that could not be opened might hold any of these pictures, so the
  // answer is no and the bytes stay: an extra picture costs a little room, a
  // lost one cannot be got back (the rule castGuard itself keeps).
  if (!store) {
    console.warn('The saved comics could not be asked, so a background cut for the kit is kept.');
    return [];
  }
  try {
    return await discardHashes(assets, hashes, {
      // Every other comic is read first and My cast last, so the cast answer
      // is the freshest one there is when the bytes go.
      used: () => picturesStillUsed(store, comic ? comic.id : null),
      // The comic the crops were cut for, and the one open now, may show a
      // picture the saved comics do not know about yet.
      holds: (hash) => Boolean((comic && assetInUse(comic, hash))
        || (openComic && assetInUse(openComic, hash))),
    });
  } catch (error) {
    // A picture that cannot be removed is a few bytes, never a broken comic.
    console.warn('A background cut for the kit could not be removed:', error);
    return [];
  }
}
