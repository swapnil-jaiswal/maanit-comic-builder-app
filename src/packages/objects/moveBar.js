/**
 * CONTRACT (owner C5). The Move tiles for the object bar (A5 mounts them).
 * Existing object-bar button classes only; no new colours/borders/shadows.
 *
 * The panel reuses the object bar's own pop-over shape (objects-turn /
 * objects-turn-row / objects-button), because a second kind of pop-over would
 * need CSS of its own. Every press goes through `apply`, so the object bar
 * opens ONE undo step across the multi-selection (A5).
 */
import {
  MOVES, MOVE_SPEEDS, SLIDE_FROM, SLIDE_TYPES, CAMERA_TYPES, MOVE_TYPES,
} from '../../format/motion.js';
import { MOVE_TILES, firstMoveFor, prefersReducedMotion } from '../export/motion/presets.js';
import { pageHasMotion, mountMotion } from '../export/motion/layer.js';

export const MOVE_TEXT = Object.freeze({
  button: '🎬 Move',
  slow: '🐢',
  fast: '🐇',
  slide: 'Slide in',
  zoom: 'Slow zoom',
  tryIt: '▶ Try it',
});

/** The four Slide in arrows, in reading order: from the left, right, top, bottom. */
const SLIDE_TILES = Object.freeze([
  { side: 'left', glyph: '⬅️', label: 'Slide in from the left' },
  { side: 'right', glyph: '➡️', label: 'Slide in from the right' },
  { side: 'top', glyph: '⬆️', label: 'Slide in from the top' },
  { side: 'bottom', glyph: '⬇️', label: 'Slide in from the bottom' },
]);

/**
 * The patch that sets (or with '' clears) a move: { move, moveSpeed? }. Clearing
 * removes both (undefined). null for a locked object or a type not in MOVE_TYPES,
 * or when nothing would change.
 * @param {object} object
 * @param {string} name
 * @returns {object | null}
 */
export function movePatch(object, name) {
  if (!object || object.locked) return null;
  if (!MOVE_TYPES.includes(object.type)) return null;
  if (name === '') {
    // Nothing to clear: no undo step for a press that cannot change anything.
    if (object.move === undefined && object.moveSpeed === undefined) return null;
    return { move: undefined, moveSpeed: undefined };
  }
  if (!MOVES.includes(name)) return null;
  if (object.move === name) return null;
  return { move: name };
}

/**
 * @param {object} object
 * @param {'slow' | 'fast'} speed 'slow' is the default and is saved as absent
 * @returns {object | null} null without a move
 */
export function speedPatch(object, speed) {
  if (!object || object.locked) return null;
  if (!MOVE_SPEEDS.includes(speed)) return null;
  if (!MOVES.includes(object.move)) return null;
  if (speed === 'fast') return object.moveSpeed === 'fast' ? null : { moveSpeed: 'fast' };
  // Slow is the default, so it is saved as absent.
  return object.moveSpeed === undefined ? null : { moveSpeed: undefined };
}

/**
 * @param {object} object
 * @param {string} side a SLIDE_FROM side, or '' to clear
 * @returns {object | null}
 */
export function slidePatch(object, side) {
  if (!object || object.locked) return null;
  if (!SLIDE_TYPES.includes(object.type)) return null;
  if (side === '') {
    if (object.slideFrom === undefined) return null;
    return { slideFrom: undefined };
  }
  if (!SLIDE_FROM.includes(side)) return null;
  if (object.slideFrom === side) return null;
  return { slideFrom: side };
}

/**
 * @param {object} object
 * @param {boolean} on
 * @returns {object | null} { camera: 'zoom' } or { camera: undefined }; null for non-images
 */
export function cameraPatch(object, on) {
  if (!object || object.locked) return null;
  if (!CAMERA_TYPES.includes(object.type)) return null;
  if (on) return object.camera === 'zoom' ? null : { camera: 'zoom' };
  return object.camera === undefined ? null : { camera: undefined };
}

/** True for an unlocked object the Move tiles can change. */
function canMove(object) {
  return Boolean(object) && !object.locked && MOVE_TYPES.includes(object.type);
}

/**
 * apply = ONE undo step across the multi-selection. refresh hides the element
 * when nothing selected can move.
 * @param { doc: Document, selected: () => object[],
 *   apply: (patchFor: (o: object) => object | null, label: string) => void, tryIt: () => void } opts
 * @returns { element: HTMLElement, refresh: () => void }
 */
export function buildMoveTiles(opts) {
  const {
    doc = globalThis.document,
    selected = () => [],
    apply = () => {},
    tryIt: onTryIt = () => {},
  } = opts || {};

  const element = doc.createElement('div');
  element.setAttribute('role', 'group');
  element.setAttribute('aria-label', MOVE_TEXT.button);

  /** One bar-shaped button, the same class the Turn pad uses. */
  const button = (text, onClick, label = '') => {
    const b = doc.createElement('button');
    b.type = 'button';
    b.className = 'objects-button objects-turn-button';
    b.textContent = text;
    if (label) {
      b.title = label;
      b.setAttribute('aria-label', label);
    }
    b.addEventListener('click', onClick);
    return b;
  };
  /** A line of tiles, laid out like the Turn pad's rows. */
  const row = (name) => {
    const line = doc.createElement('div');
    line.className = 'objects-turn-row';
    if (name) {
      line.setAttribute('role', 'group');
      line.setAttribute('aria-label', name);
    }
    return line;
  };

  // 🎬 Move opens the tiles; the bar itself stays the tidy block it is today.
  const toggle = doc.createElement('button');
  toggle.type = 'button';
  toggle.className = 'objects-button';
  toggle.textContent = MOVE_TEXT.button;
  toggle.setAttribute('aria-expanded', 'false');
  element.append(toggle);

  const panel = doc.createElement('div');
  panel.className = 'objects-turn';
  panel.setAttribute('role', 'group');
  panel.setAttribute('aria-label', 'Move and animation');
  panel.hidden = true;
  panel.id = 'objects-move-tiles';
  element.append(panel);
  toggle.setAttribute('aria-controls', 'objects-move-tiles');

  // 1. The moves, "No move" first so the way back is the first tile.
  const moveRow = row('Moves');
  /** @type {Map<string, HTMLButtonElement>} */
  const moveButtons = new Map();
  for (const tile of MOVE_TILES) {
    const b = button(tile.label, () => {
      // '' clears the move (and its speed) for every object that can hold one.
      apply((o) => movePatch(o, tile.name), tile.name ? 'move' : 'no move');
      refresh();
    });
    b.dataset.move = tile.name;
    b.setAttribute('aria-pressed', 'false');
    moveButtons.set(tile.name, b);
    moveRow.append(b);
  }
  panel.append(moveRow);

  // 2. Speed: 🐢 is the default (saved as absent), 🐇 is saved.
  const speedRow = row('Speed');
  const speedLabel = doc.createElement('span');
  speedLabel.className = 'objects-turn-label';
  speedLabel.textContent = 'Speed';
  speedLabel.setAttribute('aria-hidden', 'true');
  speedRow.append(speedLabel);
  /** @type {Map<string, HTMLButtonElement>} */
  const speedButtons = new Map();
  for (const [speed, glyph, label] of [
    ['slow', MOVE_TEXT.slow, 'Slow, the usual'],
    ['fast', MOVE_TEXT.fast, 'Fast'],
  ]) {
    const b = button(glyph, () => {
      apply((o) => speedPatch(o, speed), 'speed');
      refresh();
    }, label);
    b.dataset.speed = speed;
    b.setAttribute('aria-pressed', 'false');
    speedButtons.set(speed, b);
    speedRow.append(b);
  }
  panel.append(speedRow);

  // 3. Slide in: four arrows; the pressed one again puts it back where it sat.
  const slideRow = row(MOVE_TEXT.slide);
  const slideLabel = doc.createElement('span');
  slideLabel.className = 'objects-turn-label';
  slideLabel.textContent = MOVE_TEXT.slide;
  slideLabel.setAttribute('aria-hidden', 'true');
  slideRow.append(slideLabel);
  /** @type {Map<string, HTMLButtonElement>} */
  const slideButtons = new Map();
  for (const tile of SLIDE_TILES) {
    const b = button(tile.glyph, () => {
      const list = (selected() || []).filter((o) => canMove(o) && SLIDE_TYPES.includes(o.type));
      const pressed = list.length > 0 && list.every((o) => o.slideFrom === tile.side);
      apply((o) => slidePatch(o, pressed ? '' : tile.side), 'slide in');
      refresh();
    }, tile.label);
    b.dataset.slide = tile.side;
    b.setAttribute('aria-pressed', 'false');
    slideButtons.set(tile.side, b);
    slideRow.append(b);
  }
  panel.append(slideRow);

  // 4. Slow zoom: one gentle push on a background picture, then held.
  const zoomRow = row('');
  const zoomButton = button(MOVE_TEXT.zoom, () => {
    const on = !(selected() || []).some((o) => canMove(o) && o.camera === 'zoom');
    apply((o) => cameraPatch(o, on), 'zoom');
    refresh();
  });
  zoomButton.setAttribute('aria-pressed', 'false');
  zoomRow.append(zoomButton);
  panel.append(zoomRow);

  // 5. ▶ Try it: plays this page once, over the canvas, then puts it all back.
  const tryRow = row('');
  const tryButton = button(MOVE_TEXT.tryIt, () => onTryIt());
  tryRow.append(tryButton);
  panel.append(tryRow);

  const setPressed = (b, on) => b.setAttribute('aria-pressed', on ? 'true' : 'false');

  /** Show what the selection has, and hide the whole thing when it cannot move. */
  function refresh() {
    const list = (selected() || []).filter((o) => o && o.type);
    const movable = list.filter((o) => canMove(o));
    element.hidden = movable.length === 0;
    if (element.hidden) {
      panel.hidden = true;
      toggle.setAttribute('aria-expanded', 'false');
    }

    // A suggestion is shown with aria-pressed and nothing else: no colour, no
    // new class, so the bar looks exactly as it does today. It is worked out
    // only while the tiles are open, because a hidden tile shows nothing.
    const first = movable[0];
    const suggested = !panel.hidden && first && !movable.some((o) => o.move !== undefined)
      ? firstMoveFor(first)
      : '';
    for (const [name, b] of moveButtons) {
      const on = movable.length > 0 && movable.every((o) => o.move === name);
      setPressed(b, on || (name !== '' && name === suggested));
    }

    const fast = movable.some((o) => o.moveSpeed === 'fast');
    const moving = movable.some((o) => o.move !== undefined);
    setPressed(speedButtons.get('fast'), moving && fast);
    setPressed(speedButtons.get('slow'), moving && !fast);

    const sliders = movable.filter((o) => SLIDE_TYPES.includes(o.type));
    for (const [side, b] of slideButtons) {
      setPressed(b, sliders.length > 0 && sliders.every((o) => o.slideFrom === side));
    }
    slideRow.hidden = sliders.length === 0;

    const images = movable.filter((o) => CAMERA_TYPES.includes(o.type));
    zoomRow.hidden = images.length === 0;
    setPressed(zoomButton, images.some((o) => o.camera === 'zoom'));

    return element.hidden;
  }

  toggle.addEventListener('click', () => {
    panel.hidden = !panel.hidden;
    toggle.setAttribute('aria-expanded', panel.hidden ? 'false' : 'true');
    // The first choice is shown as pressed only now, when the tiles can be seen.
    if (!panel.hidden) refresh();
  });

  return { element, refresh };
}

/**
 * The box the page is really drawn in on screen, and the scale it is drawn at.
 *
 * The stage is bigger than the page (it also holds the margins the page is
 * centred in), so sizing the preview from the stage drew it enlarged and moved
 * it. Fabric's upper canvas IS the page: its rect is the page's own box, and the
 * width of that box over the page width is the scale the editor draws with
 * (view.fit()). A canvas with no measurable box (a hidden tab) falls back to the
 * stage, as before, and is never worse than no preview at all.
 *
 * @param {object} editor
 * @param {HTMLElement} host the element the canvas lives in (#stage)
 * @returns {{ left: number, top: number, width: number, height: number, scale: number } | null}
 */
export function pageBoxOnScreen(editor, host) {
  const comic = editor ? editor.comic : null;
  const page = comic ? comic.page : null;
  if (!page || !host || typeof host.getBoundingClientRect !== 'function') return null;
  const pageW = Number(page.width) > 0 ? Number(page.width) : 0;
  const pageH = Number(page.height) > 0 ? Number(page.height) : 0;
  if (!pageW || !pageH) return null;

  const view = editor.view || null;
  const canvasEl = (view && view.canvas
    && (view.canvas.upperCanvasEl || view.canvas.lowerCanvasEl)) || null;
  let rect = canvasEl && typeof canvasEl.getBoundingClientRect === 'function'
    ? canvasEl.getBoundingClientRect()
    : null;
  if (!rect || !(rect.width > 0) || !(rect.height > 0)) {
    const found = typeof host.querySelector === 'function'
      ? (host.querySelector('canvas.upper-canvas') || host.querySelector('canvas'))
      : null;
    const foundRect = found && typeof found.getBoundingClientRect === 'function'
      ? found.getBoundingClientRect()
      : null;
    if (foundRect && foundRect.width > 0 && foundRect.height > 0) rect = foundRect;
    else rect = host.getBoundingClientRect();
  }

  const width = rect.width > 0 ? rect.width : pageW;
  return {
    left: Number(rect.left) || 0,
    top: Number(rect.top) || 0,
    width,
    height: rect.height > 0 ? rect.height : pageH,
    scale: rect.width > 0 ? width / pageW : rect.height / pageH,
  };
}

/**
 * Try it: play the current page's moves once in an overlay above the editing
 * canvas (mountMotion with once: true), then remove the overlay. The canvas, the
 * comic, undo and autosave are untouched.
 *
 * The overlay covers exactly the displayed page, and nothing but it: a page
 * zoomed in so that part of it is scrolled out of the stage is clipped to the
 * stage's own box, so the preview never paints over the tools beside the page.
 *
 * @param {object} editor
 * @param {HTMLElement} host
 * @returns {Promise<void>}
 */
export async function tryIt(editor, host) {
  if (!editor || !host) return;
  const comic = editor.comic;
  const page = editor.currentPage;
  if (!comic || !page || !pageHasMotion(page)) return;

  const doc = host.ownerDocument || globalThis.document;
  const win = doc.defaultView || globalThis;
  const box = pageBoxOnScreen(editor, host);
  if (!box) return;
  const stage = host.getBoundingClientRect();

  // The part of the page the child can actually see: the page box, cut to the
  // stage (a zoomed page is bigger than the stage and scrolls inside it).
  const left = Math.max(box.left, Number(stage.left) || 0);
  const top = Math.max(box.top, Number(stage.top) || 0);
  const right = Math.min(box.left + box.width, (Number(stage.left) || 0) + (stage.width || 0));
  const bottom = Math.min(box.top + box.height, (Number(stage.top) || 0) + (stage.height || 0));
  const width = right - left;
  const height = bottom - top;
  // Nothing of the page on screen: nothing to play over.
  if (!(width > 0) || !(height > 0)) return;

  // The overlay holds the page picture drawn without its movers, so nothing is
  // ever drawn twice. Inline placement only: no new CSS rule.
  const overlay = doc.createElement('div');
  overlay.setAttribute('aria-hidden', 'true');
  overlay.style.position = 'fixed';
  overlay.style.left = `${left}px`;
  overlay.style.top = `${top}px`;
  overlay.style.width = `${width}px`;
  overlay.style.height = `${height}px`;
  overlay.style.overflow = 'hidden';
  overlay.style.pointerEvents = 'none';
  overlay.style.zIndex = '8';
  doc.body.append(overlay);

  // The page itself, at the page's own size, put back where it is on screen.
  const frame = doc.createElement('div');
  frame.setAttribute('aria-hidden', 'true');
  frame.style.position = 'absolute';
  frame.style.left = `${box.left - left}px`;
  frame.style.top = `${box.top - top}px`;
  frame.style.width = `${box.width}px`;
  frame.style.height = `${box.height}px`;
  overlay.append(frame);

  let layer = null;
  try {
    // Loaded here so the object bar stays light in the editor.
    const { renderPageImage } = await import('../../canvas/view.js');
    layer = await mountMotion({
      host: frame,
      comic,
      page,
      assets: editor.assets || null,
      scale: box.scale,
      reducedMotion: prefersReducedMotion(win),
      once: true,
      renderPageImage,
    });
    if (layer) await layer.finished;
  } catch {
    // A page that will not animate must never leave the editor covered.
  } finally {
    if (layer) {
      try {
        layer.destroy();
      } catch {
        // Nothing left to stop.
      }
    }
    overlay.remove();
  }
}
