/**
 * "🎨 Panel colour": a flat colour behind everything a panel holds (piece 11).
 *
 * A panel colour is an ordinary locked drawing object holding filled, closed
 * rectangles: one for a plain colour, two for Sky and ground. Nothing new is
 * added to the comic format, so it saves, reopens, exports, prints and shows
 * in the published reader exactly like any other drawing. The rectangle is
 * inset a little from the panel's frame so the frame's black line stays
 * visible around it, it is put at the back of the page, and it is tied to the
 * panel with `panelId`, which is how a layout change finds it again
 * (apply.js) and how Select all knows to leave it alone.
 *
 * The pure half (the stroke shapes, the box, recognising one of these objects)
 * has no DOM and is tested in node (test/packages/panels-colour.test.js). The
 * popover at the bottom of this file is the child's way in.
 */
import { LIMITS, newId } from '../../format/comic.js';
import { addObject, removeObject, updateObject, updatePage } from '../../core/edits.js';
import { registry } from '../../core/registry.js';
import { PALETTE } from '../drawing/colours.js';
import { effectivePanels } from './effective.js';

/**
 * How far the fill is pulled in from the panel's frame, in page units. The
 * frame line is 8 wide and centred on the frame, so 4 of it sits inside the
 * panel; 6 clears that with a pixel to spare at 100% zoom, and the fill's own
 * 4-unit edge line (below) closes the gap, so no white sliver shows.
 */
export const COLOUR_INSET = 6;

/** The edge line's width. It is the same colour as the fill, so it only
 * squares the corner off: the fill reads as one solid flat colour. */
export const COLOUR_STROKE_WIDTH = 4;

/** The two colours of the Sky and ground choice, from the drawing palette. */
export const SKY_COLOUR = '#81d4fa';
export const GROUND_COLOUR = '#43a047';

/** Where the ground starts, as a fraction of the panel's height. */
export const HORIZON = 0.7;

/** The choice that means "two colours", as the popover and the model spell it. */
export const SKY_AND_GROUND = 'sky-ground';

const HEX = /^#[0-9a-f]{6}$/;

/** The panel's box for a fill: the frame pulled in by COLOUR_INSET all round. */
export function panelBox(panel) {
  return {
    x: panel.x + COLOUR_INSET,
    y: panel.y + COLOUR_INSET,
    w: panel.w - COLOUR_INSET * 2,
    h: panel.h - COLOUR_INSET * 2,
  };
}

/**
 * A closed, filled rectangle in a drawing's own 0..1000 box, from `top` to
 * `bottom` (fractions of the height). The last point sits exactly on the
 * first, so the format's "only a closed stroke can be filled" rule holds
 * however the box is later rescaled.
 * @param {string} hex
 * @param {number} top
 * @param {number} bottom
 * @returns {{ color: string, width: number, fill: string, points: number[] }}
 */
function band(hex, top, bottom) {
  const t = Math.round(top * 1000);
  const b = Math.round(bottom * 1000);
  return {
    color: hex,
    width: COLOUR_STROKE_WIDTH,
    fill: hex,
    points: [0, t, 1000, t, 1000, b, 0, b, 0, t],
  };
}

/**
 * The strokes of a panel colour, in the drawing's own box.
 * @param {string} choice a `#rrggbb` colour, or SKY_AND_GROUND
 * @returns {{ color: string, width: number, fill: string, points: number[] }[]}
 */
export function panelColourStrokes(choice) {
  if (choice === SKY_AND_GROUND) {
    return [band(SKY_COLOUR, 0, HORIZON), band(GROUND_COLOUR, HORIZON, 1)];
  }
  const hex = typeof choice === 'string' ? choice.trim().toLowerCase() : '';
  if (!HEX.test(hex)) throw new Error(`"${choice}" is not a colour like #e53935.`);
  return [band(hex, 0, 1)];
}

/** Points that are the plain full box, top to bottom. */
const FULL_BOX = [0, 0, 1000, 0, 1000, 1000, 0, 1000, 0, 0];
/** Points of the sky and the ground halves, sky first. */
const SKY_BOX = [0, 0, 1000, 0, 1000, 700, 0, 700, 0, 0];
const GROUND_BOX = [0, 700, 1000, 700, 1000, 1000, 0, 1000, 0, 700];

/** @param {number[]} points @param {number[]} want */
function samePoints(points, want) {
  if (!Array.isArray(points) || points.length !== want.length) return false;
  for (let i = 0; i < want.length; i += 1) if (points[i] !== want[i]) return false;
  return true;
}

/** One stroke of ours: a filled, closed box in the stroke's own shape. */
function isOurBand(stroke, want) {
  return Boolean(stroke) && typeof stroke === 'object' &&
    typeof stroke.fill === 'string' && HEX.test(stroke.fill) &&
    stroke.color === stroke.fill &&
    stroke.width === COLOUR_STROKE_WIDTH &&
    samePoints(stroke.points, want);
}

/**
 * Is this object a panel colour (rather than anything the child drew)? It must
 * be a locked drawing tied to a panel, holding exactly the strokes this file
 * makes: one full-box rectangle, or a sky rectangle over a ground one. A
 * drawing the child made and locked is never shaped like that, so Select all
 * can skip ours and nothing else.
 * @param {object} object
 * @returns {boolean}
 */
export function isPanelColour(object) {
  if (!object || object.type !== 'drawing' || object.locked !== true) return false;
  if (typeof object.panelId !== 'string' || object.panelId === '') return false;
  const strokes = Array.isArray(object.strokes) ? object.strokes : [];
  if (strokes.length === 1) return isOurBand(strokes[0], FULL_BOX);
  if (strokes.length === 2) return isOurBand(strokes[0], SKY_BOX) && isOurBand(strokes[1], GROUND_BOX);
  return false;
}

/**
 * What a panel colour holds, so the popover can light up its swatch.
 * @param {object} object
 * @returns {null | { kind: 'single', colour: string } | { kind: 'sky-ground' }}
 */
export function readPanelColour(object) {
  if (!isPanelColour(object)) return null;
  if (object.strokes.length === 2) return { kind: 'sky-ground' };
  return { kind: 'single', colour: object.strokes[0].fill };
}

/**
 * The colour object on one panel, if it has one.
 * @param {object} page
 * @param {string|null} panelId
 * @returns {object|null}
 */
export function colourOnPanel(page, panelId) {
  if (!panelId) return null;
  const objects = page && Array.isArray(page.objects) ? page.objects : [];
  return objects.find((o) => isPanelColour(o) && o.panelId === panelId) || null;
}

/**
 * Give a panel a colour, change it, or take it away (piece 11).
 *
 * Everything happens inside one undo step: saving the page's panels when the
 * page only had a layout, then the colour itself. A panel keeps one colour
 * object, so a new colour replaces the old in place ("No colour" removes it);
 * the object always goes to the back of the page, under everything else.
 *
 * A drawing object needs the page's own panel, not a layout frame, so a page
 * that was only showing its layout saves those panels first. That changes no
 * pixels: the renderer draws the same frames either way.
 *
 * @param {import('../../core/editor.js').Editor} editor
 * @param {string} pageId
 * @param {number} panelIndex which frame on the page, 0 first
 * @param {string|null} choice a `#rrggbb` colour, SKY_AND_GROUND, or null for none
 * @returns {string|null} the colour object's id, or null when it was removed
 */
export function applyPanelColour(editor, pageId, panelIndex, choice) {
  const { comic, stack } = editor;
  if (!comic.pages.some((p) => p.id === pageId)) throw new Error(`No page ${pageId}.`);
  const page = comic.pages.find((p) => p.id === pageId);
  const frames = effectivePanels(comic, page);
  if (!Number.isInteger(panelIndex) || panelIndex < 0 || panelIndex >= frames.length) {
    throw new Error('That panel is not on this page any more.');
  }
  // Checked before anything changes, so a bad colour leaves no undo step.
  const strokes = choice === null ? null : panelColourStrokes(choice);

  const label = choice === null ? 'take colour off panel' : 'colour panel';
  let objectId = null;

  stack.transaction(label, () => {
    const live = /** @type {object} */ (comic.pages.find((p) => p.id === pageId));
    if (!live.panels || live.panels.length === 0) {
      const panels = frames.map((f) => ({ id: newId('panel'), x: f.x, y: f.y, w: f.w, h: f.h }));
      stack.execute(updatePage(comic, pageId, { panels }, label));
    }
    const panel = comic.pages.find((p) => p.id === pageId).panels[panelIndex];
    const existing = colourOnPanel(comic.pages.find((p) => p.id === pageId), panel.id);

    if (strokes === null) {
      if (existing) stack.execute(removeObject(comic, pageId, existing.id));
      return;
    }

    const box = panelBox(panel);
    if (existing) {
      objectId = existing.id;
      stack.execute(updateObject(comic, pageId, existing.id, { ...box, strokes }, label));
      return;
    }
    if (comic.pages.find((p) => p.id === pageId).objects.length >= LIMITS.maxObjectsPerPage) {
      throw new Error(`A page can hold up to ${LIMITS.maxObjectsPerPage} things.`);
    }
    const object = {
      id: newId('obj'),
      type: 'drawing',
      ...box,
      rotation: 0,
      flipX: false,
      flipY: false,
      locked: true,
      panelId: panel.id,
      strokes,
    };
    objectId = object.id;
    // Index 0 is the back of the page: the panel frames are a page layer, so
    // the colour sits under every object and over the paper.
    stack.execute(addObject(comic, pageId, object, 0));
  });

  return objectId;
}

/* ------------------------------------------------------------------ popover */

/** The open popover, or null. There is at most one. */
let openPopover = null;

/** The stylesheet, injected once. */
const STYLES = `
.panels-colour-popover {
  position: fixed;
  left: 10.5rem;
  top: 4.5rem;
  z-index: 50;
  width: 22rem;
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
.panels-colour-popover h2 {
  margin: 0 0 0.6rem;
  font-size: 1.1em;
}
.panels-colour-popover h3 {
  margin: 0.8rem 0 0.4rem;
  font-size: 1em;
}
.panels-colour-panels,
.panels-colour-colours,
.panels-colour-more {
  display: flex;
  flex-wrap: wrap;
  gap: 0.45rem;
}
.panels-colour-panel {
  display: flex;
  align-items: center;
  gap: 0.35rem;
  min-height: 48px;
  padding: 0.3rem 0.6rem;
  font: inherit;
  border: 2px solid #1d1d1d;
  border-radius: 10px;
  background: #ffffff;
  cursor: pointer;
}
.panels-colour-panel[aria-pressed='true'] {
  background: #2f6fdf;
  color: #ffffff;
}
.panels-colour-dot {
  width: 18px;
  height: 18px;
  border: 2px solid currentColor;
  border-radius: 50%;
  background: #ffffff;
}
.panels-colour-swatch {
  width: 44px;
  height: 44px;
  padding: 0;
  border: 2px solid #1d1d1d;
  border-radius: 10px;
  cursor: pointer;
}
.panels-colour-swatch[aria-pressed='true'] {
  outline: 4px solid #2f6fdf;
  outline-offset: 2px;
}
.panels-colour-wide {
  width: 100%;
  min-height: 44px;
  margin-top: 0.6rem;
  font: inherit;
  padding: 0.3rem 0.5rem;
  border: 2px solid #1d1d1d;
  border-radius: 10px;
  background: #ffffff;
  cursor: pointer;
}
.panels-colour-note {
  margin: 0.8rem 0 0;
  opacity: 0.75;
}
`.trim();

function injectStyles() {
  if (document.getElementById('panels-colour-styles')) return;
  const style = document.createElement('style');
  style.id = 'panels-colour-styles';
  style.textContent = STYLES;
  document.head.append(style);
}

/**
 * Open the Panel colour popover for the current page.
 * @param {import('../../core/editor.js').Editor} editor
 * @returns {{ close: () => void }}
 */
function showPopover(editor) {
  injectStyles();

  const popover = document.createElement('div');
  popover.className = 'panels-colour-popover';
  popover.setAttribute('role', 'dialog');
  popover.setAttribute('aria-label', 'Panel colour');

  const heading = document.createElement('h2');
  heading.textContent = '🎨 Panel colour';
  popover.append(heading);

  const panelHeading = document.createElement('h3');
  panelHeading.textContent = '1. Which panel?';
  const panelRow = document.createElement('div');
  panelRow.className = 'panels-colour-panels';
  popover.append(panelHeading, panelRow);

  const colourHeading = document.createElement('h3');
  colourHeading.textContent = '2. Which colour?';
  const colourRow = document.createElement('div');
  colourRow.className = 'panels-colour-colours';
  /** @type {Map<string, HTMLButtonElement>} */
  const swatches = new Map();
  for (const entry of PALETTE) {
    const swatch = document.createElement('button');
    swatch.type = 'button';
    swatch.className = 'panels-colour-swatch';
    swatch.style.background = entry.color;
    swatch.title = entry.name;
    swatch.setAttribute('aria-label', entry.name);
    swatch.addEventListener('click', () => apply(entry.color));
    swatches.set(entry.color, swatch);
    colourRow.append(swatch);
  }
  popover.append(colourHeading, colourRow);

  const more = document.createElement('div');
  more.className = 'panels-colour-more';
  const skyButton = document.createElement('button');
  skyButton.type = 'button';
  skyButton.className = 'panels-colour-wide';
  skyButton.textContent = '🌤️ Sky and ground';
  skyButton.addEventListener('click', () => apply(SKY_AND_GROUND));
  const noneButton = document.createElement('button');
  noneButton.type = 'button';
  noneButton.className = 'panels-colour-wide';
  noneButton.textContent = '🚫 No colour';
  noneButton.addEventListener('click', () => apply(null));
  more.append(skyButton, noneButton);
  popover.append(more);

  const closeButton = document.createElement('button');
  closeButton.type = 'button';
  closeButton.className = 'panels-colour-wide';
  closeButton.textContent = '✅ Done';
  // The tool is one-shot, so closing leaves nothing pressed in the tool strip.
  closeButton.addEventListener('click', () => close());
  popover.append(closeButton);

  const note = document.createElement('p');
  note.className = 'panels-colour-note';
  note.textContent = 'The colour stays behind your pictures, words and stickers.';
  popover.append(note);

  /** Which panel the next colour goes on. The first frame, until the child picks. */
  let chosen = 0;

  /**
   * Give the chosen panel a colour, a new colour, or none.
   * @param {string|null} choice
   */
  function apply(choice) {
    try {
      applyPanelColour(editor, editor.currentPageId, chosen, choice);
    } catch (e) {
      console.error('The panel colour could not change:', e);
      document.dispatchEvent(new CustomEvent('app-message', { detail: 'That colour did not work. Try again?' }));
    }
    refresh();
  }

  /** Update every control from the comic, including the panel buttons. */
  function refresh() {
    const page = editor.currentPage;
    const frames = effectivePanels(editor.comic, page);
    if (chosen >= frames.length) chosen = 0;
    panelRow.textContent = '';
    frames.forEach((frame, index) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'panels-colour-panel';
      button.setAttribute('aria-pressed', String(index === chosen));
      const found = colourOnPanel(page, frame.id);
      const dot = document.createElement('span');
      dot.className = 'panels-colour-dot';
      dot.setAttribute('aria-hidden', 'true');
      const result = readPanelColour(found);
      if (result) dot.style.background = result.kind === 'sky-ground' ? `linear-gradient(${SKY_COLOUR} 0 60%, ${GROUND_COLOUR} 60%)` : result.colour;
      button.append(dot, document.createTextNode(`Panel ${index + 1}`));
      button.addEventListener('click', () => {
        chosen = index;
        refresh();
      });
      panelRow.append(button);
    });

    const result = readPanelColour(colourOnPanel(page, frames[chosen] ? frames[chosen].id : null));
    for (const [colour, swatch] of swatches) {
      swatch.setAttribute('aria-pressed', String(Boolean(result) && result.kind === 'single' && result.colour === colour));
    }
    skyButton.setAttribute('aria-pressed', String(Boolean(result) && result.kind === 'sky-ground'));
  }

  const offChange = editor.on('change', refresh);
  const offPage = editor.on('page', () => {
    chosen = 0;
    refresh();
  });

  function close() {
    document.removeEventListener('keydown', onKey, true);
    offChange();
    offPage();
    popover.remove();
    if (openPopover === handle) openPopover = null;
  }

  /** Escape closes the popover. */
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
  id: 'panel-colour',
  label: 'Panel colour',
  icon: '🎨',
  group: 'page',
  order: 12,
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
