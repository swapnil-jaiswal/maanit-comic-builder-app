/**
 * The Read-viewer motion layer. The still page is drawn WITHOUT the moving
 * things (renderPageImage on a copy of the page), then each moving thing is
 * drawn once into its own element on a layer above, clipped to its panel (never
 * a double image). Until mountMotion resolves the caller keeps showing the
 * finished still page. Never touches the editor, undo or autosave.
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
 * Mount the layer into `host` (an element sized like the page picture).
 * No motion on the page, or reducedMotion -> mounts nothing, resolves null.
 * After a slide ends, the bubbles in that panel pop in (hidden until then).
 * Hidden tab -> everything pauses; destroy() leaves no timers, animations or nodes.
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
  // bubble) left out. The page the caller passed in is never changed.
  const hidden = new Set(waiting.map((entry) => entry.object.id));
  const stillPage = {
    ...page,
    objects: objectsOf(page).filter((object) => !moving.has(object.id) && !hidden.has(object.id)),
  };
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

  /** One clipped element per panel, so nothing ever spills out of its panel. */
  const clips = new Map();
  /** @param {number} at @returns {{ node: HTMLElement, frame: object }} */
  function clipFor(at) {
    const key = at >= 0 && frames[at] ? `panel-${at}` : 'page';
    const frame = at >= 0 && frames[at] ? frames[at] : { x: 0, y: 0, w: pageW, h: pageH };
    const known = clips.get(key);
    if (known) return { node: known, frame };
    const node = document.createElement('div');
    node.style.cssText = [
      'position:absolute',
      `left:${num(frame.x) * s}px`,
      `top:${num(frame.y) * s}px`,
      `width:${num(frame.w) * s}px`,
      `height:${num(frame.h) * s}px`,
      'overflow:hidden',
    ].join(';');
    clips.set(key, node);
    layer.append(node);
    return { node, frame };
  }

  /** @type {Animation[]} */
  let animations = [];
  /** @type {Array<{ node: HTMLElement, plan: object }>} */
  const shots = [];
  let destroyed = false;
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
   */
  function addPicture(picture, at) {
    const { node, frame } = clipFor(at);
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
    node.append(holder);
    return { holder, img };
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

  for (const object of movers) {
    const at = frames.length ? frameIndexOf(object, frames) : -1;
    let picture;
    try {
      picture = await renderObjectImage(comic, object, { assets, scale: s });
    } catch (e) {
      console.error('Could not draw a moving thing:', e);
      continue;
    }
    if (!picture) continue;
    const { holder, img } = addPicture(picture, at);
    const box = picture.box;
    const frame = at >= 0 && frames[at] ? frames[at] : { x: 0, y: 0, w: pageW, h: pageH };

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
        };
      }
      return null;
    });
    if (preset) shots.push({ node: img, plan: preset });
  }

  for (const entry of waiting) {
    let picture;
    try {
      picture = await renderObjectImage(comic, entry.object, { assets, scale: s });
    } catch (e) {
      console.error('Could not draw a bubble that waits for a slide:', e);
      continue;
    }
    if (!picture) continue;
    const { img } = addPicture(picture, entry.at);
    img.style.opacity = '0';
    bubblesByFrame.get(entry.at).push(img);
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

  /** Start every plan again from the beginning. */
  function start() {
    cancelAll();
    if (destroyed || !shots.length) {
      if (once) done();
      return;
    }
    for (const { node, plan } of shots) {
      if (typeof node.animate !== 'function') continue;
      const timing = { duration: plan.duration, iterations: once && plan.iterations === Infinity ? 1 : plan.iterations };
      if (plan.easing) timing.easing = plan.easing;
      // A Try-it run puts everything back exactly; a Read run holds its end.
      if (once) timing.fill = 'none';
      else if (plan.fill) timing.fill = plan.fill;
      try {
        const animation = node.animate(plan.keyframes, timing);
        animations.push(animation);
        if (plan.after) {
          animation.finished.then(() => {
            if (!destroyed) plan.after();
          }).catch(() => {});
        }
      } catch (e) {
        console.error('A move did not play:', e);
      }
    }
    if (once) {
      if (!animations.length) done();
      else Promise.all(animations.map((animation) => animation.finished.catch(() => {}))).then(done);
    }
  }

  function pause() {
    for (const animation of animations) {
      try {
        animation.pause();
      } catch {
        // already finished
      }
    }
  }

  function play() {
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
      if (hiddenTab) pause();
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
    cancelAll();
    layer.remove();
    clips.clear();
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
