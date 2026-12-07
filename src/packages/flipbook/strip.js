/**
 * The frame strip under the stage: one small picture per frame, and the
 * buttons that add, copy, hold, move, fill in and delete frames.
 *
 * Thumbnails are 96 x 72 canvases at a pixel ratio of 1 (plan section 7), and
 * after a change only the thumbs the command names are drawn again.
 *
 * The big default button is Copy and change: a child who wants the next picture
 * to look almost like this one presses the biggest button and starts changing
 * the copy. Three Stay here buttons hold the open frame for one, two or three
 * turns, and Fill in between works out the pictures between this frame and the
 * next one first, shows them, and only adds them when the child agrees — as one
 * command, so one Undo takes the whole fill back.
 *
 * A thumbnail shows the drawing AND the actors that are on that frame, so the
 * strip is a small film strip of the whole cartoon, not just the ink. The books
 * of older comics have no actors, so their thumbs look exactly as they did.
 */

import { FLIP_LIMITS, FLIP_SIZES } from '../../format/flipbook.js';
import { addFrame, copyFrame, deleteFrame, moveFrame, setHold } from './edits.js';
import { drawFrame, fitStage, paintAt } from './draw.js';
import { betweenFrames, fillInBetween } from './tween.js';

const STYLE_ID = 'flipbook-strip-style';

/** How many pictures Fill in between makes when the child does not say. */
const DEFAULT_BETWEEN = 1;
/** The most pictures Fill in between offers in one go. */
const MOST_BETWEEN = 3;

/**
 * What the buttons say when the flipbook is full: the same plain sentence the
 * status line shows, so a disabled button still says why in its title and to a
 * screen reader.
 * @returns {string}
 */
export function fullFramesMessage() {
  return `That is the last frame you can add (${FLIP_LIMITS.maxFrames}).`;
}

/**
 * What the Fill in between button says when there is no room for more frames.
 * @returns {string}
 */
export function fullBetweenMessage() {
  return `Fill in between needs room for a new frame (${FLIP_LIMITS.maxFrames} is the most).`;
}

const CSS = `
.flipbook-strip { display: flex; flex-direction: column; gap: 6px; padding: 6px 12px 10px; border-top: 2px solid #2f2a3f; }
.flipbook-thumblist { display: flex; gap: 8px; overflow-x: auto; padding: 4px 2px 8px; }
.flipbook-thumb {
  position: relative; flex: 0 0 auto; padding: 2px;
  border: 4px solid #b9b3c6; border-radius: 8px; background: #ffffff; cursor: pointer;
}
.flipbook-thumb canvas { display: block; }
.flipbook-thumb.flipbook-open { border-color: #ffd600; box-shadow: 0 0 0 2px #2f2a3f; }
.flipbook-thumb:focus-visible { outline: 3px solid #1e88e5; }
.flipbook-thumb-hold, .flipbook-thumb-actor {
  position: absolute; top: 2px; padding: 0 4px; border-radius: 6px;
  font: bold 13px/16px system-ui, -apple-system, "Segoe UI", sans-serif; color: #ffffff;
}
.flipbook-thumb-hold { left: 2px; background: #6a1b9a; }
.flipbook-thumb-actor { right: 2px; background: #00695c; }
.flipbook-frameactions { display: flex; flex-wrap: wrap; gap: 10px; justify-content: center; align-items: center; }
.flipbook-frameactions button {
  min-height: 44px; padding: 0 16px;
  font: 18px/1.2 system-ui, -apple-system, "Segoe UI", sans-serif;
  color: #2f2a3f; background: #ffe066;
  border: 3px solid #2f2a3f; border-radius: 14px; cursor: pointer;
}
.flipbook-frameactions button:hover { background: #ffd43b; }
.flipbook-frameactions button:disabled { opacity: 0.45; cursor: default; }
/* The one button a child presses to go on drawing. */
.flipbook-frameactions button.flipbook-big {
  min-height: 52px; padding: 0 22px; font-size: 21px; font-weight: 700;
  background: #b2f2bb;
}
.flipbook-frameactions button.flipbook-big:hover { background: #a3e9ae; }
.flipbook-holds { display: flex; align-items: center; gap: 6px; }
.flipbook-holds-name { font: 17px/1.2 system-ui, -apple-system, "Segoe UI", sans-serif; }
.flipbook-frameactions button.flipbook-hold { min-width: 56px; padding: 0 10px; font-weight: 700; }
.flipbook-frameactions button.flipbook-hold[aria-pressed="true"] { background: #d0bfff; }
.flipbook-preview {
  display: flex; flex-wrap: wrap; align-items: center; justify-content: center; gap: 10px;
  padding: 6px 10px; border: 3px dashed #2f2a3f; border-radius: 12px; background: #fff8dc;
}
.flipbook-preview[hidden] { display: none; }
.flipbook-preview-text { font: 18px/1.3 system-ui, -apple-system, "Segoe UI", sans-serif; }
.flipbook-preview-list { display: flex; gap: 6px; }
.flipbook-preview-frame { border: 3px solid #b9b3c6; border-radius: 6px; background: #ffffff; }
.flipbook-preview button {
  min-height: 44px; padding: 0 16px;
  font: 18px/1.2 system-ui, -apple-system, "Segoe UI", sans-serif;
  color: #2f2a3f; background: #ffe066;
  border: 3px solid #2f2a3f; border-radius: 14px; cursor: pointer;
}
.flipbook-preview button:hover { background: #ffd43b; }
.flipbook-preview button.flipbook-preview-add { background: #b2f2bb; }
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
 * @param {string} [className]
 * @returns {HTMLButtonElement}
 */
function button(label, className) {
  const b = document.createElement('button');
  b.type = 'button';
  b.textContent = label;
  if (className) b.className = className;
  return b;
}

/**
 * @param {string} tag
 * @param {string} className
 * @param {string} [text]
 * @returns {HTMLElement}
 */
function el(tag, className, text) {
  const node = document.createElement(tag);
  node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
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
 * @returns {{ sync: (redraw?: string[] | 'all' | null) => void, refresh: (redraw?: string[] | 'all' | null) => void, retire: () => void }}
 */
export function createStrip({ host, api }) {
  ensureStyle();

  const strip = el('div', 'flipbook-strip');
  const preview = el('div', 'flipbook-preview');
  preview.hidden = true;
  const list = el('div', 'flipbook-thumblist');
  const actions = el('div', 'flipbook-frameactions');
  strip.append(list, preview, actions);
  host.append(strip);

  // The big one first: Copy and change is the default way to make the next frame.
  const copyBtn = button('📋 Copy and change', 'flipbook-big');
  const nextBtn = button('➕ Next frame');
  const holds = el('div', 'flipbook-holds');
  const holdName = el('span', 'flipbook-holds-name', 'Stay here');
  holds.append(holdName);
  /** @type {{ beats: number, button: HTMLButtonElement }[]} */
  const holdButtons = [];
  for (let beats = 1; beats <= 3; beats += 1) {
    const beatsLabel = beats === 1 ? '1 turn' : `${beats} turns`;
    const b = button(`×${beats}`, 'flipbook-hold');
    b.setAttribute('aria-label', `Stay here for ${beatsLabel}`);
    b.title = `Keep this picture for ${beatsLabel}`;
    b.setAttribute('aria-pressed', 'false');
    holds.append(b);
    holdButtons.push({ beats, button: b });
  }
  const leftBtn = button('◀ Move');
  const rightBtn = button('Move ▶');
  const fillBtn = button('✨ Fill in between');
  const deleteBtn = button('🗑 Delete');
  actions.append(copyBtn, nextBtn, holds, leftBtn, rightBtn, fillBtn, deleteBtn);

  // ---- the preview of Fill in between ----

  const previewText = el('span', 'flipbook-preview-text');
  const previewList = el('div', 'flipbook-preview-list');
  const countSelect = document.createElement('select');
  countSelect.className = 'flipbook-preview-count';
  countSelect.setAttribute('aria-label', 'How many pictures to fill in');
  for (let n = 1; n <= MOST_BETWEEN; n += 1) {
    const option = document.createElement('option');
    option.value = String(n);
    option.textContent = n === 1 ? '1 picture' : `${n} pictures`;
    countSelect.append(option);
  }
  countSelect.value = String(DEFAULT_BETWEEN);
  const cancelBtn = button('Not now', 'flipbook-preview-cancel');
  const addBtn = button('✅ Add them', 'flipbook-preview-add');
  preview.append(previewText, countSelect, previewList, cancelBtn, addBtn);

  /** @type {{ fromId: string, toId: string, frames: object[] } | null} */
  let previewed = null;

  /** @type {{ button: HTMLButtonElement, canvas: HTMLCanvasElement, hold: HTMLElement, actor: HTMLElement }[]} */
  const thumbs = [];
  /** How many times the strip has put itself in step: a run that already did it need not. */
  let syncs = 0;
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

  /**
   * The actors this flipbook has, whether the studio hands them over through
   * getActors or only inside the object (an older studio's api).
   * @returns {object[]}
   */
  function actors() {
    if (typeof api.getActors === 'function') return api.getActors() || [];
    const object = typeof api.getObject === 'function' ? api.getObject() : null;
    return object && Array.isArray(object.actors) ? object.actors : [];
  }

  /**
   * How many actors have a key on this frame. A key is where an actor is at
   * that moment of the film; two actors on the same frame still get one badge.
   * @param {string} frameId
   * @returns {number}
   */
  function actorsOn(frameId) {
    let count = 0;
    for (const actor of actors()) {
      if (!actor || !Array.isArray(actor.keys)) continue;
      if (actor.keys.some((key) => key && key.frame === frameId)) count += 1;
    }
    return count;
  }

  /**
   * The film time, in milliseconds, at which one frame is showing: the beats
   * before it, turned into time by the book's own speed.
   * @param {number} index
   * @returns {number}
   */
  function filmMsOf(index) {
    const frames = api.getFrames();
    const object = typeof api.getObject === 'function' ? api.getObject() : null;
    const fps = object && Number(object.fps) > 0 ? Number(object.fps) : 12;
    let beats = 0;
    for (let i = 0; i < index && i < frames.length; i += 1) {
      const hold = frames[i] && frames[i].hold ? frames[i].hold : 1;
      beats += hold;
    }
    return (beats * 1000) / fps;
  }

  /**
   * Draw a frame into a 96 x 72 canvas, with its actors when the studio can
   * draw them. An older studio has no sprites, so the thumb is the ink alone,
   * exactly as before.
   * @param {CanvasRenderingContext2D} c2d
   * @param {object} frame
   * @param {number} index
   * @param {HTMLCanvasElement} canvas
   */
  function drawInto(c2d, frame, index, canvas) {
    const fit = fitStage(canvas.width, canvas.height);
    const book = typeof api.getBook === 'function' ? api.getBook() : null;
    const sprites = typeof api.getSprites === 'function' ? api.getSprites() : null;
    if (book && typeof sprites === 'function') {
      paintAt(c2d, book, filmMsOf(index), fit, { sprites, paper: '#ffffff' });
      return;
    }
    drawFrame(c2d, frame || null, fit, { paper: '#ffffff' });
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
    drawInto(c2d, frame, index, thumb.canvas);
  }

  /** The words a thumbnail says about itself (kept for the end of sync). */
  function thumbLabel(index, frame) {
    let label = `Frame ${index + 1}`;
    const hold = frame && frame.hold ? frame.hold : 1;
    if (hold > 1) label += `, kept for ${hold} turns`;
    if (frame && actorsOn(frame.id) > 0) label += ', has an actor';
    return label;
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
    const hold = el('span', 'flipbook-thumb-hold', '');
    const actor = el('span', 'flipbook-thumb-actor', '👤');
    hold.hidden = true;
    actor.hidden = true;
    b.append(canvas, hold, actor);
    b.addEventListener('click', () => api.openFrame(index));
    list.append(b);
    thumbs.push({ button: b, canvas, hold, actor });
  }

  /** Put the badges on one thumbnail in step with its frame. */
  function markThumb(index, frame) {
    const thumb = thumbs[index];
    if (!thumb) return;
    const hold = frame && frame.hold ? frame.hold : 1;
    thumb.hold.hidden = hold < 2;
    thumb.hold.textContent = hold > 1 ? `×${hold}` : '';
    thumb.actor.hidden = actorsOn(frame && frame.id) === 0;
    thumb.button.classList.toggle('flipbook-has-actor', actorsOn(frame && frame.id) > 0);
    const label = thumbLabel(index, frame);
    thumb.button.setAttribute('aria-label', label);
    thumb.button.title = label;
  }

  /** Put the hold buttons' pressed state in step with the open frame. */
  function markHolds() {
    const open = api.getFrame();
    const hold = open && open.hold ? open.hold : 1;
    for (const entry of holdButtons) {
      entry.button.disabled = !open;
      entry.button.setAttribute('aria-pressed', entry.button.disabled || entry.beats !== hold ? 'false' : 'true');
    }
    holdName.textContent = hold > 1 ? `Stay here (${hold} turns)` : 'Stay here';
  }

  /** Take the preview away without adding anything. */
  function hidePreview() {
    // A child who was reading the preview keeps their place on the strip.
    const inside = preview.contains(document.activeElement);
    preview.hidden = true;
    if (inside) fillBtn.focus();
    previewed = null;
    for (const node of [...previewList.querySelectorAll('canvas')]) {
      node.width = 0;
      node.height = 0;
    }
    previewList.textContent = '';
  }

  /**
   * Show the pictures Fill in between would add, and add nothing yet. The
   * pictures come from the same tween the command uses, so what the child sees
   * is what lands.
   */
  function showPreview() {
    const frames = api.getFrames();
    const at = api.getIndex();
    const from = frames[at];
    const to = frames[at + 1];
    if (!from) return;
    if (!to) {
      hidePreview();
      api.say('Fill in between needs a frame after this one.');
      return;
    }
    const count = Number(countSelect.value) || DEFAULT_BETWEEN;
    if (frames.length + count > FLIP_LIMITS.maxFrames) {
      hidePreview();
      api.say(fullFramesMessage());
      return;
    }
    const made = betweenFrames(from, to, count, (i) => `preview-${i}`);
    previewed = { fromId: from.id, toId: to.id, frames: made };

    for (const node of [...previewList.querySelectorAll('canvas')]) {
      node.width = 0;
      node.height = 0;
    }
    previewList.textContent = '';
    const fit = fitStage(FLIP_SIZES.thumbWidth, FLIP_SIZES.thumbHeight);
    for (const frame of made) {
      const canvas = document.createElement('canvas');
      canvas.className = 'flipbook-preview-frame';
      canvas.width = FLIP_SIZES.thumbWidth;
      canvas.height = FLIP_SIZES.thumbHeight;
      const c2d = canvas.getContext('2d');
      if (c2d) drawFrame(c2d, frame, fit, { paper: '#ffffff' });
      previewList.append(canvas);
    }
    const between = count === 1 ? 'one picture' : `${count} pictures`;
    previewText.textContent = `Add ${between} between frame ${at + 1} and frame ${at + 2}?`;
    addBtn.textContent = count === 1 ? '✅ Add it' : '✅ Add them';
    preview.hidden = false;
  }

  /** Add the previewed pictures: one command, one Undo. */
  function addPreview() {
    if (!previewed) return;
    const { fromId, toId, frames: made } = previewed;
    const command = fillInBetween(api.editor.comic, api.pageId, api.objectId, fromId, toId, made.length);
    if (api.run(command)) {
      const first = command.newFrameIds && command.newFrameIds[0];
      hidePreview();
      if (first) api.openFrameById(first);
    }
  }

  /**
   * Bring the strip in line with the flipbook.
   * @param {string[] | 'all' | null} [redraw] which thumbnails need drawing again
   */
  function sync(redraw = 'all') {
    syncs += 1;
    const frames = api.getFrames();
    const open = api.getFrame();
    const openId = open ? open.id : null;

    // The number of frames decides the shapes; the rest only changes labels.
    if (thumbs.length !== frames.length) {
      emptyThumbs();
      for (let i = 0; i < frames.length; i += 1) makeThumb(i);
      redraw = 'all';
    }

    const redrawIds = new Set(Array.isArray(redraw) ? redraw : []);
    for (let i = 0; i < frames.length; i += 1) {
      if (redraw === 'all' || redrawIds.has(frames[i] && frames[i].id)) drawThumb(i);
      markThumb(i, frames[i]);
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
    fillBtn.disabled = full;
    if (full) {
      fillBtn.title = fullBetweenMessage();
      fillBtn.setAttribute('aria-label', fullBetweenMessage());
    } else {
      fillBtn.removeAttribute('title');
      fillBtn.removeAttribute('aria-label');
    }
    // Say it in the status line at the moment the child fills the flipbook.
    if (full && lastFull === false) api.say(fullText);
    lastFull = full;
    leftBtn.disabled = index <= 0;
    rightBtn.disabled = index >= count - 1;
    markHolds();
    // A frame moved or added under an open preview means the preview is stale.
    if (previewed && !frames.some((frame) => frame && frame.id === previewed.fromId)) hidePreview();
  }

  /**
   * Run a command built from the open frame; refusals speak in plain words.
   * A studio that listens for changes has already synced the strip by the time
   * run() comes back; on its own (a test, or a studio that does not) the strip
   * puts itself in step here, so what it shows is never out of date.
   * @param {() => object} build
   * @returns {object | null} the command, when it landed
   */
  function run(build) {
    let command;
    try {
      command = build();
    } catch (e) {
      api.say(e && e.message ? e.message : 'That did not work. Please try again.');
      return null;
    }
    const before = syncs;
    if (!api.run(command)) return null;
    if (syncs === before) sync('all');
    return command;
  }

  copyBtn.addEventListener('click', () => {
    const open = api.getFrame();
    if (!open) return;
    hidePreview();
    const command = run(() => copyFrame(api.editor.comic, api.pageId, api.objectId, open.id));
    if (command && command.newFrameId) api.openFrameById(command.newFrameId);
  });

  nextBtn.addEventListener('click', () => {
    const open = api.getFrame();
    if (!open) return;
    hidePreview();
    const command = run(() => addFrame(api.editor.comic, api.pageId, api.objectId, open.id));
    if (command && command.newFrameId) api.openFrameById(command.newFrameId);
  });

  for (const entry of holdButtons) {
    entry.button.addEventListener('click', () => {
      const open = api.getFrame();
      if (!open) return;
      const was = open.hold ? open.hold : 1;
      if (was === entry.beats) return; // already this long: no empty undo step
      run(() => setHold(api.editor.comic, api.pageId, api.objectId, open.id, entry.beats));
    });
  }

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
    hidePreview();
    run(() => deleteFrame(api.editor.comic, api.pageId, api.objectId, open.id));
  });

  fillBtn.addEventListener('click', () => showPreview());
  countSelect.addEventListener('change', () => {
    if (!preview.hidden) showPreview();
  });
  cancelBtn.addEventListener('click', () => hidePreview());
  addBtn.addEventListener('click', () => addPreview());

  sync('all');

  return {
    sync,
    refresh: sync,
    retire() {
      hidePreview();
      emptyThumbs();
      strip.remove();
    },
  };
}
