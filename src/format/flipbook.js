/**
 * Flipbook format constants and pure helpers (comic format v2).
 *
 * This module must NOT import src/format/comic.js: comic.js imports it.
 * Everything here is plain data or a pure function, so it works in the editor,
 * in the tests and in a worker.
 */

/** Every frame is drawn on this 4:3 stage; points are whole numbers inside it. */
export const STAGE = Object.freeze({ width: 1000, height: 750 });

/** The speeds the studio offers, in frames a second. */
export const FPS_STEPS = Object.freeze([2, 3, 4, 6, 8, 10, 12]);
export const DEFAULT_FPS = 6;
/** How many times a frame may be held (the first release writes 1). */
export const MAX_HOLD = 3;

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
  posterMaxSide: 1240,
});

const COLOR_RE = /^#[0-9a-fA-F]{6}$/;

/**
 * A brand new flipbook body: one blank frame, six frames a second, looping.
 * The editor builds objects with createObject('flipbook'), which deep-copies this.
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

/**
 * Check one flipbook object's body. Used by validateComic, so the errors use
 * the caller's err(path, message) style and every path names its field.
 * @param {object} object a flipbook object (the usual object fields are checked by the caller)
 * @param {string} path the object's path in the comic, e.g. "pages[0].objects[1]"
 * @param {(path: string, msg: string) => void} err
 */
export function validateFlipbook(object, path, err) {
  if (!isObj(object)) return err(path, 'not an object');
  const q = path;

  if (!FPS_STEPS.includes(object.fps)) err(`${q}.fps`, `must be one of ${FPS_STEPS.join(', ')}`);
  if (typeof object.loop !== 'boolean') err(`${q}.loop`, 'must be true or false');

  if (!Array.isArray(object.frames)) return err(`${q}.frames`, 'must be an array of frames');
  if (object.frames.length < 1) err(`${q}.frames`, 'needs at least 1 frame');
  if (object.frames.length > FLIP_LIMITS.maxFrames) err(`${q}.frames`, `more than ${FLIP_LIMITS.maxFrames} frames`);

  const ids = new Set();
  object.frames.forEach((frame, i) => {
    const f = `${q}.frames[${i}]`;
    if (!isObj(frame)) return err(f, 'not an object');
    if (typeof frame.id !== 'string') err(`${f}.id`, 'must be text');
    else if (frame.id.length === 0) err(`${f}.id`, 'must not be empty');
    else {
      if (frame.id.length > MAX_FRAME_ID) err(`${f}.id`, `longer than ${MAX_FRAME_ID} characters`);
      if (ids.has(frame.id)) err(`${f}.id`, `duplicate id "${frame.id}"`);
      ids.add(frame.id);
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

  const total = flipbookInk(object);
  if (total.points > FLIP_LIMITS.maxPointsPerFlipbook) {
    err(`${q}.frames`, `more than ${FLIP_LIMITS.maxPointsPerFlipbook} points`);
  }
}
