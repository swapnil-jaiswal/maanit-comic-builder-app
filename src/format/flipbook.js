/**
 * Flipbook format constants and pure helpers (comic format v2, actors v5).
 *
 * This module must NOT import src/format/comic.js: comic.js imports it.
 * Everything here is plain data or a pure function, so it works in the editor,
 * in the tests and in a worker.
 */

/** Every frame is drawn on this 4:3 stage; points are whole numbers inside it. */
export const STAGE = Object.freeze({ width: 1000, height: 750 });

/** The speeds the studio offers, in frames a second. */
export const FPS_STEPS = Object.freeze([2, 3, 4, 6, 8, 10, 12]);
/**
 * The speed a NEW flipbook starts at (lead decision 4). A saved flipbook keeps
 * the speed in the file, so an old cartoon plays at the speed it was drawn at.
 */
export const DEFAULT_FPS = 12;
/** How many times a frame may be held (the first release writes 1). */
export const MAX_HOLD = 3;

/** How an actor moves from one key to the next: straight, or slow at both ends. */
export const EASE_STEPS = Object.freeze(['even', 'gentle']);
/** What an actor can be: a character, a sticker or a sound word. */
export const ACTOR_TYPES = Object.freeze(['character', 'sticker', 'sfx']);
/** The longest actor id, in characters. */
const MAX_ACTOR_ID = 40;
/** An actor id is a file name on the way into a publication, so it is safe letters. */
const ACTOR_ID_RE = /^[a-z0-9_-]+$/;
/** The longest pose name an actor key may switch to, in characters. */
const MAX_KEY_EXPRESSION = 40;
/**
 * Where an actor key may put an actor: off the stage is allowed, so it can walk
 * in or out, but never far enough to be lost.
 */
export const KEY_LIMITS = Object.freeze({
  minX: -500, maxX: 1500, minY: -500, maxY: 1500, minScale: 0.25, maxScale: 4, minRot: -360, maxRot: 360,
});

/** The drawing package's eight colours, black first. */
export const PENS = Object.freeze([
  '#000000', '#e53935', '#1e88e5', '#43a047', '#fdd835', '#8e24aa', '#fb8c00', '#6d4c41',
]);

/** The longest frame id, in characters. */
const MAX_FRAME_ID = 40;

/**
 * Ceilings from FLIPBOOK-PLAN.md section 6.3 and 7. Confirm or lower them after
 * the Ubuntu laptop test (L0); change them ONLY here.
 */
export const FLIP_LIMITS = Object.freeze({
  maxFrames: 48,
  maxActors: 6,
  maxStrokesPerFrame: 150,
  maxPointsPerFrame: 4000,
  maxPointsPerFlipbook: 40000,
  maxPointsPerComic: 200000,
  maxStrokesPerComic: 20000,
  maxFlipbooksPerPage: 2,
  maxComicBytes: 8000000,
  maxStrokeWidth: 100,
});

/**
 * Ceilings from FLIPBOOK-PLAN.md section 6.3 and 7. Confirm or lower them after
 * the Ubuntu laptop test (L0); change them ONLY here.
 */
export const FLIP_SIZES = Object.freeze({
  stageCanvasMaxWidth: 800,
  stageCanvasMaxHeight: 600,
  thumbWidth: 96,
  thumbHeight: 72,
  gifWidth: 480,
  gifHeight: 360,
  viewerMaxWidth: 800,
  viewerMaxHeight: 600,
  /** Cinema Play may draw bigger than the stage; the drawing stays 800 x 600. */
  playMaxWidth: 1000,
  playMaxHeight: 750,
  posterMaxSide: 1240,
});

const COLOR_RE = /^#[0-9a-fA-F]{6}$/;

/**
 * A brand new flipbook body: one blank frame, twelve frames a second, looping.
 * The editor builds objects with createObject('flipbook'), which deep-copies this.
 * Pingpong and actors are left out: a field at its default is never written, so
 * a new flipbook is the smallest one that plays the same way.
 * @returns {{ fps: number, loop: boolean, frames: object[] }}
 */
export function flipbookDefaults() {
  return { fps: DEFAULT_FPS, loop: true, frames: [{ id: 'f1', hold: 1, strokes: [] }] };
}

/**
 * The smallest unused "f<n>" (n >= 1).
 * @param {Array<{ id?: string }>} frames
 * @returns {string}
 */
export function nextFrameId(frames) {
  const used = new Set();
  for (const frame of frames || []) {
    if (frame && typeof frame.id === 'string') used.add(frame.id);
  }
  let n = 1;
  while (used.has(`f${n}`)) n += 1;
  return `f${n}`;
}

/** Half the length of a flat points array, rounded down (a point is one x, y pair). */
function pairsOf(points) {
  return Array.isArray(points) ? Math.floor(points.length / 2) : 0;
}

/**
 * How much ink one frame holds.
 * @param {object} frame
 * @returns {{ strokes: number, points: number }}
 */
export function frameInk(frame) {
  let strokes = 0;
  let points = 0;
  const list = frame && Array.isArray(frame.strokes) ? frame.strokes : [];
  for (const stroke of list) {
    strokes += 1;
    points += pairsOf(stroke && stroke.points);
  }
  return { strokes, points };
}

/**
 * How much ink all the frames of one flipbook hold.
 * @param {object} object a flipbook object
 * @returns {{ strokes: number, points: number }}
 */
export function flipbookInk(object) {
  let strokes = 0;
  let points = 0;
  const frames = object && Array.isArray(object.frames) ? object.frames : [];
  for (const frame of frames) {
    const ink = frameInk(frame);
    strokes += ink.strokes;
    points += ink.points;
  }
  return { strokes, points };
}

/**
 * How much ink every flipbook in the comic holds; other objects count 0.
 * @param {object} comic
 * @returns {{ strokes: number, points: number }}
 */
export function comicInk(comic) {
  let strokes = 0;
  let points = 0;
  const pages = comic && Array.isArray(comic.pages) ? comic.pages : [];
  for (const page of pages) {
    const objects = page && Array.isArray(page.objects) ? page.objects : [];
    for (const object of objects) {
      if (!object || object.type !== 'flipbook') continue;
      const ink = flipbookInk(object);
      strokes += ink.strokes;
      points += ink.points;
    }
  }
  return { strokes, points };
}

/**
 * The first plain-words reason a flipbook cannot grow, or null.
 * @param {object} object a flipbook object
 * @returns {string|null}
 */
export function flipbookProblem(object) {
  const frames = object && Array.isArray(object.frames) ? object.frames : [];
  if (frames.length > FLIP_LIMITS.maxFrames) {
    return `That is the last frame you can add (${FLIP_LIMITS.maxFrames}).`;
  }
  for (const frame of frames) {
    const ink = frameInk(frame);
    if (ink.points > FLIP_LIMITS.maxPointsPerFrame || ink.strokes > FLIP_LIMITS.maxStrokesPerFrame) {
      return 'This frame is full. Start the next frame.';
    }
  }
  if (flipbookInk(object).points > FLIP_LIMITS.maxPointsPerFlipbook) {
    return 'This flipbook is out of ink. Rub something out or delete a frame.';
  }
  return null;
}

/**
 * The first plain-words reason a page cannot hold another flipbook, or null.
 * @param {object[]} objects the page's objects
 * @returns {string|null}
 */
export function pageFlipbookProblem(objects) {
  let count = 0;
  for (const object of objects || []) {
    if (object && object.type === 'flipbook') count += 1;
  }
  if (count > FLIP_LIMITS.maxFlipbooksPerPage) {
    return `A page can hold up to ${FLIP_LIMITS.maxFlipbooksPerPage} flipbooks.`;
  }
  return null;
}

/**
 * The plain-words reason one comic-wide ink budget change must be refused, or
 * null. The comic after the change is counted as today's ink, minus the
 * flipbooks in `removedObjects`, plus those in `addedObjects`; non-flipbook
 * objects count nothing. Only growth is refused.
 * @param {object} comic
 * @param {object[]} [removedObjects]
 * @param {object[]} [addedObjects]
 * @returns {string|null}
 */
export function inkProblem(comic, removedObjects, addedObjects) {
  const today = comicInk(comic);
  let points = today.points;
  let strokes = today.strokes;
  for (const object of removedObjects || []) {
    if (!object || object.type !== 'flipbook') continue;
    const ink = flipbookInk(object);
    points -= ink.points;
    strokes -= ink.strokes;
  }
  for (const object of addedObjects || []) {
    if (!object || object.type !== 'flipbook') continue;
    const ink = flipbookInk(object);
    points += ink.points;
    strokes += ink.strokes;
  }
  const grew = points > today.points || strokes > today.strokes;
  const over = points > FLIP_LIMITS.maxPointsPerComic || strokes > FLIP_LIMITS.maxStrokesPerComic;
  if (grew && over) {
    return 'This comic has used all its flipbook ink. Rub something out or delete a frame.';
  }
  return null;
}

function isObj(v) {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}
function isWhole(v) {
  return Number.isInteger(v);
}
function isNum(v) {
  return typeof v === 'number' && Number.isFinite(v);
}
function numberOr(v, fallback) {
  return isNum(v) ? v : fallback;
}

/** The index of a frame id in a frame list, or -1. */
function frameAt(frames, frameId) {
  for (let i = 0; i < frames.length; i += 1) {
    if (frames[i] && frames[i].id === frameId) return i;
  }
  return -1;
}

/**
 * The name of the picture one actor shows: a character at one expression, a
 * sticker's art, or the word of a sound word. One name is used everywhere — the
 * sprite cache, the published `flip/sNN.png` file and the reader's lookup — so
 * it is made here and nowhere else.
 * @param {{ id?: string, obj?: object }} actor
 * @param {string} [expression] the pose shown, for a character
 * @returns {string} e.g. "actor_1f2e:happy", "actor_1f2e:art", "actor_1f2e:word"
 */
export function actorSprite(actor, expression) {
  const id = isObj(actor) && typeof actor.id === 'string' ? actor.id : '';
  const obj = isObj(actor) && isObj(actor.obj) ? actor.obj : {};
  if (obj.type === 'character') {
    const pose = typeof expression === 'string' && expression ? expression : 'happy';
    return `${id}:${pose}`;
  }
  if (obj.type === 'sticker') return `${id}:art`;
  return `${id}:word`;
}

/**
 * The ids of the characters a flipbook's actors use, in the order they first
 * appear and without repeats. The app keeps a character alive while an actor
 * uses it, so this must see every actor's object.
 * @param {object} object a flipbook object (anything else gives [])
 * @returns {string[]}
 */
export function actorCharacterIds(object) {
  const actors = isObj(object) && Array.isArray(object.actors) ? object.actors : [];
  const ids = [];
  for (const actor of actors) {
    if (!isObj(actor) || !isObj(actor.obj) || actor.obj.type !== 'character') continue;
    const id = actor.obj.characterId;
    if (typeof id !== 'string' || id.length === 0 || ids.includes(id)) continue;
    ids.push(id);
  }
  return ids;
}

/** One actor as the playbook holds it. */
function bookActor(actor, frames) {
  const obj = isObj(actor && actor.obj) ? actor.obj : {};
  const type = obj.type;
  let expression = type === 'character' && typeof obj.expression === 'string' ? obj.expression : '';
  const keys = [];
  const list = Array.isArray(actor && actor.keys) ? actor.keys : [];
  for (const key of list) {
    if (!isObj(key)) continue;
    const f = frameAt(frames, key.frame);
    if (f < 0) continue;
    // An expression switch holds until the next key that sets one.
    if (type === 'character' && typeof key.expression === 'string' && key.expression) {
      expression = key.expression;
    }
    const pose = {
      f,
      x: numberOr(key.x, 0),
      y: numberOr(key.y, 0),
      scale: numberOr(key.scale, 1),
      rot: numberOr(key.rot, 0),
      flipX: key.flipX === true,
      sprite: actorSprite(actor, expression),
    };
    // A hide key hides the actor until its next key; it is never written false.
    if (key.hide === true) pose.hide = true;
    keys.push(pose);
  }
  return {
    w: Math.max(1, numberOr(obj.w, 1)),
    h: Math.max(1, numberOr(obj.h, 1)),
    ease: EASE_STEPS.includes(actor.ease) ? actor.ease : 'even',
    // The optional give in the middle of a move; only ever true, so an actor
    // that does not ask for it costs nothing and a book keeps its bytes.
    ...(actor.squash === true ? { squash: true } : {}),
    sound: type === 'sfx' && typeof obj.sound === 'string' ? obj.sound : null,
    keys,
  };
}

/**
 * The playbook: the one shape every painter, the GIF and the published reader
 * draw from. It has no ids to look up and no frame ids either — a key names its
 * frame by index (`f`), so a painter never searches.
 *
 * Frames keep their `hold` and a copy of their strokes; actors become
 * `{ w, h, ease, squash?, sound, keys: [{ f, x, y, scale, rot, flipX, hide?, sprite }] }`.
 * `x` and `y` are the CENTRE of the actor's w x h box in stage units, `scale`
 * multiplies w and h, `rot` turns it about that centre, and `sprite` is the
 * name of the picture to draw (see actorSprite). `hide` and `squash` are true
 * or absent.
 *
 * `objectId` is the flipbook object's own id, written ONLY when the object has
 * one. It is the one thing a book cannot work out from what it holds: two books
 * on one comic can be identical apart from the art of an actor with the same id,
 * so a sprite lookup needs to know which object it is playing (sprites.js).
 *
 * @param {object} object a flipbook object
 * @returns {{ fps: number, loop: boolean, pingpong: boolean, frames: object[], actors: object[], objectId?: string }}
 */
export function toPlaybook(object) {
  const book = isObj(object) ? object : {};
  const frames = Array.isArray(book.frames) ? book.frames : [];
  const actors = Array.isArray(book.actors) ? book.actors : [];
  return {
    // The object this book is, when it is one of the comic's own.
    ...(typeof book.id === 'string' && book.id ? { objectId: book.id } : {}),
    fps: Number(book.fps) > 0 ? Number(book.fps) : DEFAULT_FPS,
    loop: book.loop !== false,
    pingpong: book.pingpong === true,
    frames: frames.map((frame) => {
      const strokes = frame && Array.isArray(frame.strokes) ? frame.strokes : [];
      return {
        hold: Math.max(1, Math.min(MAX_HOLD, Math.round(numberOr(frame && frame.hold, 1)))),
        strokes: strokes.filter(isObj).map((stroke) => ({
          color: typeof stroke.color === 'string' ? stroke.color : '#000000',
          width: numberOr(stroke.width, 1),
          points: Array.isArray(stroke.points) ? stroke.points.slice() : [],
        })),
      };
    }),
    actors: actors.filter(isObj).map((actor) => bookActor(actor, frames)),
  };
}

/**
 * Check one flipbook object's body. Used by validateComic, so the errors use
 * the caller's err(path, message) style and every path names its field.
 *
 * An actor's object is a real comic object, and its type fields are checked by
 * the same rules as a page object: comic.js passes its own `checkObj` for that
 * (this module must not import comic.js). Called without it, an actor's object
 * is checked for the parts that are an actor's own: its type, and its w and h.
 *
 * @param {object} object a flipbook object (the usual object fields are checked by the caller)
 * @param {string} path the object's path in the comic, e.g. "pages[0].objects[1]"
 * @param {(path: string, msg: string) => void} err
 * @param {((obj: object, path: string, err: Function) => void) | null} [checkObj]
 *   the shared object-body check (comic.checkObjectBody, bound to the comic)
 */
export function validateFlipbook(object, path, err, checkObj = null) {
  if (!isObj(object)) return err(path, 'not an object');
  const q = path;

  if (!FPS_STEPS.includes(object.fps)) err(`${q}.fps`, `must be one of ${FPS_STEPS.join(', ')}`);
  if (typeof object.loop !== 'boolean') err(`${q}.loop`, 'must be true or false');
  // Version 5, optional: absent means the cartoon plays forwards only, looping
  // as it always did. Only `true` adds the way back.
  if (object.pingpong !== undefined && typeof object.pingpong !== 'boolean') {
    err(`${q}.pingpong`, 'must be true or false');
  }

  if (!Array.isArray(object.frames)) return err(`${q}.frames`, 'must be an array of frames');
  if (object.frames.length < 1) err(`${q}.frames`, 'needs at least 1 frame');
  if (object.frames.length > FLIP_LIMITS.maxFrames) err(`${q}.frames`, `more than ${FLIP_LIMITS.maxFrames} frames`);

  const ids = new Set();
  /** Frame id to its place in the film, for an actor key's frame. */
  const order = new Map();
  object.frames.forEach((frame, i) => {
    const f = `${q}.frames[${i}]`;
    if (!isObj(frame)) return err(f, 'not an object');
    if (typeof frame.id !== 'string') err(`${f}.id`, 'must be text');
    else if (frame.id.length === 0) err(`${f}.id`, 'must not be empty');
    else {
      if (frame.id.length > MAX_FRAME_ID) err(`${f}.id`, `longer than ${MAX_FRAME_ID} characters`);
      if (ids.has(frame.id)) err(`${f}.id`, `duplicate id "${frame.id}"`);
      ids.add(frame.id);
      if (!order.has(frame.id)) order.set(frame.id, i);
    }
    if (!isWhole(frame.hold) || frame.hold < 1 || frame.hold > MAX_HOLD) {
      err(`${f}.hold`, `must be a whole number from 1 to ${MAX_HOLD}`);
    }
    if (!Array.isArray(frame.strokes)) return err(`${f}.strokes`, 'must be an array');
    if (frame.strokes.length > FLIP_LIMITS.maxStrokesPerFrame) {
      err(`${f}.strokes`, `more than ${FLIP_LIMITS.maxStrokesPerFrame} strokes`);
    }
    let points = 0;
    frame.strokes.forEach((stroke, k) => {
      const r = `${f}.strokes[${k}]`;
      if (!isObj(stroke)) return err(r, 'not an object');
      if (typeof stroke.color !== 'string' || !COLOR_RE.test(stroke.color)) err(`${r}.color`, 'must be #rrggbb');
      if (!isWhole(stroke.width) || stroke.width < 1 || stroke.width > FLIP_LIMITS.maxStrokeWidth) {
        err(`${r}.width`, `must be a whole number from 1 to ${FLIP_LIMITS.maxStrokeWidth}`);
      }
      if (!Array.isArray(stroke.points) || stroke.points.length < 2 || stroke.points.length % 2 !== 0) {
        return err(`${r}.points`, 'must be a flat array of x, y pairs');
      }
      points += stroke.points.length / 2;
      for (let j = 0; j < stroke.points.length; j += 2) {
        const x = stroke.points[j];
        const y = stroke.points[j + 1];
        if (!isWhole(x) || !isWhole(y) || x < 0 || x > STAGE.width || y < 0 || y > STAGE.height) {
          return err(`${r}.points`, `must be whole numbers inside ${STAGE.width} x ${STAGE.height}`);
        }
      }
    });
    if (points > FLIP_LIMITS.maxPointsPerFrame) {
      err(`${f}.strokes`, `more than ${FLIP_LIMITS.maxPointsPerFrame} points`);
    }
  });

  // Version 5, optional: up to six actors that move with the frames.
  if (object.actors !== undefined) {
    if (!Array.isArray(object.actors)) err(`${q}.actors`, 'must be an array of actors');
    else {
      if (object.actors.length > FLIP_LIMITS.maxActors) {
        err(`${q}.actors`, `more than ${FLIP_LIMITS.maxActors} actors`);
      }
      const actorIds = new Set();
      object.actors.forEach((actor, i) => checkActor(actor, `${q}.actors[${i}]`, order, actorIds, err, checkObj));
    }
  }

  const total = flipbookInk(object);
  if (total.points > FLIP_LIMITS.maxPointsPerFlipbook) {
    err(`${q}.frames`, `more than ${FLIP_LIMITS.maxPointsPerFlipbook} points`);
  }
}

function checkText(value, path, err) {
  if (typeof value !== 'string') return err(path, 'must be text');
  if (value.length === 0) return err(path, 'must not be empty');
  if (value.length > MAX_KEY_EXPRESSION) err(path, `longer than ${MAX_KEY_EXPRESSION} characters`);
}

function checkRange(value, path, min, max, err) {
  if (!isNum(value) || value < min || value > max) err(path, `must be a number from ${min} to ${max}`);
}

/**
 * Check one actor: who it is, how it eases, what it looks like and where it is
 * on each of its keys.
 * @param {unknown} actor
 * @param {string} p
 * @param {Map<string, number>} order frame id to index, for the frame-order rule
 * @param {Set<string>} seen actor ids already used by this flipbook
 * @param {(path: string, msg: string) => void} err
 * @param {Function | null} checkObj the shared object-body check
 */
function checkActor(actor, p, order, seen, err, checkObj) {
  if (!isObj(actor)) return err(p, 'not an object');
  if (typeof actor.id !== 'string' || actor.id.length === 0) err(`${p}.id`, 'must be text');
  else if (actor.id.length > MAX_ACTOR_ID) err(`${p}.id`, `longer than ${MAX_ACTOR_ID} characters`);
  else if (!ACTOR_ID_RE.test(actor.id)) err(`${p}.id`, 'must be lowercase letters, digits, - or _');
  if (typeof actor.id === 'string' && actor.id.length > 0) {
    if (seen.has(actor.id)) err(`${p}.id`, `duplicate id "${actor.id}"`);
    seen.add(actor.id);
  }
  if (!EASE_STEPS.includes(actor.ease)) err(`${p}.ease`, `must be ${EASE_STEPS.join(' or ')}`);
  // Version 5, optional: the switch for squash and stretch, only ever true.
  if (actor.squash !== undefined && actor.squash !== true) err(`${p}.squash`, 'must be true when it is there');

  const obj = actor.obj;
  if (!isObj(obj)) err(`${p}.obj`, 'must be an object');
  else {
    if (!ACTOR_TYPES.includes(obj.type)) err(`${p}.obj.type`, `must be ${ACTOR_TYPES.join(', ')}`);
    // Everything a page object gets: the common fields (id, box, rotation,
    // flips, locked, panelId) and then its type's own fields, by one checker.
    else if (checkObj) checkObj(obj, `${p}.obj`, err);
    // w and h are the size in stage units; x, y, rotation and flips are ignored
    // by the painters, but they are still checked, exactly as on a page.
    if (!isNum(obj.w) || obj.w <= 0) err(`${p}.obj.w`, 'must be a positive number');
    if (!isNum(obj.h) || obj.h <= 0) err(`${p}.obj.h`, 'must be a positive number');
  }

  if (!Array.isArray(actor.keys)) return err(`${p}.keys`, 'must be an array of keys');
  if (actor.keys.length < 1) err(`${p}.keys`, 'needs at least 1 key');
  if (actor.keys.length > FLIP_LIMITS.maxFrames) err(`${p}.keys`, `more than ${FLIP_LIMITS.maxFrames} keys`);
  let lastAt = -1;
  actor.keys.forEach((key, i) => {
    const kp = `${p}.keys[${i}]`;
    if (!isObj(key)) return err(kp, 'not an object');
    if (typeof key.frame !== 'string') err(`${kp}.frame`, 'must be a frame id');
    else if (!order.has(key.frame)) err(`${kp}.frame`, `no frame "${key.frame}" in this flipbook`);
    else {
      const at = order.get(key.frame);
      if (at <= lastAt) err(`${kp}.frame`, 'keys go in frame order, one key a frame');
      lastAt = Math.max(lastAt, at);
    }
    checkRange(key.x, `${kp}.x`, KEY_LIMITS.minX, KEY_LIMITS.maxX, err);
    checkRange(key.y, `${kp}.y`, KEY_LIMITS.minY, KEY_LIMITS.maxY, err);
    checkRange(key.scale, `${kp}.scale`, KEY_LIMITS.minScale, KEY_LIMITS.maxScale, err);
    checkRange(key.rot, `${kp}.rot`, KEY_LIMITS.minRot, KEY_LIMITS.maxRot, err);
    if (typeof key.flipX !== 'boolean') err(`${kp}.flipX`, 'must be true or false');
    // A key hides the actor until its next key; the field is only ever true.
    if (key.hide !== undefined && key.hide !== true) err(`${kp}.hide`, 'must be true when it is there');
    if (key.expression !== undefined) {
      if (!isObj(obj) || obj.type !== 'character') err(`${kp}.expression`, 'only a character can change its face');
      else checkText(key.expression, `${kp}.expression`, err);
    }
  });
}
