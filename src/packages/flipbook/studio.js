/**
 * The Flipbook studio: one full-screen modal dialog where a child draws the
 * frames of one flipbook (plan section 4) and plays them back (plan P7).
 *
 * Top bar: the title, "Frame N of M", how much ink is left, Undo, Redo and
 * Done. Left: the seven tools and eight pens, and beside them the actor bar
 * (the comic's cast, this page's stickers and sound words). Middle: the stage.
 * Right: Ghost, Clear frame, Save as GIF and the two starters. Bottom: the play
 * bar (speed, once / loop / there and back) and the frame strip.
 *
 * Playing is Cinema Play: the tools, the actor bar, the strip and the side bars
 * go away, the stage grows to the play layout (1000 x 750 at most) on a dark
 * surround, and a strip of controls stays: Stop, Sound and a live
 * "Frame N of M" counter. A click, Space or Esc stops and puts the studio back
 * exactly where it was: the same frame open, focus back on the same button.
 * The clock paints on every animation frame (`stage.showPlayhead`), so actors
 * glide between frames instead of jumping, and sound words fire on the beat.
 *
 * One paper flick at Play start only: at twelve frames a second a flick per
 * frame buzzes and drowns the sound words (plan decision 13).
 *
 * Every change goes through editor.stack with a command from
 * src/packages/flipbook/edits.js, so undo works for the whole gesture. Playing
 * and changing frame are not edits and never touch the stack. Focus is trapped
 * inside the dialog and goes back to the page on close; every canvas, sprite
 * sheet, audio context and listener is freed when it closes (plan section 7).
 */

import { DEFAULT_FPS, toPlaybook } from '../../format/flipbook.js';
import { recount } from '../../core/sizeBudget.js';
import { findFrameIndex, inkLeft } from './model.js';
import { addFrame, clearFrame, replaceFrames } from './edits.js';
import { drawFrame } from './draw.js';
import { createPlayer, cues } from './player.js';
import { getFlick } from './sound.js';
import { saveGif, GIF_LABEL } from './gif.js';
import { bouncingBall, waveLesson, waveOffer } from './starter.js';
import { keyAction, createControls } from './controls.js';
import { createStage } from './stage.js';
import { createStrip, thumbsToRedraw } from './strip.js';
import { createActorBar } from './actorBar.js';
import { createSprites } from './sprites.js';

const STYLE_ID = 'flipbook-studio-style';

/** Said when an undo or redo inside the studio fails (it changes nothing). */
const UNDO_FAILED = 'That could not be undone. Please try again.';

/**
 * How long one painted frame of Cinema Play may take before the studio gives
 * up the big stage, in milliseconds. A cartoon runs at 12 frames a second, so
 * 16 ms is nearly a whole frame's budget for the painting alone (plan P7).
 */
export const PLAY_FRAME_BUDGET_MS = 16;
/** How many play ticks are measured before that decision is made. */
const PLAY_SAMPLES = 24;

/**
 * Which of the stage's two layouts Cinema Play uses, from a measured paint
 * time per tick: the big play layout (1000 x 750 at most) when a frame fits in
 * the budget, and the editing 800 x 600 when it does not.
 * @param {number} paintMs the measured time one painted tick takes
 * @returns {'play' | 'draw'}
 */
export function playLayoutFor(paintMs) {
  return Number(paintMs) > PLAY_FRAME_BUDGET_MS ? 'draw' : 'play';
}

/**
 * One measuring step for Cinema Play's layout.
 *
 * The very first tick is the browser's warm-up (shader, texture, first-time
 * compile) and never decides on its own. After it, ONE tick over the budget
 * is enough to choose the 800 x 600 drawing stage: a machine that paints one
 * tick slowly paints them all slowly, and a 24-tick average would leave the
 * child watching a stuttering 1000 x 750 film for its first two seconds. When
 * every tick fits, the decision is made on the average of the first
 * PLAY_SAMPLES ticks, as before.
 *
 * @param {{ measured: number, paintMs: number }} before the ticks measured so far, and their average
 * @param {number} tickMs this tick's paint time
 * @returns {{ measured: number, paintMs: number, layout: 'play' | 'draw' | null }}
 *   `layout` is null while there is nothing to decide yet
 */
export function measureStep(before, tickMs) {
  const taken = Number.isFinite(tickMs) && tickMs >= 0 ? tickMs : 0;
  const measured = Math.max(0, Math.round(Number(before && before.measured) || 0)) + 1;
  const was = Math.max(0, Number(before && before.paintMs) || 0);
  const paintMs = measured === 1 ? taken : (was * (measured - 1) + taken) / measured;
  const slow = measured > 1 && taken > PLAY_FRAME_BUDGET_MS;
  if (!slow && measured < PLAY_SAMPLES) return { measured, paintMs, layout: null };
  return { measured, paintMs, layout: slow ? 'draw' : playLayoutFor(paintMs) };
}

/**
 * The words both counters say, from a frame index and how many frames there are.
 * @param {number} index
 * @param {number} total
 * @returns {string}
 */
export function frameLabel(index, total) {
  const count = Math.max(0, Math.round(Number(total) || 0));
  if (!count) return 'No frames yet';
  const at = Math.max(0, Math.min(count - 1, Math.round(Number(index) || 0)));
  return `Frame ${at + 1} of ${count}`;
}

/**
 * The open studio's close(), kept at module level so a second studio never
 * leaves the first one's listeners, canvases, player or audio behind.
 * @type {null | (() => void)}
 */
let closeOpenStudio = null;

const CSS = `
.flipbook-studio[open] {
  position: fixed; inset: 0; width: 100vw; height: 100vh;
  max-width: none; max-height: none; margin: 0; padding: 0; border: 0;
  background: #fffdf4; color: #2f2a3f;
  font: 18px/1.35 system-ui, -apple-system, "Segoe UI", sans-serif;
  display: grid; grid-template-rows: auto minmax(0, 1fr) auto auto;
}
.flipbook-studio::backdrop { background: rgba(10, 8, 18, 0.72); }
.flipbook-top {
  display: flex; flex-wrap: wrap; align-items: center; gap: 12px;
  padding: 8px 14px; border-bottom: 2px solid #2f2a3f;
}
.flipbook-brand { font-size: 22px; font-weight: 700; }
.flipbook-count { font-size: 20px; font-weight: 700; white-space: nowrap; }
.flipbook-inkgroup { display: flex; align-items: center; gap: 8px; flex: 1 1 180px; min-width: 160px; }
.flipbook-inkname { font-size: 18px; white-space: nowrap; }
.flipbook-ink {
  flex: 1 1 auto; height: 20px; background: #e6e2ee;
  border: 2px solid #2f2a3f; border-radius: 10px; overflow: hidden;
}
.flipbook-ink-fill { height: 100%; width: 100%; background: #43a047; }
.flipbook-topbuttons { display: flex; gap: 8px; }
.flipbook-top button, .flipbook-right button {
  min-height: 44px; padding: 0 14px;
  font: 18px/1.2 system-ui, -apple-system, "Segoe UI", sans-serif;
  color: #2f2a3f; background: #ffe066;
  border: 3px solid #2f2a3f; border-radius: 14px; cursor: pointer;
}
.flipbook-top button:hover, .flipbook-right button:hover { background: #ffd43b; }
.flipbook-top button:disabled { opacity: 0.45; cursor: default; }
.flipbook-right button[aria-pressed="true"] { background: #b2f2bb; }
.flipbook-done { background: #d7f5d0; }
.flipbook-done:hover { background: #c3efb9; }
.flipbook-middle { display: flex; gap: 12px; padding: 8px 12px; min-height: 0; }
.flipbook-left { width: 136px; flex: 0 0 auto; overflow-y: auto; }
.flipbook-actorhost { width: 210px; flex: 0 0 auto; overflow-y: auto; }
.flipbook-centre { flex: 1 1 auto; min-width: 0; min-height: 0; display: flex; flex-direction: column; }
.flipbook-right { width: 172px; flex: 0 0 auto; display: flex; flex-direction: column; gap: 8px; }
.flipbook-status {
  min-height: 26px; padding: 0 8px; text-align: center;
  font: 18px/1.3 system-ui, -apple-system, "Segoe UI", sans-serif; color: #b3261e;
}
/* ---- Cinema Play: the picture, its dark surround, and the few controls ---- */
.flipbook-cinema {
  position: fixed; left: 50%; bottom: 0.5rem; transform: translateX(-50%); z-index: 70;
  display: flex; align-items: center; gap: 12px;
  padding: 6px 14px; border: 2px solid #ffd600; border-radius: 16px;
  background: rgba(20, 16, 28, 0.9); color: #fff7dc;
  font: 18px/1.2 system-ui, -apple-system, "Segoe UI", sans-serif;
}
.flipbook-cinema[hidden] { display: none; }
.flipbook-cinema-count { font-size: 20px; font-weight: 700; min-width: 9rem; text-align: center; }
.flipbook-cinema button {
  min-height: 44px; padding: 0 16px;
  font: 18px/1.2 system-ui, -apple-system, "Segoe UI", sans-serif;
  color: #2f2a3f; background: #ffe066;
  border: 3px solid #ffd600; border-radius: 12px; cursor: pointer;
}
.flipbook-cinema button:hover { background: #ffd43b; }
.flipbook-cinema button[aria-pressed="true"] { background: #b2f2bb; }
.flipbook-studio.flipbook-playing { background: #14101c; grid-template-rows: minmax(0, 1fr); }
.flipbook-studio.flipbook-playing .flipbook-top,
.flipbook-studio.flipbook-playing .flipbook-left,
.flipbook-studio.flipbook-playing .flipbook-actorhost,
.flipbook-studio.flipbook-playing .flipbook-right,
.flipbook-studio.flipbook-playing .flipbook-playhost,
.flipbook-studio.flipbook-playing .flipbook-striphost,
.flipbook-studio.flipbook-playing .flipbook-status { display: none; }
.flipbook-studio.flipbook-playing .flipbook-middle { padding: 0 0 64px; gap: 0; }
.flipbook-studio.flipbook-playing canvas.flipbook-stage { border-color: #ffd600; border-radius: 8px; }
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
 * @param {string} [className]
 * @returns {HTMLButtonElement}
 */
function button(label, className) {
  const b = document.createElement('button');
  b.type = 'button';
  if (className) b.className = className;
  b.textContent = label;
  return b;
}

/**
 * @param {object} comic
 * @param {string} pageId
 * @param {string} objectId
 * @returns {object | null}
 */
function findFlipbook(comic, pageId, objectId) {
  const page = comic && Array.isArray(comic.pages) ? comic.pages.find((p) => p.id === pageId) : null;
  if (!page || !Array.isArray(page.objects)) return null;
  const object = page.objects.find((o) => o.id === objectId);
  return object && object.type === 'flipbook' ? object : null;
}

/**
 * Open the studio for one flipbook.
 * @param {import('../../core/editor.js').Editor} editor
 * @param {string} pageId
 * @param {string} objectId
 * @returns {(() => void) | null} call to close the studio
 */
export function openStudio(editor, pageId, objectId) {
  const book = findFlipbook(editor.comic, pageId, objectId);
  if (!book) return null;
  // Only one studio at a time. The open one is closed properly, so its
  // listeners, canvases, player and audio go with it; pulling its dialog out
  // of the page would leave all of that running.
  if (closeOpenStudio) closeOpenStudio();

  ensureStyle();
  recount(editor.comic);

  const frames = Array.isArray(book.frames) ? book.frames : [];
  const state = {
    index: 0,
    frameId: frames.length ? frames[0].id : null,
    ghost: true,
    /** The green ghost of the frame after, from the strip. */
    nextGhost: true,
    playing: false,
    /** Where the clock says the film is, while it plays. */
    playIndex: 0,
    filmMs: 0,
    closed: false,
    /** The playbook and its sprite lookup for the open flipbook. */
    book: null,
    spriteFor: null,
    cueList: [],
    /** The measured cost of painting one play tick, and the layout it chose. */
    paintMs: 0,
    measured: 0,
    layout: null,
    /** Whether the wave lesson is waiting for the child's yes. */
    waveArmed: false,
  };

  /**
   * The history length when the studio opened. Undo stops here: the page's own
   * earlier steps (adding the flipbook, moving it) are not the child's drawing
   * work, and undoing them from inside the studio would pull the flipbook out
   * from under the studio.
   */
  let undoFloor = editor.stack.done.length;
  /** Commands that were already undone when the studio opened: not ours to redo. */
  const redoOutside = new Set(editor.stack.undone);

  /** @type {HTMLElement | null} */
  const before = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  /** Whatever had the focus when Play was pressed: it gets it back on Stop. */
  let focusBefore = null;

  // ---- the dialog and its pieces ----

  const dialog = /** @type {HTMLDialogElement} */ (document.createElement('dialog'));
  dialog.className = 'flipbook-studio';
  dialog.setAttribute('aria-label', 'Flipbook');
  dialog.tabIndex = -1; // a place to hold focus when no button can

  const top = el('div', 'flipbook-top');
  const brand = el('span', 'flipbook-brand', '🎞️ Flipbook');
  const count = el('span', 'flipbook-count', '');
  count.setAttribute('aria-live', 'polite');
  const inkGroup = el('div', 'flipbook-inkgroup');
  inkGroup.setAttribute('aria-label', 'Ink left');
  const inkName = el('span', 'flipbook-inkname', 'Ink left');
  const inkBar = el('div', 'flipbook-ink');
  inkBar.setAttribute('role', 'progressbar');
  inkBar.setAttribute('aria-label', 'Ink left');
  const inkFill = el('div', 'flipbook-ink-fill');
  inkBar.append(inkFill);
  inkGroup.append(inkName, inkBar);
  const topButtons = el('div', 'flipbook-topbuttons');
  const undoBtn = button('↩ Undo');
  const redoBtn = button('↪ Redo');
  const doneBtn = button('✅ Done', 'flipbook-done');
  topButtons.append(undoBtn, redoBtn, doneBtn);
  top.append(brand, count, inkGroup, topButtons);

  const middle = el('div', 'flipbook-middle');
  const left = el('div', 'flipbook-left');
  const actorHost = el('div', 'flipbook-actorhost');
  const centre = el('div', 'flipbook-centre');
  const right = el('div', 'flipbook-right');
  middle.append(left, actorHost, centre, right);

  const status = el('div', 'flipbook-status');
  status.setAttribute('role', 'status');
  status.setAttribute('aria-live', 'polite');

  const ghostBtn = button('👻 Ghost', 'flipbook-ghost');
  ghostBtn.setAttribute('aria-pressed', 'true');
  const clearBtn = button('🧹 Clear frame', 'flipbook-clear');
  const gifBtn = button('💾 Save as GIF', 'flipbook-gif');
  // The file says what it is: the same words the making-your-GIF dialog uses,
  // so a child knows the GIF has no sound in it (plan P8's GIF_LABEL).
  gifBtn.title = GIF_LABEL;
  gifBtn.setAttribute('aria-label', `💾 Save as GIF · ${GIF_LABEL}`);
  const starterBtn = button('🏀 Try the bouncing ball', 'flipbook-starter');
  const waveBtn = button('👋 Try the wave lesson', 'flipbook-wave');
  waveBtn.title = 'A three-picture lesson: wave without moving your feet';
  right.append(ghostBtn, clearBtn, gifBtn, starterBtn, waveBtn);

  const playHost = el('div', 'flipbook-playhost');
  const stripHost = el('div', 'flipbook-striphost');

  // The few controls Cinema Play keeps: a live counter, Stop and Sound.
  const cinema = el('div', 'flipbook-cinema');
  cinema.hidden = true;
  cinema.setAttribute('role', 'group');
  cinema.setAttribute('aria-label', 'Playing');
  const cinemaCount = el('span', 'flipbook-cinema-count', '');
  cinemaCount.setAttribute('aria-live', 'polite');
  const cinemaStop = button('⏹ Stop', 'flipbook-cinema-stop');
  const cinemaSound = button('🔊 Sound', 'flipbook-cinema-sound');
  cinemaSound.setAttribute('aria-pressed', 'true');
  cinema.append(cinemaCount, cinemaStop, cinemaSound);

  dialog.append(top, middle, playHost, stripHost, cinema);

  // ---- the studio's little interface, shared with the sub-modules ----

  /** @type {any} */
  const api = {
    editor,
    pageId,
    objectId,
    getObject() {
      return findFlipbook(editor.comic, pageId, objectId);
    },
    getFrames() {
      const object = api.getObject();
      return object && Array.isArray(object.frames) ? object.frames : [];
    },
    getIndex() {
      return state.index;
    },
    getFrame() {
      return api.getFrames()[state.index] || null;
    },
    isPlaying() {
      return state.playing;
    },
    isSoundOn() {
      return flick.enabled;
    },
    say(text) {
      status.textContent = text || '';
    },
    /** Run a command; a refusal leaves the comic as it was and says why. */
    run(command) {
      try {
        editor.stack.execute(command);
        editor.stack.sealLast();
        return true;
      } catch (e) {
        api.say(e && e.message ? e.message : 'That did not work. Please try again.');
        return false;
      }
    },
    openFrame(index) {
      openFrameAt(index);
    },
    openFrameById(id) {
      const at = findFrameIndex(api.getObject(), id);
      if (at >= 0) openFrameAt(at);
      else sync();
    },
    play() {
      play();
    },
    stop() {
      stopPlaying();
    },
    toggleSound() {
      toggleSound();
    },
    /** The one shape every painter draws from, kept in step by sync(). */
    getBook() {
      return state.book;
    },
    /** The flipbook's own actor list, for the actor bar and the move tool. */
    getActors() {
      const object = api.getObject();
      return object && Array.isArray(object.actors) ? object.actors : [];
    },
    /** What draw.js's paintAt wants for `sprites`: a name to a picture. */
    getSprites() {
      return state.spriteFor;
    },
    /** What the clock last showed: where the playhead is and which frame it is on. */
    getPlayhead() {
      return { playing: state.playing, index: state.playIndex, filmMs: state.filmMs };
    },
    /** Show or put away the green ghost of the frame after (used by the strip). */
    showNextGhost(on) {
      state.nextGhost = on !== false;
      stage.showGhosts(api.getFrame() || null, state.nextGhost ? nextFrame() : null);
    },
  };

  const flick = getFlick();
  /** The actors' pictures: rasterised once, warmed before Play, freed on close. */
  const sprites = createSprites({ editor });

  const stage = createStage({ toolsHost: left, canvasHost: centre, api });
  centre.append(status);
  const strip = createStrip({ host: stripHost, api });
  const actorBar = createActorBar({ host: actorHost, api });
  const controls = createControls({ host: playHost, api });

  const player = createPlayer({
    getHolds: () => api.getFrames().map((frame) => (frame && frame.hold ? frame.hold : 1)),
    getFps: () => {
      const object = api.getObject();
      return object && Number(object.fps) > 0 ? object.fps : DEFAULT_FPS;
    },
    getLoop: () => {
      const object = api.getObject();
      return !(object && object.loop === false);
    },
    getPingpong: () => {
      const object = api.getObject();
      return Boolean(object && object.pingpong === true);
    },
    getCues: () => state.cueList,
    onFrame: (at) => {
      state.playIndex = at;
      showCounter(at);
    },
    // Every animation frame: the actors glide and the sound words land on their
    // beat. One blit of the frame's ink plus the actors, never a re-stroke.
    onTick: (at) => {
      state.filmMs = at.filmMs;
      const started = nowMs();
      stage.showPlayhead(at.filmMs);
      measureTick(nowMs() - started);
    },
    onCue: (cue) => flick.cue(cue.sound),
    // A cartoon that plays once finishes ON its last frame: that is the frame
    // the child is left looking at, and what the counter says. Stop, a click,
    // Space and Esc are the ways back to the frame that was being edited.
    onEnd: () => {
      const list = api.getFrames();
      if (list.length) {
        state.index = list.length - 1;
        state.frameId = list[list.length - 1].id;
      }
      stopPlaying();
    },
    onStop: () => stopPlaying(),
    doc: document,
  });

  // ---- undo and redo, kept inside this studio's own work ----

  /**
   * The undo floor, lowered if the stack itself was trimmed to its limit.
   * @returns {number}
   */
  function floorNow() {
    if (editor.stack.done.length < undoFloor) undoFloor = editor.stack.done.length;
    return undoFloor;
  }

  /** Is there an edit this studio made that can still be undone? */
  function canUndoHere() {
    return editor.stack.done.length > floorNow();
  }

  /** Is there an edit this studio undid that can still be redone? */
  function canRedoHere() {
    const undone = editor.stack.undone;
    const top = undone[undone.length - 1];
    return Boolean(top) && !redoOutside.has(top);
  }

  /** One undo of the studio's own work; a refusal is said in plain words. */
  function undoHere() {
    if (!canUndoHere()) return false;
    try {
      return editor.stack.undo();
    } catch (e) {
      console.error(e);
      api.say(UNDO_FAILED);
      return false;
    }
  }

  /** One redo of what this studio undid; never the page's older history. */
  function redoHere() {
    if (!canRedoHere()) return false;
    try {
      return editor.stack.redo();
    } catch (e) {
      console.error(e);
      api.say(UNDO_FAILED);
      return false;
    }
  }

  // ---- playing (Cinema Play) ----

  /** A clock in milliseconds, for measuring one painted tick. */
  function nowMs() {
    return typeof performance !== 'undefined' && typeof performance.now === 'function'
      ? performance.now()
      : Date.now();
  }

  /**
   * Measure one painted tick, and give up the big stage the moment one tick
   * after the warm-up does not fit in PLAY_FRAME_BUDGET_MS (see measureStep).
   * @param {number} ms
   */
  function measureTick(ms) {
    if (state.layout) return;
    const step = measureStep({ measured: state.measured, paintMs: state.paintMs }, ms);
    state.measured = step.measured;
    state.paintMs = step.paintMs;
    if (!step.layout) return;
    state.layout = step.layout;
    dialog.dataset.playPaintMs = state.paintMs.toFixed(2);
    dialog.dataset.playLayout = state.layout;
    if (state.layout === 'draw') stage.layout('draw');
  }

  /**
   * Show the frame number in both counters: the small one in the top bar and
   * the big one Cinema Play keeps on screen. This is the counter that used to
   * freeze during Play.
   * @param {number} index
   */
  function showCounter(index) {
    const text = frameLabel(index, api.getFrames().length);
    count.textContent = text;
    cinemaCount.textContent = text;
  }

  function play() {
    if (state.playing || !api.getFrames().length) return;
    focusBefore = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    // Warm the actors' pictures before the first frame: sync() has usually done
    // this already, and warm() only draws what is missing.
    if (state.book) sprites.warm(state.book).catch((e) => console.error(e));
    dialog.classList.add('flipbook-playing'); // the picture gets the room first
    state.playing = true;
    state.playIndex = state.index;
    stage.setPlaying(true);
    // A machine that cannot paint the big stage in time uses the drawing stage.
    if (state.layout === 'draw') stage.layout('draw');
    cinema.hidden = false;
    cinemaSound.setAttribute('aria-pressed', String(flick.enabled));
    showCounter(state.index);
    controls.refresh();
    flick.unlock(); // inside the click, as browsers require
    flick.flick(); // one paper flick at Play start, and none per frame
    player.play(state.index);
    cinemaStop.focus(); // keys and the next click belong to the cartoon
  }

  /**
   * Put the studio back to "not playing": the bars and the strip come back,
   * the open frame is drawn again exactly as it was, and focus returns to
   * whatever had it when Play was pressed. Called by Stop, by a click on the
   * picture, by Space or Esc, by the end of a once-through cartoon and by a
   * hidden tab (through the player's onStop), so all of them leave the same
   * state behind.
   */
  function stopPlaying() {
    player.stop();
    if (!state.playing) return;
    state.playing = false;
    dialog.classList.remove('flipbook-playing');
    cinema.hidden = true;
    // The stage goes back to the drawing layout and redraws the open frame;
    // the strip's highlight follows the frame the child was editing.
    stage.setPlaying(false);
    showCounter(state.index);
    controls.refresh();
    strip.sync(null);
    const back = focusBefore && focusBefore.isConnected && focusBefore.getClientRects().length > 0
      ? focusBefore
      : null;
    focusBefore = null;
    if (back) back.focus();
    else if (dialog.open) dialog.focus();
  }

  function toggleSound() {
    const on = !flick.enabled;
    flick.setEnabled(on);
    if (on) flick.unlock();
    cinemaSound.setAttribute('aria-pressed', String(on));
    controls.refresh();
  }

  // ---- frames ----

  /** Open a frame. Playing and changing frame are not edits. */
  function openFrameAt(index) {
    const list = api.getFrames();
    if (!list.length) return;
    if (state.playing) stopPlaying();
    const at = Math.max(0, Math.min(list.length - 1, Math.round(index)));
    state.index = at;
    state.frameId = list[at].id;
    sync();
  }

  /** The frame after the open one, or null. */
  function nextFrame() {
    const list = api.getFrames();
    return state.index + 1 < list.length ? list[state.index + 1] || null : null;
  }

  /**
   * Read the flipbook again after a change and put every part in step: the
   * playbook every painter uses, the actors' pictures, and the four pieces of
   * the studio.
   * @param {{ type?: string, command?: object } | null} [change]
   */
  function sync(change) {
    if (state.closed) return;
    if (state.playing) stopPlaying();
    const object = api.getObject();
    if (!object || !Array.isArray(object.frames) || !object.frames.length) {
      close();
      return;
    }
    const list = object.frames;
    // Keep the open frame by id; if it is gone, clamp the place it had.
    let at = findFrameIndex(object, state.frameId);
    if (at < 0) at = Math.max(0, Math.min(list.length - 1, state.index));
    state.index = at;
    state.frameId = list[at].id;
    // A button that just became disabled drops focus to the page; hold it here.
    const active = document.activeElement;

    // The one shape the stage, the strip, the GIF and the viewer all draw from.
    state.book = toPlaybook(object);
    state.spriteFor = sprites.lookup(state.book);
    state.cueList = cues(state.book);
    if (state.book.actors.length) sprites.warm(state.book).catch((e) => console.error(e));
    // A new or changed actor can move the layout of the film's frame times.
    if (!state.playing && state.playIndex !== state.index) state.playIndex = state.index;

    showCounter(at);
    const ink = inkLeft(object);
    inkFill.style.width = `${Math.round(ink.fraction * 100)}%`;
    inkBar.setAttribute('aria-valuenow', String(Math.round(ink.fraction * 100)));
    inkBar.title = `${ink.left} points of ink left`;
    undoBtn.disabled = !canUndoHere();
    redoBtn.disabled = !canRedoHere();

    const oneEmptyFrame = list.length === 1 && Array.isArray(list[0].strokes) && list[0].strokes.length === 0;
    starterBtn.hidden = !oneEmptyFrame;
    showWave(object);

    stage.refresh();
    strip.sync(change ? thumbsToRedraw(change, objectId, list) : 'all');
    actorBar.refresh();
    controls.refresh();

    if (dialog.open && active && active !== document.body && dialog.contains(active)
      && (active.disabled === true || !active.isConnected)) {
      const list2 = focusables();
      (list2[0] || dialog).focus();
    }
  }

  /**
   * Offer the wave lesson (plan P6): straight into an empty flipbook, and only
   * after the child says yes when there are pictures already.
   * @param {object} object the flipbook
   */
  function showWave(object) {
    const offer = waveOffer(object, state.waveArmed);
    waveBtn.hidden = !offer.show;
    waveBtn.textContent = state.waveArmed ? '✅ Yes, show me' : '👋 Try the wave lesson';
  }

  // ---- buttons ----

  doneBtn.addEventListener('click', close);
  undoBtn.addEventListener('click', () => undoHere());
  redoBtn.addEventListener('click', () => redoHere());

  ghostBtn.addEventListener('click', () => {
    state.ghost = !state.ghost;
    ghostBtn.setAttribute('aria-pressed', String(state.ghost));
    stage.setGhost(state.ghost);
  });

  clearBtn.addEventListener('click', () => {
    const frame = api.getFrame();
    if (!frame) return;
    api.run(clearFrame(editor.comic, pageId, objectId, frame.id));
  });

  gifBtn.addEventListener('click', () => {
    const object = api.getObject();
    if (!object) return;
    api.say('');
    const book = toPlaybook(object);
    const spritesForGif = sprites.lookup(book);
    // Every pose the film wears, before the first frame is encoded.
    sprites.warm(book)
      .catch((e) => console.error(e))
      .then(() => saveGif(object, {
        title: editor.comic.title,
        paint: (ctx, frame, fit) => drawFrame(ctx, frame, fit, { paper: '#ffffff' }),
        sprites: spritesForGif,
      }))
      .catch((error) => {
        console.error(error);
        api.say('The GIF could not be made. Please try again.');
      });
  });

  starterBtn.addEventListener('click', () => {
    api.run(replaceFrames(editor.comic, pageId, objectId, bouncingBall()));
  });

  waveBtn.addEventListener('click', () => {
    const object = api.getObject();
    const offer = waveOffer(object, state.waveArmed);
    if (offer.ask) {
      // A flipbook with pictures already: ask once, replacing them on the yes.
      state.waveArmed = true;
      showWave(object);
      api.say('This will replace your pictures with the lesson. Press it again to go ahead.');
      return;
    }
    state.waveArmed = false;
    api.say('');
    api.run(replaceFrames(editor.comic, pageId, objectId, waveLesson()));
  });

  cinemaStop.addEventListener('click', () => stopPlaying());
  cinemaSound.addEventListener('click', () => toggleSound());

  // ---- keyboard ----

  /** Every button inside the dialog that can take focus, in order. */
  function focusables() {
    return [...dialog.querySelectorAll('button')].filter((node) => !node.disabled && node.getClientRects().length > 0);
  }

  function onKeyDown(e) {
    if (e.key === 'Tab') {
      const list = focusables();
      e.preventDefault();
      if (!list.length) return;
      const at = list.indexOf(/** @type {Element} */ (document.activeElement));
      let next;
      if (e.shiftKey) next = at <= 0 ? list.length - 1 : at - 1;
      else next = at < 0 || at >= list.length - 1 ? 0 : at + 1;
      list[next].focus();
      return;
    }
    const action = keyAction(e, { playing: state.playing });
    if (!action) {
      // Keys never reach the editor while the studio is open.
      e.stopPropagation();
      return;
    }
    e.preventDefault();
    e.stopPropagation();
    if (action === 'stop') stopPlaying();
    else if (action === 'prev') openFrameAt(state.index - 1);
    else if (action === 'next') openFrameAt(state.index + 1);
    else if (action === 'play') { if (state.playing) stopPlaying(); else play(); }
    else if (action === 'undo') undoHere();
    else if (action === 'redo') redoHere();
    else if (action === 'done') close();
    else if (action === 'add') addFrameAfterOpen();
  }

  /** ➕ Next frame, from the keyboard too. */
  function addFrameAfterOpen() {
    const open = api.getFrame();
    if (!open) return;
    const command = addFrame(editor.comic, pageId, objectId, open.id);
    if (api.run(command)) api.openFrameById(command.newFrameId);
  }

  // ---- opening and closing ----

  const offChange = editor.on('change', (change) => sync(change));
  const offComic = editor.on('comic', () => close());

  /**
   * Give focus back to the page, never to <body>. The "✏️ Edit frames" button
   * is looked up again here: the flipbook bar is rebuilt whenever the comic or
   * the selection changes, so the element held from before is often gone.
   */
  function returnFocus() {
    const candidates = [
      document.querySelector('.flipbook-bar .flipbook-edit-frames'),
      before,
      document.getElementById('undo'),
      document.querySelector('#tools button'),
    ];
    for (const node of candidates) {
      if (!(node instanceof HTMLElement) || node === document.body || !node.isConnected) continue;
      if (node.disabled === true || node.getClientRects().length === 0) continue;
      node.focus();
      if (document.activeElement === node) return;
    }
  }

  /** Stop everything, free every canvas and sound, and give the page back. */
  function close() {
    if (state.closed) return;
    state.closed = true;
    if (closeOpenStudio === close) closeOpenStudio = null;
    player.destroy();
    state.playing = false;
    sprites.dispose(); // the sprite sheet and its throwaway canvas go too
    flick.close(); // the shared AudioContext is freed with the studio
    if (typeof offChange === 'function') offChange();
    if (typeof offComic === 'function') offComic();
    if (watcher) watcher.disconnect();
    controls.retire();
    actorBar.retire();
    strip.retire();
    stage.retire();
    cinema.remove();
    if (dialog.open) dialog.close();
    dialog.remove();
    recount(editor.comic);
    returnFocus();
    // The page shows frame 1, which may have changed while the studio was open.
    editor.requestRender();
  }

  dialog.addEventListener('cancel', (e) => {
    // Escape is Done: the dialog closes with the studio, not behind it. (While
    // a cartoon plays, Escape stops it instead: see onKeyDown.)
    e.preventDefault();
    close();
  });
  dialog.addEventListener('keydown', onKeyDown);

  /**
   * A click on the picture (or anywhere in the cartoon) stops Cinema Play and
   * does nothing else: the press must not also draw a dot on the frame the
   * studio is about to go back to. Presses on the few controls that stay (Stop,
   * Sound) are left alone.
   */
  dialog.addEventListener('pointerdown', (event) => {
    if (!state.playing) return;
    const target = /** @type {Element | null} */ (event.target);
    if (target && typeof target.closest === 'function' && target.closest('.flipbook-cinema')) return;
    event.preventDefault();
    event.stopPropagation();
    stopPlaying();
  }, true);

  /**
   * Lay the stage out for the room it really has. The centre column changes
   * size when the strip fills up, when the actor bar grows, and when Cinema
   * Play takes the bars away, so the canvas follows its box instead of keeping
   * the size it had on the day the studio opened.
   */
  let laidOutFor = '';
  function layoutStage() {
    const rect = centre.getBoundingClientRect();
    laidOutFor = `${Math.round(rect.width)}x${Math.round(rect.height)}`;
    stage.layout();
  }

  /** Watch the picture's box; a changed box is a new layout, nothing else is. */
  const watcher = typeof ResizeObserver === 'function'
    ? new ResizeObserver(() => {
      if (state.closed) return;
      const rect = centre.getBoundingClientRect();
      const now = `${Math.round(rect.width)}x${Math.round(rect.height)}`;
      if (now === laidOutFor) return;
      layoutStage();
    })
    : null;

  document.body.append(dialog);
  dialog.showModal();
  stage.layout();
  sync();
  if (!dialog.open) {
    // The dialog did not open, so there is no studio to close. Everything it
    // built (the player, the sprites, the flick, the editor subscriptions, the
    // ResizeObserver) is freed here, or it would outlive a studio nobody can
    // see and keep drawing into a stage that is not on screen.
    close();
    return null;
  }
  closeOpenStudio = close;
  if (watcher) watcher.observe(centre);
  // One more layout once the browser has given the dialog its real size.
  requestAnimationFrame(() => {
    if (!state.closed) layoutStage();
  });
  return close;
}
