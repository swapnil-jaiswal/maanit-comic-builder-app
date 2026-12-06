/**
 * The Flipbook studio: one full-screen modal dialog where a child draws the
 * frames of one flipbook (plan section 4).
 *
 * Top bar: the title, "Frame N of M", how much ink is left, Undo, Redo and
 * Done. Left: the six tools and eight pens. Middle: the stage. Right: Ghost,
 * Clear frame, Save as GIF and the bouncing-ball starter. Bottom: the play bar
 * and the frame strip.
 *
 * Every change goes through editor.stack with a command from
 * src/packages/flipbook/edits.js, so undo works for the whole gesture. Playing
 * and changing frame are not edits and never touch the stack. Focus is trapped
 * inside the dialog and goes back to the page on close; every canvas is freed
 * and every listener removed when it closes (plan section 7).
 */

import { DEFAULT_FPS } from '../../format/flipbook.js';
import { recount } from '../../core/sizeBudget.js';
import { findFrameIndex, inkLeft } from './model.js';
import { addFrame, clearFrame, replaceFrames } from './edits.js';
import { drawFrame } from './draw.js';
import { createPlayer } from './player.js';
import { getFlick } from './sound.js';
import { saveGif } from './gif.js';
import { bouncingBall } from './starter.js';
import { keyAction, createControls } from './controls.js';
import { createStage } from './stage.js';
import { createStrip, thumbsToRedraw } from './strip.js';

const STYLE_ID = 'flipbook-studio-style';

/** Said when an undo or redo inside the studio fails (it changes nothing). */
const UNDO_FAILED = 'That could not be undone. Please try again.';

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
.flipbook-centre { flex: 1 1 auto; min-width: 0; min-height: 0; display: flex; flex-direction: column; }
.flipbook-right { width: 172px; flex: 0 0 auto; display: flex; flex-direction: column; gap: 8px; }
.flipbook-status {
  min-height: 26px; padding: 0 8px; text-align: center;
  font: 18px/1.3 system-ui, -apple-system, "Segoe UI", sans-serif; color: #b3261e;
}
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
    playing: false,
    closed: false,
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
  const centre = el('div', 'flipbook-centre');
  const right = el('div', 'flipbook-right');
  middle.append(left, centre, right);

  const status = el('div', 'flipbook-status');
  status.setAttribute('role', 'status');
  status.setAttribute('aria-live', 'polite');

  const ghostBtn = button('👻 Ghost', 'flipbook-ghost');
  ghostBtn.setAttribute('aria-pressed', 'true');
  const clearBtn = button('🧹 Clear frame', 'flipbook-clear');
  const gifBtn = button('💾 Save as GIF', 'flipbook-gif');
  const starterBtn = button('🏀 Try the bouncing ball', 'flipbook-starter');
  right.append(ghostBtn, clearBtn, gifBtn, starterBtn);

  const playHost = el('div', 'flipbook-playhost');
  const stripHost = el('div', 'flipbook-striphost');

  dialog.append(top, middle, playHost, stripHost);

  // ---- the studio's little interface, shared with the three sub-modules ----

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
  };

  const flick = getFlick();

  const stage = createStage({ toolsHost: left, canvasHost: centre, api });
  centre.append(status);
  const strip = createStrip({ host: stripHost, api });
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
    onFrame: (at) => {
      stage.showFrame(api.getFrames()[at] || null);
      flick.flick();
    },
    onEnd: () => stopPlaying(),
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

  /** Is there an edit this studio undid that can be redone? */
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

  // ---- playing ----

  function play() {
    if (state.playing || !api.getFrames().length) return;
    flick.unlock(); // inside the click, as browsers require
    state.playing = true;
    stage.setPlaying(true);
    player.play(state.index);
    controls.refresh();
  }

  /**
   * Put the studio back to "not playing": the button says Play again, the
   * ghost comes back and the open frame is drawn. Called by the Stop button,
   * the Space bar, the end of a non-looping cartoon and a hidden tab (through
   * the player's onStop), so all of them leave the same state behind.
   */
  function stopPlaying() {
    player.stop();
    if (!state.playing) return;
    state.playing = false;
    stage.setPlaying(false);
    controls.refresh();
  }

  function toggleSound() {
    const on = !flick.enabled;
    flick.setEnabled(on);
    if (on) flick.unlock();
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

  /** Read the flipbook again after a change and put every part in step. */
  function sync(change) {
    if (state.closed) return;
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

    count.textContent = `Frame ${at + 1} of ${list.length}`;
    const ink = inkLeft(object);
    inkFill.style.width = `${Math.round(ink.fraction * 100)}%`;
    inkBar.setAttribute('aria-valuenow', String(Math.round(ink.fraction * 100)));
    inkBar.title = `${ink.left} points of ink left`;
    undoBtn.disabled = !canUndoHere();
    redoBtn.disabled = !canRedoHere();

    const oneEmptyFrame = list.length === 1 && Array.isArray(list[0].strokes) && list[0].strokes.length === 0;
    starterBtn.hidden = !oneEmptyFrame;

    stage.refresh();
    strip.sync(change ? thumbsToRedraw(change, objectId, list) : 'all');
    controls.refresh();

    if (dialog.open && active && active !== document.body && dialog.contains(active)
      && (active.disabled === true || !active.isConnected)) {
      const list2 = focusables();
      (list2[0] || dialog).focus();
    }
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
    saveGif(object, {
      title: editor.comic.title,
      paint: (ctx, frame, fit) => drawFrame(ctx, frame, fit, { paper: '#ffffff' }),
    }).catch((error) => {
      console.error(error);
      api.say('The GIF could not be made. Please try again.');
    });
  });

  starterBtn.addEventListener('click', () => {
    api.run(replaceFrames(editor.comic, pageId, objectId, bouncingBall()));
  });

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
    const action = keyAction(e);
    if (!action) {
      // Keys never reach the editor while the studio is open.
      e.stopPropagation();
      return;
    }
    e.preventDefault();
    e.stopPropagation();
    if (action === 'prev') openFrameAt(state.index - 1);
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

  /** Stop everything, free every canvas, and give the page back. */
  function close() {
    if (state.closed) return;
    state.closed = true;
    if (closeOpenStudio === close) closeOpenStudio = null;
    player.destroy();
    state.playing = false;
    flick.close(); // the shared AudioContext is freed with the studio
    if (typeof offChange === 'function') offChange();
    if (typeof offComic === 'function') offComic();
    controls.retire();
    strip.retire();
    stage.retire();
    if (dialog.open) dialog.close();
    dialog.remove();
    recount(editor.comic);
    returnFocus();
    // The page shows frame 1, which may have changed while the studio was open.
    editor.requestRender();
  }

  dialog.addEventListener('cancel', (e) => {
    // Escape is Done: the dialog closes with the studio, not behind it.
    e.preventDefault();
    close();
  });
  dialog.addEventListener('keydown', onKeyDown);

  document.body.append(dialog);
  dialog.showModal();
  stage.layout();
  sync();
  if (!dialog.open) return null;
  closeOpenStudio = close;
  // One more layout once the browser has given the dialog its real size.
  requestAnimationFrame(() => {
    if (!state.closed) stage.layout();
  });
  return close;
}
