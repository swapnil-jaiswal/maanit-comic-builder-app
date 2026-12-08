/**
 * One contextual dock for everything that acts on what is selected
 * (round 2, Fable #6).
 *
 * The object bar and the style popovers of bubbles, captions and sound words
 * used to float over the page, covering the very thing being styled (screens
 * 11, 12 and 13: the caption popover covered about 60% of the window). They
 * now share one dock:
 *
 * - when the stage has room beside the page (a Tall page at 1366x768 leaves
 *   about 400 px on the right), the dock sits in that gap: the object actions
 *   at the top and the style controls below them, in sections that fold away,
 *   so the page and the selected object stay in view;
 * - when there is not enough room (Wide and Square pages, a zoomed-in page),
 *   the dock keeps today's floating look but never over the selected object:
 *   it goes above or below it, inside the stage, and scrolls inside itself;
 * - a panel floating on the stage beside the page (the Story text panel, the
 *   characters shelf, the cartoon bar) is an obstacle, not a reason to hide:
 *   the dock cuts the usable stage at that panel's edge and takes the free
 *   side, so the child keeps Delete, Lock and the style controls while the
 *   panel is open, and only stands down when nothing is left clear;
 * - it never covers the selected object's own outline, turned or with its tail,
 *   nor the handles around it: it is placed from Fabric's box, not the page
 *   object's upright one, and a page-sized object gets the strip beside it;
 * - it never overlaps the page strip (it is bounded by the stage's own box) and
 *   it hides while the child is drawing (body.drawing-on) and while an object
 *   is being dragged, resized or turned, so a drop can never land on it.
 *
 * A package keeps its own panel element and its own class names: the dock
 * moves that element into a section and stops it floating (see dock.css), so
 * every button, class and e2e locator stays exactly where it was.
 */

// The phone look. Its every rule sits inside the phone media queries, so the
// laptop bundle draws nothing from it. main.js also loads every mobile-*.css
// file eagerly (piece "mob-shell"); Vite keeps one copy of a file imported
// twice, and importing it here means the sheet is styled before that lands.
// The phone sheet's look (src/ui/mobile-dock.css) arrives from src/main.js's
// single eager glob of ui/mobile-*.css, so it is loaded once, in that order.

/** The dock that setupDock() built, or null before it runs. */
let liveDock = null;

/* ---------------------------------------------------------------------------
 * Phones (piece "mob-dock").
 *
 * The same screen test as the shell and the mobile CSS, never the user agent:
 * a phone is a narrow or a short window, whichever way up it is held. On one
 * of those the dock stops floating over the stage and becomes a sheet under it
 * (portrait) or a drawer beside it (landscape), and it takes the room it needs
 * *from the stage*: the view's own ResizeObserver refits the page into what is
 * left, so the page, and the selected thing on it, can never be under the
 * sheet. Nothing here runs at 1366x768.
 * ------------------------------------------------------------------------- */

/** Screens this small are phones: the query the CSS and the shell share. */
export const PHONE_QUERY = '(max-width: 700px), (max-height: 500px)';
/** Which way up the phone is held. */
export const PORTRAIT_QUERY = '(orientation: portrait)';
/** A phone sheet takes at most this share of the window's height. */
export const SHEET_SHARE = 0.45;
/** Least height a sheet ever keeps (its one-row grab, as a tap target). */
export const MIN_SHEET_H = 64;
/** Least height of page kept above a sheet, so there is something to work on. */
export const MIN_PAGE_H = 120;
/** How wide the landscape drawer is; it takes exactly this from the stage. */
export const DRAWER_WIDTH = 280;
/**
 * How long the press that opened another sheet lasts, in milliseconds.
 *
 * A sheet opened by a press may move the selection itself a moment later; for
 * this long after it announces itself, such a selection is the sheet's own
 * doing rather than the child's next pick. Longer than one animation frame, so
 * a slow machine's extra pass is still inside it, and short enough that a child
 * picking something a quarter of a second later gets the dock back.
 */
const SHEET_PRESS_MS = 250;

/**
 * A monotonic clock reading in milliseconds.
 *
 * The press window is judged on this and never on Date.now(): the wall clock
 * can be corrected mid-press (an NTP step, a laptop waking) and a jump forwards
 * would end a press that is still going, or one backwards would hold a sheet
 * shut long after the child's own pick.
 */
function nowMs() {
  if (typeof performance !== 'undefined' && typeof performance.now === 'function') return performance.now();
  return Date.now();
}

/** True when a media query matches; a browser without matchMedia says no. */
function mediaMatches(query) {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
  try {
    return Boolean(window.matchMedia(query).matches);
  } catch {
    return false;
  }
}

/**
 * Which way up a phone is, or null when the screen is not a phone's.
 * @returns {'portrait' | 'landscape' | null}
 */
export function phoneTurn() {
  if (!mediaMatches(PHONE_QUERY)) return null;
  return mediaMatches(PORTRAIT_QUERY) ? 'portrait' : 'landscape';
}

/**
 * Where the phone sheet (or drawer) goes, and how much room it takes from the
 * stage. All in screen pixels.
 *
 * The stage's box must be its box *before* the room was taken, so the numbers
 * stay the same however often the dock lays itself out again. The bottom of the
 * sheet is the window's bottom less the stage's own bottom, so a page strip or
 * the shell's bottom bar is never covered either.
 *
 * @param {{ viewport: { width: number, height: number }, stage: object,
 *   kind?: 'sheet' | 'drawer', wantedHeight?: number, wantedWidth?: number }} input
 * @returns {{ mode: 'sheet' | 'drawer', left: number, width: number, bottom: number,
 *   maxHeight: number, height: number, marginBottom?: number, marginRight?: number,
 *   top?: number }}
 */
export function phoneRoom({
  viewport, stage, kind = 'sheet', wantedHeight = 0, wantedWidth = DRAWER_WIDTH,
}) {
  const stageWidth = Math.max(0, stage.right - stage.left);
  const stageHeight = Math.max(0, stage.bottom - stage.top);
  const below = Math.max(0, Math.round(viewport.height - stage.bottom));

  if (kind === 'drawer') {
    const width = Math.round(Math.min(wantedWidth, Math.max(MIN_WIDTH, viewport.width * 0.55)));
    return {
      mode: 'drawer',
      left: Math.round(stage.right - width),
      width,
      top: Math.round(stage.top),
      bottom: below,
      maxHeight: Math.max(MIN_HEIGHT, Math.round(stageHeight)),
      height: Math.round(stageHeight),
      marginRight: width,
    };
  }

  // At most 45% of the window, and never so tall that the page has nothing
  // left to be worked on (a short landscape window, a tablet-sized stage).
  const budget = Math.max(MIN_SHEET_H, Math.min(
    Math.round(viewport.height * SHEET_SHARE),
    Math.round(stageHeight - MIN_PAGE_H),
  ));
  const height = wantedHeight > 0
    ? Math.max(MIN_SHEET_H, Math.min(budget, Math.round(wantedHeight)))
    : budget;
  return {
    mode: 'sheet',
    left: Math.round(stage.left),
    width: Math.round(stageWidth),
    bottom: below,
    maxHeight: budget,
    height,
    // The stage gives up exactly the sheet's height, so the page refits above
    // it and the sheet's top edge is the stage's new bottom edge.
    marginBottom: height,
  };
}

/** Least room beside the page worth putting the dock in, in pixels. */
export const SIDE_MIN = 300;
/** How wide the dock may get beside the page. */
export const SIDE_WIDTH = 340;
/** How wide the dock may get when it floats over the page. */
export const FLOAT_WIDTH = 420;
/** Space kept between the dock and the page's edge. */
export const EDGE = 12;
/** Space kept between the dock and the selected object: its handles live there. */
export const HANDLE = 28;
/** Least height worth calling a floating dock; less than this, use the other side. */
export const FLOAT_MIN = 120;
/** Least height a dock ever takes (it scrolls inside itself below this). */
export const MIN_HEIGHT = 96;
/** Least width a dock ever takes. */
export const MIN_WIDTH = 260;
/**
 * The narrowest a dock may be squeezed to. A strip between the selected object
 * and the edge of the stage is worth a narrow dock (it still shows a section
 * head and folds) over covering the object's handles with a wide one.
 */
export const SQUEEZE_MIN = 180;
/** Margin kept inside the stage, clear of the top bar and the page strip. */
export const PAD = 8;

/**
 * Panels that float over the stage on their own (they are not dock sections)
 * and that the dock must never cover: the Story text panel, the characters
 * shelf and the cartoon bar all live on the stage's right-hand strip.
 */
export const OBSTACLES = ['.captions-panel', '.mychars-bar', '.flipbook-bar'];

/** @param {number} value @param {number} lo @param {number} hi */
function clamp(value, lo, hi) {
  return Math.max(lo, Math.min(hi, value));
}

/** True when two boxes overlap by more than a pixel each way. */
function intersects(a, b) {
  return Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1
    && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1;
}

/** A box grown by `by` pixels on every side (the room an object's handles need). */
function grown(box, by) {
  return { left: box.left - by, top: box.top - by, right: box.right + by, bottom: box.bottom + by };
}

/**
 * The nearest left edge from `wanted` that keeps a dock of `width` clear of the
 * panels beside it, inside `left` .. `right`; null when every spot is taken.
 * @param {{ wanted: number, width: number, top: number, bottom: number, left: number, right: number, panels: object[] }} input
 */
function clearLeft({ wanted, width, top, bottom, left, right, panels }) {
  const lo = left;
  const hi = Math.max(lo, right - width);
  const near = clamp(wanted, lo, hi);
  const blocking = panels.filter((panel) => intersects(
    { left: lo, right: hi + width, top, bottom },
    panel,
  ));
  if (blocking.length === 0) return near;
  // The wanted spot is taken: try the spots just clear of each panel, nearest
  // first, before giving up on this side of the stage.
  const spots = [near];
  for (const panel of blocking) spots.push(panel.left - EDGE - width, panel.right + EDGE);
  let best = null;
  for (const spot of spots) {
    const at = clamp(spot, lo, hi);
    const box = { left: at, right: at + width, top, bottom };
    if (blocking.some((panel) => intersects(box, panel))) continue;
    if (best === null || Math.abs(at - near) < Math.abs(best - near)) best = at;
  }
  return best;
}

/**
 * Where the dock goes, from the stage, the page, the selected object and the
 * panels floating beside it, all in screen pixels.
 *
 * 1. Beside the page when the stage has room for it: the page stays uncovered.
 *    A panel on the right (the Story text panel) cuts the usable stage at its
 *    left edge, so the dock takes the free side instead of hiding behind it.
 * 2. Otherwise under, above or beside the selected object, whichever fits
 *    without covering it; a strip beside it may be narrow (SQUEEZE_MIN) and lie
 *    over the page, never over the object.
 * 3. A short dock in the gap above or below the object is better than one on
 *    top of it.
 * 4. With nowhere clear at all (a page-sized object, a zoomed-in page) the dock
 *    goes to the stage edge farthest from the object's centre, so the object's
 *    near handles stay reachable.
 * It is always inside the stage and never covers the panels it was told about;
 * null means no such place exists and the dock should stay away.
 *
 * @param {{ stage: object, page: object, anchor?: object | null, obstacles?: object[], sideWidth?: number, floatWidth?: number }} input
 * @returns {{ mode: 'side' | 'float', left: number, top: number, width: number, maxHeight: number } | null}
 */
export function choosePlacement({
  stage, page, anchor = null, obstacles = [], sideWidth = SIDE_WIDTH, floatWidth = FLOAT_WIDTH,
}) {
  const top = stage.top + PAD;
  const bottom = stage.bottom - PAD;

  // A panel over the stage's right-hand strip cuts the stage at its left edge;
  // one on the left cuts it at its right edge. Both stay visible this way.
  let left = stage.left + PAD;
  let right = stage.right - PAD;
  const pageCentre = (page.left + page.right) / 2;
  const panels = obstacles.filter((panel) => panel && panel.bottom > top + 1 && panel.top < bottom - 1);
  for (const panel of panels) {
    if ((panel.left + panel.right) / 2 >= pageCentre) right = Math.min(right, panel.left - EDGE);
    else left = Math.max(left, panel.right + EDGE);
  }
  if (right - left < SQUEEZE_MIN || bottom - top < MIN_HEIGHT) return null;

  const rightRoom = right - page.right;
  const leftRoom = page.left - left;

  if (Math.max(rightRoom, leftRoom) >= SIDE_MIN) {
    const width = Math.max(MIN_WIDTH, Math.min(sideWidth, Math.max(rightRoom, leftRoom) - EDGE));
    // The right is where a child's eye goes for tools (the story panel and the
    // tool popovers live there); the left is used when the right is taken, by
    // the Story text panel or by a page pushed against the right of the stage.
    const wanted = rightRoom + EDGE >= leftRoom ? page.right + EDGE : page.left - EDGE - width;
    return {
      mode: 'side',
      left: Math.round(clamp(wanted, left, Math.max(left, right - width))),
      top,
      width,
      maxHeight: Math.max(MIN_HEIGHT, bottom - top),
    };
  }

  const target = anchor || page;
  const bandWidth = right - left;
  const width = Math.max(SQUEEZE_MIN, Math.min(floatWidth, bandWidth));
  const centre = target.left + (target.right - target.left) / 2;

  /** Turn a candidate into a placement, or null when it cannot be made to fit. */
  const settle = ({
    left: fixed = null, top: atTop, maxHeight, boxWidth = width, least = MIN_HEIGHT, clearOfAnchor = true,
  }) => {
    const w = Math.round(Math.min(boxWidth, bandWidth));
    const h = Math.min(maxHeight, bottom - atTop);
    if (w < SQUEEZE_MIN || h < least) return null;
    const at = fixed === null
      ? clearLeft({ wanted: centre - w / 2, width: w, top: atTop, bottom: atTop + h, left, right, panels })
      : fixed;
    if (at === null || at < left - 0.5 || at + w > right + 0.5) return null;
    const box = { left: at, right: at + w, top: atTop, bottom: atTop + h };
    if (panels.some((panel) => intersects(box, panel))) return null;
    if (clearOfAnchor && anchor && intersects(box, grown(anchor, HANDLE))) return null;
    return {
      mode: 'float', left: Math.round(at), top: Math.round(atTop), width: w, maxHeight: h,
    };
  };

  const belowTop = target.bottom + HANDLE;
  const below = bottom - belowTop;
  const aboveTop = top;
  const above = target.top - HANDLE - top;
  const stripRight = right - (target.right + HANDLE);
  const stripLeft = target.left - HANDLE - left;

  /** @type {{ left?: number, top: number, maxHeight: number, boxWidth?: number, least?: number }[]} */
  const tries = [
    // Under the object, then over it: the roomiest spots, and the ones a
    // child's eye expects after the object bar.
    { top: belowTop, maxHeight: below, least: FLOAT_MIN },
    { top: aboveTop, maxHeight: above, least: FLOAT_MIN },
    // A short dock that scrolls, in the gap that is left, still clear of it.
    // Before the strip beside the object: a Wide page's dock belongs above or
    // below the thing being worked on (see the file's header), and the strip
    // can leave a full-height dock standing over the very object a child is
    // turning, since a turned object reaches further than the box it is placed
    // by. A 100 px gap is worth more than a dock beside the caption.
    { top: belowTop, maxHeight: below },
    { top: aboveTop, maxHeight: above },
    // Beside the object: as wide as the strip allows, even a narrow one, and
    // over the page rather than over the object.
    { left: target.right + HANDLE, top, maxHeight: bottom - top, boxWidth: Math.min(floatWidth, stripRight) },
    { left: target.left - HANDLE - Math.min(floatWidth, stripLeft), top, maxHeight: bottom - top, boxWidth: Math.min(floatWidth, stripLeft) },
  ];
  for (const attempt of tries) {
    const spot = settle(attempt);
    if (spot) return spot;
  }

  // Nowhere clear at all. Take the stage edge farthest from the object's
  // centre: the object's handles on the near side stay reachable, and a giant
  // object (a page-sized caption, a zoomed-in page) can never swallow the dock.
  const toRight = right - centre;
  const toLeft = centre - left;
  const edge = {
    left: toRight >= toLeft ? right - width : left,
    top,
    maxHeight: bottom - top,
    boxWidth: width,
    clearOfAnchor: false,
  };
  return settle(edge);
}

/** The dock setupDock() built, for a package that wants to put a panel in it. */
export function currentDock() {
  return liveDock;
}

/** Run on the next frame if the browser has one (jsdom may not). */
function nextFrame(fn) {
  if (typeof requestAnimationFrame === 'function') return requestAnimationFrame(fn);
  return setTimeout(fn, 0);
}

function cancelFrame(id) {
  if (typeof cancelAnimationFrame === 'function') cancelAnimationFrame(id);
  else clearTimeout(id);
}

/**
 * Build the dock and wire it to the editor.
 *
 * Packages call `dock.add({ id, title, element })` while they set themselves
 * up (before this, currentDock() is null and they place themselves as they
 * always did). The dock then owns where their panel sits; they only ever show
 * and hide it again.
 *
 * @param {import('../core/editor.js').Editor} editor
 */
export function setupDock(editor) {
  if (liveDock) return liveDock;

  const element = document.createElement('aside');
  element.id = 'contextual-dock';
  element.className = 'dock';
  element.hidden = true;
  element.setAttribute('role', 'region');
  element.setAttribute('aria-label', 'Tools for what is selected');

  const body = document.createElement('div');
  body.className = 'dock-body';
  element.append(body);
  document.body.append(element);

  // The phone sheet's grab: one row that folds the whole sheet down and opens
  // it again. It is only in the page while the dock is a sheet (a laptop never
  // sees it), so its CSS lives in the phone media query with everything else.
  const grab = document.createElement('button');
  grab.type = 'button';
  grab.className = 'dock-grab';
  grab.setAttribute('aria-expanded', 'true');
  const grabLabel = document.createElement('span');
  grabLabel.className = 'dock-grab-label';
  grabLabel.textContent = 'Tools for this thing';
  const grabChevron = document.createElement('span');
  grabChevron.className = 'dock-grab-chevron';
  grabChevron.setAttribute('aria-hidden', 'true');
  grabChevron.textContent = '▾';
  grab.append(grabLabel, grabChevron);
  grab.addEventListener('click', () => {
    setTucked(!element.classList.contains('dock-tucked'));
    schedule();
  });

  /** @type {Map<string, object>} */
  const sections = new Map();
  /** @type {number} */
  let queued = 0;
  /** Which sections are shown in which mode, so the dock starts at its top. */
  let lastKey = '';
  /** The selection the dock was last placed for, to spot a new one. */
  let lastSelection = '';
  /** The id of another sheet that is open in place of this one, or ''. */
  let suppressedBy = '';
  /**
   * The selection that was already on screen when that sheet took the screen.
   *
   * A pass that had not run yet still sees it as "a new selection" and would
   * bring the dock back over the sheet a frame after it opened -- a press of
   * Pages that appears to do nothing. Only a selection made *after* the sheet
   * opened counts as the next thing the child picked.
   */
  let suppressedFor = '';
  /**
   * When that press stops being allowed to move the selection (performance.now()
   * ms).
   *
   * A sheet can move the selection itself in the very press that opened it:
   * the tray clears what the page being left had selected, and a captions
   * sheet selects the caption it just added. That selection is the sheet's own
   * doing, not the child picking something, but it lands after `suppressedFor`
   * was recorded -- and reading it as news took the screen back from the sheet
   * a frame after it opened. A press is a moment, not one pass: a selection
   * change inside this window belongs to the sheet, and only a pick after it
   * brings the dock back.
   */
  let suppressedUntil = 0;
  /**
   * The selection the dock's own sheet made inside that window, or ''.
   *
   * Which side of the deadline a selection fell on is decided when the
   * selection changes (onSelection below), never when a layout pass runs: a
   * busy machine can run its first look 300 ms late, and a pick the sheet made
   * inside the press must still be the sheet's, however late the dock sees it.
   * This holds the answer, so a late pass only has to read it.
   */
  let sheetPicked = '';
  /** The timer that takes `data-sheet-press` off when the press window ends. */
  let pressTimer = 0;
  /** True while this dock is on screen as a phone sheet. */
  let shownAsSheet = false;
  /** True once destroy() has run: a queued pass must do nothing more. */
  let dead = false;

  /** The stage and the drawn page, in screen pixels, or null. */
  function boxes() {
    const stageEl = document.getElementById('stage');
    if (!stageEl) return null;
    const stage = stageEl.getBoundingClientRect();
    if (!(stage.width > 0 && stage.height > 0)) return null;
    const view = editor.view;
    const canvas = view && view.canvas;
    const pageEl = canvas && (canvas.upperCanvasEl || canvas.lowerCanvasEl
      || (typeof canvas.getElement === 'function' ? canvas.getElement() : null));
    if (!pageEl || typeof pageEl.getBoundingClientRect !== 'function') return null;
    const page = pageEl.getBoundingClientRect();
    if (!(page.width > 0 && page.height > 0)) return null;
    return { stage, page };
  }

  /**
   * Every box a drawn object really covers: Fabric's own turned box, plus its
   * parts (a speech bubble's tail is drawn past the group's box).
   * @param {object} fo a Fabric object
   */
  function visualBoxes(fo) {
    const boxes = [];
    const add = (rect) => {
      if (!rect || !(rect.width > 0) || !(rect.height > 0)) return;
      boxes.push({ left: rect.left, top: rect.top, right: rect.left + rect.width, bottom: rect.top + rect.height });
    };
    if (typeof fo.setCoords === 'function') fo.setCoords();
    if (typeof fo.getBoundingRect === 'function') add(fo.getBoundingRect());
    if (typeof fo.getObjects === 'function') {
      for (const part of fo.getObjects()) {
        if (typeof part.setCoords === 'function') part.setCoords();
        if (typeof part.getBoundingRect === 'function') add(part.getBoundingRect());
      }
    }
    return boxes;
  }

  /**
   * The selected objects' box in screen pixels, or null.
   *
   * A page object's x/y/w/h is only its upright box: a turned caption covers a
   * bigger, turned patch, and a speech bubble's tail reaches out past its box.
   * Both would let the dock sit on the thing it is acting on, so the box comes
   * from what Fabric draws (getBoundingRect, turned, plus the parts), and from
   * the page-space geometry turned the same way when there is no canvas yet.
   */
  function selectedBox() {
    const view = editor.view;
    const ids = editor.selection || [];
    const page = editor.currentPage;
    if (!view || !page || ids.length === 0) return null;
    const bounds = [];
    const canvas = view.canvas;
    const drawn = canvas && typeof canvas.getObjects === 'function'
      ? canvas.getObjects().filter((fo) => ids.includes(fo.comicId))
      : [];
    if (drawn.length > 0) {
      const el = canvas.upperCanvasEl || canvas.lowerCanvasEl
        || (typeof canvas.getElement === 'function' ? canvas.getElement() : null);
      const at = el && typeof el.getBoundingClientRect === 'function'
        ? el.getBoundingClientRect()
        : { left: 0, top: 0 };
      // Fabric measures in page units; the viewport transform (zoom and pan)
      // puts them on the screen, the same way it puts them on the canvas.
      const vpt = Array.isArray(canvas.viewportTransform) && canvas.viewportTransform.length === 6
        ? canvas.viewportTransform
        : [1, 0, 0, 1, 0, 0];
      const toScreen = (x, y) => ({
        x: at.left + vpt[0] * x + vpt[2] * y + vpt[4],
        y: at.top + vpt[1] * x + vpt[3] * y + vpt[5],
      });
      for (const fo of drawn) {
        for (const box of visualBoxes(fo)) {
          const corners = [
            toScreen(box.left, box.top), toScreen(box.right, box.top),
            toScreen(box.right, box.bottom), toScreen(box.left, box.bottom),
          ];
          bounds.push({
            left: Math.min(...corners.map((corner) => corner.x)),
            top: Math.min(...corners.map((corner) => corner.y)),
            right: Math.max(...corners.map((corner) => corner.x)),
            bottom: Math.max(...corners.map((corner) => corner.y)),
          });
        }
      }
    } else if (typeof view.pageToScreen === 'function') {
      // No canvas to measure (the unit tests, or a page not drawn yet): turn the
      // object's own box and its tail by its angle, in page units, then map it.
      for (const object of page.objects.filter((o) => ids.includes(o.id))) {
        const cx = object.x + object.w / 2;
        const cy = object.y + object.h / 2;
        const angle = (Number(object.rotation) || 0) * (Math.PI / 180);
        const cos = Math.cos(angle);
        const sin = Math.sin(angle);
        const points = [
          [object.x, object.y], [object.x + object.w, object.y],
          [object.x + object.w, object.y + object.h], [object.x, object.y + object.h],
        ];
        if (object.tail && Number.isFinite(object.tail.x) && Number.isFinite(object.tail.y)) {
          points.push([object.tail.x, object.tail.y]);
        }
        const mapped = points.map(([x, y]) => view.pageToScreen({
          x: cx + (x - cx) * cos - (y - cy) * sin,
          y: cy + (x - cx) * sin + (y - cy) * cos,
        }));
        bounds.push({
          left: Math.min(...mapped.map((at) => at.x)),
          top: Math.min(...mapped.map((at) => at.y)),
          right: Math.max(...mapped.map((at) => at.x)),
          bottom: Math.max(...mapped.map((at) => at.y)),
        });
      }
    }
    if (bounds.length === 0) return null;
    return {
      left: Math.min(...bounds.map((box) => box.left)),
      top: Math.min(...bounds.map((box) => box.top)),
      right: Math.max(...bounds.map((box) => box.right)),
      bottom: Math.max(...bounds.map((box) => box.bottom)),
    };
  }

  /**
   * The panels floating over the stage that the dock must stay clear of: the
   * Story text panel and the other fixed panels on the stage's edges. A panel
   * inside the dock is not an obstacle (the dock owns where it sits).
   * @param {{ top: number, bottom: number }} stage
   */
  function obstacles(stage) {
    const found = [];
    for (const node of document.querySelectorAll(OBSTACLES.join(','))) {
      if (element.contains(node)) continue;
      const rect = node.getBoundingClientRect();
      // A hidden panel has no box, so it takes no room on the stage.
      if (!(rect.width > 1 && rect.height > 1)) continue;
      if (rect.bottom <= stage.top || rect.top >= stage.bottom) continue;
      found.push({ left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom });
    }
    return found;
  }

  /** The floating panels already watched for opening and closing. */
  const watchedPanels = new WeakSet();

  /** Start watching every floating panel the dock must keep clear of, once each. */
  function watchPanels() {
    for (const node of document.querySelectorAll(OBSTACLES.join(','))) {
      if (watchedPanels.has(node)) continue;
      watchedPanels.add(node);
      panelWatch.observe(node, { attributes: true, attributeFilter: ['hidden', 'style', 'class'] });
    }
  }

  /** True while the child is dragging, resizing or turning an object. */
  let transforming = false;
  /** The Fabric canvas whose transform events are being watched. */
  let watched = null;
  /** @type {(() => void)[]} */
  let unwatch = [];

  /** The fabric canvas, once the view has made one. */
  function wireCanvas() {
    const canvas = editor.view && editor.view.canvas;
    if (!canvas || canvas === watched || typeof canvas.on !== 'function') return;
    watched = canvas;
    // While an object is being dragged, resized or turned it may pass under
    // the dock, which is fixed and would swallow the drop. The dock steps away
    // for the length of the gesture and comes back where the object now is.
    const start = () => {
      if (transforming) return;
      transforming = true;
      element.hidden = true;
    };
    const stop = () => {
      if (!transforming) return;
      transforming = false;
      schedule();
    };
    const pairs = [['object:moving', start], ['object:scaling', start],
      ['object:rotating', start], ['object:modified', stop], ['mouse:up', stop]];
    for (const [name, fn] of pairs) canvas.on(name, fn);
    unwatch = pairs.map(([name, fn]) => () => canvas.off(name, fn));
  }

  /** Show, hide and place the dock from what is on screen right now. */
  function layout() {
    queued = 0;
    if (dead) return;
    wireCanvas();
    const open = [...sections.values()].filter((section) => !section.element.hidden);
    for (const section of sections.values()) section.node.hidden = section.element.hidden;

    // A fresh selection is a fresh set of controls: a sheet tucked away opens
    // again, and one that stood aside for another sheet comes back -- but only
    // for a selection made after that sheet opened. One that was already on
    // screen (a pass had not caught up yet) is not news, and must not take the
    // screen back from the sheet the child just asked for.
    const turn = phoneTurn();
    const selectionKey = (editor.selection || []).join('+');
    if (turn && suppressedBy && (selectionKey === suppressedFor || selectionKey === sheetPicked)) {
      // Either the selection the sheet opened over, or the one the sheet's own
      // press made: both are the sheet's moment, and the sheet keeps the
      // screen. Which of the two it is was decided when the selection changed
      // (onSelection), so a pass that runs late cannot change its mind.
      suppressedFor = selectionKey;
      lastSelection = selectionKey;
    } else if (selectionKey !== lastSelection) {
      lastSelection = selectionKey;
      if (suppressedBy && selectionKey !== suppressedFor) suppressedBy = '';
      setTucked(false);
    }

    const drawing = document.body.classList.contains('drawing-on');
    // A phone-sized screen gets a sheet under the stage (portrait) or a drawer
    // beside it (landscape); a laptop screen keeps exactly what it had.
    // On a phone the dock is never over the page, so a drag cannot land on it
    // and it stays where the child can see it while they move a thing.
    const busy = drawing || open.length === 0 || (turn ? Boolean(suppressedBy) : transforming);
    if (busy) {
      hide();
      return;
    }
    const found = boxes();
    if (!found) {
      hide();
      return;
    }
    if (turn) {
      placeSheet(turn, baseStage(found.stage), open);
      return;
    }

    // A laptop: no sheet furniture and no room taken from the stage.
    if (grab.isConnected) grab.remove();
    element.classList.remove('dock-sheet', 'dock-drawer', 'dock-tucked');
    clearRoom();

    const spot = choosePlacement({
      stage: found.stage,
      page: found.page,
      anchor: selectedBox(),
      obstacles: obstacles(found.stage),
    });
    // No place left clear of the object, the panels and the stage: stay away
    // rather than hide the thing the child is working on.
    if (!spot) {
      hide();
      return;
    }

    element.hidden = false;
    element.classList.toggle('dock-side', spot.mode === 'side');
    element.classList.toggle('dock-float', spot.mode === 'float');
    // A different set of controls (a caption was selected, a sound word was
    // added) starts at the top of the dock: a stale scroll would open it in
    // the middle of the object actions.
    const key = `${open.map((section) => section.id).join('+')}|${spot.mode}`;
    if (key !== lastKey) {
      lastKey = key;
      body.scrollTop = 0;
    }
    element.style.left = `${spot.left}px`;
    element.style.top = `${spot.top}px`;
    element.style.width = `${spot.width}px`;
    element.style.maxHeight = `${spot.maxHeight}px`;
    // A faded bottom tells the child there are more controls below, the way
    // the tool rail's fade does; on a Wide page the dock always scrolls.
    element.classList.toggle('is-scrollable', body.scrollHeight > body.clientHeight + 1);
  }

  /** Take the dock off the screen and give the stage back the room it took. */
  function hide() {
    element.hidden = true;
    clearRoom();
    announceSheet(false);
  }

  /** Give the stage back the room the sheet or drawer took from it. */
  function clearRoom() {
    const stageEl = document.getElementById('stage');
    if (!stageEl) return;
    if (stageEl.style.marginBottom) stageEl.style.removeProperty('margin-bottom');
    if (stageEl.style.marginRight) stageEl.style.removeProperty('margin-right');
  }

  /**
   * The stage's box before the sheet took its room. The margin sits directly
   * under (or right of) the stage, so adding it back gives the same box on
   * every pass, however often the dock lays itself out again.
   * @param {object} rect the stage's box now
   */
  function baseStage(rect) {
    const stageEl = document.getElementById('stage');
    const bottom = stageEl ? Number.parseFloat(stageEl.style.marginBottom) || 0 : 0;
    const right = stageEl ? Number.parseFloat(stageEl.style.marginRight) || 0 : 0;
    return { left: rect.left, top: rect.top, right: rect.right + right, bottom: rect.bottom + bottom };
  }

  /**
   * Put the dock where a phone wants it, and take the room from the stage.
   *
   * The stage giving up its height (or width) is the refit: the view's own
   * ResizeObserver fits the page into what is left, so the page and everything
   * on it sits clear of the sheet and the selected thing stays in view.
   *
   * @param {'portrait' | 'landscape'} turn
   * @param {object} stage the stage's box before the room was taken
   * @param {object[]} open the sections that are showing
   */
  function placeSheet(turn, stage, open) {
    if (!grab.isConnected) element.prepend(grab);
    const kind = turn === 'portrait' ? 'sheet' : 'drawer';
    const viewport = { width: window.innerWidth, height: window.innerHeight };
    const room = phoneRoom({ viewport, stage, kind });

    element.hidden = false;
    element.classList.toggle('dock-sheet', kind === 'sheet');
    element.classList.toggle('dock-drawer', kind === 'drawer');
    element.classList.remove('dock-side', 'dock-float');
    element.style.removeProperty('width');
    element.style.top = kind === 'drawer' ? `${room.top}px` : '';
    element.style.left = `${room.left}px`;
    element.style.width = `${room.width}px`;
    element.style.maxHeight = `${room.maxHeight}px`;
    element.style.bottom = `${room.bottom}px`;

    // However tall the controls really are, that is the room the stage gives
    // up: a tucked sheet, or a sheet with its sections folded, hands most of it
    // back and the page grows again.
    const settled = phoneRoom({
      viewport, stage, kind, wantedHeight: element.getBoundingClientRect().height,
    });
    const stageEl = document.getElementById('stage');
    if (stageEl) {
      if (kind === 'sheet') {
        stageEl.style.marginBottom = `${settled.marginBottom}px`;
        stageEl.style.removeProperty('margin-right');
      } else {
        stageEl.style.marginRight = `${settled.marginRight}px`;
        stageEl.style.removeProperty('margin-bottom');
      }
    }
    element.classList.toggle('is-scrollable', body.scrollHeight > body.clientHeight + 1);

    const key = `${open.map((section) => section.id).join('+')}|${settled.mode}`;
    if (key !== lastKey) {
      lastKey = key;
      body.scrollTop = 0;
    }
    announceSheet(true);
  }

  /** Fold the sheet down to its one row, or open it again. */
  function setTucked(tucked) {
    element.classList.toggle('dock-tucked', tucked);
    grab.setAttribute('aria-expanded', String(!tucked));
  }

  /**
   * Say that this sheet opened or closed, once for each real change, so the
   * other sheets (the pages tray, the More menu) can stand aside: only one is
   * open at a time. Dispatched on the document with bubbles, so a listener on
   * the window hears it too.
   * @param {boolean} open
   */
  function announceSheet(open) {
    if (open === shownAsSheet) return;
    shownAsSheet = open;
    document.dispatchEvent(new CustomEvent(open ? 'comic:sheet-open' : 'comic:sheet-close', {
      bubbles: true,
      detail: { id: 'dock', name: 'dock', element },
    }));
  }

  /** Another sheet took the screen: this one waits for the next selection. */
  function onOtherSheet(event) {
    const id = event && event.detail && (event.detail.id || event.detail.name);
    if (!id || id === 'dock') return;
    suppressedBy = id;
    // The selection on screen now is the one that is *not* news when the next
    // pass runs; only something picked after this moment brings the dock back.
    suppressedFor = (editor.selection || []).join('+');
    // ...except that this press may itself move the selection a moment later
    // (a sheet's own handler picks the thing it just made): the changes made
    // inside the press's short window keep the sheet's screen, whatever the
    // selection has become by then. onSelection decides that when it happens.
    sheetPicked = '';
    suppressedUntil = nowMs() + SHEET_PRESS_MS;
    // A phone dock says so on itself, for the page's checks; the laptop has no
    // sheets and gets no new attribute.
    if (phoneTurn()) beginSheetPress();
    schedule();
  }

  /**
   * The window after another sheet announced itself is open: say so on this
   * element, and take the word off when it ends.
   *
   * The page cannot otherwise tell a test (or anything else outside) that the
   * press is still running: a check that tapped a quarter of a second early
   * would be tapping inside the moment the sheet owns. `data-sheet-press` is
   * that moment, on the dock itself.
   */
  function beginSheetPress() {
    element.dataset.sheetPress = '1';
    if (pressTimer) clearTimeout(pressTimer);
    pressTimer = setTimeout(endSheetPress, SHEET_PRESS_MS);
  }

  /** The press's window is over, or its sheet went: take the word off. */
  function endSheetPress() {
    if (pressTimer) clearTimeout(pressTimer);
    pressTimer = 0;
    delete element.dataset.sheetPress;
  }

  /**
   * A selection changed, judged now, at the moment it changed.
   *
   * This is the clock the press's window has to be read against: on a slow
   * machine the dock's next layout can run well after the window closed, and a
   * pick the sheet made inside the press would then look like the child's own
   * -- the dock reopening over the sheet the child just asked for. So the
   * decision is taken here, where both times are the same instant, and layout
   * only reads it. On a laptop screen there is no window and no sheet: nothing
   * here runs, and the dock behaves exactly as it always did.
   */
  function onSelection() {
    if (!suppressedBy || !phoneTurn()) return;
    const key = (editor.selection || []).join('+');
    if (nowMs() < suppressedUntil) {
      // Inside the press: the sheet's own doing. Keep the screen for the sheet.
      sheetPicked = key;
      return;
    }
    // After it: this is the child picking something, so the dock may come back.
    sheetPicked = '';
    suppressedUntil = 0;
    suppressedBy = '';
    suppressedFor = '';
    endSheetPress();
    schedule();
  }

  /** That sheet closed: this one comes back if it still has something to show. */
  function onOtherSheetClosed(event) {
    const id = event && event.detail && (event.detail.id || event.detail.name);
    if (!id || id !== suppressedBy) return;
    suppressedBy = '';
    suppressedFor = '';
    suppressedUntil = 0;
    sheetPicked = '';
    endSheetPress();
    schedule();
  }

  /** Place the dock on the next animation frame, once however often it is asked. */
  function schedule() {
    if (queued || dead) return;
    queued = nextFrame(layout);
  }

  /** Fold a section's controls away, or bring them back. */
  function setOpen(section, open) {
    section.open = open;
    section.node.classList.toggle('is-closed', !open);
    section.head.setAttribute('aria-expanded', String(open));
  }

  /**
   * Put one package's panel in the dock: object actions first (a low order),
   * style controls below.
   * @param {{ id: string, title: string, order?: number, element: HTMLElement }} panel
   * @returns {{ remove: () => void }}
   */
  function add({ id, title, order = 100, element: panel }) {
    const old = sections.get(id);
    if (old) old.handle.remove();

    const node = document.createElement('section');
    node.className = 'dock-section';
    node.dataset.section = id;
    node.style.order = String(order);

    const head = document.createElement('button');
    head.type = 'button';
    head.className = 'dock-section-head';
    head.setAttribute('aria-expanded', 'true');
    // Keep the page's selection while the head is pressed.
    head.addEventListener('mousedown', (event) => event.preventDefault());
    const label = document.createElement('span');
    label.className = 'dock-section-label';
    label.textContent = title;
    const chevron = document.createElement('span');
    chevron.className = 'dock-chevron';
    chevron.setAttribute('aria-hidden', 'true');
    chevron.textContent = '▾';
    head.append(label, chevron);

    const slot = document.createElement('div');
    slot.className = 'dock-section-body';

    // The panel keeps every class and button it has; it only stops floating.
    panel.classList.add('dock-panel');
    for (const property of ['left', 'top', 'right', 'bottom', 'transform']) {
      panel.style.removeProperty(property);
    }
    slot.append(panel);
    node.append(head, slot);
    body.append(node);

    const section = { id, node, head, element: panel, open: true, wasHidden: panel.hidden, title, order };

    head.addEventListener('click', () => { setOpen(section, !section.open); schedule(); });

    // A package shows and hides its own panel (its selection wiring already
    // does that); the dock follows, and reopens the section for it.
    const observer = new MutationObserver(() => {
      if (panel.hidden) {
        section.wasHidden = true;
      } else if (section.wasHidden) {
        section.wasHidden = false;
        setOpen(section, true);
      }
      schedule();
    });
    observer.observe(panel, { attributes: true, attributeFilter: ['hidden'], childList: true, subtree: true });

    const handle = {
      remove() {
        observer.disconnect();
        node.remove();
        sections.delete(id);
        schedule();
      },
    };
    section.handle = handle;
    sections.set(id, section);
    setOpen(section, true);
    // The sections are in the order the child should meet them, whichever
    // package set itself up first: object actions, then style controls.
    for (const ordered of [...sections.values()].sort((a, b) => a.order - b.order)) body.append(ordered.node);
    schedule();
    return handle;
  }

  const offs = [
    editor.on('selection', onSelection),
    editor.on('selection', schedule),
    editor.on('change', schedule),
    editor.on('page', schedule),
    editor.on('comic', schedule),
  ];
  window.addEventListener('resize', schedule);
  // Only one sheet is open at a time: the pages tray and the More menu say when
  // they open, and the dock stands aside for them on a phone-sized screen.
  // Heard on the document and on the window, so whichever way another piece
  // sends the news, it arrives (twice at most, which costs one extra pass).
  for (const target of [document, window]) {
    target.addEventListener('comic:sheet-open', onOtherSheet);
    // The shell and the pages tray say "closed" two ways (a join-up fix): the
    // dock hears both, so it always comes back when the other sheet goes.
    target.addEventListener('comic:sheet-close', onOtherSheetClosed);
    target.addEventListener('comic:sheet-closed', onOtherSheetClosed);
  }
  // Turning a phone, or dragging a window between sizes, changes which layout
  // the dock wants without a resize the browser reports here in time.
  /** @type {object[]} */
  const mediaQueries = [];
  for (const query of [PHONE_QUERY, PORTRAIT_QUERY]) {
    if (typeof window.matchMedia !== 'function') break;
    try {
      const mq = window.matchMedia(query);
      if (typeof mq.addEventListener === 'function') mq.addEventListener('change', schedule);
      else if (typeof mq.addListener === 'function') mq.addListener(schedule);
      mediaQueries.push(mq);
    } catch {
      // No listener support: the resize pass above still covers it.
    }
  }
  const stageEl = document.getElementById('stage');
  if (stageEl) {
    stageEl.addEventListener('scroll', schedule, { passive: true });
    stageEl.addEventListener('zoom-changed', schedule);
    stageEl.addEventListener('page-rendered', schedule);
  }
  // Drawing mode is a class on the body (src/packages/drawing/index.js).
  const bodyWatch = new MutationObserver(schedule);
  if (document.body) bodyWatch.observe(document.body, { attributes: true, attributeFilter: ['class'] });

  // The Story text panel and the other floating panels are obstacles: the dock
  // must move when one of them opens, closes or appears, and their own package
  // has no reason to tell the dock. Their `hidden` attribute is the signal.
  const panelWatch = new MutationObserver(() => { watchPanels(); schedule(); });
  const panelSpawn = new MutationObserver(() => { watchPanels(); schedule(); });
  if (document.body) panelSpawn.observe(document.body, { childList: true });
  watchPanels();

  const unwatchPanels = () => {
    panelWatch.disconnect();
    panelSpawn.disconnect();
  };

  const api = {
    element,
    add,
    /** Place the dock now, rather than on the next frame. */
    refresh: layout,
    destroy() {
      // Once it is gone, a pass that is already queued must not place it again,
      // hand the stage its room back twice, or say a sheet closed that a new
      // dock has since opened: a removed section still asks for one more pass.
      dead = true;
      for (const off of offs) off();
      window.removeEventListener('resize', schedule);
      for (const target of [document, window]) {
        target.removeEventListener('comic:sheet-open', onOtherSheet);
        target.removeEventListener('comic:sheet-close', onOtherSheetClosed);
      }
      for (const mq of mediaQueries) {
        if (typeof mq.removeEventListener === 'function') mq.removeEventListener('change', schedule);
        else if (typeof mq.removeListener === 'function') mq.removeListener(schedule);
      }
      clearRoom();
      if (stageEl) {
        stageEl.removeEventListener('scroll', schedule);
        stageEl.removeEventListener('zoom-changed', schedule);
        stageEl.removeEventListener('page-rendered', schedule);
      }
      bodyWatch.disconnect();
      unwatchPanels();
      for (const off of unwatch) off();
      unwatch = [];
      watched = null;
      if (queued) cancelFrame(queued);
      queued = 0;
      endSheetPress();
      for (const section of [...sections.values()]) section.handle.remove();
      element.remove();
      if (liveDock === api) liveDock = null;
    },
  };
  liveDock = api;
  return api;
}
