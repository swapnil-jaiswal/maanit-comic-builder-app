/**
 * Drawing package (plan item C1, M3): pencil, brush, line, box, circle and
 * eraser, so a child can draw with the mouse and change their mind with undo.
 *
 * The saved shape is the format's `drawing` object (docs/FORMAT.md section 1):
 * `strokes: [{ color, width, points }]` with each point 0 to 1000 across the
 * object's own box, so a drawing stretches with its box. Stroke width is in
 * page units.
 *
 * Every change goes through editor.stack.execute() with commands from
 * src/core/edits.js, one step per stroke, and stack.sealLast() after each so
 * two strokes never merge. This package only owns its own files
 * (src/packages/drawing/ and test/packages/drawing*.test.js).
 */
import * as fabric from 'fabric';
import { addObject, removeObject, updateObject } from '../../core/edits.js';
import { registry } from '../../core/registry.js';
import { renderers } from '../../core/renderers.js';
import { createObject } from '../../format/comic.js';
import { ellipsePoints, linePoints, rectPoints, round1, simplify } from './geometry.js';
import { planErase, planStroke, topmostDrawing } from './session.js';

/** The tools in the draw bar, in the order a child sees them. */
const TOOLS = [
  { id: 'pencil', label: 'Pencil', icon: '✏️', width: 6 },
  { id: 'brush', label: 'Brush', icon: '🖌️', width: 18 },
  { id: 'line', label: 'Line', icon: '📏', width: 6 },
  { id: 'rect', label: 'Box', icon: '⬜', width: 6 },
  { id: 'ellipse', label: 'Circle', icon: '⚪', width: 6 },
  { id: 'eraser', label: 'Eraser', icon: '🧽', width: 24 },
];

/** Swatches, black first (the colour a child reaches for most). */
const COLORS = [
  { color: '#000000', name: 'Black' },
  { color: '#e53935', name: 'Red' },
  { color: '#1e88e5', name: 'Blue' },
  { color: '#43a047', name: 'Green' },
  { color: '#fdd835', name: 'Yellow' },
  { color: '#8e24aa', name: 'Purple' },
  { color: '#fb8c00', name: 'Orange' },
  { color: '#6d4c41', name: 'Brown' },
];

/** Longest a freehand stroke may get before it stops collecting points. */
const MAX_STROKE_POINTS = 2000;
/** Ramer-Douglas-Peucker tolerance for freehand strokes, page units. */
const TOLERANCE = 1.5;
/** Eraser radius in page units (its stroke width is 24). */
const ERASER_RADIUS = 12;
/** The eraser never gets thinner than this, in page units, when zoomed in. */
const MIN_ERASER_RADIUS = 3;

/** @param {string} id tool id */
function toolFor(id) {
  return TOOLS.find((t) => t.id === id) || TOOLS[0];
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
  return new fabric.Polyline(
    points.map((p) => ({ x: p.x - minX, y: p.y - minY })),
    // left/top is the outer edge of the ink, half a stroke past the points.
    { ...shared, left: minX - stroke.width / 2, top: minY - stroke.width / 2 },
  );
}

/** A flat [x, y, ...] array as Fabric points. */
function toPoints(flat) {
  const out = [];
  for (let i = 0; i + 1 < flat.length; i += 2) out.push({ x: flat[i], y: flat[i + 1] });
  return out;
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
      parts.push(polylineFor(ctx.fabric, points, stroke));
    }
    // No update(): the core rebuilds a drawing when its strokes change, which
    // keeps this simple and lets Fabric cache the whole group as one picture.
    return ctx.fixedGroup(parts, w, h, { objectCaching: true });
  },
};

renderers.register(drawingRenderer);

const CSS = `
body.drawing-on .stage { margin-right: 148px; }
.drawing-bar {
  /* A column at the right of the screen, beside the page: it covers neither
     the page nor the page strip. */
  position: fixed;
  right: 10px;
  top: 70px;
  z-index: 50;
  display: flex;
  flex-direction: column;
  align-items: stretch;
  gap: 8px;
  width: 128px;
  max-height: calc(100vh - 190px);
  overflow-y: auto;
  padding: 10px;
  background: #ffffff;
  border: 3px solid #222222;
  border-radius: 18px;
  box-shadow: 0 8px 22px rgba(0, 0, 0, 0.28);
  font-family: system-ui, sans-serif;
}
.drawing-bar[hidden] { display: none; }
.drawing-row {
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.drawing-colors {
  display: grid;
  grid-template-columns: repeat(2, 46px);
  justify-content: center;
}
.drawing-btn {
  font: 600 18px/1 system-ui, sans-serif;
  min-height: 46px;
  min-width: 60px;
  padding: 0 14px;
  border: 2px solid #222222;
  border-radius: 12px;
  background: #f4f4f4;
  color: #111111;
  cursor: pointer;
}
.drawing-btn:hover { background: #e6f0ff; }
.drawing-btn[aria-pressed='true'] { background: #ffe680; color: #1d1d1d; border-width: 3px; }
.drawing-swatch {
  width: 46px;
  height: 46px;
  min-height: 46px;
  padding: 0;
  border: 2px solid #222222;
  border-radius: 50%;
  cursor: pointer;
}
.drawing-swatch[aria-pressed='true'] {
  border-width: 4px;
  box-shadow: 0 0 0 3px #ffe680;
}
.drawing-done { background: #d7f5d0; }
.drawing-done:hover { background: #c3efb9; }
`;

/** Give the child a short message in the app's own status bar. */
function say(text) {
  document.dispatchEvent(new CustomEvent('app-message', { detail: text }));
}

/** Everything drawing mode needs to remember while it is on. */
const mode = {
  editor: null,
  active: false,
  tool: TOOLS[0].id,
  color: COLORS[0].color,
  /** Flat page-unit points of the stroke being drawn. */
  points: [],
  start: null,
  preview: null,
  /** The drawing this session has been adding to, if any. */
  drawingId: null,
  /** True when ✅ Done was pressed, so the new drawing is selected after. */
  selectAfter: false,
  saved: null,
  bar: null,
  toolButtons: new Map(),
  swatches: new Map(),
};

/** A bar button with the shared class, so every button is big enough to hit. */
function barButton(label, extra) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = `drawing-btn${extra ? ` ${extra}` : ''}`;
  button.textContent = label;
  return button;
}

/** Show the pressed state of the tool and colour in the bar. */
function refreshPressed() {
  for (const [id, button] of mode.toolButtons) button.setAttribute('aria-pressed', String(id === mode.tool));
  for (const [color, button] of mode.swatches) button.setAttribute('aria-pressed', String(color === mode.color));
}

/**
 * Build the draw bar once. It is real HTML buttons, so it can be read by a
 * screen reader and pressed with the keyboard, and it never gets in the way
 * of the page because it is only shown in drawing mode.
 */
function buildBar() {
  const bar = document.createElement('div');
  bar.className = 'drawing-bar';
  bar.hidden = true;
  bar.setAttribute('role', 'toolbar');
  bar.setAttribute('aria-label', 'Drawing tools');

  const tools = document.createElement('div');
  tools.className = 'drawing-row';
  for (const tool of TOOLS) {
    const button = barButton(`${tool.icon} ${tool.label}`);
    button.dataset.drawingTool = tool.id;
    button.title = `${tool.label} (${tool.width > 20 ? 'rub out' : `${tool.width} thick`})`;
    button.addEventListener('click', () => {
      mode.tool = tool.id;
      refreshPressed();
    });
    mode.toolButtons.set(tool.id, button);
    tools.append(button);
  }

  const colors = document.createElement('div');
  colors.className = 'drawing-row drawing-colors';
  for (const { color, name } of COLORS) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'drawing-swatch';
    button.dataset.drawingColor = color;
    button.style.background = color;
    button.title = name;
    button.setAttribute('aria-label', name);
    button.addEventListener('click', () => {
      mode.color = color;
      // Picking a colour means "stop rubbing out".
      if (mode.tool === 'eraser') mode.tool = 'pencil';
      refreshPressed();
    });
    mode.swatches.set(color, button);
    colors.append(button);
  }

  const done = barButton('✅ Done', 'drawing-done');
  done.title = 'Finish drawing (Escape)';
  // Leave the tool through the app, so the tool strip stays in step.
  done.addEventListener('click', () => {
    mode.selectAfter = true;
    if (mode.editor && typeof mode.editor.leaveTool === 'function') mode.editor.leaveTool();
  });

  bar.append(tools, colors, done);
  document.body.append(bar);
  mode.bar = bar;
  refreshPressed();
  return bar;
}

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

/** The stroke being drawn, in page units, for the chosen tool. */
function strokePoints() {
  return mode.points.slice();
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

/** The shape between the drag start and the point just reached. */
function shapePoints(a, b) {
  if (mode.tool === 'line') return linePoints(a, b);
  if (mode.tool === 'rect') return rectPoints(a, b);
  return ellipsePoints(a, b);
}

/** Drop the temporary stroke from the canvas and free it. */
function clearPreview() {
  const canvas = canvasOf(mode.editor);
  if (mode.preview && canvas) {
    canvas.remove(mode.preview);
    mode.preview = null;
    canvas.requestRenderAll();
  }
  mode.preview = null;
}

/** Draw the stroke so far as a temporary Fabric object under the mouse. */
function showPreview() {
  const canvas = canvasOf(mode.editor);
  if (!canvas) return;
  const flat = strokePoints();
  if (flat.length < 2) return;
  const tool = toolFor(mode.tool);
  const color = mode.tool === 'eraser' ? '#9e9e9e' : mode.color;
  const points = toPoints(flat);
  let minX = Infinity;
  let minY = Infinity;
  for (const p of points) {
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
  }
  // Reuse one object while the child draws: freeing and remaking a picture on
  // every mouse move is what fills the old laptop's memory.
  if (points.length > 1 && mode.preview instanceof fabric.Polyline) {
    mode.preview.set({ points: points.map((p) => ({ x: p.x - minX, y: p.y - minY })) });
    mode.preview.setBoundingBox();
    const half = (mode.preview.strokeWidth || 0) / 2;
    mode.preview.set({ left: minX - half, top: minY - half });
    mode.preview.dirty = true;
    mode.preview.setCoords();
    // A page redraw clears the canvas; put the preview back if it went.
    if (!canvas.getObjects().includes(mode.preview)) canvas.add(mode.preview);
  } else {
    clearPreview();
    mode.preview = polylineFor(fabric, points, { color, width: tool.width });
    canvas.add(mode.preview);
  }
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
    say(e && e.message ? e.message : 'That did not work. Please try again.');
    return false;
  }
}

/**
 * Finish the stroke and save it as one undo step: the first stroke of a
 * session adds a new drawing, later strokes change the same one.
 * @param {number[]} flat page units
 */
function commitStroke(flat) {
  const editor = mode.editor;
  if (!editor || flat.length < 2) return;
  const page = editor.currentPage;
  const stroke = {
    color: mode.color,
    width: toolFor(mode.tool).width,
    points: flat.map((v) => round1(v)),
  };
  const object = mode.drawingId ? page.objects.find((o) => o.id === mode.drawingId && o.type === 'drawing') : null;
  const plan = planStroke(object || null, stroke, { centre: areaCentre() });
  if (!plan.ok) {
    say(plan.reason);
    return;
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
  if (!run(editor, command)) return;
  // A drawing the page refused never becomes the session's drawing.
  if (addedId) mode.drawingId = page.objects.some((o) => o.id === addedId) ? addedId : null;
  editor.stack.sealLast();
}

/**
 * Rub out every stroke of the session's drawing (or of the topmost drawing
 * under the eraser) that the rubbed path touches, as one undo step.
 * @param {number[]} flat eraser path, page units
 */
function eraseAt(flat) {
  const editor = mode.editor;
  if (!editor) return;
  const page = editor.currentPage;
  // The eraser keeps the same reach on screen at every zoom level.
  const zoom = editor.view && editor.view.zoom > 0 ? editor.view.zoom : 1;
  const radius = Math.max(MIN_ERASER_RADIUS, ERASER_RADIUS / zoom);
  const own = mode.drawingId ? page.objects.find((o) => o.id === mode.drawingId && o.type === 'drawing' && !o.locked) : null;
  // Use the session's own drawing only when the rub really touches it.
  let object = own;
  let plan = own ? planErase(own, flat, radius) : { changed: false };
  if (!plan.changed) {
    object = topmostDrawing(page, flat, radius);
    if (!object) return;
    plan = planErase(object, flat, radius);
  }
  if (!plan.changed) return;
  const command = plan.empty
    ? removeObject(editor.comic, page.id, object.id)
    : updateObject(editor.comic, page.id, object.id, { x: plan.box.x, y: plan.box.y, w: plan.box.w, h: plan.box.h, strokes: plan.strokes }, 'rub out');
  if (!run(editor, command)) return;
  if (plan.empty && mode.drawingId === object.id) mode.drawingId = null;
  editor.stack.sealLast();
}

/** @param {object} event */
function onDown(event) {
  if (!mode.active) return;
  const p = pagePoint(event);
  if (!p) return;
  mode.start = p;
  mode.points = [p.x, p.y];
  if (mode.tool !== 'eraser') showPreview();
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
  if (mode.tool === 'pencil' || mode.tool === 'brush' || mode.tool === 'eraser') {
    const n = mode.points.length;
    // A very long scribble is saved in pieces instead of filling memory, so
    // the line goes on without a gap.
    if (n / 2 >= MAX_STROKE_POINTS) {
      const lastX = mode.points[n - 2];
      const lastY = mode.points[n - 1];
      const flat = mode.points;
      clearPreview();
      if (mode.tool === 'eraser') eraseAt(flat);
      else commitStroke(simplify(flat, TOLERANCE));
      mode.points = [lastX, lastY, p.x, p.y];
      showPreview();
      return;
    }
    if (mode.points[n - 2] === p.x && mode.points[n - 1] === p.y) return;
    mode.points.push(p.x, p.y);
  } else {
    mode.points = shapePoints(mode.start, p);
  }
  showPreview();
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
  let flat = mode.points;
  if (mode.tool === 'eraser') {
    if (p) flat = flat.concat([p.x, p.y]);
  } else if (mode.tool === 'pencil' || mode.tool === 'brush') {
    if (p) flat = flat.concat([p.x, p.y]);
    flat = simplify(flat, TOLERANCE);
  } else if (p) {
    flat = shapePoints(start, p);
  }
  mode.start = null;
  mode.points = [];
  clearPreview();
  if (mode.tool === 'eraser') eraseAt(flat);
  else commitStroke(flat);
}

/**
 * Enter drawing mode: stop the canvas selecting or grabbing objects, show the
 * draw bar and listen for the mouse.
 * @param {import('../../core/editor.js').Editor} editor
 */
function enterDrawing(editor) {
  const canvas = canvasOf(editor);
  if (!canvas) {
    say('Drawing needs the page to be open. Please try again in a moment.');
    return;
  }
  if (!mode.bar) buildBar();
  mode.editor = editor;
  mode.active = true;
  mode.drawingId = null;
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
  // A button let go outside the page still ends the stroke.
  window.addEventListener('pointerup', onWindowUp);
  document.body.classList.add('drawing-on');
  mode.bar.hidden = false;
  refreshPressed();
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
  document.body.classList.remove('drawing-on');
  clearPreview();
  mode.start = null;
  mode.points = [];
  const saved = mode.saved;
  mode.saved = null;
  const drawingId = mode.drawingId;
  mode.drawingId = null;
  if (mode.bar) mode.bar.hidden = true;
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
 * @param {import('../../core/editor.js').Editor} editor
 * @returns {() => void}
 */
export function setup(editor) {
  injectStyle();
  if (!mode.bar) buildBar();
  const onClickWindow = () => refreshPressed();
  window.addEventListener('focus', onClickWindow);
  return () => {
    window.removeEventListener('focus', onClickWindow);
    leaveDrawing(editor);
    if (mode.bar) {
      mode.bar.remove();
      mode.bar = null;
    }
    mode.toolButtons.clear();
    mode.swatches.clear();
  };
}
