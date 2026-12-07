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
 * - it never overlaps the page strip (it is bounded by the stage's own box)
 *   and it hides while the child is drawing (body.drawing-on).
 *
 * A package keeps its own panel element and its own class names: the dock
 * moves that element into a section and stops it floating (see dock.css), so
 * every button, class and e2e locator stays exactly where it was.
 */

/** The dock that setupDock() built, or null before it runs. */
let liveDock = null;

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
/** Margin kept inside the stage, clear of the top bar and the page strip. */
export const PAD = 8;

/** @param {number} value @param {number} lo @param {number} hi */
function clamp(value, lo, hi) {
  return Math.max(lo, Math.min(hi, value));
}

/**
 * Where the dock goes, from the stage, the page and the selected object, all
 * in screen pixels.
 *
 * Beside the page when there is room (the page is not covered at all). With no
 * room, under the selected object if that leaves a usable height, otherwise
 * over it, otherwise beside it, always inside the stage and never over the
 * object itself.
 *
 * @param {{ stage: object, page: object, anchor?: object | null, sideWidth?: number, floatWidth?: number }} input
 * @returns {{ mode: 'side' | 'float', left: number, top: number, width: number, maxHeight: number }}
 */
export function choosePlacement({ stage, page, anchor = null, sideWidth = SIDE_WIDTH, floatWidth = FLOAT_WIDTH }) {
  const top = stage.top + PAD;
  const bottom = stage.bottom - PAD;
  const left = stage.left + PAD;
  const right = stage.right - PAD;

  const rightRoom = right - page.right;
  const leftRoom = page.left - left;
  const beside = Math.max(rightRoom, leftRoom);

  if (beside >= SIDE_MIN) {
    const width = Math.max(MIN_WIDTH, Math.min(sideWidth, beside - EDGE));
    // The right is where a child's eye goes for tools (the story panel and the
    // tool popovers live there); the left is used only when the page is really
    // pushed against the right of the stage (a zoomed, scrolled page).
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
  const width = Math.max(MIN_WIDTH, Math.min(floatWidth, right - left));
  const belowTop = target.bottom + HANDLE;
  const below = bottom - belowTop;
  const above = target.top - HANDLE - top;

  /** @type {{ top: number, maxHeight: number }} */
  let place;
  if (below >= FLOAT_MIN) {
    place = { top: belowTop, maxHeight: below };
  } else if (above >= FLOAT_MIN) {
    place = { top: target.top - HANDLE - above, maxHeight: above };
  } else {
    // A very tall object leaves no room above or below: sit beside it, inside
    // the stage. The page may be under the dock, the selected object never is.
    const sideRight = right - target.right - HANDLE;
    const sideLeft = target.left - HANDLE - left;
    const side = Math.max(sideRight, sideLeft);
    if (side >= MIN_WIDTH) {
      const sideWidth = Math.min(floatWidth, side);
      const sideLeftEdge = sideRight >= sideLeft
        ? target.right + HANDLE
        : target.left - HANDLE - sideWidth;
      return {
        mode: 'float',
        left: Math.round(clamp(sideLeftEdge, left, Math.max(left, right - sideWidth))),
        top,
        width: sideWidth,
        maxHeight: Math.max(MIN_HEIGHT, bottom - top),
      };
    }
    // Nothing fits anywhere: take the bigger of the two gaps and scroll.
    place = below >= above
      ? { top: belowTop, maxHeight: Math.max(MIN_HEIGHT, below) }
      : { top: target.top - HANDLE - Math.max(MIN_HEIGHT, above), maxHeight: Math.max(MIN_HEIGHT, above) };
  }

  // Keep the whole dock inside the stage, whatever the object did.
  const wantedTop = clamp(place.top, top, Math.max(top, bottom - place.maxHeight));
  return {
    mode: 'float',
    left: Math.round(clamp(
      target.left + (target.right - target.left) / 2 - width / 2,
      left,
      Math.max(left, right - width),
    )),
    top: Math.round(wantedTop),
    width,
    maxHeight: Math.max(MIN_HEIGHT, Math.min(place.maxHeight, bottom - wantedTop)),
  };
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

  /** @type {Map<string, object>} */
  const sections = new Map();
  /** @type {number} */
  let queued = 0;
  /** Which sections are shown in which mode, so the dock starts at its top. */
  let lastKey = '';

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

  /** The selected objects' box in screen pixels, or null. */
  function selectedBox() {
    const view = editor.view;
    const ids = editor.selection || [];
    const page = editor.currentPage;
    if (!view || typeof view.pageToScreen !== 'function' || !page || ids.length === 0) return null;
    const chosen = page.objects.filter((object) => ids.includes(object.id));
    if (chosen.length === 0) return null;
    const x1 = Math.min(...chosen.map((object) => object.x));
    const y1 = Math.min(...chosen.map((object) => object.y));
    const x2 = Math.max(...chosen.map((object) => object.x + object.w));
    const y2 = Math.max(...chosen.map((object) => object.y + object.h));
    const a = view.pageToScreen({ x: x1, y: y1 });
    const b = view.pageToScreen({ x: x2, y: y2 });
    return {
      left: Math.min(a.x, b.x),
      top: Math.min(a.y, b.y),
      right: Math.max(a.x, b.x),
      bottom: Math.max(a.y, b.y),
    };
  }

  /** Show, hide and place the dock from what is on screen right now. */
  function layout() {
    queued = 0;
    const open = [...sections.values()].filter((section) => !section.element.hidden);
    for (const section of sections.values()) section.node.hidden = section.element.hidden;

    const drawing = document.body.classList.contains('drawing-on');
    if (drawing || open.length === 0) {
      element.hidden = true;
      return;
    }
    const found = boxes();
    if (!found) {
      element.hidden = true;
      return;
    }

    element.hidden = false;
    const spot = choosePlacement({
      stage: found.stage,
      page: found.page,
      anchor: selectedBox(),
    });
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

  /** Place the dock on the next animation frame, once however often it is asked. */
  function schedule() {
    if (queued) return;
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
    editor.on('selection', schedule),
    editor.on('change', schedule),
    editor.on('page', schedule),
    editor.on('comic', schedule),
  ];
  window.addEventListener('resize', schedule);
  const stageEl = document.getElementById('stage');
  if (stageEl) {
    stageEl.addEventListener('scroll', schedule, { passive: true });
    stageEl.addEventListener('zoom-changed', schedule);
    stageEl.addEventListener('page-rendered', schedule);
  }
  // Drawing mode is a class on the body (src/packages/drawing/index.js).
  const bodyWatch = new MutationObserver(schedule);
  if (document.body) bodyWatch.observe(document.body, { attributes: true, attributeFilter: ['class'] });

  const api = {
    element,
    add,
    /** Place the dock now, rather than on the next frame. */
    refresh: layout,
    destroy() {
      for (const off of offs) off();
      window.removeEventListener('resize', schedule);
      if (stageEl) {
        stageEl.removeEventListener('scroll', schedule);
        stageEl.removeEventListener('zoom-changed', schedule);
        stageEl.removeEventListener('page-rendered', schedule);
      }
      bodyWatch.disconnect();
      if (queued) cancelFrame(queued);
      queued = 0;
      for (const section of [...sections.values()]) section.handle.remove();
      element.remove();
      if (liveDock === api) liveDock = null;
    },
  };
  liveDock = api;
  return api;
}
