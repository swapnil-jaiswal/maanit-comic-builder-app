/**
 * The "Play cartoon" viewer (plan section 5.1): a centred pop-up that plays a
 * flipbook large, with Play, Stop, Loop and Sound.
 *
 * It is a real modal <dialog> with ordinary HTML buttons (plan B4). Opening it
 * shows frame 1 and makes no sound; the first click on ▶ Play unlocks audio and
 * starts the clock. Playing, Loop and Sound are NOT edits: they never touch the
 * undo stack and never mark the comic as changed.
 *
 * Everything is let go on close (plan section 7): the clock is stopped, the
 * animation frame is cancelled, the canvas is freed and focus goes back where
 * it was.
 */
import { FLIP_SIZES } from '../../format/flipbook.js';
import { drawFrame, fitStage } from './draw.js';
import { createPlayer } from './player.js';
import { getFlick } from './sound.js';

const STYLE_ID = 'flipbook-viewer-style';

const CSS = `
.flipbook-viewer {
  padding: 0; border: 3px solid #2f2a3f; border-radius: 18px;
  background: #fffdf4; color: #2f2a3f;
  font: 18px/1.35 system-ui, -apple-system, "Segoe UI", sans-serif;
  max-width: 96vw; max-height: 96vh; overflow: auto;
}
.flipbook-viewer::backdrop { background: rgba(10, 8, 18, 0.72); }
.flipbook-viewer-top {
  display: flex; align-items: center; justify-content: space-between; gap: 12px;
  padding: 10px 16px 6px;
}
.flipbook-viewer-title { font-size: 22px; font-weight: 700; }
.flipbook-viewer-count { font-size: 20px; font-weight: 700; letter-spacing: 0.02em; }
.flipbook-viewer canvas {
  display: block; width: 100%; height: auto;
  background: #ffffff; border-top: 2px solid #2f2a3f; border-bottom: 2px solid #2f2a3f;
}
.flipbook-viewer-bar { display: flex; flex-wrap: wrap; gap: 10px; justify-content: center; padding: 12px 16px 16px; }
.flipbook-viewer button {
  min-height: 44px; padding: 8px 18px;
  font: 18px/1.2 system-ui, -apple-system, "Segoe UI", sans-serif;
  color: #2f2a3f; background: #ffe066;
  border: 3px solid #2f2a3f; border-radius: 14px; cursor: pointer;
}
.flipbook-viewer button:hover { background: #ffd43b; }
.flipbook-viewer button:disabled { opacity: 0.5; cursor: default; }
.flipbook-viewer button[aria-pressed="true"] { background: #b2f2bb; }
.flipbook-viewer-close { background: #fff3b0; }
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
 * @param {string} tag
 * @param {string} [className]
 * @param {string} [text]
 * @returns {HTMLElement}
 */
function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

/**
 * @param {string} label
 * @param {string} className
 * @returns {HTMLButtonElement}
 */
function button(label, className) {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = className;
  b.textContent = label;
  return b;
}

/**
 * The canvas size to use: 4:3, pixel ratio 1, at most the viewer's own cap
 * and no bigger than the window, so the whole cartoon is on screen.
 * @returns {{ width: number, height: number }}
 */
function canvasSize() {
  const maxWidth = FLIP_SIZES.viewerMaxWidth;
  const maxHeight = FLIP_SIZES.viewerMaxHeight;
  let width = maxWidth;
  if (typeof window !== 'undefined') {
    const roomH = Math.max(160, window.innerHeight - 190);
    const roomW = Math.max(240, window.innerWidth - 48);
    width = Math.min(maxWidth, roomW, Math.floor((roomH * maxWidth) / maxHeight));
  }
  width = Math.max(160, Math.min(maxWidth, width));
  const height = Math.round((width * maxHeight) / maxWidth);
  return { width, height: Math.min(maxHeight, Math.max(120, height)) };
}

/**
 * Open the viewer for one flipbook.
 *
 * @param {object} flipbook a flipbook object from the comic (read, never changed)
 * @param {{ title?: string }} [options] the comic's title, shown at the top
 * @returns {() => void} call to close the viewer
 */
export function openViewer(flipbook, { title = '' } = {}) {
  ensureStyle();

  const frames = flipbook && Array.isArray(flipbook.frames) ? flipbook.frames : [];
  const total = frames.length;
  const holds = frames.map((frame) => (frame && frame.hold ? frame.hold : 1));
  const fps = Number(flipbook && flipbook.fps) > 0 ? flipbook.fps : 6;
  let loop = !(flipbook && flipbook.loop === false);
  let index = 0;
  let closed = false;

  const flick = getFlick();
  /** @type {HTMLElement | null} */
  const before = document.activeElement instanceof HTMLElement ? document.activeElement : null;

  const dialog = /** @type {HTMLDialogElement} */ (document.createElement('dialog'));
  dialog.className = 'flipbook-viewer';
  dialog.setAttribute('aria-label', title ? `Play cartoon: ${title}` : 'Play cartoon');

  const top = el('div', 'flipbook-viewer-top');
  const heading = el('span', 'flipbook-viewer-title', title || 'Play cartoon');
  const count = el('span', 'flipbook-viewer-count', '');
  count.setAttribute('aria-live', 'polite');
  const closeBtn = button('✖ Close', 'flipbook-viewer-close');
  top.append(heading, count, closeBtn);

  const canvas = document.createElement('canvas');
  const size = canvasSize();
  canvas.width = size.width;
  canvas.height = size.height;
  const c2d = canvas.getContext('2d');

  const bar = el('div', 'flipbook-viewer-bar');
  const playBtn = button('▶ Play', 'flipbook-viewer-play');
  const loopBtn = button('🔁 Loop', 'flipbook-viewer-loop');
  const soundBtn = button('🔊 Sound', 'flipbook-viewer-sound');
  loopBtn.setAttribute('aria-pressed', String(loop));
  soundBtn.setAttribute('aria-pressed', String(flick.enabled));
  bar.append(playBtn, loopBtn, soundBtn);

  dialog.append(top, canvas, bar);

  /** Say which frame is showing. */
  function showCount() {
    count.textContent = total ? `Frame ${index + 1} of ${total}` : 'No frames yet';
  }

  /** Draw one frame large, on white paper. */
  function showFrame(at) {
    index = Math.max(0, Math.min(total - 1, at));
    showCount();
    if (!c2d) return;
    const fit = fitStage(canvas.width, canvas.height);
    c2d.clearRect(0, 0, canvas.width, canvas.height);
    drawFrame(c2d, frames[index] || null, fit, { paper: '#ffffff' });
  }

  const player = createPlayer({
    getHolds: () => holds,
    getFps: () => fps,
    getLoop: () => loop,
    onFrame: (at) => {
      showFrame(at);
      flick.flick();
    },
    onEnd: () => setPlaying(false),
    onStop: () => setPlaying(false), // Stop, the end, or a hidden tab
    doc: document,
  });

  /** @param {boolean} on */
  function setPlaying(on) {
    playBtn.textContent = on ? '⏹ Stop' : '▶ Play';
  }

  playBtn.addEventListener('click', () => {
    if (player.playing) {
      player.stop();
      setPlaying(false);
      return;
    }
    flick.unlock(); // inside the click, as browsers require
    player.play(0);
    setPlaying(player.playing);
  });

  loopBtn.addEventListener('click', () => {
    loop = !loop; // watching is not an edit, so this is not saved or undone
    loopBtn.setAttribute('aria-pressed', String(loop));
  });

  soundBtn.addEventListener('click', () => {
    const on = !flick.enabled;
    flick.setEnabled(on);
    if (on) flick.unlock();
    soundBtn.setAttribute('aria-pressed', String(on));
  });

  /** Close the viewer and let go of everything it holds. */
  function close() {
    if (closed) return;
    closed = true;
    player.destroy();
    setPlaying(false);
    flick.close(); // the shared AudioContext is freed with the viewer
    if (dialog.open) dialog.close();
    dialog.remove();
    canvas.width = 0;
    canvas.height = 0;
    if (before && before.isConnected) before.focus();
  }

  closeBtn.addEventListener('click', close);
  dialog.addEventListener('cancel', (e) => {
    // Escape closes the cartoon, not what is behind it.
    e.preventDefault();
    close();
  });
  dialog.addEventListener('keydown', (e) => {
    // Keys belong to the cartoon; the editor and the reader never hear them.
    e.stopPropagation();
  });

  document.body.append(dialog);
  showFrame(0); // opening shows frame 1 and makes no sound
  dialog.showModal();
  playBtn.focus();

  return close;
}
