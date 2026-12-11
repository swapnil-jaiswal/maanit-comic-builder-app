/**
 * The Read-viewer motion layer. The still page is drawn WITHOUT the moving
 * things (renderPageImage on a copy of the page), then each moving thing is
 * drawn once into its own element on a layer above, clipped to its panel (never
 * a double image). Until mountMotion resolves the caller keeps showing the
 * finished still page. Never touches the editor, undo or autosave.
 *
 * The page's own stacking order is kept: the still page holds everything drawn
 * UNDER the lowest moving thing, and every object the page draws above it is
 * drawn on its own, in its own place, after the movers it sits on top of (see
 * paintOrder). A zooming background therefore never hides a character or a word.
 *
 * Shake and spin play once when the page appears, and again on a tap on that
 * thing (a target that takes the pointer only over the thing itself; the layer
 * as a whole stays pointer-events:none, so Next, Pause and ▶ are never blocked).
 * A tap does nothing while the layer is held by pause(), so Pause is never
 * undone behind the child's back.
 *
 * Every element is placed with inline `style` (no new stylesheet, no new
 * colours), the way export/index.js already places the ▶ buttons. Animations
 * are Web Animations made from the presets in ./presets.js; a browser without
 * them shows the page still, never a broken one.
 */
import { effectivePanels, frameOf } from '../../panels/effective.js';
import { movePreset, slidePreset, cameraPreset, watchHidden } from './presets.js';
import { renderObjectImage } from './objectImage.js';

/** The most moving things one page draws on its own layer, so a big page still opens quickly. */
export const MAX_MOVERS = 12;

/** The saved fields that make something move. */
const MOTION_KEYS = ['move', 'slideFrom', 'camera'];

/** A page is a page of objects; anything else is nothing to move. */
function objectsOf(page) {
  if (!page || !Array.isArray(page.objects)) return [];
  return page.objects.filter((object) => object && typeof object.id === 'string');
}

/**
 * Does this object move? Every saved field is optional, so a field that is
 * absent (or empty) means "still".
 * @param {object} object
 * @returns {boolean}
 */
function moves(object) {
  return MOTION_KEYS.some((key) => typeof object[key] === 'string' && object[key] !== '');
}

/** @param {unknown} value @returns {number} */
function num(value) {
  const number = Number(value);
  return Number.isFinite(number) ? number : 0;
}

/**
 * The panel an object belongs to: its own panel when that panel still exists,
 * otherwise the frame that holds its middle (panels/effective.js).
 * @param {object} object
 * @param {{ id?: string | null, x: number, y: number, w: number, h: number }[]} frames
 * @returns {number} index into frames, or -1
 */
function frameIndexOf(object, frames) {
  const panelId = object && object.panelId;
  if (typeof panelId === 'string' && panelId) {
    for (let i = 0; i < frames.length; i++) if (frames[i].id === panelId) return i;
  }
  return frameOf(object, frames);
}

/**
 * The presets are worked in page units (the unit a saved object is in), but a
 * CSS translate is in screen pixels, so the layer scales the numbers up.
 * @param {Keyframe[]} keyframes
 * @param {number} scale
 * @returns {Keyframe[]}
 */
function scaleTranslate(keyframes, scale) {
  if (!Array.isArray(keyframes) || scale === 1) return keyframes;
  return keyframes.map((frame) => {
    const transform = frame && frame.transform;
    if (typeof transform !== 'string' || !transform.includes('translate')) return frame;
    const scaled = transform.replace(/translate\(([^)]*)\)/g, (whole, body) => {
      const parts = String(body).split(',').map((part) => {
        const value = parseFloat(part);
        if (!Number.isFinite(value) || part.includes('%')) return part.trim();
        return `${Math.round(value * scale * 100) / 100}px`;
      });
      return `translate(${parts.join(', ')})`;
    });
    return { ...frame, transform: scaled };
  });
}

/**
 * @param {object} page
 * @returns {boolean} any object with move, slideFrom or camera
 */
export function pageHasMotion(page) {
  return objectsOf(page).some(moves);
}

/**
 * @param {object} page
 * @returns {string[]} ids of the objects that move (move / slideFrom / camera), page order
 */
export function movingIds(page) {
  return objectsOf(page).filter(moves).map((object) => object.id);
}

/**
 * Split the page's own painting order (page.objects, first drawn first) at the
 * lowest thing that is not drawn into the still page.
 *
 * `below` keeps everything under that point, in order, for the one still
 * picture: it is drawn with the page's paper, so nothing may be re-drawn on top
 * of it. `above` is everything from that point on, still in page order, each
 * entry `{ object, kind }` with kind 'mover' (a moving thing), 'waiting' (a
 * bubble held back until a slide ends) or 'still' (an ordinary object the page
 * draws on top of the movers). Drawn in that order, the picture is the same
 * picture the page shows when nothing moves.
 * @param {object[]} objects page.objects
 * @param {Set<string>} [moving] ids of the things that move
 * @param {Set<string>} [hidden] ids of the bubbles waiting for a slide
 * @returns {{ below: object[], above: Array<{ object: object, kind: 'mover' | 'waiting' | 'still' }> }}
 */
export function paintOrder(objects, moving = new Set(), hidden = new Set()) {
  const list = Array.isArray(objects) ? objects : [];
  const items = list.map((object) => ({
    object,
    kind: moving.has(object.id) ? 'mover' : (hidden.has(object.id) ? 'waiting' : 'still'),
  }));
  const split = items.findIndex((item) => item.kind !== 'still');
  if (split < 0) return { below: list.slice(), above: [] };
  return { below: list.slice(0, split), above: items.slice(split) };
}

/**
 * Mount the layer into `host` (an element sized like the page picture).
 * No motion on the page, or reducedMotion -> mounts nothing, resolves null.
 * The page's own stacking order is kept (paintOrder), so a moving background
 * never hides a character or a word.
 * After a slide ends, the bubbles in that panel pop in (hidden until then).
 * Hidden tab -> everything pauses; a Try-it run (once) resumes when the tab
 * comes back, so its finished promise settles. destroy() leaves no timers,
 * animations, nodes or listeners.
 * once = Try it (loops play one round, then finished resolves).
 * @param {object} opts
 * @param {HTMLElement} opts.host an element sized like the page picture
 * @param {object} opts.comic
 * @param {object} opts.page
 * @param {object} [opts.assets]
 * @param {number} [opts.scale] page units to screen pixels; defaults to the host's width
 * @param {boolean} [opts.reducedMotion]
 * @param {boolean} [opts.once]
 * @param {Function} opts.renderPageImage the still page, drawn without the movers
 * @returns {Promise<null | { stillUrl: string, pause(): void, play(): void, replay(): void,
 *   destroy(): void, finished: Promise<void> }>}
 */
export async function mountMotion(opts = {}) {
  const { host, comic, page, assets = null, scale, reducedMotion = false, once = false, renderPageImage } = opts;
  // A still page, or a reader who asked for less motion, gets no layer at all —
  // and nothing is drawn: the caller's finished still page is already right.
  if (!host || !page || reducedMotion || typeof renderPageImage !== 'function') return null;
  const all = objectsOf(page).filter(moves);
  if (!all.length) return null;
  const movers = all.slice(0, MAX_MOVERS);

  const size = comic && comic.page ? comic.page : { width: 1, height: 1 };
  const pageW = Math.max(1, num(size.width));
  const pageH = Math.max(1, num(size.height));
  const wanted = Number(scale) > 0 ? Number(scale) : (host.clientWidth > 0 ? host.clientWidth / pageW : 1);
  const s = Number.isFinite(wanted) && wanted > 0 ? wanted : 1;

  const frames = effectivePanels(comic, page) || [];
  const moving = new Set(movers.map((object) => object.id));
  const slides = movers.filter((object) => typeof object.slideFrom === 'string' && object.slideFrom !== '');
  const slideFrames = new Set();
  for (const slide of slides) {
    const at = frames.length ? frameIndexOf(slide, frames) : -1;
    slideFrames.add(at);
  }

  // The bubbles that pop in when a slide ends: drawn at nought opacity and
  // faded in, never on the still page (no double image).
  /** @type {Array<{ object: object, at: number }>} */
  const waiting = [];
  if (slideFrames.size) {
    for (const object of objectsOf(page)) {
      if (object.type !== 'bubble' || moving.has(object.id)) continue;
      const at = frames.length ? frameIndexOf(object, frames) : -1;
      if (!slideFrames.has(at)) continue;
      if (!waiting.some((entry) => entry.object.id === object.id)) waiting.push({ object, at });
    }
  }

  // The still page: the same page with every moving thing (and every waiting
  // bubble) left out, and nothing above them either — those are drawn on their
  // own, over the movers, in the page's own order. The page the caller passed
  // in is never changed.
  const hidden = new Set(waiting.map((entry) => entry.object.id));
  const order = paintOrder(objectsOf(page), moving, hidden);
  const stillPage = { ...page, objects: order.below };
  const stillUrl = await renderPageImage(comic, stillPage, {
    width: Math.max(1, Math.round(pageW * s)),
    assets,
    quality: 0.85,
  });

  const layer = document.createElement('div');
  layer.style.cssText = 'position:absolute;left:0;top:0;width:100%;height:100%;pointer-events:none;';
  const still = document.createElement('img');
  still.src = stillUrl;
  still.alt = '';
  still.style.cssText = `position:absolute;left:0;top:0;width:${pageW * s}px;height:${pageH * s}px;`;
  layer.append(still);
  host.append(layer);

  /** The page itself, for anything that is not clipped to a panel. */
  const pageFrame = { x: 0, y: 0, w: pageW, h: pageH };

  /**
   * A new clip element for one moving thing, added to the layer at the moment
   * that thing is drawn: the browser paints the layer's children in the order
   * they were added, so the page's own stacking order is kept and a moving
   * background can never land over the things put on top of it.
   * @param {{ x: number, y: number, w: number, h: number }} frame
   * @returns {HTMLElement}
   */
  function clipFor(frame) {
    const node = document.createElement('div');
    node.style.cssText = [
      'position:absolute',
      `left:${num(frame.x) * s}px`,
      `top:${num(frame.y) * s}px`,
      `width:${num(frame.w) * s}px`,
      `height:${num(frame.h) * s}px`,
      'overflow:hidden',
    ].join(';');
    layer.append(node);
    return node;
  }

  /** @type {Animation[]} */
  let animations = [];
  /** @type {Array<{ node: HTMLElement, plan: object, animation?: Animation }>} */
  const shots = [];
  /** How to take each tap listener off again (destroy leaves nothing behind). */
  const unlisten = [];
  let destroyed = false;
  /** Held still by pause(): a tap may not start a move again while it is set. */
  let held = false;
  /** @type {null | (() => void)} */
  let finish = null;
  const finished = new Promise((resolve) => { finish = resolve; });
  const done = () => {
    if (!finish) return;
    const resolve = finish;
    finish = null;
    resolve();
  };

  /**
   * Put one drawn thing on the layer and hand back the two elements: the
   * holder (a slide moves this) and the picture inside it (a move or a camera
   * zoom turns this), so two animations never fight over one transform.
   * A moving thing is clipped to its panel; anything else is placed as it is,
   * the way the still page places it.
   * @param {{ url: string, box: object }} picture
   * @param {{ x: number, y: number, w: number, h: number }} frame
   * @param {boolean} [clipped]
   */
  function addPicture(picture, frame, clipped = true) {
    const holder = document.createElement('div');
    holder.style.cssText = [
      'position:absolute',
      `left:${(picture.box.x - num(frame.x)) * s}px`,
      `top:${(picture.box.y - num(frame.y)) * s}px`,
      `width:${picture.box.w * s}px`,
      `height:${picture.box.h * s}px`,
    ].join(';');
    const img = document.createElement('img');
    img.src = picture.url;
    img.alt = '';
    img.style.cssText = 'position:absolute;left:0;top:0;width:100%;height:100%;';
    holder.append(img);
    if (clipped) clipFor(frame).append(holder);
    else layer.append(holder);
    return { holder, img };
  }

  /**
   * A tap target over one once-only thing (shake, spin), so a tap on it plays
   * that one again. It takes the pointer only over the thing's own box, inside
   * the layer, which itself never takes one: Next, Pause, Replay and ▶ stay
   * reachable.
   * @param {HTMLElement} holder @param {() => void} onTap
   */
  function addTapTarget(holder, onTap) {
    const hit = document.createElement('div');
    hit.setAttribute('aria-hidden', 'true');
    hit.style.cssText = [
      'position:absolute',
      `left:${holder.style.left}`,
      `top:${holder.style.top}`,
      `width:${holder.style.width}`,
      `height:${holder.style.height}`,
      'pointer-events:auto',
      'cursor:pointer',
      'background:transparent',
    ].join(';');
    hit.addEventListener('click', onTap);
    unlisten.push(() => hit.removeEventListener('click', onTap));
    (holder.parentElement || layer).append(hit);
    return hit;
  }

  /** An animation plan, or null when the preset is unknown or not ready. */
  function planOf(build) {
    try {
      const plan = build();
      if (!plan || !Array.isArray(plan.keyframes) || !plan.keyframes.length) return null;
      return plan;
    } catch (e) {
      // Until the preset table lands (or for a name it does not know) the thing
      // simply stays still; the still page is never wrong.
      console.warn('Motion preset did not play:', e);
      return null;
    }
  }

  /** @type {Map<number, HTMLElement[]>} */
  const bubblesByFrame = new Map();
  for (const entry of waiting) {
    if (!bubblesByFrame.has(entry.at)) bubblesByFrame.set(entry.at, []);
  }

  /** Pop the waiting bubbles of a panel in, once, with one soft fade. */
  function popBubbles(at) {
    const list = bubblesByFrame.get(at);
    if (!list || !list.length || destroyed) return;
    for (const img of list) {
      if (typeof img.animate !== 'function') {
        img.style.opacity = '1';
        continue;
      }
      animations.push(img.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 200, fill: 'forwards' }));
    }
  }

  // Everything above the lowest moving thing, drawn in the page's own order so
  // that what the page puts on top stays on top.
  for (const item of order.above) {
    const object = item.object;
    const at = frames.length ? frameIndexOf(object, frames) : -1;
    const frame = at >= 0 && frames[at] ? frames[at] : pageFrame;
    let picture;
    try {
      picture = await renderObjectImage(comic, object, { assets, scale: s });
    } catch (e) {
      console.error('Could not draw a thing over the moving page:', e);
      continue;
    }
    if (!picture) continue;

    if (item.kind === 'still') {
      // An ordinary object the page draws above a moving thing: drawn on its
      // own, in its own place, so the mover under it can never hide it.
      addPicture(picture, pageFrame, false);
      continue;
    }

    const { holder, img } = addPicture(picture, frame);
    if (item.kind === 'waiting') {
      img.style.opacity = '0';
      bubblesByFrame.get(at).push(img);
      continue;
    }

    const box = picture.box;
    const slide = planOf(() => {
      const from = object.slideFrom;
      if (from !== 'left' && from !== 'right' && from !== 'top' && from !== 'bottom') return null;
      const preset = slidePreset(from, box, frame);
      return {
        keyframes: scaleTranslate(preset.keyframes, s),
        duration: preset.duration,
        iterations: preset.iterations === undefined ? 1 : preset.iterations,
        fill: preset.fill || 'backwards',
        easing: preset.easing,
        after: () => popBubbles(at),
      };
    });
    if (slide) shots.push({ node: holder, plan: slide });

    const preset = planOf(() => {
      if (typeof object.camera === 'string' && object.camera !== '') {
        const camera = cameraPreset();
        return {
          keyframes: camera.keyframes,
          duration: camera.duration,
          iterations: camera.iterations === undefined ? 1 : camera.iterations,
          fill: camera.fill || 'forwards',
          easing: camera.easing,
        };
      }
      if (typeof object.move === 'string' && object.move !== '') {
        const speed = object.moveSpeed === 'fast' ? 'fast' : 'slow';
        const move = movePreset(object.move, speed);
        if (!move) return null;
        return {
          keyframes: move.keyframes,
          duration: move.duration,
          iterations: move.iterations === undefined ? (move.loop ? Infinity : 1) : move.iterations,
          fill: move.loop ? 'none' : (move.fill || 'both'),
          easing: move.easing,
          // Shake and spin play once; a tap on them plays them again.
          replayOnTap: move.loop === false,
        };
      }
      return null;
    });
    if (preset) {
      const shot = { node: img, plan: preset };
      shots.push(shot);
      // A Try-it preview plays its one round and goes away: it takes no taps.
      // A tap while the layer is held (a covered panel, or the child's Pause)
      // does nothing: a replay would start the move again under a still page.
      if (!once && preset.replayOnTap) {
        addTapTarget(holder, () => {
          if (!held) replayOne(shot);
        });
      }
    }
  }

  function cancelAll() {
    for (const animation of animations) {
      try {
        animation.cancel();
      } catch {
        // already gone
      }
    }
    animations = [];
  }

  /** The timing a plan is played with: a Try-it run puts everything back, Read holds its end. */
  function timingFor(plan) {
    const timing = { duration: plan.duration, iterations: once && plan.iterations === Infinity ? 1 : plan.iterations };
    if (plan.easing) timing.easing = plan.easing;
    if (once) timing.fill = 'none';
    else if (plan.fill) timing.fill = plan.fill;
    return timing;
  }

  /** Play one plan, once, on its own element. @returns {Animation | null} */
  function runShot(shot) {
    const { node, plan } = shot;
    if (destroyed || typeof node.animate !== 'function') return null;
    try {
      const animation = node.animate(plan.keyframes, timingFor(plan));
      animations.push(animation);
      shot.animation = animation;
      if (plan.after) {
        animation.finished.then(() => {
          if (!destroyed) plan.after();
        }).catch(() => {});
      }
      return animation;
    } catch (e) {
      console.error('A move did not play:', e);
      return null;
    }
  }

  /** A tap on a once-only thing: play that one again from the beginning. */
  function replayOne(shot) {
    if (destroyed || !shot) return;
    if (shot.animation) {
      try {
        shot.animation.cancel();
      } catch {
        // already gone
      }
    }
    runShot(shot);
  }

  /** Start every plan again from the beginning. */
  function start() {
    cancelAll();
    if (destroyed || !shots.length) {
      if (once) done();
      return;
    }
    for (const shot of shots) runShot(shot);
    if (once) {
      if (!animations.length) done();
      else Promise.all(animations.map((animation) => animation.finished.catch(() => {}))).then(done);
    }
  }

  function pause() {
    held = true;
    for (const animation of animations) {
      try {
        animation.pause();
      } catch {
        // already finished
      }
    }
  }

  /** Let the moves it was holding go on from where they stopped. */
  function play() {
    held = false;
    for (const animation of animations) {
      try {
        animation.play();
      } catch {
        // already finished
      }
    }
  }

  /** @type {() => void} */
  let stopWatching = () => {};
  try {
    // A hidden tab stops everything; nothing is left running behind it.
    stopWatching = watchHidden(document, (hiddenTab) => {
      if (hiddenTab) {
        pause();
        return;
      }
      // A Try-it run has no other way back: its awaited finished promise must
      // settle, or the preview overlay stays over the editor for ever. Read's
      // own caller decides when to resume (and its Pause wins there).
      if (once) play();
    });
  } catch (e) {
    console.warn('Could not watch for a hidden tab:', e);
  }

  function destroy() {
    if (destroyed) return;
    destroyed = true;
    try {
      stopWatching();
    } catch {
      // already off
    }
    for (const off of unlisten.splice(0)) {
      try {
        off();
      } catch {
        // already gone
      }
    }
    cancelAll();
    layer.remove();
    bubblesByFrame.clear();
    done();
  }

  start();
  if (document.hidden) pause();

  return {
    stillUrl,
    pause,
    play,
    replay: () => start(),
    destroy,
    finished,
  };
}
