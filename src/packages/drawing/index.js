/**
 * Drawing package (plan item C1, M3, wave piece 20): pencil, brush, line, box,
 * circle, the shape tools, Fill, Pick, Mirror and the eraser, so a child can
 * draw with the mouse and change their mind with undo.
 *
 * The saved shape is the format's `drawing` object (docs/FORMAT.md section 1):
 * `strokes: [{ color, width, points, fill? }]` with each point 0 to 1000
 * across the object's own box, so a drawing stretches with its box. Stroke
 * width is in page units. `fill` is format 4 and only on a closed stroke.
 *
 * The bar itself is built by drawing/bar.js (piece 19); this file says what a
 * tapped tool means. The pure parts live beside it: shapes.js (point
 * generators), colours.js (palette, saved colours, eyedropper rule), fill.js
 * (closed strokes) and symmetry.js (mirror). Every saved change goes through
 * editor.stack.execute() with commands from src/core/edits.js, one step per
 * stroke, shape or fill, and stack.sealLast() after each so two never merge.
 */
import * as fabric from 'fabric';
import { addObject, removeObject, updateObject } from '../../core/edits.js';
import { registry } from '../../core/registry.js';
import { renderers } from '../../core/renderers.js';
import { comicBytes, recount } from '../../core/sizeBudget.js';
import { createObject } from '../../format/comic.js';
import { buildDrawingBar, PEN_SIZES } from './bar.js';
import { PALETTE, pickColour, saveColour, savedColours } from './colours.js';
import { planFill, strokeUnder } from './fill.js';
import { ellipsePoints, linePoints, rectPoints, round1, simplify } from './geometry.js';
import { planErase, planStroke, pageStrokes, topmostDrawing } from './session.js';
import {
  arrowPoints,
  heartPoints,
  polygonPoints,
  speedLines,
  starPoints,
  trianglePoints,
} from './shapes.js';

/**
 * The stroke width each tool draws with, in page units. For the pencil and
 * the brush this is the middle size (M); S halves it and L doubles it
 * (drawing/bar.js holds the three), so a child who never touches the size
 * buttons draws exactly the line they always drew.
 */
const WIDTHS = {
  pencil: 6,
  brush: 18,
  line: 6,
  rect: 6,
  ellipse: 6,
  star: 6,
  heart: 6,
  arrow: 6,
  triangle: 6,
  polygon: 6,
  speedlines: 5,
};

/**
 * The eight colours the first draw bar offered, kept as a promise and not as
 * code: the 24-colour palette in drawing/colours.js holds every one of them,
 * so a child who liked a colour never loses it. Nothing reads this list — the
 * bar draws the whole palette — but test/packages/drawing-colours.test.js
 * checks the promise against it, so it stays here where the old bar kept it.
 */
export const COLORS = [
  { color: '#000000', name: 'Black' },
  { color: '#e53935', name: 'Red' },
  { color: '#1e88e5', name: 'Blue' },
  { color: '#43a047', name: 'Green' },
  { color: '#fdd835', name: 'Yellow' },
  { color: '#8e24aa', name: 'Purple' },
  { color: '#fb8c00', name: 'Orange' },
  { color: '#6d4c41', name: 'Brown' },
];

/** The tools that follow the mouse and collect points as they go. */
const FREEHAND = ['pencil', 'brush'];

/** Longest a freehand stroke may get before it stops collecting points. */
const MAX_STROKE_POINTS = 2000;
/** Ramer-Douglas-Peucker tolerance for freehand strokes, page units. */
const TOLERANCE = 1.5;
/** The eraser never gets thinner than this, in page units. */
const MIN_ERASER_RADIUS = 3;

/**
 * The bar sits along the bottom and the page is kept clear of it (the height
 * is measured when the bar opens and again whenever it wraps), so the child
 * can draw on the bottom of the page too. The page strip is hidden while
 * drawing (DRAWING_BAR_CSS in drawing/bar.js). The bar scrolls rather than
 * growing past the window when the shapes menu is open. ✅ Done rides on the
 * row of tools, pushed to its right end, so it costs no row of its own.
 */
const CSS = `
.draw-done { margin-left: auto; }
.draw-bar { max-height: calc(100vh - 110px); overflow-y: auto; }
`;

/**
 * Give the child a short message in the app's own status bar. A failure (a
 * change the page refused, a drawing mode that cannot start) is sticky, so it
 * waits for ✖; a hint about how a tool works goes by itself (review 20).
 * @param {string} text
 * @param {{ sticky?: boolean }} [options]
 */
function say(text, { sticky = false } = {}) {
  document.dispatchEvent(new CustomEvent('app-message', {
    detail: sticky ? { message: text, sticky: true } : text,
  }));
}

/** Everything drawing mode needs to remember while it is on. */
const mode = {
  editor: null,
  active: false,
  tool: 'pencil',
  color: PALETTE[0].color,
  eraserSize: 24,
  /** S, M or L for the pencil and the brush (drawing/bar.js PEN_SIZES). */
  penSize: 'M',
  polygonSides: 6,
  mirror: false,
  /** Flat page-unit points of a freehand stroke. */
  points: [],
  /** One flat page-unit path per stroke a drag makes (shapes, speed lines). */
  paths: [],
  start: null,
  /** True while the stroke in progress came from a finger or a pen, not a mouse. */
  touchStroke: false,
  previews: [],
  /** The drawing this session has been adding to, if any. */
  drawingId: null,
  /** True when ✅ Done was pressed, so the new drawing is selected after. */
  selectAfter: false,
  saved: null,
  bar: null,
  /** Watches the bar's height so the page is remeasured when it wraps. */
  barSizer: null,
};

/**
 * The width a tool draws with now, in page units. Pencil and brush are
 * scaled by the size the child picked (S half, M as it is, L double); every
 * other tool has one width, so its size buttons never appear.
 * @param {string} id tool id @returns {number}
 */
function widthFor(id) {
  const base = WIDTHS[id] || 6;
  if (!FREEHAND.includes(id)) return base;
  const chosen = PEN_SIZES.find((entry) => entry.key === mode.penSize);
  return round1(base * (chosen ? chosen.scale : 1));
}

/**
 * The Fabric object for one stroke, in whatever space its points are in.
 * Fabric measures a polyline from the corner of its points, so the points are
 * shifted to start at (0, 0) and the object is placed at their corner: that
 * keeps the ink exactly where the model says.
 * @param {object} fabric the Fabric.js module
 * @param {{ x: number, y: number }[]} points
 * @param {object} stroke `{ color, width }`
 */
function polylineFor(fabric, points, stroke) {
  let minX = Infinity;
  let minY = Infinity;
  for (const p of points) {
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
  }
  const shared = {
    fill: '',
    stroke: stroke.color,
    strokeWidth: stroke.width,
    strokeLineCap: 'round',
    strokeLineJoin: 'round',
    selectable: false,
    evented: false,
    hoverCursor: 'default',
    objectCaching: false,
  };
  if (points.length === 1) {
    return new fabric.Circle({
      left: points[0].x - stroke.width / 2,
      top: points[0].y - stroke.width / 2,
      radius: stroke.width / 2,
      fill: stroke.color,
      strokeWidth: 0,
      selectable: false,
      evented: false,
      hoverCursor: 'default',
      objectCaching: false,
    });
  }
  const line = new fabric.Polyline(
    points.map((p) => ({ x: p.x - minX, y: p.y - minY })),
    // left/top is the outer edge of the ink, half a stroke past the points.
    { ...shared, left: minX - stroke.width / 2, top: minY - stroke.width / 2 },
  );
  return line;
}

/**
 * The fill under a closed stroke: a path through the same points, even-odd so
 * a scribble that crosses itself leaves holes, with no line of its own. It is
 * drawn before the line, so the line always stays on top of its own colour.
 * @param {object} fabric the Fabric.js module
 * @param {{ x: number, y: number }[]} points page box points
 * @param {string} hex `#rrggbb`
 */
function fillPathFor(fabric, points, hex) {
  // The path is built from its own corner and placed at that corner, the way
  // polylineFor places its line: a Path left at (0, 0) would paint its whole
  // shape in the drawing's top-left instead of under its outline.
  let minX = Infinity;
  let minY = Infinity;
  for (const p of points) {
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
  }
  const round = (v) => Math.round(v * 10) / 10;
  let data = '';
  for (let i = 0; i < points.length; i += 1) {
    const p = points[i];
    data += `${i === 0 ? 'M' : 'L'} ${round(p.x - minX)} ${round(p.y - minY)} `;
  }
  return new fabric.Path(`${data}Z`, {
    left: minX,
    top: minY,
    fill: hex,
    fillRule: 'evenodd',
    stroke: '',
    strokeWidth: 0,
    selectable: false,
    evented: false,
    hoverCursor: 'default',
    objectCaching: false,
  });
}

/** A flat [x, y, ...] array as Fabric points. */
function toPoints(flat) {
  const out = [];
  for (let i = 0; i + 1 < flat.length; i += 2) out.push({ x: flat[i], y: flat[i + 1] });
  return out;
}

/**
 * Halve a flat list of page-unit points, keeping the first and the last one.
 *
 * A mouse stroke that gets longer than MAX_STROKE_POINTS is saved in pieces so
 * the old laptop's memory never fills, and each piece is a drawing and an
 * Undo step of its own. A finger is faster than a mouse and its strokes are
 * longer, so on a phone that rule would turn one scribble into three drawings
 * and three Undo steps. Instead the points of a touch stroke are thinned out
 * (every other one dropped) and the stroke goes on as one line, which is the
 * plan's promise: one touch stroke, one saved path.
 * @param {number[]} flat [x, y, ...] in page units
 * @returns {number[]} a new list, at most about half as long
 */
export function thinStroke(flat) {
  if (!Array.isArray(flat)) return [];
  if (flat.length <= 6) return flat.slice();
  const out = [];
  for (let i = 0; i + 1 < flat.length; i += 4) out.push(flat[i], flat[i + 1]);
  const lastX = flat[flat.length - 2];
  const lastY = flat[flat.length - 1];
  if (out[out.length - 2] !== lastX || out[out.length - 1] !== lastY) out.push(lastX, lastY);
  return out;
}

/**
 * Did this stroke come from a finger or a pen rather than a mouse? Touch is
 * asked about the event's own pointer, never the user agent, so a laptop with
 * a mouse keeps every rule it has.
 * @param {object} event a Fabric TPointerEventInfo
 * @returns {boolean}
 */
function fromFinger(event) {
  const native = event && event.e;
  if (!native) return false;
  const type = typeof native.pointerType === 'string' ? native.pointerType : '';
  if (type) return type === 'touch' || type === 'pen';
  // Fabric is driven by TouchEvents on a phone (enablePointerEvents is off in
  // src/canvas/view.js), and a TouchEvent has no `pointerType` at all: it
  // carries lists of touches instead. A finger must still be a finger here,
  // or a long scribble is saved in pieces that a cancel cannot take back.
  return Array.isArray(native.touches) || Array.isArray(native.changedTouches);
}

/**
 * Throw away the stroke being drawn right now: the page keeps what it had, no
 * line appears and the Undo stack gains nothing.
 *
 * Two things call this: the browser cancelling the pointer (`pointercancel`,
 * which a phone sends when it takes the touch away for a call, a scroll or the
 * app switching), and a second finger arriving to pinch the page
 * (`comic:gesture-start`, from src/canvas/gestures.js). In both cases the
 * child did not mean to draw, so nothing of the stroke may be saved.
 * @returns {boolean} true when there was a stroke to throw away
 */
function dropStroke() {
  if (!mode.start) return false;
  mode.start = null;
  mode.points = [];
  mode.paths = [];
  mode.touchStroke = false;
  clearPreview();
  return true;
}

/**
 * The pointers touching the page right now, by id.
 *
 * Fabric is driven by touch events on a phone (`enablePointerEvents` is off in
 * src/canvas/view.js), so a second finger arrives as another `mouse:down`
 * after the pinch has already started. Counting the pointers here lets drawing
 * mode tell one finger from two, and two fingers move the page rather than
 * draw on it (src/canvas/gestures.js).
 * @type {Set<number>}
 */
const pointersDown = new Set();

/** Record a finger on the page, whatever element it landed on. */
function onAnyPointerDown(event) {
  if (!event) return;
  // A phone can lose a pointerup (iOS does when the app takes the touch), and
  // one stale id would make every later stroke look like a two-finger move.
  // The first finger of a new touch is marked primary: start counting again.
  if (event.isPrimary) pointersDown.clear();
  if (typeof event.pointerId === 'number') pointersDown.add(event.pointerId);
}

/** A finger left the page, or the browser took it away. */
function onAnyPointerUp(event) {
  if (event && typeof event.pointerId === 'number') pointersDown.delete(event.pointerId);
  if (pointersDown.size === 0) mode.touchStroke = false;
}

/** Are more than one fingers on the page, so it is being moved, not drawn on? */
function movingThePage() {
  return pointersDown.size > 1;
}

/** Forget every finger: the page was put away, or lost the focus. */
function forgetPointers() {
  pointersDown.clear();
  mode.touchStroke = false;
}

/**
 * A finger the browser took away: the stroke so far was never meant. The stroke
 * goes; the canvas keeps working, because the page now lets the last finger's
 * `up` through to Fabric (src/canvas/gestures.js), so Fabric re-arms itself.
 */
function onPointerGone() {
  if (!mode.active) return;
  forgetPointers();
  if (mode.start) dropStroke();
}

/** Two fingers are down, so the page is being moved: no stroke is wanted. */
function onGestureStart() {
  if (mode.active) dropStroke();
}

/** A stroke's fill colour, or '' when it has none (the format's own rule). */
function fillOf(stroke) {
  const fill = typeof stroke.fill === 'string' ? stroke.fill.trim().toLowerCase() : '';
  return /^#[0-9a-f]{6}$/.test(fill) ? fill : '';
}

/** @type {import('../../core/renderers.js').ObjectRenderer} */
const drawingRenderer = {
  type: 'drawing',

  create(object, ctx) {
    const w = Math.max(1, object.w);
    const h = Math.max(1, object.h);
    const parts = [];
    for (const stroke of object.strokes || []) {
      const points = toPoints(stroke.points).map((p) => ({ x: (p.x * w) / 1000, y: (p.y * h) / 1000 }));
      if (points.length === 0) continue;
      // The fill goes under the line, in the stroke's own place in the stack.
      const fill = fillOf(stroke);
      if (fill && points.length > 2) parts.push(fillPathFor(ctx.fabric, points, fill));
      parts.push(polylineFor(ctx.fabric, points, stroke));
    }
    // No update(): the core rebuilds a drawing when its strokes change, which
    // keeps this simple and lets Fabric cache the whole group as one picture.
    return ctx.fixedGroup(parts, w, h, { objectCaching: true });
  },
};

renderers.register(drawingRenderer);

/** @param {string} id */
function injectStyle() {
  if (document.getElementById('drawing-style')) return;
  const el = document.createElement('style');
  el.id = 'drawing-style';
  el.textContent = CSS;
  document.head.append(el);
}

/** The live Fabric canvas, or null before the canvas core has started. */
function canvasOf(editor) {
  return editor && editor.view && editor.view.canvas ? editor.view.canvas : null;
}

/**
 * A mouse position in page units. Fabric gives `scenePoint` already at the
 * canvas zoom, which is exactly the comic's page units.
 * @param {object} event a Fabric TPointerEventInfo
 */
function pagePoint(event) {
  const scene = event && event.scenePoint;
  let p;
  if (scene && Number.isFinite(scene.x) && Number.isFinite(scene.y)) p = { x: scene.x, y: scene.y };
  else {
    const native = event && event.e;
    const editor = mode.editor;
    if (!native || !editor || !editor.view) return null;
    p = editor.view.screenToPage({ x: native.clientX, y: native.clientY });
    if (!Number.isFinite(p.x) || !Number.isFinite(p.y)) return null;
  }
  // Ink stays on the page even if the mouse leaves it mid-stroke.
  const size = mode.editor && mode.editor.comic.page;
  if (size) p = { x: Math.max(0, Math.min(size.width, p.x)), y: Math.max(0, Math.min(size.height, p.y)) };
  return p;
}

/**
 * The middle of the drawing area, in page units. A new drawing has no box
 * yet, so a mirrored first stroke is flipped about this line: flipped about
 * its own middle it would come back on top of itself.
 * @returns {number} an x in page units
 */
function areaCentre() {
  const size = mode.editor && mode.editor.comic && mode.editor.comic.page;
  return size && Number.isFinite(size.width) && size.width > 0 ? size.width / 2 : 500;
}

/**
 * The page strokes of one drag, one flat path per stroke it makes. A shape
 * tool returns a single closed path; speed lines return one path per line;
 * a drag with no area or no length makes nothing.
 * @param {{ x: number, y: number }} a @param {{ x: number, y: number }} b
 * @returns {number[][]}
 */
function pathsFor(a, b) {
  switch (mode.tool) {
    case 'line':
      return [linePoints(a, b)];
    case 'rect':
      return [rectPoints(a, b)];
    case 'ellipse':
      return [ellipsePoints(a, b)];
    case 'star':
      return [starPoints(a, b)];
    case 'heart':
      return [heartPoints(a, b)];
    case 'arrow':
      return [arrowPoints(a, b)];
    case 'triangle':
      return [trianglePoints(a, b)];
    case 'polygon':
      return [polygonPoints(a, b, mode.polygonSides)];
    case 'speedlines':
      return speedLines(a, b);
    default:
      return [];
  }
}

/** Drop the temporary strokes from the canvas and free them. */
function clearPreview() {
  const canvas = canvasOf(mode.editor);
  if (canvas) {
    for (const view of mode.previews) canvas.remove(view);
    if (mode.previews.length) canvas.requestRenderAll();
  }
  mode.previews = [];
}

/**
 * Draw the strokes so far as temporary Fabric objects under the mouse. Only
 * the shape of them changes while the child drags, so the objects are made
 * once per drag and then moved: freeing and remaking a picture on every mouse
 * move is what fills the old laptop's memory.
 * @param {number[][]} paths page-unit flat paths
 */
function showPreview(paths) {
  const canvas = canvasOf(mode.editor);
  if (!canvas) return;
  const tool = mode.tool;
  const colour = tool === 'eraser' ? '#9e9e9e' : mode.color;
  const width = tool === 'eraser' ? mode.eraserSize * 2 : widthFor(tool);
  const flat = paths.filter((path) => path && path.length >= 4);
  if (flat.length === 0) {
    clearPreview();
    return;
  }
  if (mode.previews.length !== flat.length || !mode.previews.every((v) => v instanceof fabric.Polyline)) {
    clearPreview();
    for (let i = 0; i < flat.length; i += 1) {
      mode.previews.push(polylineFor(fabric, toPoints(flat[i]), { color: colour, width }));
      canvas.add(mode.previews[i]);
    }
  }
  flat.forEach((path, i) => {
    const points = toPoints(path);
    let minX = Infinity;
    let minY = Infinity;
    for (const p of points) {
      if (p.x < minX) minX = p.x;
      if (p.y < minY) minY = p.y;
    }
    const view = mode.previews[i];
    view.set({ points: points.map((p) => ({ x: p.x - minX, y: p.y - minY })) });
    if (typeof view.setBoundingBox === 'function') view.setBoundingBox();
    const half = (view.strokeWidth || 0) / 2;
    view.set({ left: minX - half, top: minY - half });
    view.dirty = true;
    if (typeof view.setCoords === 'function') view.setCoords();
    // A page redraw clears the canvas; put the preview back if it went.
    if (!canvas.getObjects().includes(view)) canvas.add(view);
  });
  canvas.requestRenderAll();
}

/**
 * Run a command, telling the child in plain words when the page refuses it
 * (a page that is already full of objects, for example).
 * @param {import('../../core/editor.js').Editor} editor
 * @param {object} command a command from src/core/edits.js
 * @returns {boolean} true when it ran
 */
function run(editor, command) {
  try {
    editor.stack.execute(command);
    return true;
  } catch (e) {
    say(e && e.message ? e.message : 'That did not work. Please try again.', { sticky: true });
    return false;
  }
}

/**
 * Finish the drag and save it as one undo step: the first stroke of a session
 * adds a new drawing, later strokes change the same one. A shape tool and a
 * mirrored drag both save several strokes, still as one undo step.
 * @param {number[][]} paths page units, one flat path per stroke
 */
function commitStrokes(paths) {
  const editor = mode.editor;
  if (!editor) return;
  const strokes = (paths || [])
    .filter((path) => path && path.length >= 4)
    .map((path) => ({
      color: mode.color,
      width: widthFor(mode.tool),
      points: path.map((v) => round1(v)),
    }));
  if (strokes.length === 0) return;
  const page = editor.currentPage;
  let ran = 0;
  for (const stroke of strokes) {
    const object = mode.drawingId
      ? page.objects.find((o) => o.id === mode.drawingId && o.type === 'drawing')
      : null;
    // The mirror axis comes from the drawing area, not from the stroke: a new
    // drawing has no box yet, so flipping about its own middle would land the
    // copy on the original (wave-fix: mirror a new drawing about the area's middle).
    const plan = planStroke(object || null, stroke, { mirror: mode.mirror, centre: areaCentre() });
    if (!plan.ok) {
      say(plan.reason);
      break;
    }
    const change = { x: plan.box.x, y: plan.box.y, w: plan.box.w, h: plan.box.h, strokes: plan.strokes };
    let addedId = null;
    let command;
    if (object) {
      command = updateObject(editor.comic, page.id, object.id, change, 'draw');
    } else {
      const fresh = createObject('drawing', change);
      addedId = fresh.id;
      command = addObject(editor.comic, page.id, fresh);
    }
    if (!run(editor, command)) break;
    // A drawing the page refused never becomes the session's drawing.
    if (addedId && page.objects.some((o) => o.id === addedId)) mode.drawingId = addedId;
    ran += 1;
  }
  if (ran > 0) editor.stack.sealLast();
}

/**
 * Rub out every stroke of the session's drawing (or of the topmost drawing
 * under the eraser) that the rubbed path touches, as one undo step. The
 * eraser's reach comes from the size the bar is set to.
 * @param {number[]} flat eraser path, page units
 */
function eraseAt(flat) {
  const editor = mode.editor;
  if (!editor) return;
  const page = editor.currentPage;
  // The bar's sizes are the eraser's reach in page units (12, 24, 48).
  const size = Math.max(MIN_ERASER_RADIUS, mode.eraserSize);
  const own = mode.drawingId ? page.objects.find((o) => o.id === mode.drawingId && o.type === 'drawing' && !o.locked) : null;
  // Use the session's own drawing only when the rub really touches it.
  let object = own;
  let plan = own ? planErase(own, flat, size) : { changed: false };
  if (!plan.changed) {
    object = topmostDrawing(page, flat, size);
    if (!object) return;
    plan = planErase(object, flat, size);
  }
  if (!plan.changed) return;
  const command = plan.empty
    ? removeObject(editor.comic, page.id, object.id)
    : updateObject(editor.comic, page.id, object.id, { x: plan.box.x, y: plan.box.y, w: plan.box.w, h: plan.box.h, strokes: plan.strokes }, 'rub out');
  if (!run(editor, command)) return;
  if (plan.empty && mode.drawingId === object.id) mode.drawingId = null;
  editor.stack.sealLast();
}

/**
 * Fill a closed stroke the child taps into: the topmost drawing with a closed
 * stroke under the tap, one undo step. A tap on empty space, or inside a line
 * that never closed, says what Fill needs in plain words.
 * @param {{ x: number, y: number }} p page units
 */
function fillAt(p) {
  const editor = mode.editor;
  if (!editor) return;
  const page = editor.currentPage;
  for (let i = page.objects.length - 1; i >= 0; i -= 1) {
    const object = page.objects[i];
    if (object.type !== 'drawing' || object.locked) continue;
    const index = strokeUnder(object, p);
    if (index < 0) continue;
    const plan = planFill(object, index, mode.color);
    if (!plan.ok) {
      say(plan.reason);
      return;
    }
    if (run(editor, updateObject(editor.comic, page.id, object.id, plan.patch, 'fill'))) editor.stack.sealLast();
    return;
  }
  say('Fill works inside a closed shape. Draw a shape, then tap inside it.');
}

/**
 * The page pixel under a tap, `[r, g, b, a]`, or null. One pixel, read from
 * the canvas the page is drawn on: cheap, and it reaches pictures and plain
 * page colour that no stroke covers.
 * @param {{ x: number, y: number }} p page units
 * @returns {number[]|null}
 */
function pixelAt(p) {
  const canvas = canvasOf(mode.editor);
  const el = canvas && canvas.lowerCanvasEl;
  const ctx = el && typeof el.getContext === 'function' ? el.getContext('2d') : null;
  if (!ctx) return null;
  const retina = typeof canvas.getRetinaScaling === 'function' ? canvas.getRetinaScaling() || 1 : 1;
  const vt = canvas.viewportTransform || [1, 0, 0, 1, 0, 0];
  const x = Math.round((vt[0] * p.x + vt[2] * p.y + vt[4]) * retina);
  const y = Math.round((vt[1] * p.x + vt[3] * p.y + vt[5]) * retina);
  if (!(x >= 0 && y >= 0 && x < el.width && y < el.height)) return null;
  try {
    const d = ctx.getImageData(x, y, 1, 1).data;
    return [d[0], d[1], d[2], d[3]];
  } catch {
    // A picture from another site makes the canvas unreadable: the strokes
    // still answer, so Pick works without the pixel.
    return null;
  }
}

/**
 * A drawing's strokes in page units, fill included.
 *
 * session.pageStrokes() turns the points into page units but leaves `fill`
 * behind (geometry.js toBox/fromBox carry colour and width only), and the
 * eyedropper has to see a fill to take its colour. fromBox maps one stroke to
 * one stroke in order, so the fill is put back by position. When geometry.js
 * carries `fill` itself, this becomes a direct call again.
 * @param {object} object a drawing object
 * @returns {{ color: string, width: number, points: number[], fill?: string }[]}
 */
function strokesWithFill(object) {
  const own = Array.isArray(object.strokes) ? object.strokes : [];
  return pageStrokes(object).map((stroke, i) => {
    const fill = fillOf(own[i] || {});
    return fill ? { ...stroke, fill } : stroke;
  });
}

/**
 * Take the colour under a tap: a fill first, then the nearest line, then the
 * page pixel (drawing/colours.js pickColour). A tap on nothing leaves the
 * colour as it was.
 * @param {{ x: number, y: number }} p page units
 */
function pickAt(p) {
  const editor = mode.editor;
  if (!editor) return;
  const strokes = [];
  for (const object of editor.currentPage.objects) {
    if (object.type !== 'drawing') continue;
    for (const stroke of strokesWithFill(object)) strokes.push(stroke);
  }
  const colour = pickColour({ strokes, x: p.x, y: p.y, pixel: pixelAt(p) });
  if (!colour) {
    say('Nothing to pick there. Tap on a colour you drew.');
    return;
  }
  mode.color = colour;
  syncBar();
}

/** @param {object} event */
function onDown(event) {
  if (!mode.active) return;
  // Two fingers are moving the page: a second finger arriving must not start
  // a stroke of its own (a pinch never draws a line).
  if (movingThePage()) {
    dropStroke();
    return;
  }
  const p = pagePoint(event);
  if (!p) return;
  if (mode.tool === 'fill') {
    fillAt(p);
    return;
  }
  if (mode.tool === 'pick') {
    pickAt(p);
    return;
  }
  mode.start = p;
  mode.touchStroke = fromFinger(event);
  if (FREEHAND.includes(mode.tool) || mode.tool === 'eraser') {
    mode.points = [p.x, p.y];
    mode.paths = [];
    if (mode.tool !== 'eraser') showPreview([mode.points]);
    return;
  }
  mode.points = [];
  mode.paths = pathsFor(p, p);
  showPreview(mode.paths);
}

/** @param {object} event */
function onMove(event) {
  if (!mode.active || !mode.start) return;
  // No button is down any more: the release was missed, so end the stroke.
  if (event && event.e && event.e.buttons === 0 && typeof event.e.pointerType === 'string' && event.e.pointerType === 'mouse') {
    onUp({});
    return;
  }
  const p = pagePoint(event);
  if (!p) return;
  if (FREEHAND.includes(mode.tool) || mode.tool === 'eraser') {
    // A very long scribble is saved in pieces instead of filling memory, so
    // the line goes on without a gap. A finger's stroke is never saved in
    // pieces (that would make several drawings and Undo steps out of one
    // scribble): its points are thinned out and it carries on as one line.
    if (mode.points.length / 2 >= MAX_STROKE_POINTS) {
      if (mode.touchStroke) {
        mode.points = thinStroke(mode.points);
      } else {
        const n = mode.points.length;
        const lastX = mode.points[n - 2];
        const lastY = mode.points[n - 1];
        const flat = mode.points;
        clearPreview();
        if (mode.tool === 'eraser') eraseAt(flat);
        else commitStrokes([simplify(flat, TOLERANCE)]);
        mode.points = [lastX, lastY, p.x, p.y];
        showPreview([mode.points]);
        return;
      }
    }
    const n = mode.points.length;
    if (mode.points[n - 2] === p.x && mode.points[n - 1] === p.y) return;
    mode.points.push(p.x, p.y);
    showPreview([mode.points]);
  } else {
    mode.paths = pathsFor(mode.start, p);
    showPreview(mode.paths);
  }
}

/**
 * The mouse button was let go somewhere, maybe off the page, where Fabric
 * does not report it. Finish the stroke at the last point it reached.
 */
function onWindowUp() {
  if (mode.active && mode.start) onUp({});
}

/** @param {object} event */
function onUp(event) {
  if (!mode.active || !mode.start) return;
  const start = mode.start;
  const p = pagePoint(event);
  if (mode.tool === 'eraser') {
    const flat = p ? mode.points.concat([p.x, p.y]) : mode.points;
    mode.start = null;
    mode.points = [];
    clearPreview();
    eraseAt(flat);
    return;
  }
  if (FREEHAND.includes(mode.tool)) {
    const flat = simplify(p ? mode.points.concat([p.x, p.y]) : mode.points, TOLERANCE);
    mode.start = null;
    mode.points = [];
    clearPreview();
    commitStrokes([flat]);
    return;
  }
  const paths = p ? pathsFor(start, p) : mode.paths;
  mode.start = null;
  mode.paths = [];
  clearPreview();
  commitStrokes(paths);
}

/** Push everything drawing mode knows into the bar, so it shows the truth. */
function syncBar() {
  if (!mode.bar || typeof mode.bar.refresh !== 'function') return;
  mode.bar.refresh({
    tool: mode.tool,
    color: mode.color,
    eraserSize: mode.eraserSize,
    penSize: mode.penSize,
    polygonSides: mode.polygonSides,
    mirror: mode.mirror,
  });
}

/**
 * What a tap in the bar means. Tool and colour choices never touch the comic,
 * so they cost no bytes and no undo step; keeping a colour is remembered in
 * this browser only (drawing/colours.js).
 * @param {object} patch one change from buildDrawingBar
 */
function onBarChange(patch) {
  if (!patch || typeof patch !== 'object') return;
  if (typeof patch.tool === 'string') mode.tool = patch.tool;
  if (typeof patch.color === 'string') mode.color = patch.color;
  if (typeof patch.eraserSize === 'number') mode.eraserSize = patch.eraserSize;
  if (typeof patch.penSize === 'string' && PEN_SIZES.some((entry) => entry.key === patch.penSize)) mode.penSize = patch.penSize;
  if (typeof patch.polygonSides === 'number') mode.polygonSides = patch.polygonSides;
  if (typeof patch.mirror === 'boolean') mode.mirror = patch.mirror;
  if (patch.keepColour) {
    saveColour(undefined, mode.color);
    // The saved row is the bar's own view, so hand the whole state back,
    // saved colours included (they are read after the save).
    mode.bar.refresh(stateNow());
    say('Saved! This colour stays in Saved for next time.');
  }
}

/** The bar's state, from what drawing mode knows. */
function stateNow() {
  let saved;
  try {
    saved = window.localStorage ? savedColours() : [];
  } catch {
    // A browser that blocks localStorage has no saved colours at all.
    saved = [];
  }
  return {
    tool: mode.tool,
    color: mode.color,
    eraserSize: mode.eraserSize,
    penSize: mode.penSize,
    polygonSides: mode.polygonSides,
    mirror: mode.mirror,
    savedColours: saved,
  };
}

/**
 * Build the draw bar once, through drawing/bar.js, and add the ✅ Done button
 * the bar leaves to the app. It rides on the bar's own row of tools (right
 * end), so it costs no row of its own. It is a real HTML button, so it can be
 * read by a screen reader and pressed with the keyboard.
 */
function buildBar() {
  const bar = buildDrawingBar(document, stateNow(), onBarChange);
  bar.hidden = true;
  const done = document.createElement('button');
  done.type = 'button';
  done.className = 'draw-btn draw-done';
  done.textContent = '✅ Done';
  done.title = 'Finish drawing (Escape)';
  // Leave the tool through the app, so the tool strip stays in step.
  done.addEventListener('click', () => {
    mode.selectAfter = true;
    if (mode.editor && typeof mode.editor.leaveTool === 'function') mode.editor.leaveTool();
  });
  (bar.toolRow || bar).append(done);
  document.body.append(bar);
  mode.bar = bar;
  return bar;
}

/**
 * How much of the window bottom the bar is covering right now, as CSS px, so
 * the page is never hidden under it. The bar's own height is the truth: it
 * grows when its rows wrap and shrinks when a row goes away, so this is read
 * again on every resize of the bar and of the window rather than once.
 */
function measureBar() {
  if (!mode.bar) return;
  if (mode.bar.hidden) {
    document.body.style.paddingBottom = '';
    return;
  }
  document.body.style.paddingBottom = `${mode.bar.offsetHeight + 12}px`;
}

/** Stop watching the bar for a new height. */
function forgetBarSize() {
  if (mode.barSizer) {
    mode.barSizer.disconnect();
    mode.barSizer = null;
  }
  window.removeEventListener('resize', measureBar);
}

/**
 * Enter drawing mode: stop the canvas selecting or grabbing objects, show the
 * draw bar and listen for the mouse.
 * @param {import('../../core/editor.js').Editor} editor
 */
function enterDrawing(editor) {
  const canvas = canvasOf(editor);
  if (!canvas) {
    say('Drawing needs the page to be open. Please try again in a moment.', { sticky: true });
    return;
  }
  if (!mode.bar) buildBar();
  mode.editor = editor;
  mode.active = true;
  mode.drawingId = null;
  // The bar remembers the tool and colour the child used last time; refresh
  // it from this session, so a colour picked with 💧 is still chosen.
  syncBar();
  mode.saved = {
    selection: canvas.selection,
    skipTargetFind: canvas.skipTargetFind,
    selected: editor.selection.slice(),
  };
  // Drawing mode owns the mouse: nothing can be picked up or box-selected.
  canvas.selection = false;
  canvas.skipTargetFind = true;
  canvas.discardActiveObject();
  editor.select([]);
  canvas.on('mouse:down', onDown);
  canvas.on('mouse:move', onMove);
  canvas.on('mouse:up', onUp);
  // A button let go outside the page still ends the stroke, and a finger the
  // browser takes away (`pointercancel`) or a second finger arriving to pinch
  // (`comic:gesture-start`, from src/canvas/gestures.js) throws it away.
  window.addEventListener('pointerup', onWindowUp);
  window.addEventListener('pointercancel', onPointerGone);
  window.addEventListener('comic:gesture-start', onGestureStart);
  // Counted on the way down, before a pinch swallows the events, so drawing
  // mode always knows how many fingers are on the page.
  window.addEventListener('pointerdown', onAnyPointerDown, true);
  window.addEventListener('pointerup', onAnyPointerUp, true);
  window.addEventListener('pointercancel', onAnyPointerUp, true);
  // A finger that is never reported up again: start counting from scratch.
  window.addEventListener('blur', forgetPointers);
  document.addEventListener('visibilitychange', forgetPointers);
  document.body.classList.add('drawing-on');
  mode.bar.hidden = false;
  // Room for the bar at the bottom of the window, so nothing hides under it,
  // and again every time the bar's rows wrap (a narrower window, the shapes
  // menu, a row appearing): the page keeps all the height it can have.
  forgetBarSize();
  measureBar();
  if (typeof ResizeObserver === 'function') {
    mode.barSizer = new ResizeObserver(() => measureBar());
    mode.barSizer.observe(mode.bar);
  }
  window.addEventListener('resize', measureBar);
}

/**
 * Leave drawing mode, put the canvas back as it was and select the drawing
 * this session made, so the child can move or resize it straight away.
 * @param {import('../../core/editor.js').Editor} editor
 */
function leaveDrawing(editor) {
  if (!mode.active) return;
  const canvas = canvasOf(editor);
  mode.active = false;
  if (canvas) {
    canvas.off('mouse:down', onDown);
    canvas.off('mouse:move', onMove);
    canvas.off('mouse:up', onUp);
  }
  window.removeEventListener('pointerup', onWindowUp);
  window.removeEventListener('pointercancel', onPointerGone);
  window.removeEventListener('comic:gesture-start', onGestureStart);
  window.removeEventListener('pointerdown', onAnyPointerDown, true);
  window.removeEventListener('pointerup', onAnyPointerUp, true);
  window.removeEventListener('pointercancel', onAnyPointerUp, true);
  window.removeEventListener('blur', forgetPointers);
  document.removeEventListener('visibilitychange', forgetPointers);
  pointersDown.clear();
  document.body.classList.remove('drawing-on');
  clearPreview();
  mode.start = null;
  mode.points = [];
  mode.paths = [];
  mode.touchStroke = false;
  const saved = mode.saved;
  mode.saved = null;
  const drawingId = mode.drawingId;
  mode.drawingId = null;
  if (mode.bar) mode.bar.hidden = true;
  forgetBarSize();
  document.body.style.paddingBottom = '';
  if (!canvas) return;
  if (saved) {
    canvas.selection = saved.selection;
    canvas.skipTargetFind = saved.skipTargetFind;
  } else {
    canvas.selection = true;
    canvas.skipTargetFind = false;
  }
  // Only ✅ Done selects the drawing; Escape and other tools leave the
  // selection clear (docs/FORMAT.md: Escape clears the selection).
  const selectAfter = mode.selectAfter;
  mode.selectAfter = false;
  if (!selectAfter) return;
  const page = editor.currentPage;
  const select = drawingId && page.objects.some((o) => o.id === drawingId) ? [drawingId] : (saved ? saved.selected : []);
  setTimeout(() => {
    const still = editor.currentPage.objects.some((o) => select.includes(o.id));
    if (still) editor.select(select);
  }, 0);
}

registry.register({
  id: 'draw',
  label: 'Draw',
  icon: '✏️',
  group: 'draw',
  shortcut: 'd',
  order: 10,
  // Drawing mode lives on the page's own Fabric canvas (canvasOf() above): it
  // cannot start before the canvas core has made one. src/main.js holds a
  // press made before then and starts the tool the moment the view exists
  // (piece phone_boot2, item 1).
  needsCanvas: true,
  activate(editor) {
    enterDrawing(editor);
  },
  deactivate(editor) {
    leaveDrawing(editor);
  },
});

/**
 * The draw bar. It follows the tool rather than the selection, so it lives
 * here and not in a popover: setup() builds it hidden and returns the
 * clean-up function the core calls when the package is unloaded.
 *
 * It also leaves one small read-only window on `globalThis` for the browser
 * test that reads the saved strokes, the zoom and the byte books. It writes
 * nothing, and it goes away when the package unloads.
 * @param {import('../../core/editor.js').Editor} editor
 * @returns {() => void}
 */
export function setup(editor) {
  injectStyle();
  if (!mode.bar) buildBar();
  globalThis.csDrawingDebug = {
    /** Every stroke of the current page's drawings, as the comic saves them. */
    strokes() {
      const out = [];
      for (const object of editor.currentPage.objects) {
        if (object.type !== 'drawing' || !Array.isArray(object.strokes)) continue;
        for (const stroke of object.strokes) out.push({ color: stroke.color, width: stroke.width, fill: stroke.fill, points: stroke.points.slice() });
      }
      return out.map((stroke) => {
        if (stroke.fill === undefined) delete stroke.fill;
        return stroke;
      });
    },
    /** The canvas zoom, so a test can turn page units into screen pixels. */
    zoom() {
      return editor.view && editor.view.zoom ? editor.view.zoom : 1;
    },
    /** How many bytes the comic thinks it is, and a fresh count of it. */
    bytes() {
      return { comic: comicBytes(editor.comic), recount: recount(editor.comic) };
    },
  };
  return () => {
    leaveDrawing(editor);
    delete globalThis.csDrawingDebug;
    if (mode.bar) {
      mode.bar.remove();
      mode.bar = null;
    }
  };
}
