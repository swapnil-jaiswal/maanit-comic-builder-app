/**
 * The drawing stage of the studio: one plain 2D canvas (never a second Fabric
 * canvas, so the "one live Fabric canvas" memory rule holds), the seven tools
 * (the six drawing tools and the move tool), the eight pens, the ghost of the
 * frame before and of the frame after, and the playhead that draws the actors.
 *
 * The pure part (above the tools) is what the tests use: pointer to stage
 * units, a shape or a freehand line as a stroke the comic can keep, the
 * eraser's hits, which stroke or actor a press lands on, and when each frame
 * starts in the film. All limits come from src/format/flipbook.js.
 *
 * The move tool is the only place the stage changes a flipbook of its own
 * choice: a picked-up drawing becomes one `transformStrokes` command, and a
 * picked-up actor becomes one `setActor` command that writes its key on the
 * open frame. Both go through `api.run`, so Undo takes the whole gesture back.
 *
 * Playing is cheap on the old laptop: the open frame's strokes are drawn once
 * into a hidden canvas, and every tick is one blit of that canvas plus the
 * actors from draw.js's `paintAt`. Nothing is re-stroked per tick.
 */

import {
  FLIP_LIMITS,
  FLIP_SIZES,
  KEY_LIMITS,
  PENS,
  STAGE,
  actorSprite,
  toPlaybook,
} from '../../format/flipbook.js';
import { makeStroke } from './model.js';
import {
  ellipsePoints,
  linePoints,
  rectPoints,
  segmentDistance,
  simplify,
  strokesHit,
} from '../drawing/geometry.js';
import { addStroke, removeStrokes, setActor, transformStrokes } from './edits.js';
import { GHOST_ALPHA, GHOST_COLOR, drawFrame, fitStage, paintAt, poseAt } from './draw.js';

/** The green of the frame after: where the drawing is going (plan P5). */
export const NEXT_GHOST_COLOR = '#43a047';

/** The seven tools, in the order a child sees them. Widths are stage units. */
export const STAGE_TOOLS = Object.freeze([
  Object.freeze({ id: 'pencil', label: 'Pencil', icon: '✏️', width: 6 }),
  Object.freeze({ id: 'brush', label: 'Brush', icon: '🖌️', width: 18 }),
  Object.freeze({ id: 'line', label: 'Line', icon: '📏', width: 6 }),
  Object.freeze({ id: 'rect', label: 'Box', icon: '⬜', width: 6 }),
  Object.freeze({ id: 'ellipse', label: 'Circle', icon: '⚪', width: 6 }),
  Object.freeze({ id: 'eraser', label: 'Eraser', icon: '🧽', width: 24 }),
  Object.freeze({ id: 'move', label: 'Move', icon: '✋', width: 6 }),
]);

/** The name of each pen, in PENS order, for the swatch buttons. */
const PEN_NAMES = ['Black', 'Red', 'Blue', 'Green', 'Yellow', 'Purple', 'Orange', 'Brown'];

/** How far the eraser reaches, in stage units. */
const ERASER_RADIUS = 12;
/** How much a freehand line is shortened before it is saved, in stage units. */
const SIMPLIFY_TOLERANCE = 1.5;
/** The grey path the eraser shows while it rubs. */
const ERASER_TRAIL = '#9e9e9e';
/** How near a press has to be to a drawing to pick it up, in stage units. */
export const PICK_REACH = 18;
/** How near a press has to be to an actor's corner handle to resize it. */
export const HANDLE_REACH = 36;
/** The corner handle's square, in screen pixels. */
const HANDLE_SIZE = 16;
/** The colour of the corner handle. */
const HANDLE_COLOR = '#2f2a3f';
/** The smallest speed a film can run at, for the stage's own clock. */
const FALLBACK_FPS = 12;

const STYLE_ID = 'flipbook-stage-style';

const CSS = `
.flipbook-tools { display: flex; flex-direction: column; gap: 8px; width: 136px; flex: 0 0 auto; }
.flipbook-tool {
  min-height: 44px; padding: 0 10px;
  font: 18px/1.2 system-ui, -apple-system, "Segoe UI", sans-serif;
  color: #2f2a3f; background: #f4f4f4;
  border: 2px solid #2f2a3f; border-radius: 12px; cursor: pointer;
}
.flipbook-tool:hover { background: #e6f0ff; }
.flipbook-tool[aria-pressed="true"] { background: #ffe680; border-width: 3px; }
.flipbook-swatches { display: grid; grid-template-columns: repeat(2, 46px); gap: 6px; justify-content: center; margin-top: 4px; }
.flipbook-swatch {
  width: 46px; height: 46px; padding: 0;
  border: 2px solid #2f2a3f; border-radius: 50%; cursor: pointer;
}
.flipbook-swatch[aria-pressed="true"] { box-shadow: 0 0 0 3px #ffe680; border-width: 4px; }
.flipbook-canvasbox {
  flex: 1 1 auto; min-width: 0; min-height: 0;
  display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 6px;
}
canvas.flipbook-stage {
  display: block; background: #ffffff;
  border: 3px solid #2f2a3f; border-radius: 12px;
  touch-action: none; cursor: crosshair;
}
.flipbook-status {
  min-height: 26px; font: 18px/1.3 system-ui, -apple-system, "Segoe UI", sans-serif;
  color: #b3261e; text-align: center; padding: 0 8px;
}
`;

/** Inject this module's <style> once. */
function ensureStyle() {
  if (document.getElementById(STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent = CSS;
  document.head.append(style);
}

/**
 * @param {number} n
 * @param {number} lo
 * @param {number} hi
 * @returns {number}
 */
function clamp(n, lo, hi) {
  return Math.max(lo, Math.min(hi, n));
}

/**
 * A whole key value: rounded, and kept inside the range the format allows.
 * @param {number} n
 * @param {number} lo
 * @param {number} hi
 * @returns {number}
 */
function keyUnit(n, lo, hi) {
  return Math.round(clamp(Number(n) || 0, lo, hi));
}

/**
 * A pointer position as whole stage units, clamped to the stage.
 * @param {number} clientX
 * @param {number} clientY
 * @param {{ left: number, top: number, width: number, height: number }} rect the canvas's box
 * @returns {{ x: number, y: number }}
 */
export function toStagePoint(clientX, clientY, rect) {
  const width = rect && Number(rect.width) > 0 ? rect.width : 0;
  const height = rect && Number(rect.height) > 0 ? rect.height : 0;
  if (!width || !height) return { x: 0, y: 0 };
  const x = Math.round(((clientX - rect.left) * STAGE.width) / width);
  const y = Math.round(((clientY - rect.top) * STAGE.height) / height);
  return {
    x: clamp(Number.isFinite(x) ? x : 0, 0, STAGE.width),
    y: clamp(Number.isFinite(y) ? y : 0, 0, STAGE.height),
  };
}

/**
 * @param {string | object} tool a tool id or a STAGE_TOOLS entry
 * @returns {object} the tool
 */
function toolFor(tool) {
  if (tool && typeof tool === 'object') return tool;
  return STAGE_TOOLS.find((t) => t.id === tool) || STAGE_TOOLS[0];
}

/**
 * A line, box or circle between two points, as a stroke.
 * @param {string} tool 'line', 'rect' or 'ellipse'
 * @param {{ x: number, y: number }} a
 * @param {{ x: number, y: number }} b
 * @param {string} color #rrggbb
 * @returns {{ color: string, width: number, points: number[] }}
 */
export function shapeStroke(tool, a, b, color) {
  const t = toolFor(tool);
  let points;
  if (t.id === 'line') points = linePoints(a, b);
  else if (t.id === 'rect') points = rectPoints(a, b);
  else if (t.id === 'ellipse') points = ellipsePoints(a, b);
  else points = linePoints(a, b);
  return makeStroke(points, color, t.width);
}

/**
 * A drawn line, shortened and rounded, as a stroke. One point stays a dot.
 * @param {number[]} rawFlatPoints the pointer path, flat [x, y, ...]
 * @param {string} tool
 * @param {string} color #rrggbb
 * @returns {{ color: string, width: number, points: number[] }}
 */
export function freehandStroke(rawFlatPoints, tool, color) {
  const t = toolFor(tool);
  const raw = Array.isArray(rawFlatPoints) ? rawFlatPoints : [];
  return makeStroke(simplify(raw, SIMPLIFY_TOLERANCE), color, t.width);
}

/**
 * Which strokes of a frame the eraser touches.
 * @param {object} frame
 * @param {number[]} eraserFlatPoints the eraser's path, stage units
 * @param {number} [radius] in stage units
 * @returns {number[]} stroke indexes, lowest first
 */
export function eraserHits(frame, eraserFlatPoints, radius = ERASER_RADIUS) {
  const strokes = frame && Array.isArray(frame.strokes) ? frame.strokes : [];
  return strokesHit(strokes, Array.isArray(eraserFlatPoints) ? eraserFlatPoints : [], radius);
}

/**
 * Whether one press lands on a stroke: near any piece of it, and no further
 * from it than the reach plus half the pen's own width.
 * @param {object} stroke
 * @param {number} x stage units
 * @param {number} y stage units
 * @param {number} reach stage units
 * @returns {boolean}
 */
function strokeTouches(stroke, x, y, reach) {
  const points = stroke && Array.isArray(stroke.points) ? stroke.points : [];
  if (points.length < 2) return false;
  const gap = Math.max(1, Number(reach) || 0) + Math.max(1, Number(stroke.width) || 1) / 2;
  if (points.length === 2) return Math.hypot(points[0] - x, points[1] - y) <= gap;
  for (let i = 0; i + 3 < points.length; i += 2) {
    if (segmentDistance(x, y, points[i], points[i + 1], points[i + 2], points[i + 3]) <= gap) return true;
  }
  return false;
}

/**
 * The drawings of a frame under a press, highest last (so the top one can be
 * picked first).
 * @param {object} frame
 * @param {number} x stage units
 * @param {number} y stage units
 * @param {number} [reach] stage units
 * @returns {number[]} stroke indexes, lowest first
 */
export function strokesUnder(frame, x, y, reach = PICK_REACH) {
  const strokes = frame && Array.isArray(frame.strokes) ? frame.strokes : [];
  const hits = [];
  for (let i = 0; i < strokes.length; i += 1) {
    if (strokeTouches(strokes[i], x, y, reach)) hits.push(i);
  }
  return hits;
}

/**
 * When one frame starts in the film, in milliseconds: the whole holds before
 * it, at the flipbook's own speed. This is the moment the frame's actors are
 * posed at while it is being drawn.
 * @param {Array<{ hold?: number }>} frames
 * @param {number} fps
 * @param {number} index
 * @returns {number}
 */
export function stageTime(frames, fps, index) {
  const list = Array.isArray(frames) ? frames : [];
  const speed = Number(fps) > 0 ? Number(fps) : FALLBACK_FPS;
  const upto = Math.max(0, Math.min(list.length, Math.round(Number(index) || 0)));
  let beats = 0;
  for (let i = 0; i < upto; i += 1) beats += Math.max(1, Number(list[i] && list[i].hold) || 1);
  return (beats * 1000) / speed;
}

/**
 * The frame showing at one moment, by the same rule draw.js's paintAt uses.
 * @param {Array<{ hold?: number }>} frames
 * @param {number} fps
 * @param {number} filmMs
 * @returns {number}
 */
export function frameShownAt(frames, fps, filmMs) {
  const list = Array.isArray(frames) && frames.length ? frames : [{ hold: 1 }];
  const speed = Number(fps) > 0 ? Number(fps) : FALLBACK_FPS;
  const beat = (Math.max(0, Number(filmMs) || 0) * speed) / 1000;
  let walked = 0;
  let index = list.length - 1;
  for (let i = 0; i < list.length; i += 1) {
    if (walked <= beat) index = i;
    walked += Math.max(1, Number(list[i] && list[i].hold) || 1);
  }
  return index;
}

/**
 * The actor under a stage point, or -1. The top actor wins (the last one, which
 * paints over the others), and a hidden actor is never in the way. The point is
 * turned back by the actor's own rotation, then checked against its box.
 * @param {object} book a playbook
 * @param {number} x stage units
 * @param {number} y stage units
 * @param {number} filmMs
 * @returns {number}
 */
export function actorHits(book, x, y, filmMs) {
  const actors = book && Array.isArray(book.actors) ? book.actors : [];
  for (let i = actors.length - 1; i >= 0; i -= 1) {
    const actor = actors[i];
    if (!actor) continue;
    const pose = poseAt(book, i, filmMs);
    if (pose.hide) continue;
    const halfW = (Math.max(1, Number(actor.w) || 1) * pose.scale) / 2;
    const halfH = (Math.max(1, Number(actor.h) || 1) * pose.scale) / 2;
    const turn = (-pose.rot * Math.PI) / 180;
    const dx = (Number(x) || 0) - pose.x;
    const dy = (Number(y) || 0) - pose.y;
    const localX = dx * Math.cos(turn) - dy * Math.sin(turn);
    const localY = dx * Math.sin(turn) + dy * Math.cos(turn);
    if (Math.abs(localX) <= halfW && Math.abs(localY) <= halfH) return i;
  }
  return -1;
}

/**
 * Where an actor's resize handle sits: the bottom corner of its box that is on
 * the child's right, in stage units. Mirrored actors get it on the other side.
 * @param {object} book a playbook
 * @param {number} actorIndex
 * @param {number} filmMs
 * @returns {{ x: number, y: number } | null}
 */
export function handleAt(book, actorIndex, filmMs) {
  const actors = book && Array.isArray(book.actors) ? book.actors : [];
  const actor = actors[actorIndex];
  if (!actor) return null;
  const pose = poseAt(book, actorIndex, filmMs);
  if (pose.hide) return null;
  const halfW = (Math.max(1, Number(actor.w) || 1) * pose.scale) / 2;
  const halfH = (Math.max(1, Number(actor.h) || 1) * pose.scale) / 2;
  const turn = (pose.rot * Math.PI) / 180;
  const cornerX = halfW * (pose.flipX ? -1 : 1);
  return {
    x: pose.x + cornerX * Math.cos(turn) - halfH * Math.sin(turn),
    y: pose.y + cornerX * Math.sin(turn) + halfH * Math.cos(turn),
  };
}

/**
 * Whether a press on an actor is the resize handle rather than the actor.
 * @param {object} book
 * @param {number} actorIndex
 * @param {number} x
 * @param {number} y
 * @param {number} filmMs
 * @param {number} [reach] stage units
 * @returns {boolean}
 */
export function onHandle(book, actorIndex, x, y, filmMs, reach = HANDLE_REACH) {
  const handle = handleAt(book, actorIndex, filmMs);
  if (!handle) return false;
  return Math.hypot(handle.x - (Number(x) || 0), handle.y - (Number(y) || 0)) <= reach;
}

/** A deep copy of a model actor's keys, so a drag never edits the comic. */
function copyKeys(keys) {
  const list = Array.isArray(keys) ? keys : [];
  return list.map((key) => JSON.parse(JSON.stringify(key)));
}

/**
 * Where a new key belongs in a key list: after every key on an earlier frame,
 * so the list stays in frame order (the format asks for that).
 * @param {object[]} keys
 * @param {object[]} frames
 * @param {string} frameId
 * @returns {number}
 */
export function insertSpot(keys, frames, frameId) {
  const list = Array.isArray(frames) ? frames : [];
  const target = list.findIndex((frame) => frame && frame.id === frameId);
  if (target < 0) return Array.isArray(keys) ? keys.length : 0;
  let at = 0;
  for (const key of Array.isArray(keys) ? keys : []) {
    const f = list.findIndex((frame) => frame && frame.id === (key && key.frame));
    if (f >= 0 && f < target) at += 1;
  }
  return at;
}

/**
 * The pose a character is wearing just before one frame: its object's own
 * expression, then every key on an earlier frame that switches it. A new key
 * copies this so inserting it never changes the face.
 * @param {object} actor a model actor
 * @param {object[]} keys
 * @param {object[]} frames
 * @param {string} frameId
 * @returns {string | undefined}
 */
export function expressionBefore(actor, keys, frames, frameId) {
  const obj = actor && actor.obj;
  if (!obj || obj.type !== 'character') return undefined;
  const list = Array.isArray(frames) ? frames : [];
  const target = list.findIndex((frame) => frame && frame.id === frameId);
  let expression = typeof obj.expression === 'string' ? obj.expression : '';
  for (const key of Array.isArray(keys) ? keys : []) {
    const f = list.findIndex((frame) => frame && frame.id === (key && key.frame));
    if (f >= 0 && f < target && typeof key.expression === 'string' && key.expression) expression = key.expression;
  }
  return expression || undefined;
}

/**
 * One model actor as a playbook actor, so a drag can be previewed by the same
 * painter that draws it. It mirrors toPlaybook's own key mapping: the frame id
 * becomes the frame's index, and an expression holds until the next key.
 * @param {object} playActor the actor as the playbook has it
 * @param {object} modelActor the actor as the comic has it
 * @param {object[]} keys model keys
 * @param {object[]} frames the flipbook's frames
 * @returns {object}
 */
export function previewActor(playActor, modelActor, keys, frames) {
  const list = Array.isArray(frames) ? frames : [];
  const obj = modelActor && modelActor.obj;
  let expression = obj && obj.type === 'character' && typeof obj.expression === 'string' ? obj.expression : '';
  const out = [];
  for (const key of Array.isArray(keys) ? keys : []) {
    const f = list.findIndex((frame) => frame && frame.id === (key && key.frame));
    if (f < 0) continue;
    if (obj && obj.type === 'character' && typeof key.expression === 'string' && key.expression) expression = key.expression;
    const pose = {
      f,
      x: Number(key.x) || 0,
      y: Number(key.y) || 0,
      scale: Number(key.scale) > 0 ? Number(key.scale) : 1,
      rot: Number(key.rot) || 0,
      flipX: key.flipX === true,
      sprite: actorSprite(modelActor, expression),
    };
    if (key.hide === true) pose.hide = true;
    out.push(pose);
  }
  return { ...playActor, keys: out };
}

/**
 * Build the stage UI. The studio passes a small api (see studio.js); everything
 * the stage changes goes through it, so undo keeps working.
 * @param {object} options
 * @param {HTMLElement} options.toolsHost  left column: the tools and the eight pens
 * @param {HTMLElement} options.canvasHost middle column: the canvas, with the message line under it
 * @param {object} options.api the studio's little interface
 * @returns {object} the stage: showFrame, showGhosts, showPlayhead, hitActor, setMoveMode, ...
 */
export function createStage({ toolsHost, canvasHost, api }) {
  ensureStyle();

  const canvas = document.createElement('canvas');
  canvas.className = 'flipbook-stage';
  const c2d = canvas.getContext('2d');
  /** The frame before, faint and blue: where the drawing came from. */
  const prevGhost = document.createElement('canvas');
  const prevCtx = prevGhost.getContext('2d');
  /** The frame after, faint and green: where the drawing is going. */
  const nextGhost = document.createElement('canvas');
  const nextCtx = nextGhost.getContext('2d');
  /** The open frame's strokes, drawn once: every play tick blits this. */
  const ink = document.createElement('canvas');
  const inkCtx = ink.getContext('2d');
  /** Where the stage sits inside the canvas. */
  let fit = fitStage(1, 1);

  const box = document.createElement('div');
  box.className = 'flipbook-canvasbox';
  box.append(canvas);
  canvasHost.append(box);

  const state = {
    tool: STAGE_TOOLS[0].id,
    lastDrawTool: STAGE_TOOLS[0].id,
    color: PENS[0],
    active: false,
    pointerId: null,
    start: null,
    last: null,
    flat: [],
    ghostOn: true,
    prevReady: false,
    nextReady: false,
    playing: false,
    /** The film time the actors are drawn at (the playhead, or the open frame). */
    filmMs: 0,
    /** Which frame the hidden stroke cache holds, and whether it is ready. */
    cacheIndex: -1,
    cacheReady: false,
    /** The playbook, rebuilt whenever the flipbook changes (see refresh). */
    book: null,
    /** The gesture in the move tool: picked-up drawings, an actor, or its handle. */
    drag: null,
  };

  /** One bare book per playbook: the same frames with no strokes, for actors only. */
  const bareCache = new WeakMap();

  // ---- tools and pens ----

  const toolButtons = new Map();
  const swatchButtons = new Map();

  for (const tool of STAGE_TOOLS) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'flipbook-tool';
    b.textContent = `${tool.icon} ${tool.label}`;
    b.addEventListener('click', () => {
      state.tool = tool.id;
      if (tool.id !== 'move') state.lastDrawTool = tool.id;
      if (tool.id === 'move') api.say('Drag a drawing, or a sticker, to move it.');
      state.drag = null;
      showPressed();
      paint();
    });
    toolButtons.set(tool.id, b);
    toolsHost.append(b);
  }

  const swatches = document.createElement('div');
  swatches.className = 'flipbook-swatches';
  PENS.forEach((color, i) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'flipbook-swatch';
    b.style.background = color;
    b.setAttribute('aria-label', PEN_NAMES[i] || color);
    b.title = PEN_NAMES[i] || color;
    b.addEventListener('click', () => {
      state.color = color;
      // Picking a colour means "stop rubbing out", and means "stop moving".
      if (state.tool === 'eraser' || state.tool === 'move') state.tool = state.lastDrawTool;
      state.drag = null;
      showPressed();
    });
    swatchButtons.set(color, b);
    swatches.append(b);
  });
  toolsHost.append(swatches);

  function showPressed() {
    for (const [id, b] of toolButtons) b.setAttribute('aria-pressed', String(id === state.tool));
    for (const [color, b] of swatchButtons) b.setAttribute('aria-pressed', String(color === state.color));
    canvas.style.cursor = state.tool === 'move' ? 'move' : 'crosshair';
  }
  showPressed();

  // ---- the flipbook, as the stage sees it ----

  /** The open flipbook object, or null. */
  function objectNow() {
    if (typeof api.getObject !== 'function') return null;
    try {
      return api.getObject() || null;
    } catch {
      return null;
    }
  }

  /**
   * The playbook the painter draws from. `api.getBook` is the studio's own
   * (P7); without it the stage builds one from the flipbook object itself.
   * @param {boolean} [rebuild] forget the one kept from before
   * @returns {object | null}
   */
  function bookNow(rebuild) {
    if (!rebuild && state.book) return state.book;
    const object = objectNow();
    if (!object) {
      state.book = null;
      return null;
    }
    if (typeof api.getBook === 'function') {
      try {
        state.book = api.getBook() || null;
        return state.book;
      } catch {
        state.book = null;
        return null;
      }
    }
    state.book = toPlaybook(object);
    return state.book;
  }

  /** The sprite lookup the studio hands over (P4/P7), or null. */
  function spritesNow() {
    if (typeof api.getSprites !== 'function') return null;
    try {
      const sprites = api.getSprites();
      return typeof sprites === 'function' ? sprites : null;
    } catch {
      return null;
    }
  }

  /** The model actors of the open flipbook, or an empty list. */
  function actorsNow() {
    if (typeof api.getActors === 'function') {
      const actors = api.getActors();
      return Array.isArray(actors) ? actors : [];
    }
    const object = objectNow();
    return object && Array.isArray(object.actors) ? object.actors : [];
  }

  /** The open flipbook's frames. */
  function framesNow() {
    if (typeof api.getFrames === 'function') {
      const frames = api.getFrames();
      return Array.isArray(frames) ? frames : [];
    }
    const object = objectNow();
    return object && Array.isArray(object.frames) ? object.frames : [];
  }

  /** The film time the actors wear while the stage is standing still. */
  function frameTimeNow() {
    if (state.playing) return state.filmMs;
    const object = objectNow();
    const fps = object && Number(object.fps) > 0 ? Number(object.fps) : FALLBACK_FPS;
    const index = typeof api.getIndex === 'function' ? api.getIndex() : 0;
    return stageTime(framesNow(), fps, index);
  }

  /** The same book with every frame's strokes taken out: actors only. */
  function bareBook(book) {
    if (!book) return null;
    let bare = bareCache.get(book);
    if (!bare) {
      const frames = Array.isArray(book.frames) ? book.frames : [];
      bare = { ...book, frames: frames.map((frame) => ({ hold: frame && frame.hold, strokes: [] })) };
      bareCache.set(book, bare);
    }
    return bare;
  }

  // ---- painting ----

  function paintBackground() {
    if (!c2d || !canvas.width) return false;
    c2d.setTransform(1, 0, 0, 1, 0, 0);
    c2d.globalAlpha = 1;
    c2d.clearRect(0, 0, canvas.width, canvas.height);
    c2d.fillStyle = '#ffffff';
    c2d.fillRect(0, 0, canvas.width, canvas.height);
    return true;
  }

  /** Draw the actors of a moment, over whatever is already on the canvas. */
  function paintActors(book, filmMs, swap) {
    if (!book || !Array.isArray(book.actors) || !book.actors.length) return;
    const bare = bareBook(book);
    if (!bare) return;
    const sprites = spritesNow();
    if (!sprites) return;
    const actors = swap && swap.actor
      ? bare.actors.map((actor, i) => (i === swap.index ? swap.actor : actor))
      : bare.actors;
    paintAt(c2d, { ...bare, actors }, filmMs, fit, { sprites });
  }

  /** The corner handles, so a child can see what the move tool can resize. */
  function paintHandles(book, filmMs) {
    if (!c2d || !book || state.tool !== 'move' || state.playing) return;
    const actors = Array.isArray(book.actors) ? book.actors : [];
    for (let i = 0; i < actors.length; i += 1) {
      const at = handleAt(book, i, filmMs);
      if (!at) continue;
      const x = fit.x + at.x * fit.scale;
      const y = fit.y + at.y * fit.scale;
      c2d.save();
      c2d.fillStyle = '#ffffff';
      c2d.strokeStyle = HANDLE_COLOR;
      c2d.lineWidth = 2;
      c2d.beginPath();
      c2d.rect(x - HANDLE_SIZE / 2, y - HANDLE_SIZE / 2, HANDLE_SIZE, HANDLE_SIZE);
      c2d.fill();
      c2d.stroke();
      c2d.restore();
    }
  }

  /** The open frame as the drag would leave it: picked-up strokes slid along. */
  function previewFrame(frame, drag) {
    if (!frame || !drag || drag.kind !== 'strokes') return frame;
    const dx = drag.last.x - drag.start.x;
    const dy = drag.last.y - drag.start.y;
    if (!dx && !dy) return frame;
    const strokes = (Array.isArray(frame.strokes) ? frame.strokes : []).map((stroke, i) => {
      if (!drag.indexes.includes(i) || !stroke || !Array.isArray(stroke.points)) return stroke;
      const points = stroke.points.slice();
      for (let p = 0; p + 1 < points.length; p += 2) {
        points[p] += dx;
        points[p + 1] += dy;
      }
      return { ...stroke, points };
    });
    return { ...frame, strokes };
  }

  /** Draw the open frame, over the two ghosts. */
  function paint() {
    if (state.playing) return;
    if (!paintBackground()) return;
    if (state.ghostOn) {
      if (state.prevReady) c2d.drawImage(prevGhost, 0, 0);
      if (state.nextReady) c2d.drawImage(nextGhost, 0, 0);
    }
    const drag = state.drag;
    drawFrame(c2d, previewFrame(api.getFrame(), drag), fit);
    const book = bookNow();
    const filmMs = frameTimeNow();
    let swap = null;
    if (drag && (drag.kind === 'actor' || drag.kind === 'scale')) {
      const modelActor = actorsNow().find((actor) => actor && actor.id === drag.actorId);
      const playActor = book && Array.isArray(book.actors) ? book.actors[drag.actorIndex] : null;
      if (modelActor && playActor) {
        swap = { index: drag.actorIndex, actor: previewActor(playActor, modelActor, drag.keys, framesNow()) };
      }
    }
    paintActors(book, filmMs, swap);
    paintHandles(book, filmMs);
  }

  /**
   * Draw one frame faintly into a hidden canvas, in one colour.
   * @returns {boolean} whether the hidden canvas now holds a picture
   */
  function drawGhostInto(target, ctx, frame, color) {
    if (!ctx || !target.width || !target.height) return false;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, target.width, target.height);
    if (!frame) return false;
    drawFrame(ctx, frame, fit, { color, alpha: GHOST_ALPHA });
    return true;
  }

  /** The frame before in blue and the frame after in green, drawn once each. */
  function refreshGhosts(prevFrame, nextFrame) {
    const on = state.ghostOn && !state.playing;
    state.prevReady = on ? drawGhostInto(prevGhost, prevCtx, prevFrame, GHOST_COLOR) : false;
    state.nextReady = on ? drawGhostInto(nextGhost, nextCtx, nextFrame, NEXT_GHOST_COLOR) : false;
  }

  /** The frames either side of the open one, from the flipbook itself. */
  function neighbours() {
    const frames = framesNow();
    const index = typeof api.getIndex === 'function' ? api.getIndex() : 0;
    const prev = index > 0 && frames[index - 1] ? frames[index - 1] : null;
    const next = index >= 0 && index + 1 < frames.length && frames[index + 1] ? frames[index + 1] : null;
    return { prev, next };
  }

  /** Draw the open frame's strokes into the hidden canvas a tick blits. */
  function refreshStrokeCache(frame, index) {
    state.cacheIndex = index;
    state.cacheReady = false;
    if (!inkCtx || !ink.width || !ink.height) return;
    inkCtx.setTransform(1, 0, 0, 1, 0, 0);
    inkCtx.globalAlpha = 1;
    inkCtx.clearRect(0, 0, ink.width, ink.height);
    if (!frame) return;
    drawFrame(inkCtx, frame, fit);
    state.cacheReady = true;
  }

  /** One straight piece of ink, drawn straight onto the canvas. */
  function segment(x0, y0, x1, y1, color, width) {
    if (!c2d) return;
    c2d.save();
    c2d.beginPath();
    c2d.lineCap = 'round';
    c2d.lineJoin = 'round';
    c2d.strokeStyle = color;
    c2d.lineWidth = Math.max(0.5, width * fit.scale);
    c2d.moveTo(fit.x + x0 * fit.scale, fit.y + y0 * fit.scale);
    c2d.lineTo(fit.x + x1 * fit.scale, fit.y + y1 * fit.scale);
    c2d.stroke();
    c2d.restore();
  }

  /** A single point shows at once, so a tap draws a dot. */
  function dot(p) {
    if (!c2d) return;
    const width = Math.max(0.5, toolFor(state.tool).width * fit.scale);
    c2d.save();
    c2d.beginPath();
    c2d.arc(fit.x + p.x * fit.scale, fit.y + p.y * fit.scale, width / 2, 0, Math.PI * 2);
    c2d.fillStyle = state.color;
    c2d.fill();
    c2d.restore();
  }

  /**
   * Fit the largest 4:3 stage that the middle column has room for. Drawing
   * stops at 800 x 600; Cinema Play may grow to 1000 x 750 (FLIP_SIZES), and
   * only while it is playing.
   * @param {'draw' | 'play'} [mode]
   */
  function layout(mode) {
    const play = mode === 'play' || (mode === undefined && state.playing);
    const capWidth = play ? FLIP_SIZES.playMaxWidth : FLIP_SIZES.stageCanvasMaxWidth;
    const capHeight = play ? FLIP_SIZES.playMaxHeight : FLIP_SIZES.stageCanvasMaxHeight;
    const rect = canvasHost.getBoundingClientRect();
    const availW = Math.max(160, rect.width - 10);
    // A phone on its side has 390 px of height to spend: there the hint line
    // floats over the picture (ui/mobile-flipbook.css) instead of taking a row
    // of its own, so only the picture's own border and padding are reserved.
    const slack = typeof matchMedia === 'function'
      && matchMedia('(max-height: 500px) and (orientation: landscape)').matches ? 16 : 40;
    const availH = Math.max(140, rect.height - slack);
    let width = Math.round(Math.min(availW, (availH * 4) / 3));
    width = Math.max(160, Math.min(capWidth, width));
    const height = Math.max(120, Math.min(capHeight, Math.round((width * 3) / 4)));
    canvas.width = width;
    canvas.height = height;
    canvas.style.width = `${width}px`;
    canvas.style.height = `${height}px`;
    for (const under of [prevGhost, nextGhost, ink]) {
      under.width = width;
      under.height = height;
    }
    fit = fitStage(width, height);
    state.cacheReady = false;
    const near = neighbours();
    refreshGhosts(near.prev, near.next);
    paint();
  }

  // ---- the move tool ----

  /** The open frame's id, or null. */
  function openFrameId() {
    const frame = api.getFrame();
    return frame && frame.id ? frame.id : null;
  }

  /**
   * Start a gesture with the move tool: a handle resizes an actor, an actor
   * moves, a drawing slides, and elsewhere nothing happens but a hint.
   * @param {{ x: number, y: number }} p stage units
   */
  function startMove(p) {
    const book = bookNow();
    const filmMs = frameTimeNow();
    const actorIndex = book ? actorHits(book, p.x, p.y, filmMs) : -1;
    if (actorIndex >= 0) {
      if (onHandle(book, actorIndex, p.x, p.y, filmMs)) beginActor(actorIndex, p, true);
      else beginActor(actorIndex, p, false);
      return;
    }
    const frame = api.getFrame();
    const indexes = frame ? strokesUnder(frame, p.x, p.y) : [];
    if (indexes.length) {
      state.drag = { kind: 'strokes', frameId: frame.id, indexes, start: p, last: p, moved: false };
      canvas.style.cursor = 'grabbing';
      return;
    }
    api.say('Press on a drawing or a sticker, then drag to move it.');
  }

  /**
   * Pick an actor up on the open frame. If it has no key there, one is made
   * with the pose the child can already see, so it never jumps.
   * @param {number} actorIndex
   * @param {{ x: number, y: number }} p stage units
   * @param {boolean} resizing the corner handle was pressed
   */
  function beginActor(actorIndex, p, resizing) {
    const modelActor = actorsNow()[actorIndex];
    const frameId = openFrameId();
    const book = bookNow();
    if (!modelActor || !modelActor.id || !frameId || !book) return;
    const frames = framesNow();
    const keys = copyKeys(modelActor.keys);
    let at = keys.findIndex((key) => key && key.frame === frameId);
    if (at < 0) {
      const pose = poseAt(book, actorIndex, frameTimeNow());
      const key = {
        frame: frameId,
        x: keyUnit(pose.x, KEY_LIMITS.minX, KEY_LIMITS.maxX),
        y: keyUnit(pose.y, KEY_LIMITS.minY, KEY_LIMITS.maxY),
        scale: Math.round(clamp(Number(pose.scale) || 1, KEY_LIMITS.minScale, KEY_LIMITS.maxScale) * 100) / 100,
        rot: keyUnit(pose.rot, KEY_LIMITS.minRot, KEY_LIMITS.maxRot),
        flipX: pose.flipX === true,
      };
      const expression = expressionBefore(modelActor, keys, frames, frameId);
      if (expression) key.expression = expression;
      at = insertSpot(keys, frames, frameId);
      keys.splice(at, 0, key);
    }
    const key = keys[at];
    state.drag = {
      kind: resizing ? 'scale' : 'actor',
      actorIndex,
      actorId: modelActor.id,
      frameId,
      at,
      keys,
      start: p,
      last: p,
      moved: false,
      from: { x: Number(key.x) || 0, y: Number(key.y) || 0, scale: Number(key.scale) > 0 ? Number(key.scale) : 1 },
      dist: Math.max(1, Math.hypot(p.x - (Number(key.x) || 0), p.y - (Number(key.y) || 0))),
    };
    canvas.style.cursor = 'grabbing';
    paint();
  }

  /** Move the picked-up thing to the pointer, and show it there. */
  function dragTo(p) {
    const drag = state.drag;
    if (!drag) return;
    drag.last = p;
    if (drag.kind === 'strokes') {
      drag.moved = p.x !== drag.start.x || p.y !== drag.start.y;
    } else {
      const key = drag.keys[drag.at];
      if (!key) return;
      if (drag.kind === 'actor') {
        key.x = Math.round(clamp(drag.from.x + (p.x - drag.start.x), KEY_LIMITS.minX, KEY_LIMITS.maxX));
        key.y = Math.round(clamp(drag.from.y + (p.y - drag.start.y), KEY_LIMITS.minY, KEY_LIMITS.maxY));
      } else {
        const away = Math.hypot(p.x - (Number(key.x) || 0), p.y - (Number(key.y) || 0));
        const grown = (drag.from.scale * away) / drag.dist;
        key.scale = Math.round(clamp(grown, KEY_LIMITS.minScale, KEY_LIMITS.maxScale) * 100) / 100;
      }
      drag.moved = key.x !== drag.from.x || key.y !== drag.from.y || key.scale !== drag.from.scale;
    }
    paint();
  }

  /**
   * Let go: one command for the whole gesture, through api.run, so Undo takes
   * it back in one step. A press that went nowhere changes nothing.
   */
  function finishDrag() {
    const drag = state.drag;
    state.drag = null;
    canvas.style.cursor = state.tool === 'move' ? 'move' : 'crosshair';
    if (!drag) return;
    if (drag.kind === 'strokes') {
      const dx = Math.round(drag.last.x - drag.start.x);
      const dy = Math.round(drag.last.y - drag.start.y);
      if (!dx && !dy) {
        paint();
        return;
      }
      api.run(transformStrokes(api.editor.comic, api.pageId, api.objectId, drag.frameId, drag.indexes, { x: dx, y: dy }));
      refresh();
      return;
    }
    if (!drag.moved) {
      paint();
      return;
    }
    api.run(setActor(api.editor.comic, api.pageId, api.objectId, drag.actorId, { keys: drag.keys }));
    refresh();
  }

  // ---- pointer input ----

  const isFreehand = () => state.tool === 'pencil' || state.tool === 'brush' || state.tool === 'eraser';

  /** @param {PointerEvent} e */
  function onDown(e) {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    const rect = canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    if (api.isPlaying()) api.stop();
    const p = toStagePoint(e.clientX, e.clientY, rect);
    state.active = true;
    state.pointerId = e.pointerId;
    state.start = p;
    state.last = p;
    state.flat = [p.x, p.y];
    api.say('');
    try {
      canvas.setPointerCapture(e.pointerId);
    } catch {
      // No capture: the moves still arrive while the pointer is over the canvas.
    }
    if (state.tool === 'move') {
      startMove(p);
      e.preventDefault();
      return;
    }
    if (isFreehand()) {
      if (state.tool !== 'eraser') dot(p);
    } else {
      paint();
    }
    e.preventDefault();
  }

  /** @param {PointerEvent} e */
  function onMove(e) {
    if (!state.active || e.pointerId !== state.pointerId) return;
    const rect = canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const p = toStagePoint(e.clientX, e.clientY, rect);
    if (state.drag) {
      dragTo(p);
      e.preventDefault();
      return;
    }
    // The move tool never draws, even when it grabbed nothing.
    if (state.tool === 'move') {
      e.preventDefault();
      return;
    }
    if (isFreehand()) {
      // A frame cannot hold more points than this; the rest of the line stops.
      if (state.flat.length / 2 >= FLIP_LIMITS.maxPointsPerFrame) return;
      if (p.x === state.last.x && p.y === state.last.y) return;
      const tool = toolFor(state.tool);
      const color = state.tool === 'eraser' ? ERASER_TRAIL : state.color;
      segment(state.last.x, state.last.y, p.x, p.y, color, tool.width);
      state.flat.push(p.x, p.y);
      state.last = p;
      e.preventDefault();
      return;
    }
    const stroke = shapeStroke(state.tool, state.start, p, state.color);
    paint();
    drawFrame(c2d, { strokes: [stroke] }, fit);
    e.preventDefault();
  }

  /** @param {PointerEvent} e */
  function onUp(e) {
    if (!state.active) return;
    const pointerId = state.pointerId;
    state.active = false;
    state.pointerId = null;
    if (pointerId !== null) {
      try {
        canvas.releasePointerCapture(pointerId);
      } catch {
        // Already released.
      }
    }
    const rect = canvas.getBoundingClientRect();
    const end = e && typeof e.clientX === 'number' && rect.width && rect.height
      ? toStagePoint(e.clientX, e.clientY, rect)
      : state.last;
    if (state.drag) {
      if (end) state.drag.last = end;
      finishDrag();
      return;
    }
    // A press that grabbed nothing with the move tool is not a drawing.
    if (state.tool === 'move') {
      paint();
      return;
    }
    const frame = api.getFrame();
    state.flat = state.flat.slice();

    if (state.tool === 'eraser') {
      if (end) state.flat.push(end.x, end.y);
      const path = state.flat;
      state.flat = [];
      const hits = frame ? eraserHits(frame, path) : [];
      if (hits.length && frame) {
        api.run(removeStrokes(api.editor.comic, api.pageId, api.objectId, frame.id, hits));
      }
      paint();
      return;
    }

    let stroke = null;
    if (isFreehand()) {
      if (end && (end.x !== state.last.x || end.y !== state.last.y)) state.flat.push(end.x, end.y);
      stroke = freehandStroke(state.flat, state.tool, state.color);
    } else if (end && (end.x !== state.start.x || end.y !== state.start.y)) {
      stroke = shapeStroke(state.tool, state.start, end, state.color);
    }
    state.flat = [];
    paint();
    if (stroke && stroke.points.length >= 2 && frame) {
      api.run(addStroke(api.editor.comic, api.pageId, api.objectId, frame.id, stroke));
    }
  }

  /** @param {PointerEvent} e */
  function onCancel() {
    state.active = false;
    state.pointerId = null;
    state.flat = [];
    state.drag = null;
    paint();
  }

  canvas.addEventListener('pointerdown', onDown);
  canvas.addEventListener('pointermove', onMove);
  canvas.addEventListener('pointerup', onUp);
  canvas.addEventListener('pointercancel', onCancel);
  // A plain tap must not start a text selection or a drag.
  canvas.addEventListener('dragstart', (e) => e.preventDefault());

  const onResize = () => layout();
  window.addEventListener('resize', onResize);

  /**
   * Read the flipbook again, then draw it: the open frame, the ghosts either
   * side, and the actors at the open frame's time.
   */
  function refresh() {
    state.book = null;
    bookNow();
    state.drag = null;
    const near = neighbours();
    refreshGhosts(near.prev, near.next);
    const open = api.getFrame();
    refreshStrokeCache(open, typeof api.getIndex === 'function' ? api.getIndex() : state.cacheIndex);
    paint();
  }

  return {
    /** The open frame changed, or the flipbook did: draw it all again. */
    refresh,
    /**
     * Show the two frames either side of the open one: the previous frame in
     * blue, the next in green. Called with null, null to put both away.
     */
    showGhosts(prevFrame, nextFrame) {
      refreshGhosts(prevFrame, nextFrame);
      paint();
    },
    /** Show one frame while playing; the ghosts stay hidden (plan 5.1). */
    showFrame(frame) {
      const index = framesNow().indexOf(frame);
      refreshStrokeCache(frame, index);
      if (!paintBackground()) return;
      drawFrame(c2d, frame, fit);
    },
    /**
     * Paint the film at one moment: the frame showing, then its actors. The
     * strokes come from the hidden canvas (one blit a tick); only the actors
     * are drawn fresh, through draw.js's paintAt.
     */
    showPlayhead(filmMs) {
      state.filmMs = Math.max(0, Number(filmMs) || 0);
      const book = bookNow();
      if (!paintBackground()) return;
      if (book) {
        const index = frameShownAt(book.frames, book.fps, state.filmMs);
        if (!state.cacheReady || state.cacheIndex !== index) {
          refreshStrokeCache(book.frames[index] || null, index);
        }
        if (state.cacheReady) c2d.drawImage(ink, 0, 0);
      }
      paintActors(book, state.filmMs, null);
    },
    /** The actor under a stage point, or -1. */
    hitActor(x, y) {
      const book = bookNow();
      if (!book) return -1;
      return actorHits(book, x, y, frameTimeNow());
    },
    /** Turn the move tool on or off (off gives back the tool used before). */
    setMoveMode(on) {
      const move = on === true;
      state.tool = move ? 'move' : state.lastDrawTool;
      state.drag = null;
      if (move) api.say('Drag a drawing, or a sticker, to move it.');
      showPressed();
      paint();
    },
    setPlaying(on) {
      state.playing = on === true;
      layout(state.playing ? 'play' : 'draw');
      if (!state.playing) refresh();
    },
    setGhost(on) {
      state.ghostOn = on === true;
      const near = neighbours();
      refreshGhosts(near.prev, near.next);
      paint();
    },
    layout,
    retire() {
      canvas.removeEventListener('pointerdown', onDown);
      canvas.removeEventListener('pointermove', onMove);
      canvas.removeEventListener('pointerup', onUp);
      canvas.removeEventListener('pointercancel', onCancel);
      window.removeEventListener('resize', onResize);
      canvas.width = 0;
      canvas.height = 0;
      for (const under of [prevGhost, nextGhost, ink]) {
        under.width = 0;
        under.height = 0;
      }
      state.cacheReady = false;
      state.prevReady = false;
      state.nextReady = false;
      canvas.remove();
      box.remove();
    },
  };
}
