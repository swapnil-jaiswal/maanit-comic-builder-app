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
import { readingStops } from '../../publish/panelOrder.js';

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
 * @param {object} comic
 * @param {object} page
 * @returns {{ whole: boolean, rects: { x: number, y: number, w: number, h: number }[] }}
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
  }));
  return { whole: copy.uncovered === true, rects };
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
  const whole = opts.whole === true || plan.whole;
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
