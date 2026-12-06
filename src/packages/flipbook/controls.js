/**
 * The studio's play bar and its keyboard, as pure rules plus one small UI.
 *
 * Playing and changing frame are NOT edits: they never touch the undo stack.
 * Speed and Loop are saved settings, so they go through setPlayback and are one
 * undo step each (plan section 5.1).
 */

import { DEFAULT_FPS, FPS_STEPS } from '../../format/flipbook.js';
import { setPlayback } from './edits.js';

const STYLE_ID = 'flipbook-controls-style';

const CSS = `
.flipbook-playbar {
  display: flex; flex-wrap: wrap; align-items: center; justify-content: center;
  gap: 10px; padding: 8px 12px; border-top: 2px solid #2f2a3f;
}
.flipbook-playbar button {
  min-height: 44px; padding: 0 16px;
  font: 18px/1.2 system-ui, -apple-system, "Segoe UI", sans-serif;
  color: #2f2a3f; background: #ffe066;
  border: 3px solid #2f2a3f; border-radius: 14px; cursor: pointer;
}
.flipbook-playbar button:hover { background: #ffd43b; }
.flipbook-playbar button:disabled { opacity: 0.45; cursor: default; }
.flipbook-playbar button[aria-pressed="true"] { background: #b2f2bb; }
.flipbook-playbar .flipbook-step { min-width: 52px; padding: 0 10px; }
.flipbook-speed { font: 18px/1.2 system-ui, -apple-system, "Segoe UI", sans-serif; min-width: 96px; }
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

/** A key event's job in the studio, or null when the studio ignores it. */
const KEY_ACTIONS = {
  ArrowLeft: 'prev',
  ArrowRight: 'next',
  ' ': 'play',
  Escape: 'done',
};

/**
 * What a key press means inside the studio. Never a bare letter that the
 * editor could also use: N adds a frame, Z only undoes with Ctrl or Meta.
 * @param {{ key: string, ctrlKey?: boolean, metaKey?: boolean, shiftKey?: boolean, altKey?: boolean }} e
 * @returns {'prev' | 'next' | 'play' | 'add' | 'undo' | 'redo' | 'done' | null}
 */
export function keyAction(e) {
  if (!e || typeof e.key !== 'string') return null;
  const mod = e.ctrlKey === true || e.metaKey === true;
  const key = e.key;
  const lower = key.length === 1 ? key.toLowerCase() : key;

  if (mod) {
    if (lower === 'z') return e.shiftKey === true ? 'redo' : 'undo';
    if (lower === 'y') return 'redo';
    return null;
  }
  if (lower === 'n') return 'add';
  return KEY_ACTIONS[key] || null;
}

/**
 * The next speed up or down, stopping at the ends. A speed that is not one of
 * the steps at all falls back to the default speed.
 * @param {number} fps
 * @param {number} dir +1 to go faster, -1 to go slower
 * @returns {number}
 */
export function speedStep(fps, dir) {
  const at = FPS_STEPS.indexOf(fps);
  if (at < 0) return DEFAULT_FPS;
  const step = dir < 0 ? -1 : 1;
  const next = Math.max(0, Math.min(FPS_STEPS.length - 1, at + step));
  return FPS_STEPS[next];
}

/**
 * Build the play bar into `host`.
 * @param {object} options
 * @param {HTMLElement} options.host
 * @param {object} options.api the studio's little interface (see studio.js)
 * @returns {{ refresh: () => void, retire: () => void }}
 */
export function createControls({ host, api }) {
  ensureStyle();

  const bar = document.createElement('div');
  bar.className = 'flipbook-playbar';
  bar.setAttribute('role', 'toolbar');
  bar.setAttribute('aria-label', 'Play');

  const firstBtn = button('⏮', 'flipbook-step');
  firstBtn.setAttribute('aria-label', '⏮ First frame');
  firstBtn.title = 'First frame';

  const playBtn = button('▶ Play', 'flipbook-play');

  const lastBtn = button('⏭', 'flipbook-step');
  lastBtn.setAttribute('aria-label', '⏭ Last frame');
  lastBtn.title = 'Last frame';

  const loopBtn = button('🔁 Loop', 'flipbook-loop');
  const soundBtn = button('🔊 Sound', 'flipbook-sound');
  const slowerBtn = button('🐢', 'flipbook-step flipbook-slower');
  const fasterBtn = button('🐇', 'flipbook-step flipbook-faster');
  slowerBtn.setAttribute('aria-label', '🐢 Slower');
  fasterBtn.setAttribute('aria-label', '🐇 Faster');
  slowerBtn.title = 'Slower';
  fasterBtn.title = 'Faster';

  const speedLabel = document.createElement('span');
  speedLabel.className = 'flipbook-speed';

  bar.append(firstBtn, playBtn, lastBtn, loopBtn, soundBtn, slowerBtn, speedLabel, fasterBtn);
  host.append(bar);

  /** Speed and Loop are saved settings: one undo step each. */
  function changePlayback(settings) {
    let command;
    try {
      command = setPlayback(api.editor.comic, api.pageId, api.objectId, settings);
    } catch (e) {
      api.say(e && e.message ? e.message : 'That did not work. Please try again.');
      return;
    }
    api.run(command);
  }

  firstBtn.addEventListener('click', () => api.openFrame(0));
  lastBtn.addEventListener('click', () => api.openFrame(api.getFrames().length - 1));
  playBtn.addEventListener('click', () => {
    if (api.isPlaying()) api.stop();
    else api.play();
  });
  loopBtn.addEventListener('click', () => {
    const object = api.getObject();
    changePlayback({ loop: !(object && object.loop === true) });
  });
  soundBtn.addEventListener('click', () => api.toggleSound());
  slowerBtn.addEventListener('click', () => {
    const object = api.getObject();
    changePlayback({ fps: speedStep(object && object.fps, -1) });
  });
  fasterBtn.addEventListener('click', () => {
    const object = api.getObject();
    changePlayback({ fps: speedStep(object && object.fps, 1) });
  });

  /** Bring the bar in line with the flipbook and the player. */
  function refresh() {
    const object = api.getObject();
    const fps = object && Number(object.fps) > 0 ? object.fps : DEFAULT_FPS;
    const loop = !(object && object.loop === false);
    const count = api.getFrames().length;
    playBtn.textContent = api.isPlaying() ? '⏹ Stop' : '▶ Play';
    loopBtn.setAttribute('aria-pressed', String(loop));
    soundBtn.setAttribute('aria-pressed', String(api.isSoundOn()));
    speedLabel.textContent = `${fps} a second`;
    firstBtn.disabled = api.getIndex() <= 0;
    lastBtn.disabled = api.getIndex() >= count - 1;
    slowerBtn.disabled = fps <= FPS_STEPS[0];
    fasterBtn.disabled = fps >= FPS_STEPS[FPS_STEPS.length - 1];
  }

  refresh();

  return {
    refresh,
    retire() {
      bar.remove();
    },
  };
}
