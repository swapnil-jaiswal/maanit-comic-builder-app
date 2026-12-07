/**
 * The flip data a publication carries (flipbook plan piece P9).
 *
 * One place turns the flipbooks on a comic's pages into the three things a
 * published comic needs: the books the reader plays, the sprite pictures those
 * books use, and the compact JSON the reader's script is given. The same
 * cleaner is used by the publisher, which WRITES the data, and by
 * scripts/build-gallery.mjs, which reads it back and rebuilds the reader page,
 * the way cleanSpots() is shared by both sound-spot sides: an uploaded file can
 * never carry into the reader anything more than the reader draws.
 *
 * A book is stored as the playbook from toPlaybook() (format v5, section 1b),
 * plus the box it sits in on its page (page units, top-left corner). A sprite
 * is named by actorSprite(), with its book's own id in front (bookSpriteName),
 * and lives in the zip as `flip/sNNN.png`.
 *
 * Pure: no DOM, no Fabric.js, no editor, no audio.
 */
import {
  actorSprite,
  EASE_STEPS,
  FLIP_LIMITS,
  FPS_STEPS,
  KEY_LIMITS,
  MAX_HOLD,
  toPlaybook,
} from '../../format/flipbook.js';
import { spriteFileName } from './names.js';

/** A sprite is a small picture: at most this many bytes, as a real PNG. */
export const MAX_SPRITE_BYTES = 256 * 1024;

/** Three digits number the sprite files, so one publication holds at most 999. */
export const MAX_SPRITES = 999;

/** An actor's own size, in stage units; nothing sensible is bigger. */
const MAX_ACTOR_SIDE = 4000;

/** A box on a page, in page units; a page is not bigger than this. */
const MAX_BOX_SIDE = 20000;

/** A pen colour, as the drawing package writes it. */
const COLOR_RE = /^#[0-9a-fA-F]{6}$/;

/** Half of the stage again on every side: ink is on the stage, never far off it. */
const MAX_POINT = 4000;

/** A sprite key is what actorSprite() makes: `actorId:pose`, `:art` or `:word`,
 *  and inside a publication the book's own id comes first: `obj_id~actorId:pose`. */
const SPRITE_KEY_RE = /^[a-z0-9_~-]{1,80}:([A-Za-z0-9_-]{1,40})$/;

/** A published sprite file, exactly as names.spriteFileName() writes it. */
const SPRITE_FILE_RE = /^flip\/s(\d{3})\.png$/;

/** The first eight bytes of every PNG file (PNG signature, RFC 2083). */
const PNG_SIGNATURE = Object.freeze([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/** @param {unknown} value */
function isObject(value) {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

/** A finite number, or null. @param {unknown} value */
function num(value) {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

/**
 * Does this file start like a PNG picture? Used by the publisher, which will
 * not put a broken picture in the zip, and by the gallery builder, which will
 * not copy one onto the site.
 * @param {Uint8Array | null | undefined} bytes the first bytes of the file
 * @returns {boolean}
 */
export function isPngStart(bytes) {
  if (!bytes || bytes.length < PNG_SIGNATURE.length) return false;
  return PNG_SIGNATURE.every((byte, i) => bytes[i] === byte);
}

/**
 * The name one book's picture has in a publication: the flipbook object's own
 * id, then the name actorSprite() gives the pose (`obj_1f~actor_2a:happy`).
 *
 * An actor id is unique only inside its own flipbook, but a publication has ONE
 * picture table for every book on every page, so the book's id has to be part of
 * the name: without it two books holding an actor called "same" would share one
 * picture, and the one written last would show in both.
 * @param {string} objectId the flipbook object's own id ('' for a hand-made book)
 * @param {string} sprite the name actorSprite() makes
 * @returns {string}
 */
export function bookSpriteName(objectId, sprite) {
  return typeof objectId === 'string' && objectId ? `${objectId}~${sprite}` : sprite;
}

/**
 * One entry per flipbook on the comic's pages, in page order then drawing
 * order: where the book sits on its page, and the book itself as a playbook.
 *
 * A flipbook with no frames cannot play, and one with no usable box cannot be
 * found on the picture, so neither becomes an entry: the page keeps showing the
 * still picture of frame 1, which is what it shows today.
 * @param {{ pages?: object[] }} comic
 * @returns {Array<{pageIndex: number, objectId: string, x: number, y: number,
 *   w: number, h: number, angle: number, flipX: boolean, flipY: boolean,
 *   book: object}>}
 */
export function flipEntries(comic) {
  const pages = comic && Array.isArray(comic.pages) ? comic.pages : [];
  const out = [];
  pages.forEach((page, pageIndex) => {
    const objects = page && Array.isArray(page.objects) ? page.objects : [];
    for (const object of objects) {
      if (!isObject(object) || object.type !== 'flipbook') continue;
      const x = num(object.x);
      const y = num(object.y);
      const w = num(object.w);
      const h = num(object.h);
      if (x === null || y === null || w === null || h === null || w <= 0 || h <= 0) continue;
      const book = toPlaybook(object);
      if (!book.frames.length) continue;
      const objectId = typeof object.id === 'string' ? object.id : '';
      // Every picture this book draws belongs to this book alone.
      for (const actor of book.actors) {
        const keys = isObject(actor) && Array.isArray(actor.keys) ? actor.keys : [];
        for (const pose of keys) {
          if (isObject(pose) && typeof pose.sprite === 'string') {
            pose.sprite = bookSpriteName(objectId, pose.sprite);
          }
        }
      }
      out.push({
        pageIndex,
        objectId,
        x,
        y,
        w,
        h,
        // The page draws the book turned and mirrored about its own corner, so
        // the canvas that plays it has to be drawn the same way.
        angle: num(object.rotation) ?? 0,
        flipX: object.flipX === true,
        flipY: object.flipY === true,
        book,
      });
    }
  });
  return out;
}

/**
 * The reader's shape for those entries: `page` (0-based) instead of the page
 * index, and nothing else of the editor's bookkeeping. This is what
 * publication.json's `flipbooks` holds and what the reader's script is given.
 *
 * A book that is drawn straight and un-mirrored carries no turn at all, so a
 * comic of plain books writes exactly the file it wrote before.
 * @param {Array<object>} entries from flipEntries(), or books already in this shape
 * @returns {Array<{page: number, x: number, y: number, w: number, h: number, book: object}>}
 */
export function flipBooks(entries) {
  const list = Array.isArray(entries) ? entries : [];
  const out = [];
  for (const entry of list) {
    if (!isObject(entry) || !isObject(entry.book)) continue;
    const page = Number.isInteger(entry.page) ? entry.page : entry.pageIndex;
    if (!Number.isInteger(page)) continue;
    const angle = num(entry.angle) ?? 0;
    out.push({
      page,
      x: num(entry.x) ?? 0,
      y: num(entry.y) ?? 0,
      w: num(entry.w) ?? 0,
      h: num(entry.h) ?? 0,
      ...(angle ? { angle } : {}),
      ...(entry.flipX === true ? { flipX: true } : {}),
      ...(entry.flipY === true ? { flipY: true } : {}),
      book: entry.book,
    });
  }
  return out;
}

/**
 * Every distinct sprite key the books need, in a stable order: page order,
 * actor order, key order. The order matters — it decides which key becomes
 * `flip/s001.png` — so publishing the same comic twice writes the same zip.
 * @param {Array<object>} entries entries or books (only their `book` is read)
 * @returns {string[]}
 */
export function flipSpriteKeys(entries) {
  const list = Array.isArray(entries) ? entries : [];
  const keys = [];
  const seen = new Set();
  for (const entry of list) {
    const book = isObject(entry) ? entry.book : null;
    const actors = isObject(book) && Array.isArray(book.actors) ? book.actors : [];
    for (const actor of actors) {
      const poses = isObject(actor) && Array.isArray(actor.keys) ? actor.keys : [];
      for (const pose of poses) {
        const sprite = isObject(pose) ? pose.sprite : null;
        if (typeof sprite !== 'string' || !sprite || seen.has(sprite)) continue;
        seen.add(sprite);
        keys.push(sprite);
      }
    }
  }
  return keys;
}

/**
 * A sprite key to its file name: `{ 'actor_1f2e:art': 'flip/s001.png', … }`,
 * numbered in flipSpriteKeys() order.
 * @param {Array<object>} entries entries or books
 * @returns {Record<string, string> | null} null when there are more keys than
 *   three digits can name, so the caller can leave the flipbooks out
 */
export function flipSpriteFiles(entries) {
  const keys = flipSpriteKeys(entries);
  if (keys.length > MAX_SPRITES) return null;
  /** @type {Record<string, string>} */
  const files = {};
  keys.forEach((key, index) => {
    files[key] = spriteFileName(index + 1);
  });
  return files;
}

/**
 * The compact JSON the reader's own script is given (no spaces: it is pasted
 * into a page and hashed):
 *
 *     { books: [ { page, x, y, w, h, book } ], sprites: { key: 'flip/s001.png' } }
 *
 * Only the sprites the books really use are listed, so a leftover name in the
 * map never makes the reader fetch a picture nothing draws.
 * @param {Array<object>} entries entries or books
 * @param {Record<string, string>} spriteFiles from flipSpriteFiles()
 * @returns {string}
 */
export function flipScriptData(entries, spriteFiles) {
  const books = flipBooks(entries);
  const files = isObject(spriteFiles) ? spriteFiles : {};
  /** @type {Record<string, string>} */
  const sprites = {};
  for (const key of flipSpriteKeys(books)) {
    const file = files[key];
    if (typeof file === 'string' && file) sprites[key] = file;
  }
  return JSON.stringify({ books, sprites });
}

/** One stroke as the reader may draw it, or null. */
function cleanStroke(stroke) {
  if (!isObject(stroke)) return null;
  if (typeof stroke.color !== 'string' || !COLOR_RE.test(stroke.color)) return null;
  const width = num(stroke.width);
  if (width === null || width <= 0 || width > FLIP_LIMITS.maxStrokeWidth) return null;
  const raw = stroke.points;
  if (!Array.isArray(raw)) return null;
  if (raw.length % 2 !== 0) return null;
  if (raw.length / 2 > FLIP_LIMITS.maxPointsPerFrame) return null;
  const points = [];
  for (const value of raw) {
    const point = num(value);
    if (point === null || Math.abs(point) > MAX_POINT) return null;
    points.push(point);
  }
  return { color: stroke.color, width, points };
}

/** One frame as the reader may draw it, or null. */
function cleanFrame(frame) {
  if (!isObject(frame)) return null;
  const hold = frame.hold === undefined ? 1 : frame.hold;
  if (!Number.isInteger(hold) || hold < 1 || hold > MAX_HOLD) return null;
  if (!Array.isArray(frame.strokes) || frame.strokes.length > FLIP_LIMITS.maxStrokesPerFrame) return null;
  const strokes = [];
  for (const stroke of frame.strokes) {
    const clean = cleanStroke(stroke);
    if (!clean) return null;
    strokes.push(clean);
  }
  return { hold, strokes };
}

/** One actor key (a pose) as the reader may draw it, or null. */
function cleanPose(pose, frameCount) {
  if (!isObject(pose)) return null;
  const { f } = pose;
  if (!Number.isInteger(f) || f < 0 || f >= frameCount) return null;
  const x = num(pose.x);
  const y = num(pose.y);
  const scale = pose.scale === undefined ? 1 : num(pose.scale);
  const rot = pose.rot === undefined ? 0 : num(pose.rot);
  if (x === null || y === null) return null;
  if (x < KEY_LIMITS.minX || x > KEY_LIMITS.maxX) return null;
  if (y < KEY_LIMITS.minY || y > KEY_LIMITS.maxY) return null;
  if (scale === null || scale < KEY_LIMITS.minScale || scale > KEY_LIMITS.maxScale) return null;
  if (rot === null || rot < KEY_LIMITS.minRot || rot > KEY_LIMITS.maxRot) return null;
  if (typeof pose.sprite !== 'string' || !SPRITE_KEY_RE.test(pose.sprite)) return null;
  const out = { f, x, y, scale, rot, flipX: pose.flipX === true, sprite: pose.sprite };
  // A hide key hides until the actor's next key; it is never written false.
  if (pose.hide === true) out.hide = true;
  return out;
}

/** One actor as the reader may draw it, or null. */
function cleanActor(actor, frameCount) {
  if (!isObject(actor)) return null;
  const w = num(actor.w);
  const h = num(actor.h);
  if (w === null || h === null || w <= 0 || h <= 0 || w > MAX_ACTOR_SIDE || h > MAX_ACTOR_SIDE) return null;
  if (!Array.isArray(actor.keys)) return null;
  if (actor.keys.length < 1 || actor.keys.length > FLIP_LIMITS.maxFrames) return null;
  const keys = [];
  for (const pose of actor.keys) {
    const clean = cleanPose(pose, frameCount);
    if (!clean) return null;
    keys.push(clean);
  }
  return {
    w,
    h,
    ease: EASE_STEPS.includes(actor.ease) ? actor.ease : 'even',
    // "Bouncy landing" is part of the film: the app lands it in Play and in the
    // GIF, so the published reader must land it too. Only ever true, so an actor
    // that does not ask for it costs nothing.
    ...(actor.squash === true ? { squash: true } : {}),
    sound: typeof actor.sound === 'string' && actor.sound ? actor.sound : null,
    keys,
  };
}

/** One book as the reader may play it, or null. */
function cleanBook(book) {
  if (!isObject(book)) return null;
  if (!FPS_STEPS.includes(book.fps)) return null;
  if (typeof book.loop !== 'boolean') return null;
  const frames = book.frames;
  if (!Array.isArray(frames) || frames.length < 1 || frames.length > FLIP_LIMITS.maxFrames) return null;
  const cleanFrames = [];
  let points = 0;
  for (const frame of frames) {
    const clean = cleanFrame(frame);
    if (!clean) return null;
    for (const stroke of clean.strokes) points += stroke.points.length / 2;
    if (points > FLIP_LIMITS.maxPointsPerFlipbook) return null;
    cleanFrames.push(clean);
  }
  let actors = [];
  if (book.actors !== undefined) {
    if (!Array.isArray(book.actors) || book.actors.length > FLIP_LIMITS.maxActors) return null;
    actors = [];
    for (const actor of book.actors) {
      const clean = cleanActor(actor, cleanFrames.length);
      if (!clean) return null;
      actors.push(clean);
    }
  }
  return { fps: book.fps, loop: book.loop, pingpong: book.pingpong === true, frames: cleanFrames, actors };
}

/**
 * The flipbooks a publication may hand to a reader, cleaned: every book is kept
 * whole or dropped whole, never repaired, because half a book draws the wrong
 * film. A book that is dropped leaves its page showing the still picture of
 * frame 1, which is exactly what a comic without a flipbook shows.
 * @param {unknown} list the `flipbooks` from publication.json (or fresh books)
 * @param {number} pageCount how many pages the publication has
 * @returns {Array<{page: number, x: number, y: number, w: number, h: number, book: object}>}
 */
export function cleanFlipBooks(list, pageCount) {
  const count = Number.isInteger(pageCount) && pageCount > 0 ? pageCount : 0;
  if (!Array.isArray(list)) return [];
  const out = [];
  for (const entry of list) {
    if (!isObject(entry)) continue;
    if (!Number.isInteger(entry.page) || entry.page < 0 || entry.page >= count) continue;
    const x = num(entry.x);
    const y = num(entry.y);
    const w = num(entry.w);
    const h = num(entry.h);
    if (x === null || y === null || w === null || h === null) continue;
    if (w <= 0 || h <= 0 || w > MAX_BOX_SIDE || h > MAX_BOX_SIDE) continue;
    if (Math.abs(x) > MAX_BOX_SIDE || Math.abs(y) > MAX_BOX_SIDE) continue;
    const book = cleanBook(entry.book);
    if (!book) continue;
    // A turn that is not a number is a book drawn straight, never a hole; a
    // book drawn straight carries no turn at all (the file stays as it was).
    const angle = num(entry.angle) ?? 0;
    out.push({
      page: entry.page,
      x,
      y,
      w,
      h,
      ...(angle ? { angle } : {}),
      ...(entry.flipX === true ? { flipX: true } : {}),
      ...(entry.flipY === true ? { flipY: true } : {}),
      book,
    });
  }
  return out;
}

/**
 * The object to draw for each picture a comic's flipbooks need, as sprite name
 * (see bookSpriteName) → that object at the pose to draw.
 *
 * The publisher draws exactly these, and the names are the very names the books
 * carry, so what it writes and what the reader asks for cannot disagree. The
 * expression a key sets holds until the next key that sets one, exactly as
 * toPlaybook() reads it.
 * @param {{ pages?: object[] }} comic
 * @returns {Map<string, object>}
 */
export function flipPictures(comic) {
  /** @type {Map<string, object>} */
  const pictures = new Map();
  const pages = comic && Array.isArray(comic.pages) ? comic.pages : [];
  for (const page of pages) {
    const objects = page && Array.isArray(page.objects) ? page.objects : [];
    for (const object of objects) {
      if (!isObject(object) || object.type !== 'flipbook') continue;
      const objectId = typeof object.id === 'string' ? object.id : '';
      const actors = Array.isArray(object.actors) ? object.actors : [];
      for (const actor of actors) {
        if (!isObject(actor) || !isObject(actor.obj)) continue;
        let expression = typeof actor.obj.expression === 'string' && actor.obj.expression
          ? actor.obj.expression
          : 'happy';
        const keys = Array.isArray(actor.keys) ? actor.keys : [];
        for (const key of keys) {
          if (isObject(key) && typeof key.expression === 'string' && key.expression) expression = key.expression;
          const sprite = bookSpriteName(objectId, actorSprite(actor, expression));
          if (pictures.has(sprite)) continue;
          pictures.set(sprite, { ...actor.obj, expression });
        }
      }
    }
  }
  return pictures;
}

/**
 * Is this a sprite file name the reader may be given? `flip/s001.png` to
 * `flip/s999.png` and nothing else, so a hand-edited publication.json can never
 * point the gallery at a file outside the comic's own folder.
 * @param {unknown} name
 * @returns {boolean}
 */
export function isSpriteFile(name) {
  if (typeof name !== 'string') return false;
  const match = SPRITE_FILE_RE.exec(name);
  if (!match) return false;
  const number = Number(match[1]);
  return number >= 1 && number <= MAX_SPRITES;
}

/**
 * The sprite map a publication may use, cleaned: a bad key or a bad file name
 * is dropped, never repaired.
 * @param {unknown} map the `flipSprites` from publication.json
 * @returns {Record<string, string>}
 */
export function cleanFlipSprites(map) {
  /** @type {Record<string, string>} */
  const out = {};
  if (!isObject(map)) return out;
  for (const [key, file] of Object.entries(map)) {
    if (!SPRITE_KEY_RE.test(key)) continue;
    if (!isSpriteFile(file)) continue;
    out[key] = file;
  }
  return out;
}

/**
 * The sprite keys some book needs but the map does not name. A book with a
 * missing picture would draw a hole, so the gallery leaves such a book out.
 * @param {Array<object>} entries entries or books
 * @param {Record<string, string>} spriteFiles
 * @returns {string[]}
 */
export function missingSprites(entries, spriteFiles) {
  const files = isObject(spriteFiles) ? spriteFiles : {};
  return flipSpriteKeys(entries).filter((key) => typeof files[key] !== 'string');
}
