/**
 * Package "sounds" (next-wave plan 2.3, piece 23): the sound a sound word
 * makes.
 *
 * - Selecting exactly one sound word shows a small bar near it: "🔊 Sound:"
 *   with a list of the ten sounds and "🔇 No sound", plus "▶️ Try".
 * - Picking a sound writes `object.sound` through updateObject(), so it is one
 *   undo step and the byte budget stays exact. "No sound" deletes the key
 *   instead of writing a default.
 * - The AudioContext is made on the Try tap only and then reused; nothing is
 *   created on load, on selecting a sound word or on choosing a sound. The
 *   recipes come from ./synth.js, which frees every node when a sound ends.
 *
 * A caption is a text object too, but it has no sound, so the bar stays hidden
 * for it.
 */
import { SOUND_IDS } from '../../format/look.js';
import { updateObject } from '../../core/edits.js';
import { play } from './synth.js';
import { currentDock } from '../../ui/dock.js';

/** Plain names a child reads, in the order SOUND_IDS lists them. */
const NAMES = Object.freeze({
  boom: 'Boom',
  zap: 'Zap',
  crash: 'Crash',
  pow: 'Pow',
  whoosh: 'Whoosh',
  splat: 'Splat',
  ding: 'Ding',
  boing: 'Boing',
  zoom: 'Zoom',
  pop: 'Pop',
});

const NO_SOUND = '🔇 No sound';

const STYLE_ID = 'sounds-style';

const STYLES = `
.sounds-bar {
  position: fixed;
  z-index: 31; /* above the object bar, below tool popovers */
  display: flex;
  align-items: center;
  gap: 10px;
  max-width: calc(100vw - 16px);
  padding: 8px 10px;
  background: #fffdf3;
  border: 3px solid #1b1b1b;
  border-radius: 16px;
  box-shadow: 0 6px 18px rgba(0, 0, 0, 0.25);
  font: 18px/1.2 system-ui, sans-serif;
  color: #1b1b1b;
}
.sounds-bar[hidden] { display: none; }
.sounds-label {
  display: flex;
  align-items: center;
  gap: 6px;
  font-weight: bold;
  white-space: nowrap;
}
.sounds-pick {
  min-height: 44px;
  max-width: 11rem;
  padding: 0 8px;
  font: 18px/1 system-ui, sans-serif;
  color: #1b1b1b;
  background: #ffffff;
  border: 2px solid #1b1b1b;
  border-radius: 12px;
  cursor: pointer;
}
.sounds-try {
  min-height: 44px;
  padding: 0 14px;
  font: 18px/1 system-ui, sans-serif;
  color: #1b1b1b;
  background: #ffe680;
  border: 2px solid #1b1b1b;
  border-radius: 12px;
  cursor: pointer;
}
.sounds-try:hover:not(:disabled) { background: #ffd84d; }
.sounds-try:disabled { opacity: 0.45; cursor: default; }
`.trim();

/** Add this package's stylesheet once. */
function injectStyles() {
  if (document.getElementById(STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent = STYLES;
  document.head.append(style);
}

/**
 * Tell the child something in the usual place, without stopping the app.
 * A failure ("this browser cannot play sounds") is sticky, so it waits for ✖
 * instead of vanishing after six seconds (review 20).
 * @param {string} message
 * @param {{ sticky?: boolean }} [options]
 */
function say(message, { sticky = false } = {}) {
  document.dispatchEvent(new CustomEvent('app-message', {
    detail: sticky ? { message, sticky: true } : message,
  }));
}

/**
 * The one selected sound word, or null when the selection is empty, holds
 * more than one thing, or is not a sound word.
 * @param {import('../../core/editor.js').Editor} editor
 * @returns {object | null}
 */
function selectedSoundWord(editor) {
  const ids = editor.selection;
  if (ids.length !== 1) return null;
  const object = editor.currentPage.objects.find((o) => o.id === ids[0]);
  return object && object.type === 'sfx' ? object : null;
}

/**
 * The bar that follows the selected sound word.
 * @param {import('../../core/editor.js').Editor} editor
 * @returns {() => void} removes the bar, its listeners and its AudioContext
 */
function setupBar(editor) {
  const bar = document.createElement('div');
  bar.className = 'sounds-bar';
  bar.hidden = true;
  bar.setAttribute('role', 'toolbar');
  bar.setAttribute('aria-label', 'Sound');
  // Keep the canvas selection while a control in the bar is pressed.
  bar.addEventListener('mousedown', (event) => event.preventDefault());

  const label = document.createElement('label');
  label.className = 'sounds-label';
  label.textContent = '🔊 Sound:';

  const pick = document.createElement('select');
  pick.className = 'sounds-pick';
  pick.setAttribute('aria-label', 'Sound for this word');
  pick.title = 'Pick the sound this word makes.';
  const none = document.createElement('option');
  none.value = '';
  none.textContent = NO_SOUND;
  pick.append(none);
  for (const id of SOUND_IDS) {
    const option = document.createElement('option');
    option.value = id;
    option.textContent = NAMES[id] || id;
    pick.append(option);
  }
  label.append(pick);

  const tryButton = document.createElement('button');
  tryButton.type = 'button';
  tryButton.className = 'sounds-try';
  tryButton.textContent = '▶️ Try';

  bar.append(label, tryButton);
  document.body.append(bar);

  // The shared dock holds the bar (round 2, Fable #6), so picking a sound never
  // covers the word it is for. Built without a dock (the unit tests) it floats.
  const dock = currentDock();
  const docked = dock ? dock.add({ id: 'sound', title: '🔊 Sound', order: 28, element: bar }) : null;

  /** The AudioContext, made on the first Try tap and reused afterwards. */
  let audio = null;

  /**
   * The AudioContext for the Try tap. Only a tap calls this, so no browser
   * starts an audio thread just because a sound word was selected.
   * @returns {object | null} the context, or null when the browser has none
   */
  function audioForTap() {
    const Context = typeof window !== 'undefined' ? window.AudioContext : null;
    if (!Context) return null;
    if (!audio) audio = new Context();
    // Chromium starts a context made in a tap running; a later tap still
    // resumes one the browser suspended (for example after a phone call).
    if (audio.state === 'suspended' && typeof audio.resume === 'function') {
      audio.resume().catch(() => {});
    }
    return audio;
  }

  /** Put the bar just above the selected sound word, or below when there is no room. */
  function place() {
    if (docked) return; // the dock owns where the bar sits
    const object = selectedSoundWord(editor);
    if (!object) return;
    const stage = document.getElementById('stage');
    const area = stage
      ? stage.getBoundingClientRect()
      : { left: 0, top: 0, right: window.innerWidth, bottom: window.innerHeight, width: window.innerWidth, height: window.innerHeight };
    const width = bar.offsetWidth || 380;
    const height = bar.offsetHeight || 64;
    let left = area.left + (area.width - width) / 2;
    let top = area.top + 8;
    const view = editor.view;
    if (view && typeof view.pageToScreen === 'function') {
      const a = view.pageToScreen({ x: object.x, y: object.y });
      const b = view.pageToScreen({ x: object.x + object.w, y: object.y + object.h });
      left = (a.x + b.x) / 2 - width / 2;
      // The object bar sits below the selection, so above is the quiet side.
      if (a.y - 12 - height >= area.top) top = a.y - 12 - height;
      else top = b.y + 12;
    }
    left = Math.max(area.left + 8, Math.min(left, window.innerWidth - width - 8));
    top = Math.max(area.top + 8, Math.min(top, Math.min(window.innerHeight, area.bottom) - height - 8));
    bar.style.left = `${Math.round(left)}px`;
    bar.style.top = `${Math.round(top)}px`;
  }

  /** Show, hide and fill the bar from the current selection. */
  function refresh() {
    const object = selectedSoundWord(editor);
    if (!object) {
      bar.hidden = true;
      return;
    }
    const current = typeof object.sound === 'string' ? object.sound : '';
    if (pick.value !== current) pick.value = current;
    tryButton.disabled = current === '';
    tryButton.title = current === ''
      ? 'Pick a sound first, then tap Try.'
      : `Hear the ${NAMES[current] || current} sound.`;
    bar.hidden = false;
    place();
  }

  /** Write the picked sound as one undo step; "No sound" deletes the field. */
  function choose() {
    const object = selectedSoundWord(editor);
    if (!object) return;
    const next = pick.value === '' ? undefined : pick.value;
    if ((object.sound || undefined) === next) return;
    const { stack } = editor;
    stack.sealLast();
    try {
      stack.execute(updateObject(editor.comic, editor.currentPageId, object.id, { sound: next }, 'change sound'));
    } catch (e) {
      console.error('The sound could not be changed:', e);
      say('That sound could not be saved. Try another one?', { sticky: true });
    } finally {
      stack.sealLast();
    }
    refresh();
  }

  /** Play the sound on this tap, making the AudioContext here if needed. */
  function tryIt() {
    const object = selectedSoundWord(editor);
    if (!object || !object.sound) return;
    const context = audioForTap();
    if (!context) {
      say('This browser cannot play sounds.', { sticky: true });
      return;
    }
    play(context, object.sound);
  }

  pick.addEventListener('change', choose);
  tryButton.addEventListener('click', tryIt);

  const offs = [
    editor.on('selection', refresh),
    editor.on('page', refresh),
    editor.on('change', refresh),
    editor.on('comic', refresh),
  ];
  window.addEventListener('resize', place);
  // Follow the selection when the page is zoomed or scrolled.
  const stageEl = document.getElementById('stage');
  const follow = () => { if (!bar.hidden) place(); };
  if (stageEl) {
    stageEl.addEventListener('scroll', follow);
    stageEl.addEventListener('zoom-changed', follow);
  }
  refresh();

  return () => {
    for (const off of offs) off();
    window.removeEventListener('resize', place);
    if (stageEl) {
      stageEl.removeEventListener('scroll', follow);
      stageEl.removeEventListener('zoom-changed', follow);
    }
    if (audio && typeof audio.close === 'function') audio.close().catch(() => {});
    audio = null;
    if (docked) docked.remove();
    bar.remove();
  };
}

/**
 * Wire the sound bar to the editor.
 * @param {import('../../core/editor.js').Editor} editor
 * @returns {() => void} undoes the setup
 */
export function setup(editor) {
  injectStyles();
  return setupBar(editor);
}
