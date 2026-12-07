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
.flipbook-playmodes { display: flex; gap: 6px; flex-wrap: wrap; align-items: center; }
.flipbook-playmodes button { padding: 0 10px; }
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

/**
 * The three ways a cartoon can play (plan decision 9): once through, round and
 * round, or there and back. There and back is `loop: true` with `pingpong`.
 * @type {ReadonlyArray<{ id: 'once' | 'loop' | 'pingpong', label: string, icon: string, title: string }>}
 */
export const PLAY_MODES = Object.freeze([
  Object.freeze({ id: 'once', label: 'Play once', icon: '➡️', title: 'Play it once and stop' }),
  Object.freeze({ id: 'loop', label: 'Loop', icon: '🔁', title: 'Round and round for ever' }),
  Object.freeze({ id: 'pingpong', label: 'There and back', icon: '↔️', title: 'Forwards, then backwards' }),
]);

/**
 * Which of the three ways a flipbook plays, from its saved settings.
 * A book saved before there-and-back existed has no `pingpong` and loops,
 * exactly as it always did.
 * @param {{ loop?: boolean, pingpong?: boolean } | null} object
 * @returns {'once' | 'loop' | 'pingpong'}
 */
export function playMode(object) {
  if (object && object.loop === false) return 'once';
  return object && object.pingpong === true ? 'pingpong' : 'loop';
}

/**
 * The saved settings for one of the three ways. The other mode's field is sent
 * as false, which deletes it: a field at its default is never written.
 * @param {'once' | 'loop' | 'pingpong'} mode
 * @returns {{ loop: boolean, pingpong: boolean }}
 */
export function modePatch(mode) {
  if (mode === 'once') return { loop: false, pingpong: false };
  if (mode === 'pingpong') return { loop: true, pingpong: true };
  return { loop: true, pingpong: false };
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
 *
 * While a cartoon is PLAYING there is only one job for a key: stop. Space and
 * Esc stop and put the studio back on the frame it was editing (so Esc never
 * closes the studio out from under a cartoon), and the drawing keys do nothing
 * until it stops.
 * @param {{ key: string, ctrlKey?: boolean, metaKey?: boolean, shiftKey?: boolean, altKey?: boolean }} e
 * @param {{ playing?: boolean }} [options]
 * @returns {'prev' | 'next' | 'play' | 'add' | 'undo' | 'redo' | 'done' | 'stop' | null}
 */
export function keyAction(e, { playing = false } = {}) {
  if (!e || typeof e.key !== 'string') return null;
  const mod = e.ctrlKey === true || e.metaKey === true;
  const key = e.key;
  const lower = key.length === 1 ? key.toLowerCase() : key;

  if (playing) return key === ' ' || key === 'Escape' ? 'stop' : null;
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

  const loopGroup = document.createElement('div');
  loopGroup.className = 'flipbook-playmodes';
  loopGroup.setAttribute('role', 'group');
  loopGroup.setAttribute('aria-label', 'How it plays');
  /** @type {Map<string, HTMLButtonElement>} */
  const modeButtons = new Map();
  for (const mode of PLAY_MODES) {
    const b = button(`${mode.icon} ${mode.label}`, `flipbook-mode flipbook-mode-${mode.id}`);
    b.title = mode.title;
    b.setAttribute('aria-label', mode.label);
    b.addEventListener('click', () => {
      if (playMode(api.getObject()) === mode.id) return;
      changePlayback(modePatch(mode.id));
    });
    modeButtons.set(mode.id, b);
    loopGroup.append(b);
  }

  const soundBtn = button('🔊 Sound', 'flipbook-sound');
  const slowerBtn = button('🐢', 'flipbook-step flipbook-slower');
  const fasterBtn = button('🐇', 'flipbook-step flipbook-faster');
  slowerBtn.setAttribute('aria-label', '🐢 Slower');
  fasterBtn.setAttribute('aria-label', '🐇 Faster');
  slowerBtn.title = 'Slower';
  fasterBtn.title = 'Faster';

  const speedLabel = document.createElement('span');
  speedLabel.className = 'flipbook-speed';

  bar.append(firstBtn, playBtn, lastBtn, loopGroup, soundBtn, slowerBtn, speedLabel, fasterBtn);
  host.append(bar);

  /** Speed and the play mode are saved settings: one undo step each. */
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
    const mode = playMode(object);
    const count = api.getFrames().length;
    playBtn.textContent = api.isPlaying() ? '⏹ Stop' : '▶ Play';
    for (const [id, b] of modeButtons) b.setAttribute('aria-pressed', String(id === mode));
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
