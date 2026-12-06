/**
 * The drawing stage of the studio: one plain 2D canvas (never a second Fabric
 * canvas, so the "one live Fabric canvas" memory rule holds), the six tools,
 * the eight pens, and the ghost of the previous frame.
 *
 * The pure part (below the tools) is what the tests use: pointer to stage
 * units, a shape or a freehand line as a stroke the comic can keep, and the
 * eraser's hits. All limits come from src/format/flipbook.js.
 */

import { FLIP_LIMITS, FLIP_SIZES, PENS, STAGE } from '../../format/flipbook.js';
import { makeStroke } from './model.js';
import { ellipsePoints, linePoints, rectPoints, simplify, strokesHit } from '../drawing/geometry.js';
import { addStroke, removeStrokes } from './edits.js';
import { drawFrame, drawGhost, fitStage } from './draw.js';

/** The six tools, in the order a child sees them. Widths are stage units. */
export const STAGE_TOOLS = Object.freeze([
  Object.freeze({ id: 'pencil', label: 'Pencil', icon: '✏️', width: 6 }),
  Object.freeze({ id: 'brush', label: 'Brush', icon: '🖌️', width: 18 }),
  Object.freeze({ id: 'line', label: 'Line', icon: '📏', width: 6 }),
  Object.freeze({ id: 'rect', label: 'Box', icon: '⬜', width: 6 }),
  Object.freeze({ id: 'ellipse', label: 'Circle', icon: '⚪', width: 6 }),
  Object.freeze({ id: 'eraser', label: 'Eraser', icon: '🧽', width: 24 }),
]);

/** The name of each pen, in PENS order, for the swatch buttons. */
const PEN_NAMES = ['Black', 'Red', 'Blue', 'Green', 'Yellow', 'Purple', 'Orange', 'Brown'];

/** How far the eraser reaches, in stage units. */
const ERASER_RADIUS = 12;
/** How much a freehand line is shortened before it is saved, in stage units. */
const SIMPLIFY_TOLERANCE = 1.5;
/** The grey path the eraser shows while it rubs. */
const ERASER_TRAIL = '#9e9e9e';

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
 * Build the stage UI. The studio passes a small api (see studio.js); everything
 * the stage changes goes through it, so undo keeps working.
 * @param {object} options
 * @param {HTMLElement} options.toolsHost  left column: the six tools and eight pens
 * @param {HTMLElement} options.canvasHost middle column: the canvas, with the message line under it
 * @param {object} options.api the studio's little interface
 * @returns {object} { refresh, showFrame, setPlaying, setGhost, layout, retire }
 */
export function createStage({ toolsHost, canvasHost, api }) {
  ensureStyle();

  const canvas = document.createElement('canvas');
  canvas.className = 'flipbook-stage';
  const c2d = canvas.getContext('2d');
  /** The previous frame, drawn once per change and reused (plan section 7). */
  const ghost = document.createElement('canvas');
  const gctx = ghost.getContext('2d');
  /** Where the 1000 x 750 stage sits inside the canvas. */
  let fit = fitStage(1, 1);

  const box = document.createElement('div');
  box.className = 'flipbook-canvasbox';
  box.append(canvas);
  canvasHost.append(box);

  const state = {
    tool: STAGE_TOOLS[0].id,
    color: PENS[0],
    active: false,
    pointerId: null,
    start: null,
    last: null,
    flat: [],
    ghostOn: true,
    ghostReady: false,
    playing: false,
  };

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
      showPressed();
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
      // Picking a colour means "stop rubbing out".
      if (state.tool === 'eraser') state.tool = 'pencil';
      showPressed();
    });
    swatchButtons.set(color, b);
    swatches.append(b);
  });
  toolsHost.append(swatches);

  function showPressed() {
    for (const [id, b] of toolButtons) b.setAttribute('aria-pressed', String(id === state.tool));
    for (const [color, b] of swatchButtons) b.setAttribute('aria-pressed', String(color === state.color));
  }
  showPressed();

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

  /** Draw the open frame, with the ghost of the previous one under it. */
  function paint() {
    if (state.playing) return;
    if (!paintBackground()) return;
    if (state.ghostReady && state.ghostOn && !state.playing) {
      c2d.save();
      c2d.globalAlpha = 1;
      c2d.drawImage(ghost, 0, 0);
      c2d.restore();
    }
    drawFrame(c2d, api.getFrame(), fit);
  }

  /** The previous frame, faint and blue, drawn once into the hidden canvas. */
  function refreshGhost() {
    const frames = api.getFrames();
    const index = api.getIndex();
    const previous = index > 0 && frames[index - 1] ? frames[index - 1] : null;
    if (!state.ghostOn || !previous || !ghost.width || !ghost.height || !gctx) {
      state.ghostReady = false;
      return;
    }
    gctx.setTransform(1, 0, 0, 1, 0, 0);
    gctx.clearRect(0, 0, ghost.width, ghost.height);
    drawGhost(gctx, previous, fit);
    state.ghostReady = true;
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
   * Fit the largest 4:3 stage that the middle column has room for, with the
   * backing store capped whatever the screen's pixel ratio.
   */
  function layout() {
    const rect = canvasHost.getBoundingClientRect();
    const availW = Math.max(160, rect.width - 10);
    const availH = Math.max(140, rect.height - 40);
    let width = Math.round(Math.min(availW, (availH * 4) / 3));
    width = Math.max(160, Math.min(FLIP_SIZES.stageCanvasMaxWidth, width));
    const height = Math.max(120, Math.min(FLIP_SIZES.stageCanvasMaxHeight, Math.round((width * 3) / 4)));
    canvas.width = width;
    canvas.height = height;
    canvas.style.width = `${width}px`;
    canvas.style.height = `${height}px`;
    ghost.width = width;
    ghost.height = height;
    fit = fitStage(width, height);
    state.ghostReady = false;
    refreshGhost();
    paint();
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

  return {
    /** The open frame changed, or the flipbook did: draw it all again. */
    refresh() {
      if (state.playing) return;
      refreshGhost();
      paint();
    },
    /** Show one frame while playing; the ghost stays hidden (plan 5.1). */
    showFrame(frame) {
      if (!paintBackground()) return;
      drawFrame(c2d, frame, fit);
    },
    setPlaying(on) {
      state.playing = on === true;
      if (!state.playing) this.refresh();
    },
    setGhost(on) {
      state.ghostOn = on === true;
      refreshGhost();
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
      ghost.width = 0;
      ghost.height = 0;
      canvas.remove();
      box.remove();
    },
  };
}
