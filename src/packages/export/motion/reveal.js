/**
 * Panel by panel in Read (F3, idea 4): the Read viewer shows the title, then
 * each picture, then the narration, one at a time, and never on a timer.
 *
 * The plan comes from publish/panelOrder.js: it already works out which
 * rectangles a phone reader shows and marks a page `uncovered` when something
 * sits across two of them. A page marked uncovered is shown whole, so no part
 * of the child's drawing is ever cut off.
 *
 * Covers are plain elements over the page picture, painted in the reader's own
 * page colour (`background: #ffffff`, the `.export-reader-page` backdrop), so
 * a covered panel looks like blank paper. Showing a panel fades its cover out
 * with one CSS transition — no timer anywhere: only next() moves the story on.
 */
import { PAGE_SIZES } from '../../../format/shapes.js';
import { readingStops, readingOrder } from '../../publish/panelOrder.js';
import { effectivePanels, frameOf } from '../../panels/effective.js';
import { movingIds, MAX_MOVERS } from './layer.js';

/** How long one cover takes to fade out. A transition, never a timer. */
const FADE_MS = 260;

/** The page colour the Read viewer already paints behind the page picture. */
const COVER_COLOR = '#ffffff';

/**
 * The size of the comic's page, the same fallback readingStops() uses: a comic
 * without one is read as Tall.
 * @param {{ page?: { width: number, height: number } }} comic
 * @returns {{ width: number, height: number }}
 */
function pageSizeOf(comic) {
  const page = comic && comic.page;
  if (page && Number(page.width) > 0 && Number(page.height) > 0) {
    return { width: Number(page.width), height: Number(page.height) };
  }
  return PAGE_SIZES.tall;
}

/**
 * The panels of one page, in reading order, as rectangles in page units.
 *
 * `whole` means "show everything at once": the page is `uncovered`, so there is
 * nothing safe to hide. The page is copied before it is asked, because
 * readingStops() writes its coverage flag on the page it is given and the comic
 * itself is never changed by reading it.
 *
 * Each rectangle keeps the stop's `kind` ('title', 'panel' or 'story'), so a
 * caller can tell a picture's stop from the title bar and the narration block.
 * @param {object} comic
 * @param {object} page
 * @returns {{ whole: boolean, rects: { x: number, y: number, w: number, h: number,
 *   kind: 'title'|'panel'|'story' }[] }}
 */
export function revealPlan(comic, page) {
  if (!page || typeof page !== 'object') return { whole: true, rects: [] };
  const copy = { ...page };
  const stops = readingStops(comic, copy);
  const { width, height } = pageSizeOf(comic);
  const rects = (Array.isArray(stops) ? stops : []).map((stop) => ({
    x: stop.x * width,
    y: stop.y * height,
    w: stop.w * width,
    h: stop.h * height,
    kind: stop.kind,
  }));
  return { whole: copy.uncovered === true, rects };
}

/**
 * Which reading stop a thing on the page belongs to: the index of the rectangle
 * in `plan.rects` that holds it, or 0 for a thing that has no panel of its own
 * (a picture across two panels, or a page with no panels to read).
 *
 * The picture stops are matched the way the reader itself pairs a stop with a
 * panel (publish/panelOrder.js: a panel's stop is that panel grown to hold what
 * is drawn in it), so a moving thing waits for the panel it is drawn in.
 *
 * @param {object} comic
 * @param {object} page
 * @param {{ id?: string } } object
 * @param {{ whole: boolean, rects: { x: number, y: number, w: number, h: number,
 *   kind: 'title'|'panel'|'story' }[] }} plan
 * @returns {number}
 */
export function stopOf(comic, page, object, plan) {
  const rects = plan && Array.isArray(plan.rects) ? plan.rects : [];
  if (!object || !rects.length) return 0;
  const frames = effectivePanels(comic, page) || [];
  // A thing's own panel, when that panel still exists; otherwise the frame that holds it.
  let frame = -1;
  if (frames.length) {
    const panelId = object.panelId;
    if (typeof panelId === 'string' && panelId) frame = frames.findIndex((f) => f.id === panelId);
    if (frame < 0) frame = frameOf(object, frames);
  }
  const place = frame >= 0 ? readingOrder(frames).indexOf(frame) : -1;
  if (place >= 0) {
    // The picture stops appear in reading order, after any title stop.
    let seen = 0;
    for (let i = 0; i < rects.length; i++) {
      if (rects[i].kind !== 'panel') continue;
      if (seen === place) return i;
      seen += 1;
    }
  }
  // No panel of its own: it sits in the title bar or the narration block, or it
  // is a picture across the page, which is read whole (stop 0).
  const x = Number(object.x) || 0;
  const y = Number(object.y) || 0;
  const cx = x + (Number(object.w) || 0) / 2;
  const cy = y + (Number(object.h) || 0) / 2;
  for (let i = rects.length - 1; i >= 0; i--) {
    const rect = rects[i];
    if (rect.kind === 'panel') continue;
    if (cx >= rect.x && cx <= rect.x + rect.w && cy >= rect.y && cy <= rect.y + rect.h) return i;
  }
  return 0;
}

/**
 * The moving things of a page, split into the reading stops they belong to,
 * plus the one still picture every layer shows.
 *
 * A page read whole is a single group holding the page itself, drawn the way it
 * always was. A page read panel by panel gives one group per picture with
 * something moving in it, so a covered picture's moves can wait for it and only
 * start when the reader uncovers that panel.
 *
 * Each group carries the whole of its own picture from its lowest moving thing
 * to the end of that picture's objects, in page order — the bubbles that pop in
 * after a slide, and the still things the page draws on top of its movers (a
 * character, a caption, a word over a zooming background). The layer paints
 * them after the movers it sits on, so a mover can never hide what the page
 * puts above it. Only what the page draws under the first picture's lowest
 * mover is left for the one shared still picture at the bottom.
 *
 * @param {object} comic
 * @param {object} page
 * @param {{ whole?: boolean }} [opts]
 * @returns {{ whole: boolean, groups: { stop: number, page: object }[], still: object | null }}
 */
export function motionGroups(comic, page, opts = {}) {
  const objects = page && Array.isArray(page.objects) ? page.objects : [];
  const moving = new Set(movingIds(page).slice(0, MAX_MOVERS));
  if (!moving.size) return { whole: true, groups: [], still: null };
  const plan = revealPlan(comic, page);
  const whole = opts.whole === true || plan.whole || plan.rects.length < 2;
  /** @param {object} object @returns {number} */
  const stopOfThing = (object) => (whole ? 0 : stopOf(comic, page, object, plan));
  if (whole) return { whole, groups: [{ stop: 0, page }], still: null };

  // Where each stop's lowest moving thing sits in page order: everything the
  // page draws before it stays under this picture on every layer.
  /** @type {Map<number, number>} */
  const lowest = new Map();
  for (let i = 0; i < objects.length; i++) {
    const object = objects[i];
    if (!object || !moving.has(object.id)) continue;
    const stop = stopOfThing(object);
    if (!lowest.has(stop)) lowest.set(stop, i);
  }
  if (!lowest.size) return { whole, groups: [], still: null };

  /** @type {Map<number, object[]>} */
  const groups = new Map();
  for (const stop of lowest.keys()) groups.set(stop, []);
  const taken = new Set();
  for (let i = 0; i < objects.length; i++) {
    const object = objects[i];
    if (!object || typeof object !== 'object') continue;
    const isMover = moving.has(object.id);
    const stop = stopOfThing(object);
    const list = groups.get(stop);
    // A thing the page draws before this picture's lowest mover is under it, so
    // it is left to the shared still picture (or to a picture read earlier). A
    // thing drawn after it — a bubble popping in after the slide, a character or
    // a word over a zooming background — travels with this picture and is drawn
    // after its movers, never under them.
    if (!list || (!isMover && i < lowest.get(stop))) continue;
    list.push(object);
    taken.add(object.id);
  }
  return {
    whole,
    groups: [...groups.entries()]
      .sort((a, b) => a[0] - b[0])
      .map(([stop, list]) => ({ stop, page: { ...page, objects: list } })),
    still: { ...page, objects: objects.filter((object) => object && !taken.has(object.id)) },
  };
}

/**
 * Cover the not-yet-shown panels inside `host` (over the page picture).
 * next() shows one more panel and returns true, or false when all are shown
 * (then Read turns the page).
 *
 * Only the first stop is visible at the start; every later stop gets a cover
 * element carrying `data-reveal-cover`, which is taken off as it is shown so
 * the caller can count what is still hidden. The first stop is shown before
 * anything is covered, so a page always opens on its title or first picture.
 * With `whole` (or an uncovered page) nothing is covered at all.
 *
 * A child who asked for less motion is shown the finished whole page: reduced
 * motion puts the page in the same state as `whole`, so not one cover is made
 * and no panel is ever hidden.
 *
 * @param {{
 *   host: HTMLElement,
 *   comic: object,
 *   page: object,
 *   whole?: boolean,
 *   reducedMotion?: boolean,
 * }} opts
 * @returns {{ next(): boolean, showAll(): void, shown(): number, total(): number, destroy(): void }}
 */
export function createReveal(opts = {}) {
  const host = opts.host;
  if (!host || typeof host.appendChild !== 'function') {
    throw new Error('createReveal needs a host element');
  }
  const doc = host.ownerDocument || document;
  const reduced = Boolean(opts.reducedMotion);
  const plan = revealPlan(opts.comic, opts.page);
  const rects = plan.rects;
  const total = rects.length;
  // Reduced motion: the whole page, finished, with nothing covered and no fade.
  const whole = opts.whole === true || plan.whole || reduced;
  const { width, height } = pageSizeOf(opts.comic);

  /** The covers, one per stop that is not the first: covers[i] covers rects[i + 1]. */
  const covers = [];
  let visible = whole ? total : total > 0 ? 1 : 0;

  // The page picture is the host's child; the covers sit on top of it in one
  // wrapper that never takes a tap meant for the page.
  const wrap = doc.createElement('div');
  wrap.setAttribute('aria-hidden', 'true');
  wrap.style.position = 'absolute';
  wrap.style.left = '0';
  wrap.style.top = '0';
  wrap.style.width = '100%';
  wrap.style.height = '100%';
  wrap.style.pointerEvents = 'none';

  // A positioned host is what `absolute` measures against. Only the page's own
  // layout is touched, and only while the panels are revealed.
  const view = doc.defaultView;
  const before = host.style.position;
  const position = view && typeof view.getComputedStyle === 'function' ? view.getComputedStyle(host).position : '';
  if (!position || position === 'static') host.style.position = 'relative';

  if (!whole) {
    for (let i = 1; i < total; i++) {
      const rect = rects[i];
      const cover = doc.createElement('div');
      cover.setAttribute('data-reveal-cover', '');
      cover.style.position = 'absolute';
      cover.style.left = `${(rect.x / width) * 100}%`;
      cover.style.top = `${(rect.y / height) * 100}%`;
      cover.style.width = `${(rect.w / width) * 100}%`;
      cover.style.height = `${(rect.h / height) * 100}%`;
      cover.style.background = COVER_COLOR;
      cover.style.opacity = '1';
      if (!reduced) {
        cover.style.transition = `opacity ${FADE_MS}ms ease`;
        // Once the fade is done the cover has nothing left to do. Stopping the
        // transition keeps a second press from waiting on the same element.
        cover.addEventListener('transitionend', () => {
          cover.hidden = true;
        });
      }
      covers.push(cover);
      wrap.appendChild(cover);
    }
    if (covers.length) host.appendChild(wrap);
  }

  /**
   * Fade one cover out. It stops counting as a cover at once, which is what
   * the reader's "what is still hidden" question asks; the fade itself is the
   * browser painting the opacity change, not a step.
   * @param {HTMLElement} cover
   */
  function show(cover) {
    cover.removeAttribute('data-reveal-cover');
    if (reduced) {
      cover.style.opacity = '0';
      cover.hidden = true;
      return;
    }
    cover.style.opacity = '0';
  }

  return {
    /** Show the next stop. False when the page has nothing left to uncover. */
    next() {
      if (visible >= total) return false;
      const cover = covers[visible - 1];
      if (cover) show(cover);
      visible += 1;
      return true;
    },
    /** Show the whole page now (the "Whole page" switch). */
    showAll() {
      for (const cover of covers) {
        cover.removeAttribute('data-reveal-cover');
        cover.style.opacity = '0';
        cover.hidden = true;
      }
      visible = total;
    },
    /** How many stops the reader can see now. */
    shown() {
      return visible;
    },
    /** How many stops the page has in all. */
    total() {
      return total;
    },
    /** Take every cover away and leave the host as it was found. */
    destroy() {
      if (wrap.parentNode === host) wrap.remove();
      if (host.style.position === 'relative' && !before) host.style.position = before;
      covers.length = 0;
    },
  };
}
