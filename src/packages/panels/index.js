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
// The page's shape is part of the layout, but changing it belongs to the
// 📐 Change shape dialog: the package hands one function over for that, so
// nothing here has to know how the dialog is built.
import { openShapeDialog } from '../shapes/index.js';
import { SHAPE_ICONS, SHAPE_LABELS } from '../shapes/labels.js';
import { applyLayout, defaultTitleText } from './apply.js';
// The "🎨 Panel colour" tool lives in its own file; importing it registers it.
import './colour.js';
import { effectivePanels } from './effective.js';
import { LAYOUTS_BY_SHAPE, metricsFor, previewFrames } from './layouts.js';

/** The colours a child can pick for the title bar. */
const TITLE_BAR_COLORS = Object.freeze(['#ffcc00', '#7fd3ff', '#ff8a80', '#b9f6ca']);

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
    stroke: '#000000',
    strokeWidth: 8,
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
  shapeRow.setAttribute('aria-label', 'Page shape');
  const shapeRowName = document.createElement('span');
  shapeRowName.textContent = 'Page shape';
  shapeRow.append(shapeRowName);
  /** @type {Map<string, HTMLButtonElement>} */
  const shapeButtons = new Map();
  for (const name of SHAPES) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'panels-shape';
    button.dataset.shape = name;
    button.setAttribute('aria-pressed', 'false');
    button.textContent = `${SHAPE_ICONS[name]} ${SHAPE_LABELS[name]}`;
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
   * closes the pop-up and shows the dialog the 📐 tile shows, with the shape
   * already chosen (preview, warnings and the page copy are all still there).
   * @param {string} name
   */
  function chooseShape(name) {
    if (name === shapeOf(editor.comic.page)) return;
    close();
    openShapeDialog(name);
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
    for (const [layout, button] of buttons) button.setAttribute('aria-pressed', String(layout === page.layout));
    const pageShape = shapeOf(editor.comic.page);
    for (const [name, button] of shapeButtons) {
      button.setAttribute('aria-pressed', String(name === pageShape));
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

  function close() {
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
  return handle;
}

/** Close the popover if it is open. */
function closePopover() {
  if (openPopover) openPopover.close();
  openPopover = null;
}

registry.register({
  id: 'layout',
  label: 'Layout',
  icon: '🔲',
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
