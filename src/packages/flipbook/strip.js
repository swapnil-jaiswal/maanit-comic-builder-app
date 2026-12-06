/**
 * The frame strip under the stage: one small picture per frame, and the
 * buttons that add, copy, move and delete frames.
 *
 * Thumbnails are 96 x 72 canvases at a pixel ratio of 1 (plan section 7), and
 * after a change only the thumbs the command names are drawn again.
 */

import { FLIP_LIMITS, FLIP_SIZES } from '../../format/flipbook.js';
import { addFrame, copyFrame, deleteFrame, moveFrame } from './edits.js';
import { drawFrame, fitStage } from './draw.js';

const STYLE_ID = 'flipbook-strip-style';

/**
 * What the buttons say when the flipbook is full: the same plain sentence the
 * status line shows, so a disabled button still says why in its title and to a
 * screen reader.
 * @returns {string}
 */
export function fullFramesMessage() {
  return `That is the last frame you can add (${FLIP_LIMITS.maxFrames}).`;
}

const CSS = `
.flipbook-strip { display: flex; flex-direction: column; gap: 6px; padding: 6px 12px 10px; border-top: 2px solid #2f2a3f; }
.flipbook-thumblist { display: flex; gap: 8px; overflow-x: auto; padding: 4px 2px 8px; }
.flipbook-thumb {
  flex: 0 0 auto; padding: 2px;
  border: 4px solid #b9b3c6; border-radius: 8px; background: #ffffff; cursor: pointer;
}
.flipbook-thumb canvas { display: block; }
.flipbook-thumb.flipbook-open { border-color: #ffd600; box-shadow: 0 0 0 2px #2f2a3f; }
.flipbook-thumb:focus-visible { outline: 3px solid #1e88e5; }
.flipbook-frameactions { display: flex; flex-wrap: wrap; gap: 10px; justify-content: center; }
.flipbook-frameactions button {
  min-height: 44px; padding: 0 16px;
  font: 18px/1.2 system-ui, -apple-system, "Segoe UI", sans-serif;
  color: #2f2a3f; background: #ffe066;
  border: 3px solid #2f2a3f; border-radius: 14px; cursor: pointer;
}
.flipbook-frameactions button:hover { background: #ffd43b; }
.flipbook-frameactions button:disabled { opacity: 0.45; cursor: default; }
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
 * @param {string} label
 * @returns {HTMLButtonElement}
 */
function button(label) {
  const b = document.createElement('button');
  b.type = 'button';
  b.textContent = label;
  return b;
}

/**
 * Which thumbnails a change makes stale: the frames a flipbook command names,
 * or 'all' for anything else (a new frame, a different comic, a plain change).
 * @param {{ type: string, command: object | null }} change
 * @param {string} objectId the flipbook the strip shows
 * @param {{ id: string }[]} frames its frames, as they are now
 * @returns {string[] | 'all'} frame ids to redraw
 */
export function thumbsToRedraw(change, objectId, frames) {
  if (!change || (change.type !== 'execute' && change.type !== 'undo' && change.type !== 'redo')) return 'all';
  const command = change.command;
  if (!command || command.kind !== 'flipbook' || typeof command.objectId !== 'string') return 'all';
  if (command.objectId !== objectId) return [];
  const exists = new Set();
  for (const frame of frames || []) {
    if (frame && typeof frame.id === 'string') exists.add(frame.id);
  }
  /** @type {string[]} */
  const out = [];
  for (const id of Array.isArray(command.frameIds) ? command.frameIds : []) {
    if (exists.has(id)) out.push(id);
  }
  return out;
}

/**
 * Build the strip into `host`.
 * @param {object} options
 * @param {HTMLElement} options.host
 * @param {object} options.api the studio's little interface (see studio.js)
 * @returns {{ sync: (redraw?: string[] | 'all' | null) => void, retire: () => void }}
 */
export function createStrip({ host, api }) {
  ensureStyle();

  const strip = document.createElement('div');
  strip.className = 'flipbook-strip';
  const list = document.createElement('div');
  list.className = 'flipbook-thumblist';
  const actions = document.createElement('div');
  actions.className = 'flipbook-frameactions';
  strip.append(list, actions);
  host.append(strip);

  const nextBtn = button('➕ Next frame');
  const copyBtn = button('📋 Copy');
  const leftBtn = button('◀ Move');
  const rightBtn = button('Move ▶');
  const deleteBtn = button('🗑 Delete');
  actions.append(nextBtn, copyBtn, leftBtn, rightBtn, deleteBtn);

  /** @type {{ button: HTMLButtonElement, canvas: HTMLCanvasElement }[]} */
  const thumbs = [];
  /** Whether the flipbook was already full at the last sync, to say it once. */
  let lastFull = null;

  /** Free every thumbnail's pixels, then its button. */
  function emptyThumbs() {
    for (const thumb of thumbs) {
      thumb.canvas.width = 0;
      thumb.canvas.height = 0;
      thumb.button.remove();
    }
    thumbs.length = 0;
  }

  /** Draw one thumbnail from the frame it shows. */
  function drawThumb(index) {
    const frame = api.getFrames()[index];
    const thumb = thumbs[index];
    if (!thumb) return;
    const c2d = thumb.canvas.getContext('2d');
    if (!c2d) return;
    c2d.setTransform(1, 0, 0, 1, 0, 0);
    c2d.clearRect(0, 0, thumb.canvas.width, thumb.canvas.height);
    drawFrame(c2d, frame || null, fitStage(thumb.canvas.width, thumb.canvas.height), { paper: '#ffffff' });
  }

  /** Make a thumbnail button for one frame. */
  function makeThumb(index) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'flipbook-thumb';
    b.setAttribute('aria-label', `Frame ${index + 1}`);
    b.title = `Frame ${index + 1}`;
    const canvas = document.createElement('canvas');
    canvas.width = FLIP_SIZES.thumbWidth;
    canvas.height = FLIP_SIZES.thumbHeight;
    canvas.style.width = `${FLIP_SIZES.thumbWidth}px`;
    canvas.style.height = `${FLIP_SIZES.thumbHeight}px`;
    b.append(canvas);
    b.addEventListener('click', () => api.openFrame(index));
    list.append(b);
    thumbs.push({ button: b, canvas });
  }

  /**
   * Bring the strip in line with the flipbook.
   * @param {string[] | 'all' | null} [redraw] which thumbnails need drawing again
   */
  function sync(redraw = 'all') {
    const frames = api.getFrames();
    const open = api.getFrame();
    const openId = open ? open.id : null;

    // The number of frames decides the shapes; the rest only changes labels.
    if (thumbs.length !== frames.length) {
      emptyThumbs();
      for (let i = 0; i < frames.length; i += 1) makeThumb(i);
      redraw = 'all';
    } else {
      for (let i = 0; i < thumbs.length; i += 1) {
        thumbs[i].button.setAttribute('aria-label', `Frame ${i + 1}`);
        thumbs[i].button.title = `Frame ${i + 1}`;
      }
    }

    const redrawIds = new Set(Array.isArray(redraw) ? redraw : []);
    for (let i = 0; i < frames.length; i += 1) {
      if (redraw === 'all' || redrawIds.has(frames[i] && frames[i].id)) drawThumb(i);
      const isOpen = frames[i] && frames[i].id === openId;
      thumbs[i].button.classList.toggle('flipbook-open', isOpen);
      thumbs[i].button.setAttribute('aria-current', isOpen ? 'true' : 'false');
    }

    const count = frames.length;
    const index = api.getIndex();
    // At the limit the buttons say why they are grey, out loud and on hover.
    const full = count >= FLIP_LIMITS.maxFrames;
    const fullText = full ? fullFramesMessage() : '';
    for (const b of [nextBtn, copyBtn]) {
      b.disabled = full;
      if (full) {
        b.title = fullText;
        b.setAttribute('aria-label', fullText);
      } else {
        b.removeAttribute('title');
        b.removeAttribute('aria-label');
      }
    }
    // Say it in the status line at the moment the child fills the flipbook.
    if (full && lastFull === false) api.say(fullText);
    lastFull = full;
    leftBtn.disabled = index <= 0;
    rightBtn.disabled = index >= count - 1;
  }

  /** Run a command built from the open frame; refusals speak in plain words. */
  function run(build) {
    let command;
    try {
      command = build();
    } catch (e) {
      api.say(e && e.message ? e.message : 'That did not work. Please try again.');
      return;
    }
    api.run(command);
  }

  nextBtn.addEventListener('click', () => {
    const open = api.getFrame();
    if (!open) return;
    const command = addFrame(api.editor.comic, api.pageId, api.objectId, open.id);
    if (api.run(command)) api.openFrameById(command.newFrameId);
  });

  copyBtn.addEventListener('click', () => {
    const open = api.getFrame();
    if (!open) return;
    const command = copyFrame(api.editor.comic, api.pageId, api.objectId, open.id);
    if (api.run(command)) api.openFrameById(command.newFrameId);
  });

  leftBtn.addEventListener('click', () => {
    const open = api.getFrame();
    if (!open) return;
    run(() => moveFrame(api.editor.comic, api.pageId, api.objectId, open.id, -1));
  });

  rightBtn.addEventListener('click', () => {
    const open = api.getFrame();
    if (!open) return;
    run(() => moveFrame(api.editor.comic, api.pageId, api.objectId, open.id, 1));
  });

  // The last frame cannot be deleted: the command clears it instead, so Undo
  // brings the drawing back and a flipbook always keeps a frame.
  deleteBtn.addEventListener('click', () => {
    const open = api.getFrame();
    if (!open) return;
    run(() => deleteFrame(api.editor.comic, api.pageId, api.objectId, open.id));
  });

  sync('all');

  return {
    sync,
    retire() {
      emptyThumbs();
      strip.remove();
    },
  };
}
