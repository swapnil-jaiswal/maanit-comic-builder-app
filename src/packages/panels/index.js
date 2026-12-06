/**
 * Panels and title bar (package "panels", plan A1).
 *
 * Two things live here:
 * - a page layer that draws the title bar and the panel frames under every
 *   object, so a child sees the frames straight away on a new page;
 * - the "Layout" tool, a popover with five big layout buttons and a title bar
 *   switch, which saves real panels through one undoable transaction.
 *
 * A page may have a layout but no saved panels (new pages do). In that case
 * the layer draws the frames from layouts.js instead of adding panels at
 * start-up, which would light up Undo before the child did anything.
 */
import { DEFAULT_FONT } from '../../format/comic.js';
import { pageLayers } from '../../core/renderers.js';
import { registry } from '../../core/registry.js';
import { applyLayout, defaultTitleText } from './apply.js';
import { MARGIN, TITLE_BAR_HEIGHT, panelsForLayout, previewFrames, reservesStoryText } from './layouts.js';

/** The colours a child can pick for the title bar. */
const TITLE_BAR_COLORS = Object.freeze(['#ffcc00', '#7fd3ff', '#ff8a80', '#b9f6ca']);

/** The five buttons of the popover, with a short label a child can read. */
const LAYOUT_CHOICES = Object.freeze([
  { layout: 'splash', icon: '🌟' },
  { layout: '1', icon: '1️⃣' },
  { layout: '2', icon: '2️⃣' },
  { layout: '3', icon: '3️⃣' },
  { layout: '4', icon: '4️⃣' },
]);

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
  return [
    new fabric.Rect({ left: 0, top: 0, width, height: TITLE_BAR_HEIGHT, fill: page.titleBar.color }),
    new fabric.FabricText(page.titleBar.text, {
      left: MARGIN,
      top: TITLE_BAR_HEIGHT / 2,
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
  const rects = page.panels && page.panels.length
    ? page.panels
    : panelsForLayout(page.layout, ctx.comic.page, {
      titleBar: Boolean(page.titleBar),
      storyText: reservesStoryText(page.layout),
    });
  return rects.map((r) => new fabric.Rect({
    left: r.x,
    top: r.y,
    width: r.w,
    height: r.h,
    fill: null,
    stroke: '#000000',
    strokeWidth: 8,
    strokeUniform: true,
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
 * A tiny drawing of a layout, made of divs, for its button.
 * @param {string} layout
 * @returns {HTMLElement}
 */
function buildPreview(layout) {
  const box = document.createElement('span');
  box.className = 'panels-preview';
  for (const r of previewFrames(layout)) {
    const part = document.createElement('span');
    part.className = 'panels-preview-panel';
    part.style.left = `${r.x}%`;
    part.style.top = `${r.y}%`;
    part.style.width = `${r.w}%`;
    part.style.height = `${r.h}%`;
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

  const choices = document.createElement('div');
  choices.className = 'panels-choices';
  /** @type {Map<string, HTMLButtonElement>} */
  const buttons = new Map();
  for (const choice of LAYOUT_CHOICES) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'panels-choice';
    button.append(buildPreview(choice.layout));
    const text = document.createElement('span');
    text.textContent = `${choice.icon} ${choice.layout === 'splash' ? 'Splash' : choice.layout}`;
    button.append(text);
    button.addEventListener('click', () => run(choice.layout));
    buttons.set(choice.layout, button);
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
  // Closing must also stop the button in the tool strip looking pressed. The
  // app owns that state, and Escape is the app's own way to do it, so Done
  // ends the same way an Escape press does.
  closeButton.addEventListener('click', () => {
    close();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  });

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
      document.dispatchEvent(new CustomEvent('app-message', { detail: 'That layout did not work. Try again?' }));
    }
    refresh();
  }

  /** Update every control from the comic. */
  function refresh() {
    const page = editor.currentPage;
    for (const [layout, button] of buttons) button.setAttribute('aria-pressed', String(layout === page.layout));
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
  shortcut: 'l',
  /** @param {import('../../core/editor.js').Editor} editor */
  activate(editor) {
    closePopover();
    openPopover = showPopover(editor);
  },
  deactivate() {
    closePopover();
  },
});
