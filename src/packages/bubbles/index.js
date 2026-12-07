/**
 * Bubbles package (plan 2.1): seven bubble styles, joined bubbles, a bent
 * tail and the shared style popover for a bubble's words.
 *
 * Everything that changes the comic goes through editor.stack.execute() with
 * commands from src/core/edits.js, so undo works and the byte budget stays
 * exact (src/core/sizeBudget.js). The saved shape stays in the comic format
 * (docs/FORMAT.md): a `bubble` object with `style`, `tail: { x, y }` (relative
 * to the object's top-left, page units), the optional v4 fields `joinId`,
 * `tailBend` and `box`, and the shared text fields.
 *
 * The drawing itself is pure geometry from ./shape.js (styles, dashes, join
 * bands, bent tails) and src/core/textLook.js (letters, box shapes), so what
 * the editor shows is what the PDF, print and the reader draw.
 */
import { addObject, updateObject } from '../../core/edits.js';
import { registry } from '../../core/registry.js';
import { renderers } from '../../core/renderers.js';
import { createObject, newId } from '../../format/comic.js';
import { canvasMeasure, fontSizeFor, needsLetterWrap } from '../../core/textFit.js';
import { boxPath, lookPatch, textOptions } from '../../core/textLook.js';
import { BUBBLE_PRESETS, applyPreset } from '../captions/presets.js';
import { currentDock } from '../../ui/dock.js';
import {
  bubblePath, bubbleStroke, bubbleTextRule, joinPath, normalizeTail, textBox,
} from './shape.js';

const STROKE = 6;
const TAIL_SIZE = 36;
const TAIL_COLOR = '#1d6ff2';
const BEND_COLOR = '#e8590c';
/** How far a bend of 1 pushes the tail sideways, in page units (shape.js). */
const BEND_UNITS = 40;
/**
 * The bend dot sits this far beside the tail tip even when the tail is
 * straight: far enough that it never sits inside the tail dot's own hit area
 * (TAIL_SIZE), at any zoom, and near enough to read as part of the tail.
 */
const BEND_PAD = 90;
/** How many bubbles one join may hold (LOOK_LIMITS.maxJoined). */
const MAX_JOIN = 4;
/**
 * How near the nearest other bubble has to be for a lone selected bubble to
 * join it, as a multiple of that bubble's own longer side. Further away is
 * another part of the page, not a neighbour, and the child is asked to pick
 * two bubbles instead.
 */
const JOIN_REACH = 1.5;

/** Measure functions are cheap to reuse, one per font family. */
const measures = new Map();

/** @param {string} family CSS font-family */
function measureFor(family) {
  if (!measures.has(family)) measures.set(family, canvasMeasure(family));
  return measures.get(family);
}

/**
 * The font size to draw with: the object's own, or the biggest size that
 * fits the text box.
 * @param {object} object
 * @param {{ width: number, height: number, min: number, max: number, lineHeight: number }} rule
 * @param {string} family
 */
function fontSizeOf(object, rule, family) {
  return fontSizeFor(String(object.text || ''), rule, object.fontSize, measureFor(family));
}

/**
 * A stable number for an object id, so a scream's spikes are the same every
 * time the page is drawn (and in print and in the reader).
 * @param {string} id
 * @returns {number} a positive 32-bit integer
 */
function seedOf(id) {
  const text = String(id === undefined || id === null ? '' : id);
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/** @param {number} v @param {number} lo @param {number} hi */
function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

/**
 * The other bubble one joined bubble is joined to, but only for the bubble
 * that draws the band: the first of the group in stacking order, so the band
 * is drawn once and always behind the bubbles it links.
 *
 * A join is 2 to 4 bubbles (docs/FORMAT.md). A group of one, or of five and
 * more, is "drawn apart": the format still accepts the file, it just never
 * draws a connector for it, so a saved page with a fifth bubble sharing the
 * joinId does not come back with a band between the first two.
 * @param {import('../../core/renderers.js').RenderContext} ctx
 * @param {object} object
 * @returns {object | null}
 */
function bandPartner(ctx, object) {
  if (!object.joinId || !ctx.comic) return null;
  for (const page of ctx.comic.pages) {
    if (!Array.isArray(page.objects) || !page.objects.some((o) => o.id === object.id)) continue;
    const group = page.objects.filter((o) => o.type === 'bubble' && o.joinId === object.joinId);
    if (group.length < 2 || group.length > MAX_JOIN || group[0].id !== object.id) return null;
    return group[1];
  }
  return null;
}

/**
 * The thick band between two joined bubbles, in this bubble's own box
 * coordinates (the group is placed at the object's x and y).
 * @param {import('../../core/renderers.js').RenderContext} ctx
 * @param {object} object
 * @param {object} partner
 * @returns {object} a Fabric path
 */
function joinBand(ctx, object, partner) {
  const { fabric } = ctx;
  const w = Math.max(1, object.w);
  const h = Math.max(1, object.h);
  const d = joinPath(
    { x: 0, y: 0, w, h },
    { x: partner.x - object.x, y: partner.y - object.y, w: partner.w, h: partner.h },
  );
  return new fabric.Path(d, {
    left: 0,
    top: 0,
    fill: object.stroke || '#000000',
    strokeWidth: 0,
    objectCaching: false,
    selectable: false,
    evented: false,
    hoverCursor: 'default',
  });
}

/**
 * The parts of a bubble, drawn in the box (0, 0)-(w, h).
 * @param {import('../../core/renderers.js').RenderContext} ctx
 * @param {object} object
 * @param {{ x: number, y: number }} tail
 * @param {number} [bend] the bend being dragged, when it differs from the model
 * @returns {object[]} Fabric objects, band first and text last
 */
function bubbleParts(ctx, object, tail, bend) {
  const { fabric } = ctx;
  const w = Math.max(1, object.w);
  const h = Math.max(1, object.h);
  const style = object.style;
  const parts = [];
  const partner = bandPartner(ctx, object);
  if (partner) parts.push(joinBand(ctx, object, partner));

  // A story box is a plain frame: the narrator's own box shape, no tail.
  const d = style === 'narrator'
    ? boxPath(object.box || 'square', w, h, object.id).d
    : bubblePath(style, w, h, tail, {
      seed: seedOf(object.id),
      bend: Number.isFinite(bend) ? bend : (Number.isFinite(object.tailBend) ? object.tailBend : 0),
    });
  const border = Number.isFinite(object.borderWidth) ? clamp(object.borderWidth, 0, 16) : STROKE;
  const dash = bubbleStroke(style).dash;
  const path = new fabric.Path(d, {
    left: 0,
    top: 0,
    fill: object.fill,
    stroke: border === 0 ? null : object.stroke,
    strokeWidth: border,
    strokeLineJoin: 'round',
    strokeLineCap: 'round',
    ...(dash && border > 0 ? { strokeDashArray: dash.slice() } : {}),
    objectCaching: false,
    selectable: false,
    evented: false,
    hoverCursor: 'default',
  });
  parts.push(path);

  const box = textBox(style, w, h);
  const family = ctx.fontFamily(object.font);
  const rule = bubbleTextRule(style, w, h);
  const fontSize = fontSizeOf(object, rule, family);
  const words = String(object.text || '');
  const text = new fabric.Textbox(words, {
    left: box.x,
    top: box.y,
    width: box.width,
    fontFamily: family,
    fontSize,
    // Very long words ("NOOOOO!") wrap by letter instead of spilling out.
    splitByGrapheme: needsLetterWrap(words, box.width, fontSize, measureFor(family)),
    fill: object.color,
    textAlign: object.align,
    lineHeight: rule.lineHeight,
    ...textOptions(object, fontSize),
    objectCaching: false,
    selectable: false,
    evented: false,
    hoverCursor: 'default',
  });
  parts.push(text);
  return parts;
}

/**
 * Replace a group's parts with freshly built ones for the same box.
 * The group keeps its own width and height, so a tail that sticks out never
 * changes the object's size.
 * @param {object} view the Fabric group
 * @param {object} object model object
 * @param {{ x: number, y: number }} tail
 * @param {number} [bend] a bend being dragged
 */
function repaint(view, object, tail, bend) {
  const w = Math.max(1, object.w);
  const h = Math.max(1, object.h);
  view.comicCtx.replaceGroupParts(view, bubbleParts(view.comicCtx, object, tail, bend), w, h);
}

/**
 * Where the bend dot is drawn for a given bend of a bubble, in the bubble's
 * own box coordinates: beside the tail tip, on the perpendicular of the tail.
 * @param {object} object
 * @param {number} bend -1..1
 * @returns {{ x: number, y: number }}
 */
function bendDotAt(object, bend) {
  const w = Math.max(1, object.w);
  const h = Math.max(1, object.h);
  const tail = normalizeTail(object.tail, w, h);
  const dx = tail.x - w / 2;
  const dy = tail.y - h / 2;
  const len = Math.hypot(dx, dy);
  if (len < 0.001) return tail;
  const amount = BEND_PAD + BEND_UNITS * clamp(bend, -1, 1);
  return { x: tail.x - (dy / len) * amount, y: tail.y + (dx / len) * amount };
}

/**
 * The control a child drags to move the tail. It sits at the tail point and
 * only records the new tail; the model is saved by renderer.toPatch() when
 * the core reports the change.
 * @param {object} fabric the Fabric.js module
 */
function tailControl(fabric) {
  return new fabric.Control({
    x: 0,
    y: 0,
    offsetX: 0,
    offsetY: 0,
    sizeX: TAIL_SIZE,
    sizeY: TAIL_SIZE,
    cursorStyle: 'move',
    actionName: 'tail',
    positionHandler(dim, finalMatrix, fabricObject) {
      // Like Fabric's own handles: a position from -0.5 to 0.5 across the
      // object, times its on-screen size, through the object's screen matrix.
      const tail = fabricObject.comicTail || fabricObject.comicObject.tail || { x: 0, y: 0 };
      const point = new fabric.Point(
        (tail.x / fabricObject.width - 0.5) * dim.x,
        (tail.y / fabricObject.height - 0.5) * dim.y,
      );
      return point.transform(finalMatrix);
    },
    actionHandler(eventData, transform, x, y) {
      const target = transform.target;
      const inverse = fabric.util.invertTransform(target.calcTransformMatrix());
      const local = new fabric.Point(x, y).transform(inverse);
      target.comicTail = {
        x: Math.round((local.x + target.width / 2) * 10) / 10,
        y: Math.round((local.y + target.height / 2) * 10) / 10,
      };
      repaint(target, target.comicObject, target.comicTail, target.comicBend);
      return true;
    },
    render(ctx, left, top) {
      ctx.save();
      ctx.translate(left, top);
      ctx.beginPath();
      ctx.arc(0, 0, 9, 0, Math.PI * 2);
      ctx.fillStyle = '#ffffff';
      ctx.fill();
      ctx.lineWidth = 2.5;
      ctx.strokeStyle = TAIL_COLOR;
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(0, 0, 3, 0, Math.PI * 2);
      ctx.fillStyle = TAIL_COLOR;
      ctx.fill();
      ctx.restore();
    },
  });
}

/**
 * The second handle: the bend dot. Pushing it sideways curves the tail, and the
 * bend it leaves in `target.comicBend` is saved by toPatch() on mouse up.
 * @param {object} fabric the Fabric.js module
 */
function bendControl(fabric) {
  const bendOf = (fabricObject) => {
    if (Number.isFinite(fabricObject.comicBend)) return fabricObject.comicBend;
    const saved = fabricObject.comicObject.tailBend;
    return Number.isFinite(saved) ? saved : 0;
  };
  return new fabric.Control({
    x: 0,
    y: 0,
    offsetX: 0,
    offsetY: 0,
    sizeX: TAIL_SIZE,
    sizeY: TAIL_SIZE,
    cursorStyle: 'crosshair',
    actionName: 'bend',
    positionHandler(dim, finalMatrix, fabricObject) {
      const at = bendDotAt(fabricObject.comicObject, bendOf(fabricObject));
      const point = new fabric.Point(
        (at.x / fabricObject.width - 0.5) * dim.x,
        (at.y / fabricObject.height - 0.5) * dim.y,
      );
      return point.transform(finalMatrix);
    },
    actionHandler(eventData, transform, x, y) {
      const target = transform.target;
      const object = target.comicObject;
      const inverse = fabric.util.invertTransform(target.calcTransformMatrix());
      const local = new fabric.Point(x, y).transform(inverse);
      const w = Math.max(1, object.w);
      const h = Math.max(1, object.h);
      const tail = normalizeTail(object.tail, w, h);
      const dx = tail.x - w / 2;
      const dy = tail.y - h / 2;
      const len = Math.hypot(dx, dy);
      if (len < 0.001) return false;
      // How far the pointer is along the tail's perpendicular, past the dot's
      // resting place: a bend of 1 is BEND_UNITS of that.
      const along = ((local.x + target.width / 2) - tail.x) * (-dy / len)
        + ((local.y + target.height / 2) - tail.y) * (dx / len);
      let bend = Math.round(clamp((along - BEND_PAD) / BEND_UNITS, -1, 1) * 100) / 100;
      if (Math.abs(bend) < 0.02) bend = 0;
      target.comicBend = bend;
      repaint(target, object, target.comicTail || tail, bend);
      return true;
    },
    render(ctx, left, top) {
      ctx.save();
      ctx.translate(left, top);
      ctx.beginPath();
      ctx.arc(0, 0, 9, 0, Math.PI * 2);
      ctx.fillStyle = '#ffffff';
      ctx.fill();
      ctx.lineWidth = 2.5;
      ctx.strokeStyle = BEND_COLOR;
      ctx.stroke();
      // A tiny curved mark, so the dot says "the tail bends here".
      ctx.beginPath();
      ctx.moveTo(-4, 2);
      ctx.quadraticCurveTo(0, -5, 4, 2);
      ctx.lineWidth = 3;
      ctx.stroke();
      ctx.restore();
    },
  });
}

/** @type {import('../../core/renderers.js').ObjectRenderer} */
const bubbleRenderer = {
  type: 'bubble',

  create(object, ctx) {
    const { fabric } = ctx;
    const w = Math.max(1, object.w);
    const h = Math.max(1, object.h);
    // An empty group first, so Fabric's layout never recentres the parts and
    // the group stays exactly w x h whatever the tail does.
    const group = new fabric.Group([], {
      layoutManager: new fabric.LayoutManager(new fabric.FixedLayout()),
      width: w,
      height: h,
      subTargetCheck: false,
      objectCaching: false,
    });
    group.comicCtx = ctx;
    group.comicObject = object;
    group.comicTail = null;
    group.comicBend = null;
    // A story box has no tail, so it has neither of the two tail handles.
    if (object.style !== 'narrator') {
      group.controls = { ...group.controls, tail: tailControl(fabric), bend: bendControl(fabric) };
    }
    group.add(...bubbleParts(ctx, object, normalizeTail(object.tail, w, h)));
    return group;
  },

  update(view, object, ctx) {
    view.comicCtx = ctx;
    view.comicObject = object;
    // The model is the truth again now: a saved tail lives in the comic.
    view.comicTail = null;
    view.comicBend = null;
    if (object.style === 'narrator') {
      // A story box that was a talk bubble keeps no tail handles.
      if (view.controls && (view.controls.tail || view.controls.bend)) {
        view.controls = { ...view.controls };
        delete view.controls.tail;
        delete view.controls.bend;
      }
    } else if (view.controls && !view.controls.tail && ctx.fabric) {
      view.controls = {
        ...view.controls,
        tail: tailControl(ctx.fabric),
        bend: bendControl(ctx.fabric),
      };
    }
    repaint(view, object, normalizeTail(object.tail, object.w, object.h));
  },

  toPatch(view) {
    const patch = {};
    if (view.comicTail) patch.tail = { x: view.comicTail.x, y: view.comicTail.y };
    if (Number.isFinite(view.comicBend)) {
      // A straight tail is the default and is not written at all.
      patch.tailBend = view.comicBend === 0 ? undefined : view.comicBend;
    }
    return patch;
  },
};

renderers.register(bubbleRenderer);

/**
 * Add a speech bubble centred on the page, or just above the one selected
 * thing, and select it.
 * @param {import('../../core/editor.js').Editor} editor
 */
export function addBubble(editor) {
  const { comic } = editor;
  const page = editor.currentPage;
  const w = Math.min(420, comic.page.width - 20);
  const h = Math.min(260, comic.page.height - 20);
  const chosen = editor.selection
    .map((id) => page.objects.find((o) => o.id === id))
    .filter(Boolean);
  let x = (comic.page.width - w) / 2;
  let y = (comic.page.height - h) / 2;
  if (chosen.length === 1) {
    x = chosen[0].x + chosen[0].w / 2 - w / 2;
    y = chosen[0].y - h - 30;
  }
  x = Math.round(Math.max(10, Math.min(x, comic.page.width - w - 10)));
  y = Math.round(Math.max(10, Math.min(y, comic.page.height - h - 10)));
  const bubble = createObject('bubble', {
    text: 'Hello!',
    w,
    h,
    x,
    y,
    // The tail starts below the box, pointing down-left, like a speaker.
    tail: { x: 80, y: h + 70 },
  });
  editor.stack.execute(addObject(comic, page.id, bubble));
  editor.select([bubble.id]);
  return bubble;
}

registry.register({
  id: 'bubble',
  label: 'Bubble',
  icon: '💬',
  group: 'add',
  shortcut: 'b',
  order: 10,
  oneShot: true,
  activate(editor) {
    addBubble(editor);
  },
});

/** The seven styles, in the order a child sees them (plan 2.1). */
const STYLES = [
  { style: 'speech', icon: '💬', label: 'Talk' },
  { style: 'whisper', icon: '🤫', label: 'Whisper' },
  { style: 'thought', icon: '💭', label: 'Think' },
  { style: 'shout', icon: '📢', label: 'Shout' },
  { style: 'scream', icon: '😱', label: 'Scream' },
  { style: 'robot', icon: '🤖', label: 'Robot' },
  { style: 'narrator', icon: '📜', label: 'Story box' },
];

const CSS = `
.bubbles-pop {
  position: fixed;
  z-index: 40;
  display: flex;
  flex-direction: column;
  gap: 8px;
  max-width: 900px;
  padding: 10px;
  background: #ffffff;
  border: 3px solid #222222;
  border-radius: 16px;
  box-shadow: 0 6px 18px rgba(0, 0, 0, 0.25);
  font-family: system-ui, sans-serif;
}
.bubbles-pop[hidden] { display: none; }
.bubbles-row {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
.bubbles-btn {
  font: 600 18px/1 system-ui, sans-serif;
  min-height: 46px;
  padding: 0 10px;
  border: 2px solid #222222;
  border-radius: 12px;
  background: #f4f4f4;
  color: #111111;
  cursor: pointer;
}
.bubbles-btn:hover { background: #e6f0ff; }
.bubbles-btn.bubbles-on, .bubbles-btn[aria-pressed='true'] { background: #ffe680; color: #1a1a1a; border-width: 3px; }
.bubbles-btn[disabled] { opacity: 0.45; cursor: default; }
.bubbles-look-pop {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  padding-top: 8px;
  border-top: 2px dashed #bbbbbb;
}
.bubbles-look-pop[hidden] { display: none; }
`;

function injectStyle() {
  if (document.getElementById('bubbles-style')) return;
  const el = document.createElement('style');
  el.id = 'bubbles-style';
  el.textContent = CSS;
  document.head.append(el);
}

/**
 * A button at least 44 px tall with an emoji and one word.
 * @param {string} className
 * @param {string} text
 * @param {string} title a full sentence, for the tooltip
 */
function button(className, text, title) {
  const el = document.createElement('button');
  el.type = 'button';
  el.className = `bubbles-btn ${className}`;
  el.textContent = text;
  el.title = title;
  // Keep the canvas selection while pressing the button.
  el.addEventListener('mousedown', (event) => event.preventDefault());
  return el;
}

/**
 * The bubble toolbar: the seven styles, Join / Unjoin, and the style popover.
 * It follows the selection: it shows while at least one bubble is selected.
 * @param {import('../../core/editor.js').Editor} editor
 * @returns {() => void} removes the toolbar and its listeners
 */
export function setup(editor) {
  injectStyle();
  const panel = document.createElement('div');
  panel.className = 'bubbles-pop';
  panel.hidden = true;
  panel.setAttribute('role', 'toolbar');
  panel.setAttribute('aria-label', 'Bubble style');

  /** The bubbles of the current page that are selected. */
  const chosen = () => {
    const page = editor.currentPage;
    return editor.selection
      .map((id) => page.objects.find((o) => o.id === id))
      .filter((o) => o && o.type === 'bubble');
  };

  // ---- the seven styles -------------------------------------------------
  const styleRow = document.createElement('div');
  styleRow.className = 'bubbles-row';
  /** @type {Map<string, HTMLButtonElement>} */
  const styleButtons = new Map();
  for (const { style, icon, label } of STYLES) {
    const el = button('bubbles-style', `${icon} ${label}`, `${label}: a bubble that ${label === 'Story box' ? 'tells the story, with no tail' : `speaks like a ${label.toLowerCase()}`}.`);
    el.dataset.style = style;
    el.addEventListener('click', () => {
      const bubbles = chosen().filter((o) => o.style !== style);
      if (bubbles.length === 0) return;
      const pageId = editor.currentPage.id;
      editor.stack.transaction('bubble style', () => {
        for (const bubble of bubbles) {
          editor.stack.execute(updateObject(editor.comic, pageId, bubble.id, { style }, 'bubble style'));
        }
      });
    });
    styleRow.append(el);
    styleButtons.set(style, el);
  }
  panel.append(styleRow);

  // ---- join and unjoin --------------------------------------------------
  const actionRow = document.createElement('div');
  actionRow.className = 'bubbles-row';

  /** How far apart two bubbles' centres are, in page units. */
  const distanceBetween = (a, b) => Math.hypot(
    b.x + b.w / 2 - (a.x + a.w / 2),
    b.y + b.h / 2 - (a.y + a.h / 2),
  );

  /** The bubble of this page nearest to `from`, or null. */
  const nearest = (from) => {
    let best = null;
    let bestDistance = Infinity;
    for (const other of editor.currentPage.objects) {
      if (other.type !== 'bubble' || other.id === from.id) continue;
      const d = distanceBetween(from, other);
      if (d < bestDistance) {
        bestDistance = d;
        best = other;
      }
    }
    return best;
  };

  const joinButton = button('bubbles-join', '🔗 Join', 'Join two bubbles with a band, so they read as one.');
  joinButton.addEventListener('click', () => {
    const bubbles = chosen();
    if (bubbles.length === 0) return;
    // Two or more selected bubbles are joined together; a single one is
    // joined to the bubble next to it, which is what a child expects. A bubble
    // on the far side of the page is not "next to it", so that tap says what
    // to do instead of drawing a band across the whole comic.
    let members;
    if (bubbles.length > 1) {
      members = bubbles.slice(0, MAX_JOIN);
    } else {
      const from = bubbles[0];
      const partner = nearest(from);
      const reach = JOIN_REACH * Math.max(1, from.w, from.h);
      if (!partner || distanceBetween(from, partner) > reach) {
        document.dispatchEvent(new CustomEvent('app-message', {
          detail: 'Pick two bubbles to join.',
        }));
        return;
      }
      members = [from, partner];
    }
    if (members.length < 2) return;
    const page = editor.currentPage;
    const joinId = newId('join');
    // Only the joins the members are leaving are touched: joining C and D
    // leaves A and B's own band alone. A group a member leaves is dropped only
    // when fewer than 2 bubbles would be left in it, because the format wants
    // 2 to 4 bubbles per join (src/format/look.js).
    const memberIds = new Set(members.map((o) => o.id));
    const leftGroups = new Set(members.map((o) => o.joinId).filter(Boolean));
    const leaving = [];
    for (const group of leftGroups) {
      const rest = page.objects.filter(
        (o) => o.type === 'bubble' && o.joinId === group && !memberIds.has(o.id),
      );
      if (rest.length < 2) leaving.push(...rest);
    }
    editor.stack.transaction('join', () => {
      for (const other of leaving) {
        editor.stack.execute(updateObject(editor.comic, page.id, other.id, { joinId: undefined }, 'join'));
      }
      for (const member of members) {
        editor.stack.execute(updateObject(editor.comic, page.id, member.id, { joinId }, 'join'));
      }
    });
  });
  actionRow.append(joinButton);

  const unjoinButton = button('bubbles-unjoin', '✂️ Unjoin', 'Take the band away and leave the bubbles apart.');
  unjoinButton.addEventListener('click', () => {
    const bubbles = chosen().filter((o) => o.joinId);
    if (bubbles.length === 0) return;
    const page = editor.currentPage;
    const groups = new Set(bubbles.map((o) => o.joinId));
    const parting = page.objects.filter((o) => o.type === 'bubble' && groups.has(o.joinId));
    editor.stack.transaction('unjoin', () => {
      for (const bubble of parting) {
        editor.stack.execute(updateObject(editor.comic, page.id, bubble.id, { joinId: undefined }, 'unjoin'));
      }
    });
  });
  actionRow.append(unjoinButton);

  const lookButton = button('bubbles-look', '🎨 Style', 'Change the letters and the colours of the words.');
  lookButton.setAttribute('aria-expanded', 'false');
  actionRow.append(lookButton);
  panel.append(actionRow);

  // ---- the style popover ------------------------------------------------
  const lookPop = document.createElement('div');
  lookPop.className = 'bubbles-look-pop';
  lookPop.hidden = true;
  lookPop.setAttribute('role', 'group');
  lookPop.setAttribute('aria-label', 'Bubble words');

  const lookRows = [];
  /**
   * One tap of B or I: a single undo step that changes every selected bubble,
   * sealed on both sides so two quick taps of the same button are two steps
   * (an Undo then brings back the first tap's state, not the original one).
   * @param {'bold' | 'italic'} field
   */
  const toggleLetters = (field) => {
    const bubbles = chosen();
    if (bubbles.length === 0) return;
    const pageId = editor.currentPage.id;
    editor.stack.sealLast();
    editor.stack.transaction(field, () => {
      for (const bubble of bubbles) {
        const patch = lookPatch(bubble, { [field]: bubble[field] !== true });
        if (Object.keys(patch).length === 0) continue;
        editor.stack.execute(updateObject(editor.comic, pageId, bubble.id, patch, field));
      }
    });
    editor.stack.sealLast();
  };
  const boldButton = button('bubbles-bold', 'B Bold', 'Make the words thicker.');
  boldButton.addEventListener('click', () => toggleLetters('bold'));
  const italicButton = button('bubbles-italic', 'I Italic', 'Slant the words.');
  italicButton.addEventListener('click', () => toggleLetters('italic'));
  const letters = document.createElement('div');
  letters.className = 'bubbles-row';
  letters.append(boldButton, italicButton);
  lookRows.push(letters);

  const presetRow = document.createElement('div');
  presetRow.className = 'bubbles-row';
  /** @type {Map<string, HTMLButtonElement>} */
  const presetButtons = new Map();
  for (const preset of BUBBLE_PRESETS) {
    const el = button('bubbles-preset', `${preset.emoji} ${preset.label}`, `Give this bubble the ${preset.label} look.`);
    el.dataset.preset = preset.id;
    el.addEventListener('click', () => {
      const bubbles = chosen();
      if (bubbles.length === 0) return;
      // One tap is one command per bubble: every field of the preset at once.
      editor.stack.transaction(`preset ${preset.label}`, () => {
        for (const bubble of bubbles) {
          const patch = applyPreset(bubble, preset);
          if (Object.keys(patch).length === 0) continue;
          editor.stack.execute(updateObject(editor.comic, editor.currentPage.id, bubble.id, patch, `preset ${preset.label}`));
        }
      });
    });
    presetRow.append(el);
    presetButtons.set(preset.id, el);
  }
  lookRows.push(presetRow);
  lookPop.append(...lookRows);
  panel.append(lookPop);
  document.body.append(panel);

  // The shared dock holds the bubble toolbar (round 2, Fable #6): its seven
  // styles, Join and the Style popover sit beside the page, not over the bubble
  // they are changing. Built without a dock (the unit tests) it still floats.
  const dock = currentDock();
  const docked = dock ? dock.add({ id: 'bubble', title: '💬 Bubble', order: 20, element: panel }) : null;

  const showLook = (show) => {
    lookPop.hidden = !show;
    lookButton.setAttribute('aria-expanded', String(show));
    // Beside the page the panel is a section of the scrolling dock, and the
    // Style controls open below the fold: bring them into view where the child
    // tapped, instead of leaving a folded section showing nothing new.
    if (show && typeof lookPop.scrollIntoView === 'function') {
      lookPop.scrollIntoView({ block: 'nearest' });
    }
  };
  lookButton.addEventListener('click', () => showLook(lookPop.hidden));

  /** @param {object} object the selected bubble the panel follows */
  const place = (object) => {
    if (docked) return; // the dock owns where the panel sits
    const view = editor.view;
    if (!view || typeof view.pageToScreen !== 'function') return;
    const at = view.pageToScreen({ x: object.x + object.w / 2, y: object.y });
    const width = panel.offsetWidth || 300;
    const height = panel.offsetHeight || 60;
    const stage = document.getElementById('stage');
    const minTop = stage ? stage.getBoundingClientRect().top + 8 : 8;
    let left = at.x - width / 2;
    let top = at.y - height - 12;
    if (top < minTop) {
      // No room above without covering the top bar: sit beside the bubble.
      const right = view.pageToScreen({ x: object.x + object.w, y: object.y });
      left = right.x + 16;
      top = Math.max(minTop, right.y);
    }
    left = Math.max(8, Math.min(left, window.innerWidth - width - 8));
    panel.style.left = `${Math.round(left)}px`;
    panel.style.top = `${Math.round(top)}px`;
  };

  const refresh = () => {
    const bubbles = chosen();
    if (bubbles.length === 0) {
      panel.hidden = true;
      showLook(false);
      return;
    }
    for (const [style, el] of styleButtons) {
      const on = bubbles.every((o) => o.style === style);
      el.classList.toggle('bubbles-on', on);
      el.setAttribute('aria-pressed', String(on));
    }
    const joined = bubbles.some((o) => o.joinId);
    unjoinButton.disabled = !joined;
    joinButton.disabled = bubbles.length > 1 && bubbles.length > MAX_JOIN;
    const one = bubbles[0];
    boldButton.classList.toggle('bubbles-on', bubbles.every((o) => o.bold === true));
    boldButton.setAttribute('aria-pressed', String(bubbles.every((o) => o.bold === true)));
    italicButton.classList.toggle('bubbles-on', bubbles.every((o) => o.italic === true));
    italicButton.setAttribute('aria-pressed', String(bubbles.every((o) => o.italic === true)));
    panel.hidden = false;
    place(one);
  };

  // ---- keeping a join band in step with the bubble it links -------------
  // The band is drawn by the first bubble of a join, inside that bubble's own
  // picture. When its partner moves, the partner's own redraw cannot reach it,
  // so one animation frame after the change both bubbles are redrawn.
  let pending = 0;
  const syncJoins = (change) => {
    const command = change && change.command;
    const view = editor.view;
    if (!command || !command.objectId || !view || !view.byId) return;
    const page = editor.currentPage;
    const changed = page.objects.find((o) => o.id === command.objectId);
    if (!changed || changed.type !== 'bubble' || !changed.joinId) return;
    if (pending) return;
    pending = window.requestAnimationFrame(() => {
      pending = 0;
      try {
        const renderer = renderers.get('bubble');
        if (!renderer || typeof renderer.update !== 'function') return;
        for (const object of page.objects) {
          if (object.type !== 'bubble' || object.joinId !== changed.joinId) continue;
          const fo = view.byId.get(object.id);
          if (fo && fo.comicCtx) renderer.update(fo, object, fo.comicCtx);
        }
        if (typeof view.requestRender === 'function') view.requestRender();
      } catch {
        // A stale view is never worth breaking an edit over: the next full
        // page render draws the band correctly anyway.
      }
    });
  };

  const offs = [
    editor.on('selection', refresh),
    editor.on('change', (change) => {
      refresh();
      syncJoins(change);
    }),
    editor.on('page', refresh),
    editor.on('comic', refresh),
  ];
  window.addEventListener('resize', refresh);
  // Follow the bubble when the page is zoomed or scrolled.
  const stage = document.getElementById('stage');
  if (stage) {
    stage.addEventListener('scroll', refresh);
    stage.addEventListener('zoom-changed', refresh);
  }
  refresh();

  return () => {
    if (pending) window.cancelAnimationFrame(pending);
    for (const off of offs) off();
    if (docked) docked.remove();
    window.removeEventListener('resize', refresh);
    if (stage) {
      stage.removeEventListener('scroll', refresh);
      stage.removeEventListener('zoom-changed', refresh);
    }
    panel.remove();
  };
}
