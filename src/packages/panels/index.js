/**
 * Panels and title bar (package "panels", plan A1).
 *
 * Two things live here:
 * - a page layer that draws the title bar and the panel frames under every
 *   object, so a child sees the frames straight away on a new page;
 * - the "Layout" tool, a popover with the page's shape, five big layout
 *   buttons and a title bar switch, which saves real panels through one
 *   undoable transaction.
 *
 * A page may have a layout but no saved panels (new pages do). In that case
 * the layer draws the frames from layouts.js instead of adding panels at
 * start-up, which would light up Undo before the child did anything.
 */
import { DEFAULT_FONT } from '../../format/comic.js';
import { SHAPES, shapeOf } from '../../format/shapes.js';
import { pageLayers } from '../../core/renderers.js';
import { registry } from '../../core/registry.js';
// The line a panel is drawn with comes from the canvas module, so the frame
// drawn under the objects and the one a background picture paints on itself
// can never be two different lines.
import { PANEL_LINE } from '../../canvas/page.js';
// The page's shape is part of the layout, but changing it belongs to the
// 📐 Change shape dialog: the shapes package hands one function over for that,
// through a module that registers no tool and loads no stylesheet, so asking
// for the dialog does not put the 📐 tile on the rail (review fix 4).
import { openShapeDialog, shapeDialogAlreadyOpen, shapeDialogDidNotStart } from '../shapes/api.js';
import { SHAPE_ICONS, SHAPE_LABELS } from '../shapes/labels.js';
import { LAYOUT_ICON, LAYOUT_LABEL } from './labels.js';
import { applyLayout, defaultTitleText } from './apply.js';
// The "🎨 Panel colour" tool lives in its own file; importing it registers it.
import './colour.js';
import { effectivePanels } from './effective.js';
import { LAYOUTS_BY_SHAPE, metricsFor, previewFrames } from './layouts.js';

/** The colours a child can pick for the title bar. */
const TITLE_BAR_COLORS = Object.freeze(['#ffcc00', '#7fd3ff', '#ff8a80', '#b9f6ca']);

/**
 * What a shape tap says when the Change shape dialog is not built yet (a press
 * made in the first moments of the page). Nothing was changed and nothing was
 * closed: the pop-up the child is using stays where it is (review fix 2).
 */
const SHAPE_NOT_READY = 'The page shape box is still loading. Try again.';

/**
 * The same tap once the start-up is over with no shapes package to open: the
 * slot will stay empty for good, so "try again" would be a lie - a reload is
 * the only way out (review round 2, fix 7).
 */
const SHAPE_DID_NOT_START = 'The page shape box did not start. Reload the page.';

/**
 * What the same tap says when the dialog is built but already on screen: its
 * own opener refuses a second one while it is busy or still holding a finished
 * copy, so the child has to close the box they left open (review round 3).
 */
const SHAPE_ALREADY_OPEN = 'Close the Change shape box first.';

/**
 * The short label and icon of each layout, so the buttons a page is offered
 * stay readable whatever its shape (a Wide page has two kinds of three).
 */
const LAYOUT_LOOK = Object.freeze({
  splash: { icon: '🌟', label: 'Splash' },
  1: { icon: '1️⃣', label: '1' },
  2: { icon: '2️⃣', label: '2' },
  w2: { icon: '2️⃣', label: '2 across' },
  s2: { icon: '2️⃣', label: '2 across' },
  3: { icon: '3️⃣', label: '3' },
  w3: { icon: '3️⃣', label: '3 across' },
  w3b: { icon: '3️⃣', label: '1 + 2' },
  4: { icon: '4️⃣', label: '4' },
});

/** Width of a layout preview in the popover, in pixels. */
const PREVIEW_WIDTH = 40;

/**
 * The title bar as a coloured band with its text, or nothing.
 * @param {object} page
 * @param {import('../../core/renderers.js').RenderContext} ctx
 * @returns {object[]}
 */
function buildTitleBar(page, ctx) {
  if (!page.titleBar) return [];
  const { fabric } = ctx;
  const { width } = ctx.comic.page;
  const metrics = metricsFor(ctx.comic.page);
  return [
    new fabric.Rect({ left: 0, top: 0, width, height: metrics.titleBar, fill: page.titleBar.color }),
    new fabric.FabricText(page.titleBar.text, {
      left: metrics.margin,
      top: metrics.titleBar / 2,
      originX: 'left',
      originY: 'center',
      fontFamily: ctx.fontFamily(DEFAULT_FONT),
      fontWeight: 'bold',
      fontSize: 60,
      fill: '#000000',
    }),
  ];
}

/**
 * The panel frames of a page: the saved panels if there are any, otherwise
 * the frames of the page's layout (nothing is saved until the child picks one).
 * @param {object} page
 * @param {import('../../core/renderers.js').RenderContext} ctx
 * @returns {object[]}
 */
function buildPanelFrames(page, ctx) {
  const { fabric } = ctx;
  return effectivePanels(ctx.comic, page).map((r) => new fabric.Rect({
    left: r.x,
    top: r.y,
    width: r.w,
    height: r.h,
    fill: null,
    stroke: PANEL_LINE.colour,
    strokeWidth: PANEL_LINE.width,
  }));
}

pageLayers.register({
  id: 'panels',
  order: 10,
  /**
   * @param {object} page
   * @param {import('../../core/renderers.js').RenderContext} ctx
   * @returns {object[]}
   */
  build(page, ctx) {
    return [...buildTitleBar(page, ctx), ...buildPanelFrames(page, ctx)];
  },
});

/* ------------------------------------------------------------------ popover */

/** The open popover, or null. There is at most one. */
let openPopover = null;

/** The stylesheet, injected once. */
const STYLES = `
.panels-popover {
  position: fixed;
  left: 10.5rem;
  top: 4.5rem;
  z-index: 50;
  width: 21rem;
  max-height: calc(100vh - 6rem);
  overflow-y: auto;
  padding: 1rem;
  border: 3px solid #1d1d1d;
  border-radius: 14px;
  background: #ffffff;
  box-shadow: 0 6px 24px rgba(0, 0, 0, 0.25);
  font: 18px/1.3 system-ui, sans-serif;
  color: #1d1d1d;
}
.panels-popover h2 {
  margin: 0 0 0.6rem;
  font-size: 1.1em;
}
.panels-choices {
  display: grid;
  grid-template-columns: repeat(2, 1fr);
  gap: 0.5rem;
}
.panels-choice {
  display: flex;
  align-items: center;
  gap: 0.4rem;
  min-height: 64px;
  padding: 0.4rem 0.5rem;
  font: inherit;
  text-align: left;
  border: 2px solid #1d1d1d;
  border-radius: 10px;
  background: #ffffff;
  cursor: pointer;
}
.panels-choice[aria-pressed='true'] {
  background: #2f6fdf;
  color: #ffffff;
}
.panels-preview {
  position: relative;
  flex: none;
  width: 40px;
  height: 56px;
  background: #ffffff;
  border: 2px solid currentColor;
  border-radius: 4px;
}
.panels-preview-panel {
  position: absolute;
  border: 2px solid currentColor;
  border-radius: 2px;
}
.panels-row {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  margin-top: 0.7rem;
  flex-wrap: wrap;
}
/* The "Page shape" row at the top: the same row as the title's, with the label
   beside its three buttons. On a phone the pop-up is full width, so the three
   share the row; on a narrow one they wrap under the label instead of running
   off the side. Layout only: the buttons keep the app's own button border,
   background and pressed look (button[aria-pressed='true']), and nothing here
   adds a colour, a border or a shadow. They are not .panels-choice, because
   that class is the list of layouts, which must stay exactly as it was. */
.panels-shapes {
  margin: 0 0 0.6rem;
  gap: 0.4rem;
}
.panels-shape {
  flex: 1 1 4.5rem;
  justify-content: center;
  padding: 0.4rem 0.3rem;
}
.panels-shape[aria-pressed='true'] { cursor: default; }
.panels-wide,
.panels-text {
  width: 100%;
  min-height: 44px;
  font: inherit;
  padding: 0.3rem 0.5rem;
  border: 2px solid #1d1d1d;
  border-radius: 10px;
  background: #ffffff;
}
.panels-text:disabled { opacity: 0.5; }
.panels-swatch {
  width: 48px;
  height: 48px;
  border: 2px solid #1d1d1d;
  border-radius: 10px;
  cursor: pointer;
}
.panels-swatch[aria-pressed='true'] { outline: 4px solid #2f6fdf; outline-offset: 2px; }
.panels-swatch:disabled { opacity: 0.4; cursor: default; }
`.trim();

function injectStyles() {
  if (document.getElementById('panels-styles')) return;
  const style = document.createElement('style');
  style.id = 'panels-styles';
  style.textContent = STYLES;
  document.head.append(style);
}

/**
 * A tiny drawing of a layout, made of divs, for its button. The box is as wide
 * or as tall as the page's shape, and the frames are placed at the same scale
 * on both axes, so a Wide preview looks wide and a Square one looks square.
 * @param {string} layout
 * @param {'tall'|'wide'|'square'} shape
 * @returns {HTMLElement}
 */
function buildPreview(layout, shape) {
  const box = document.createElement('span');
  box.className = 'panels-preview';
  const frames = previewFrames(layout, shape);
  const boxW = Math.max(...frames.map((r) => r.x + r.w));
  const boxH = Math.max(...frames.map((r) => r.y + r.h));
  const px = PREVIEW_WIDTH / 100;
  box.style.width = `${Math.round(boxW * px)}px`;
  box.style.height = `${Math.round(boxH * px)}px`;
  for (const r of frames) {
    const part = document.createElement('span');
    part.className = 'panels-preview-panel';
    part.style.left = `${r.x * px}px`;
    part.style.top = `${r.y * px}px`;
    part.style.width = `${r.w * px}px`;
    part.style.height = `${r.h * px}px`;
    box.append(part);
  }
  return box;
}

/**
 * Open the Layout popover for the current page.
 * @param {import('../../core/editor.js').Editor} editor
 * @returns {{ close: () => void }}
 */
function showPopover(editor) {
  injectStyles();

  const popover = document.createElement('div');
  popover.className = 'panels-popover';
  popover.setAttribute('role', 'dialog');
  popover.setAttribute('aria-label', 'Panels and title bar');

  const heading = document.createElement('h2');
  heading.textContent = '🔲 How many panels?';
  popover.append(heading);

  // The page's shape sits above the layouts, because it decides which layouts
  // there are. A tap on another shape does not change anything here: it opens
  // the Change shape dialog with that shape already picked, so the child still
  // sees the preview, the warnings and "📄 Copy this page as a … comic" first.
  const shapeRow = document.createElement('div');
  shapeRow.className = 'panels-row panels-shapes';
  shapeRow.setAttribute('role', 'group');
  const shapeRowName = document.createElement('span');
  shapeRowName.id = 'panels-shapes-name';
  shapeRowName.textContent = 'Page shape';
  // The group is named by the words the child can see, not by a second copy of
  // them: a screen reader then reads "Page shape" once, not twice (review fix
  // 6). The words are taken out of the group's own content, or the name and
  // the first row would both say it; `aria-labelledby` still reaches a hidden
  // element, so the name resolves exactly as before (review round 2, fix 2).
  shapeRowName.setAttribute('aria-hidden', 'true');
  shapeRow.setAttribute('aria-labelledby', shapeRowName.id);
  shapeRow.append(shapeRowName);
  /** @type {Map<string, HTMLButtonElement>} */
  const shapeButtons = new Map();
  for (const name of SHAPES) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'panels-shape';
    button.dataset.shape = name;
    button.setAttribute('aria-pressed', 'false');
    // The little box is a picture of the shape, not a word: it is kept out of
    // the button's name, so "▭ Wide" is read as "Wide" (review fix 6). The text
    // between the two stays one run, as the rail writes it.
    const icon = document.createElement('span');
    icon.setAttribute('aria-hidden', 'true');
    icon.textContent = SHAPE_ICONS[name];
    button.append(icon, ` ${SHAPE_LABELS[name]}`);
    button.addEventListener('click', () => chooseShape(name));
    shapeButtons.set(name, button);
    shapeRow.append(button);
  }
  popover.append(shapeRow);

  const choices = document.createElement('div');
  choices.className = 'panels-choices';
  /** @type {Map<string, HTMLButtonElement>} */
  const buttons = new Map();
  const shape = shapeOf(editor.comic.page);
  // The layout buttons below are built for this shape and never for another:
  // refresh() steps the pop-up aside if the comic's shape changes under it.
  const builtFor = shape;
  // Only the layouts this page's shape has: a Wide page is offered w2, w3 and
  // w3b instead of 2 and 3, so every button fits the page it draws.
  for (const layout of LAYOUTS_BY_SHAPE[shape]) {
    const look = LAYOUT_LOOK[layout];
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'panels-choice';
    button.append(buildPreview(layout, shape));
    const text = document.createElement('span');
    text.textContent = `${look.icon} ${look.label}`;
    button.append(text);
    button.addEventListener('click', () => run(layout));
    buttons.set(layout, button);
    choices.append(button);
  }
  popover.append(choices);

  const toggle = document.createElement('button');
  toggle.type = 'button';
  toggle.className = 'panels-wide';
  toggle.addEventListener('click', () => {
    const page = editor.currentPage;
    if (page.titleBar) {
      run(page.layout, null);
      return;
    }
    const text = input.value.trim() || defaultTitleText(editor.comic, page.id);
    run(page.layout, { text, color: currentColor() });
  });

  const textLabel = document.createElement('label');
  textLabel.className = 'panels-row';
  const textName = document.createElement('span');
  textName.textContent = '✏️ Title';
  const input = document.createElement('input');
  input.type = 'text';
  input.className = 'panels-text';
  input.maxLength = 60;
  input.autocomplete = 'off';
  input.addEventListener('change', () => {
    const page = editor.currentPage;
    if (page.titleBar) run(page.layout, { text: input.value, color: page.titleBar.color });
  });
  textLabel.append(textName, input);

  const swatches = document.createElement('div');
  swatches.className = 'panels-row';
  /** @type {Map<string, HTMLButtonElement>} */
  const swatchButtons = new Map();
  for (const color of TITLE_BAR_COLORS) {
    const swatch = document.createElement('button');
    swatch.type = 'button';
    swatch.className = 'panels-swatch';
    swatch.style.background = color;
    swatch.title = color;
    swatch.setAttribute('aria-label', `Title bar colour ${color}`);
    swatch.addEventListener('click', () => {
      const page = editor.currentPage;
      run(page.layout, { text: page.titleBar ? page.titleBar.text : input.value, color });
    });
    swatchButtons.set(color, swatch);
    swatches.append(swatch);
  }

  const closeButton = document.createElement('button');
  closeButton.type = 'button';
  closeButton.className = 'panels-wide';
  closeButton.style.marginTop = '0.8rem';
  closeButton.textContent = '✅ Done';
  // The tool is one-shot, so closing leaves nothing pressed in the tool strip.
  closeButton.addEventListener('click', () => close());

  const note = document.createElement('p');
  note.style.margin = '0.8rem 0 0';
  note.style.opacity = '0.75';
  note.textContent = 'Panels leave room at the bottom for words.';

  popover.append(toggle, textLabel, swatches, closeButton, note);

  /**
   * The colour to use when the title bar is switched on.
   * @returns {string}
   */
  function currentColor() {
    const page = editor.currentPage;
    return page.titleBar ? page.titleBar.color : TITLE_BAR_COLORS[0];
  }

  /**
   * Go to the Change shape dialog with this shape picked. The shape the comic
   * already has is not a change, so a tap on it does nothing at all; any other
   * opens the dialog the 📐 tile shows, with the shape already chosen (preview,
   * warnings and the page copy are all still there), and only then does the
   * pop-up close itself.
   *
   * The dialog is opened *before* the pop-up is removed (review fix 2): a
   * window that has not built it yet keeps the pop-up the child is using, and
   * says why, instead of closing on nothing. The focus is moved first, to a
   * button that survives this pop-up, because a modal dialog hands the focus
   * back to whatever held it when it opened - Cancel or Esc then lands on the
   * 🔲 Layout tile, not on the page (review fix 3).
   * @param {string} name
   */
  function chooseShape(name) {
    if (name === shapeOf(editor.comic.page)) return;
    focusAfterClose();
    if (!openShapeDialog(name)) {
      // Nothing opened: the pop-up stays, the words say why, and the focus goes
      // back to the shape that was pressed. Three reasons, three sets of words:
      // still starting up ("try again" is fair), never built ("reload"), and
      // built but already open on screen - its own opener refuses a second one
      // (review round 3, fix 3).
      const message = shapeDialogDidNotStart()
        ? SHAPE_DID_NOT_START
        : shapeDialogAlreadyOpen() ? SHAPE_ALREADY_OPEN : SHAPE_NOT_READY;
      document.dispatchEvent(new CustomEvent('app-message', { detail: { message } }));
      const pressed = shapeButtons.get(name);
      if (pressed && typeof pressed.focus === 'function') pressed.focus({ preventScroll: true });
      return;
    }
    close();
  }

  /**
   * Put the focus on the button that is still there after this pop-up closes,
   * so the dialog that follows can give it back: the 🔲 Layout tile on a
   * laptop's rail, and on a phone the ➕ Add button the tile was reached
   * through (the rail and its tiles live inside the Add sheet there).
   */
  function focusAfterClose() {
    const onPhone = Boolean(document.documentElement.dataset.phone);
    const node = onPhone
      ? document.getElementById('mob-add')
      : document.querySelector('#tools button[data-tool="layout"]');
    if (node && typeof node.focus === 'function') node.focus({ preventScroll: true });
  }

  /**
   * Change the page and bring the popover back in line with the comic.
   * @param {string} layout   the layout to use
   * @param {undefined | null | { text: string, color: string }} [titleBar]
   *   omitting it keeps the page's title bar
   */
  function run(layout, titleBar) {
    try {
      applyLayout(editor, editor.currentPageId, layout, titleBar);
    } catch (e) {
      console.error('The layout could not change:', e);
      document.dispatchEvent(new CustomEvent('app-message', {
        detail: { message: 'That layout did not work. Try again?', sticky: true },
      }));
    }
    refresh();
  }

  /** Update every control from the comic. */
  function refresh() {
    const page = editor.currentPage;
    const pageShape = shapeOf(editor.comic.page);
    // The layout buttons were built for the shape the pop-up opened on. If the
    // comic has another shape now - the Change shape dialog in another window,
    // an undo that turns a converted page back - the tiles offered are the
    // wrong ones for this page, so the pop-up steps aside rather than list
    // layouts that no longer fit (review fix 5).
    if (pageShape !== builtFor) {
      close();
      return;
    }
    for (const [layout, button] of buttons) button.setAttribute('aria-pressed', String(layout === page.layout));
    for (const [name, button] of shapeButtons) {
      button.setAttribute('aria-pressed', String(name === pageShape));
      // Only the other shapes open the dialog; the page's own shape is not a
      // button that leads anywhere, and must not be announced as one.
      if (name === pageShape) button.removeAttribute('aria-haspopup');
      else button.setAttribute('aria-haspopup', 'dialog');
    }
    const on = Boolean(page.titleBar);
    toggle.textContent = on ? '🏷️ Title bar: on' : '🏷️ Title bar: off';
    toggle.setAttribute('aria-pressed', String(on));
    if (document.activeElement !== input) input.value = on ? page.titleBar.text : defaultTitleText(editor.comic, page.id);
    input.disabled = !on;
    for (const [color, swatch] of swatchButtons) {
      swatch.disabled = !on;
      swatch.setAttribute('aria-pressed', String(on && page.titleBar.color === color));
    }
  }

  const offChange = editor.on('change', refresh);
  const offPage = editor.on('page', refresh);

  /** True once this pop-up has closed itself: nothing may touch it after that. */
  let closed = false;

  function close() {
    if (closed) return;
    closed = true;
    // Every way out - Esc, ✅ Done, a shape change under the pop-up, the next
    // tool - removes the element the focus is on (the pop-up autofocuses its
    // own control), and a removed element leaves a browser's focus on the body,
    // where a screen reader starts again from the top of the page. So the focus
    // leaves first, for the button that survives: the 🔲 Layout tile, or the
    // phone's ➕ Add (review round 3, fix 1).
    if (popover.contains(document.activeElement)) focusAfterClose();
    document.removeEventListener('keydown', onKey, true);
    offChange();
    offPage();
    popover.remove();
    if (openPopover === handle) openPopover = null;
  }

  /** Escape closes the popover, even while the child is typing a title. */
  function onKey(event) {
    if (event.key === 'Escape') close();
  }

  const handle = { close };
  document.addEventListener('keydown', onKey, true);
  document.body.append(popover);
  refresh();
  // The page's shape is the row's own answer, and the pop-up's first question,
  // so a child on a keyboard (or a screen reader) starts there instead of at
  // the top of the box (review fix 6). A refresh that closed the pop-up above
  // has already taken the buttons away, so that case is skipped.
  const currentShape = shapeButtons.get(shapeOf(editor.comic.page));
  if (!closed && currentShape && typeof currentShape.focus === 'function') {
    currentShape.focus({ preventScroll: true });
  }
  return handle;
}

/** Close the popover if it is open. */
function closePopover() {
  if (openPopover) openPopover.close();
  openPopover = null;
}

registry.register({
  id: 'layout',
  label: LAYOUT_LABEL,
  icon: LAYOUT_ICON,
  group: 'page',
  // Near the top of the page group: a child changes the panels before filling
  // them, so Layout sits just after Change shape, not at the end of the rail.
  order: 10,
  shortcut: 'l',
  oneShot: true,
  /** @param {import('../../core/editor.js').Editor} editor */
  activate(editor) {
    closePopover();
    openPopover = showPopover(editor);
  },
  deactivate() {
    closePopover();
  },
});
