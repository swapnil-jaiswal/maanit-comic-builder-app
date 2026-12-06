/**
 * Bubbles package (plan item A2): speech, thought and shout bubbles with a
 * draggable tail and text that shrinks to fit.
 *
 * Everything that changes the comic goes through editor.stack.execute() with
 * commands from src/core/edits.js, so undo works. The saved shape stays in
 * the comic format (docs/FORMAT.md): a `bubble` object with `style`,
 * `tail: { x, y }` (relative to the object's top-left, page units) and the
 * shared text fields.
 */
import { addObject, updateObject } from '../../core/edits.js';
import { registry } from '../../core/registry.js';
import { renderers } from '../../core/renderers.js';
import { createObject } from '../../format/comic.js';
import { canvasMeasure, fitText, needsLetterWrap } from '../../core/textFit.js';
import { bubblePath, normalizeTail, textBox } from './shape.js';

const STROKE = 6;
const MIN_FONT = 14;
const MAX_FONT = 90;
const TAIL_SIZE = 36;
const TAIL_COLOR = '#1d6ff2';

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
 * @param {{ width: number, height: number }} box
 * @param {string} family
 */
function fontSizeFor(object, box, family) {
  if (typeof object.fontSize === 'number' && Number.isFinite(object.fontSize)) return object.fontSize;
  const fit = fitText(String(object.text || ''), {
    width: box.width,
    height: box.height,
    min: MIN_FONT,
    max: MAX_FONT,
    measure: measureFor(family),
  });
  return fit.fontSize;
}

/**
 * The parts of a bubble, drawn in the box (0, 0)-(w, h).
 * @param {import('../../core/renderers.js').RenderContext} ctx
 * @param {object} object
 * @param {{ x: number, y: number }} tail
 * @returns {object[]} Fabric objects, path first
 */
function bubbleParts(ctx, object, tail) {
  const { fabric } = ctx;
  const w = Math.max(1, object.w);
  const h = Math.max(1, object.h);
  // The path draws its own points from the box's top-left corner, so the
  // shape lines up with the text box and with the object's w x h box.
  const path = new fabric.Path(bubblePath(object.style, w, h, tail), {
    left: 0,
    top: 0,
    fill: object.fill,
    stroke: object.stroke,
    strokeWidth: STROKE,
    strokeLineJoin: 'round',
    strokeLineCap: 'round',
    objectCaching: false,
    selectable: false,
    evented: false,
    hoverCursor: 'default',
  });
  const box = textBox(object.style, w, h);
  const family = ctx.fontFamily(object.font);
  const fontSize = fontSizeFor(object, box, family);
  const text = new fabric.Textbox(String(object.text || ''), {
    left: box.x,
    top: box.y,
    width: box.width,
    fontFamily: family,
    fontSize,
    // Very long words ("NOOOOO!") wrap by letter instead of spilling out.
    splitByGrapheme: needsLetterWrap(String(object.text || ''), box.width, fontSize, measureFor(family)),
    fill: object.color,
    textAlign: object.align,
    lineHeight: 1.16,
    objectCaching: false,
    selectable: false,
    evented: false,
    hoverCursor: 'default',
  });
  return [path, text];
}

/**
 * Replace a group's parts with freshly built ones for the same box.
 * The group keeps its own width and height, so a tail that sticks out never
 * changes the object's size.
 * @param {object} view the Fabric group
 * @param {object} object model object
 * @param {{ x: number, y: number }} tail
 */
function repaint(view, object, tail) {
  const w = Math.max(1, object.w);
  const h = Math.max(1, object.h);
  view.comicCtx.replaceGroupParts(view, bubbleParts(view.comicCtx, object, tail), w, h);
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
      repaint(target, target.comicObject, target.comicTail);
      return true;
    },
    render(ctx, left, top) {
      ctx.save();
      ctx.translate(left, top);
      ctx.beginPath();
      ctx.arc(0, 0, 10, 0, Math.PI * 2);
      ctx.fillStyle = '#ffffff';
      ctx.fill();
      ctx.lineWidth = 3;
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
    group.controls = { ...group.controls, tail: tailControl(fabric) };
    group.add(...bubbleParts(ctx, object, normalizeTail(object.tail, w, h)));
    return group;
  },

  update(view, object, ctx) {
    view.comicCtx = ctx;
    view.comicObject = object;
    // The model is the truth again now: a saved tail lives in the comic.
    view.comicTail = null;
    repaint(view, object, normalizeTail(object.tail, object.w, object.h));
  },

  toPatch(view) {
    if (!view.comicTail) return {};
    return { tail: { x: view.comicTail.x, y: view.comicTail.y } };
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

/** The three styles, in the order a child sees them. */
const STYLES = [
  { style: 'speech', icon: '💬', label: 'Speech' },
  { style: 'thought', icon: '💭', label: 'Thought' },
  { style: 'shout', icon: '❗', label: 'Shout' },
];

const CSS = `
.bubbles-pop {
  position: fixed;
  z-index: 40;
  display: flex;
  gap: 8px;
  padding: 8px;
  background: #ffffff;
  border: 3px solid #222222;
  border-radius: 16px;
  box-shadow: 0 6px 18px rgba(0, 0, 0, 0.25);
  font-family: system-ui, sans-serif;
}
.bubbles-pop[hidden] { display: none; }
.bubbles-btn {
  font: 600 17px/1 system-ui, sans-serif;
  min-height: 46px;
  padding: 0 14px;
  border: 2px solid #222222;
  border-radius: 12px;
  background: #f4f4f4;
  color: #111111;
  cursor: pointer;
}
.bubbles-btn:hover { background: #e6f0ff; }
.bubbles-btn.bubbles-on, .bubbles-btn[aria-pressed='true'] { background: #ffe680; color: #1a1a1a; border-width: 3px; }
`;

/** @param {string} family */
function injectStyle() {
  if (document.getElementById('bubbles-style')) return;
  const el = document.createElement('style');
  el.id = 'bubbles-style';
  el.textContent = CSS;
  document.head.append(el);
}

/**
 * The Speech / Thought / Shout popover. It follows the selection: it shows
 * only while exactly one bubble is selected.
 * @param {import('../../core/editor.js').Editor} editor
 * @returns {() => void} removes the popover and its listeners
 */
export function setup(editor) {
  injectStyle();
  const panel = document.createElement('div');
  panel.className = 'bubbles-pop';
  panel.hidden = true;
  panel.setAttribute('role', 'toolbar');
  panel.setAttribute('aria-label', 'Bubble style');
  /** @type {HTMLButtonElement[]} */
  const buttons = STYLES.map(({ style, icon, label }) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'bubbles-btn';
    button.dataset.style = style;
    button.textContent = `${icon} ${label}`;
    button.title = `${label} bubble`;
    // Keep the canvas selection while pressing the button.
    button.addEventListener('mousedown', (event) => event.preventDefault());
    button.addEventListener('click', () => {
      const ids = editor.selection;
      if (ids.length !== 1) return;
      const page = editor.currentPage;
      const object = page.objects.find((o) => o.id === ids[0]);
      if (!object || object.type !== 'bubble' || object.style === style) return;
      editor.stack.execute(updateObject(editor.comic, page.id, object.id, { style }, 'bubble style'));
    });
    panel.append(button);
    return button;
  });
  document.body.append(panel);

  /** @param {object} object the selected bubble */
  const place = (object) => {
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
    const ids = editor.selection;
    const page = editor.currentPage;
    const object = ids.length === 1 ? page.objects.find((o) => o.id === ids[0]) : null;
    if (!object || object.type !== 'bubble') {
      panel.hidden = true;
      return;
    }
    for (const button of buttons) {
      button.classList.toggle('bubbles-on', button.dataset.style === object.style);
      button.setAttribute('aria-pressed', String(button.dataset.style === object.style));
    }
    panel.hidden = false;
    place(object);
  };

  const offs = [
    editor.on('selection', refresh),
    editor.on('change', refresh),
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
    for (const off of offs) off();
    window.removeEventListener('resize', refresh);
    if (stage) {
      stage.removeEventListener('scroll', refresh);
      stage.removeEventListener('zoom-changed', refresh);
    }
    panel.remove();
  };
}
