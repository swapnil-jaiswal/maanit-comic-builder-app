/**
 * One finger edits, two fingers move the page (plan item "Gestures").
 *
 * A phone has no room for a mouse, so the page is moved with two fingers:
 *  - a pinch scales the page with a CSS transform while the fingers are down,
 *    and redraws it once, on release, at the nearest whole zoom step, never
 *    past the 2.5x ceiling the old laptop's memory sets;
 *  - a second finger also throws away whatever one finger was doing. An
 *    unfinished drag is put back exactly where it started and Fabric is told
 *    nothing happened, so the comic and the Undo stack are untouched. That is
 *    the promise the plan makes: a pinch never changes the comic.
 *  - two quick taps open the words editor through the mouse double-click the
 *    app already answers (iOS sends no reliable dblclick), and holding a
 *    finger still for half a second presses Edit.
 *
 * The stage is told about navigation with `comic:gesture-start` when the
 * second finger arrives and `comic:gesture-end` when the last one lifts, on
 * the stage element and (by bubbling) on window, so the worker-owned pieces
 * that follow can throw away an unfinished stroke without knowing how a
 * pinch works.
 *
 * Nothing here runs for a mouse: every handler ignores `pointerType: "mouse"`,
 * so a laptop behaves exactly as it did.
 */

/** How long two taps may be apart, and how far, to count as a double-tap. */
export const DOUBLE_TAP_MS = 300;
export const DOUBLE_TAP_PX = 20;
/** How long a still finger must stay down to count as a long press. */
export const LONG_PRESS_MS = 500;
/**
 * How far a finger may drift before a long press is off. Much smaller than the
 * double-tap distance: a finger resting on a sticker does not stay put to a
 * pixel, but a finger that has started a slow drag is dragging, not pressing.
 */
export const LONG_PRESS_PX = 6;

/** The sharpest a phone may draw the page: 2x, and at most 3 megapixels. */
export const MAX_PIXEL_RATIO = 2;
export const MAX_BACKING_PIXELS = 3000000;

/** The zoom steps, as multiples of "fit the page on screen". */
const DEFAULT_LEVELS = Object.freeze([1, 1.5, 2, 2.5]);

/** The object fields `before:transform` hands back, which a drag changes. */
const TRANSFORM_FIELDS = ['left', 'top', 'scaleX', 'scaleY', 'angle', 'skewX', 'skewY', 'width', 'height'];

/**
 * Is this a phone or tablet? The plan says ask about the pointer, never the
 * user agent. A mouse laptop answers no, and gets nothing new.
 * @returns {boolean}
 */
export function isTouchScreen() {
  if (typeof matchMedia !== 'function') return false;
  try {
    return matchMedia('(pointer: coarse)').matches;
  } catch {
    return false;
  }
}

/**
 * How sharp the page may be drawn.
 *
 * It is 1x on a mouse, and 1x when zoomed in: a zoomed page is big already,
 * and memory is the reason the laptop draws at 1x. On a touch screen at fit
 * zoom it is up to 2x, and never more than 3 megapixels of canvas, so an old
 * phone with a small screen still gets a sharp page while a tablet gets a cap.
 * @param {{ touch: boolean, devicePixelRatio?: number, zoomLevel?: number,
 *           width: number, height: number }} options
 * @returns {number} a ratio of 1 or more
 */
export function backingPixelRatio({ touch, devicePixelRatio = 1, zoomLevel = 1, width, height }) {
  if (!touch || zoomLevel !== 1) return 1;
  const wanted = Math.min(MAX_PIXEL_RATIO, Math.max(1, Number(devicePixelRatio) || 1));
  if (wanted <= 1) return 1;
  const area = Math.max(1, Math.abs(width) * Math.abs(height));
  const byPixels = Math.sqrt(MAX_BACKING_PIXELS / area);
  const ratio = Math.min(wanted, byPixels);
  return ratio <= 1 ? 1 : Math.floor(ratio * 100) / 100;
}

/**
 * Put an object back where a drag found it.
 * @param {object} target a Fabric object
 * @param {object} original the `transform.original` Fabric saved
 */
export function restoreStart(target, original) {
  const patch = {};
  for (const field of TRANSFORM_FIELDS) {
    if (original[field] !== undefined) patch[field] = original[field];
  }
  target.set(patch);
  if (typeof target.setCoords === 'function') target.setCoords();
}

/**
 * The plain part: read pointer positions, say what they mean. It has no
 * timers and touches no DOM, so every rule above can be tried directly.
 *
 * Events come out of `down`, `move`, `up` and `cancel` as a list:
 *   down        one more finger, with how many there are now
 *   pinch-start two fingers: navigation begins (the second finger arrived)
 *   pinch       the gap and the middle of the two fingers moved
 *   pinch-end   a finger lifted, so the page stops following
 *   tap         a finger went down and up in the same spot
 *   double-tap  two such taps, close together in time and place
 *   release     a finger lifted, with how many are left
 */
export class GestureTracker {
  /**
   * @param {{ doubleTapMs?: number, doubleTapPx?: number, longPressMs?: number,
   *           longPressPx?: number }} [options]
   */
  constructor({
    doubleTapMs = DOUBLE_TAP_MS,
    doubleTapPx = DOUBLE_TAP_PX,
    longPressMs = LONG_PRESS_MS,
    longPressPx = LONG_PRESS_PX,
  } = {}) {
    this.doubleTapMs = doubleTapMs;
    this.doubleTapPx = doubleTapPx;
    this.longPressMs = longPressMs;
    this.longPressPx = longPressPx;
    /** @type {Map<number, {x: number, y: number}>} */
    this.pointers = new Map();
    /** @type {{ ids: number[], start: number, mid: {x: number, y: number}, lastMid: {x: number, y: number}, scale: number } | null} */
    this.pinch = null;
    /** @type {{ x: number, y: number, t: number } | null} the tap before this one */
    this.tap = null;
    this.downAt = 0;
    this.downX = 0;
    this.downY = 0;
    this.moved = false;
    this.pressed = false;
    /** Has the finger drifted far enough that it is no longer a still press? */
    this.drifted = false;
  }

  /** Are two or more fingers down, so the page is being moved? */
  get navigating() {
    return Boolean(this.pinch) && this.pointers.size >= 2;
  }

  /** How many fingers are down. */
  get count() {
    return this.pointers.size;
  }

  /**
   * @param {number} id pointer id
   * @param {number} x @param {number} y screen coordinates
   * @param {number} [t] time in ms
   * @returns {object[]} what changed
   */
  down(id, x, y, t = 0) {
    this.pointers.set(id, { x, y });
    if (this.pointers.size === 1) {
      this.downAt = t;
      this.downX = x;
      this.downY = y;
      this.moved = false;
      this.pressed = false;
      this.drifted = false;
      return [{ type: 'down', count: 1, x, y }];
    }
    // A second finger is never a tap, a double-tap or a long press.
    this.moved = true;
    this.tap = null;
    if (this.pointers.size === 2) {
      const ids = [...this.pointers.keys()];
      const a = this.pointers.get(ids[0]);
      const b = this.pointers.get(ids[1]);
      const mid = middle(a, b);
      this.pinch = { ids, start: Math.max(1, gap(a, b)), mid, lastMid: mid, scale: 1 };
      return [{ type: 'pinch-start', scale: 1, mid }];
    }
    return [];
  }

  /**
   * @param {number} id @param {number} x @param {number} y
   * @returns {object[]}
   */
  move(id, x, y) {
    const p = this.pointers.get(id);
    if (!p) return [];
    p.x = x;
    p.y = y;
    if (this.navigating) {
      const a = this.pointers.get(this.pinch.ids[0]);
      const b = this.pointers.get(this.pinch.ids[1]);
      if (a && b) {
        const mid = middle(a, b);
        this.pinch.scale = gap(a, b) / this.pinch.start;
        this.pinch.lastMid = mid;
        return [{ type: 'pinch', scale: this.pinch.scale, mid }];
      }
    }
    const away = Math.hypot(x - this.downX, y - this.downY);
    if (!this.moved && away > this.doubleTapPx) this.moved = true;
    // A long press is a finger held still: a few pixels of drift end it, long
    // before the finger counts as having moved for a tap.
    if (!this.drifted && away > this.longPressPx) this.drifted = true;
    return [];
  }

  /**
   * @param {number} id @param {number} [x] @param {number} [y] @param {number} [t]
   * @returns {object[]}
   */
  up(id, x, y, t = 0) {
    const p = this.pointers.get(id);
    if (!p) return [];
    if (typeof x === 'number' && typeof y === 'number') {
      p.x = x;
      p.y = y;
    }
    this.pointers.delete(id);
    const events = [];
    const pinched = Boolean(this.pinch);
    if (pinched && this.pointers.size === 1) {
      // Freeze, and keep the pair's last middle: a leftover finger must not
      // jump the page, and the snap on release uses that middle.
      events.push({ type: 'pinch-end', scale: this.pinch.scale, mid: this.pinch.lastMid });
    }
    if (this.pointers.size === 0) {
      const mid = this.pinch ? this.pinch.lastMid : { x: p.x, y: p.y };
      this.pinch = null;
      if (!pinched && !this.moved) {
        const previous = this.tap;
        const quick = previous && t - previous.t <= this.doubleTapMs;
        const close = previous && Math.hypot(p.x - previous.x, p.y - previous.y) <= this.doubleTapPx;
        if (quick && close) {
          this.tap = null;
          events.push({ type: 'double-tap', x: p.x, y: p.y });
        } else {
          this.tap = { x: p.x, y: p.y, t };
          events.push({ type: 'tap', x: p.x, y: p.y });
        }
      }
      events.push({ type: 'release', count: 0, pinched, mid });
    } else {
      events.push({ type: 'release', count: this.pointers.size, pinched, mid: this.pinch ? this.pinch.lastMid : { x: p.x, y: p.y } });
    }
    return events;
  }

  /**
   * A finger the browser took away (a scroll, a call, the app switching).
   * Never a tap: the child did not mean it.
   * @param {number} id
   * @returns {object[]}
   */
  cancel(id) {
    if (!this.pointers.has(id)) return [];
    this.moved = true;
    return this.up(id);
  }

  /**
   * Has a still finger been down long enough to count as a long press? True
   * once and once only.
   * @param {number} [t] time in ms; the timer's own moment by default
   * @returns {boolean}
   */
  longPressDue(t = this.downAt + this.longPressMs) {
    if (this.pressed || this.moved || this.drifted || this.pinch || this.pointers.size !== 1) return false;
    if (t - this.downAt < this.longPressMs) return false;
    this.pressed = true;
    return true;
  }
}

function gap(a, b) {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

function middle(a, b) {
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
}

/**
 * The DOM half: listens on the stage, drives the tracker, scales the page and
 * puts a half-finished drag back.
 */
export class StageGestures {
  /**
   * @param {{ canvas: any, stage: HTMLElement, zoomLevel?: number,
   *           setZoom?: (index: number, anchor?: object) => number }} view
   * @param {object} [options]
   */
  constructor(view, options = {}) {
    this.view = view;
    this.canvas = view.canvas;
    this.stage = view.stage;
    this.levels = options.levels || DEFAULT_LEVELS;
    this.maxLevel = this.levels[this.levels.length - 1];
    this.tracker = new GestureTracker(options);
    this.onDoubleTap = options.onDoubleTap || (() => this.fireDoubleClick());
    this.onLongPress = options.onLongPress || (() => this.openEdit());
    this.touch = isTouchScreen();
    this.navigating = false;
    this.anchor = { x: 0, y: 0 };
    this.anchorPage = null;
    this.centre = { x: 0, y: 0 };
    this.scale = 1;
    this.longPressTimer = null;
    this.savedOverflow = '';
    /** Is Fabric moving something right now? Then the finger is a drag. */
    this.dragging = false;

    this.handlers = {
      down: (e) => this.onDown(e),
      move: (e) => this.onMove(e),
      up: (e) => this.onUp(e),
      cancel: (e) => this.onCancel(e),
    };
    if (this.stage && typeof this.stage.addEventListener === 'function') {
      for (const [type, handler] of Object.entries(this.handlers)) {
        // Capture, so a pinch can swallow the moves before Fabric or a package
        // sees them, and so the page never scrolls under the fingers.
        this.stage.addEventListener(`pointer${type}`, handler, true);
      }
    }
    // Fabric says when an object has really started to move under the finger.
    // A press that is turning into a drag is not a press held still.
    if (this.canvas && typeof this.canvas.on === 'function') {
      this.canvas.on('object:moving', () => {
        this.dragging = true;
      });
    }
    // Only the canvas is scroll-proof: every other part of the app may scroll.
    if (this.touch) {
      for (const el of [this.canvas.upperCanvasEl, this.canvas.lowerCanvasEl]) {
        if (el && el.style) el.style.touchAction = 'none';
      }
    }
  }

  /** The element Fabric draws both canvases in, which is what gets scaled. */
  wrapperEl() {
    if (this.canvas.wrapperEl) return this.canvas.wrapperEl;
    const upper = this.canvas.upperCanvasEl;
    return (upper && upper.parentElement) || null;
  }

  onDown(e) {
    if (e.pointerType === 'mouse') return;
    const events = this.tracker.down(e.pointerId, e.clientX, e.clientY, Date.now());
    if (this.tracker.navigating) stop(e);
    this.run(events);
  }

  onMove(e) {
    if (e.pointerType === 'mouse') return;
    const events = this.tracker.move(e.pointerId, e.clientX, e.clientY);
    if (this.navigating) stop(e);
    this.run(events);
  }

  onUp(e) {
    if (e.pointerType === 'mouse') return;
    // Ask before the tracker forgets: after this `up` the pinch may be over,
    // and the finger that ended it is the one Fabric needs to hear about.
    const wasNavigating = this.navigating;
    const events = this.tracker.up(e.pointerId, e.clientX, e.clientY, Date.now());
    const endsNavigation = wasNavigating && events.some((event) => event.type === 'release' && event.count === 0);
    // Every up during a pinch belongs to the page, except the last one: that
    // one ends the pinch, and Fabric is told nothing is being transformed
    // (abandonDrag) before it arrives, so it clears its own touch state.
    if (wasNavigating && !endsNavigation) stop(e);
    this.run(events);
  }

  onCancel(e) {
    if (e.pointerType === 'mouse') return;
    const wasNavigating = this.navigating;
    const events = this.tracker.cancel(e.pointerId);
    // A finger the phone took away never finished what it was doing: put a
    // half-dragged object back exactly where it started, and leave Undo alone.
    // (A pinch already did this when its second finger arrived.)
    if (!wasNavigating) this.abandonDrag();
    if (this.navigating) stop(e);
    this.run(events);
  }

  /** @param {object[]} events */
  run(events) {
    for (const event of events) {
      if (event.type === 'down') {
        this.armLongPress();
      } else if (event.type === 'pinch-start') {
        this.disarmLongPress();
        this.beginNavigation(event);
      } else if (event.type === 'pinch') {
        this.moveNavigation(event);
      } else if (event.type === 'double-tap') {
        this.onDoubleTap(event);
      } else if (event.type === 'release') {
        this.disarmLongPress();
        if (event.count === 0 && this.navigating) this.finishNavigation(event);
      }
    }
  }

  /**
   * Two fingers are down. Throw away an unfinished drag, then start scaling.
   * @param {{ mid: {x: number, y: number} }} event
   */
  beginNavigation(event) {
    this.resetTransform();
    this.navigating = true;
    this.scale = 1;
    this.anchor = { x: event.mid.x, y: event.mid.y };
    this.anchorPage = typeof this.view.screenToPage === 'function' ? this.view.screenToPage(this.anchor) : null;
    const wrapper = this.wrapperEl();
    if (wrapper && typeof wrapper.getBoundingClientRect === 'function') {
      const r = wrapper.getBoundingClientRect();
      this.centre = { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    }
    // No scrollbars may flash while the page is drawn bigger than its box.
    this.savedOverflow = this.stage ? this.stage.style.overflow : '';
    if (this.stage) this.stage.style.overflow = 'hidden';
    this.abandonDrag();
    this.emit('comic:gesture-start', { zoomLevel: this.view.zoomLevel || 1 });
  }

  /**
   * The drag Fabric was in the middle of is put back where it started, and
   * Fabric is left with no current transform, so it never reports the object
   * as modified and Undo gains no step.
   */
  abandonDrag() {
    const canvas = this.canvas;
    if (!canvas) return;
    const transform = canvas._currentTransform;
    canvas._currentTransform = null;
    canvas._groupSelector = null;
    if (transform && transform.target && transform.original) restoreStart(transform.target, transform.original);
    // Fabric also keeps the touch it is following (`mainTouchId`) and the
    // event data it cached for it. Left behind, the next finger is treated as
    // part of a touch that is already over.
    if ('mainTouchId' in canvas) delete canvas.mainTouchId;
    if (typeof canvas._resetTransformEventData === 'function') canvas._resetTransformEventData();
    if (typeof canvas.requestRenderAll === 'function') canvas.requestRenderAll();
  }

  /**
   * Move and scale the page under the fingers with one CSS transform. Nothing
   * is redrawn until the fingers lift.
   * @param {{ scale: number, mid: {x: number, y: number} }} event
   */
  moveNavigation(event) {
    const level = this.view.zoomLevel || 1;
    const wanted = level * event.scale;
    const effective = Math.max(1, Math.min(this.maxLevel, wanted));
    const scale = effective / level;
    this.scale = scale;
    const wrapper = this.wrapperEl();
    if (!wrapper) return;
    // Keep the spot the pinch grabbed under the middle of the fingers.
    const tx = event.mid.x - this.centre.x - scale * (this.anchor.x - this.centre.x);
    const ty = event.mid.y - this.centre.y - scale * (this.anchor.y - this.centre.y);
    wrapper.style.transformOrigin = '50% 50%';
    wrapper.style.transform = `translate(${tx}px, ${ty}px) scale(${scale})`;
  }

  /**
   * The last finger lifted: drop the transform, say so, and redraw once at the
   * nearest whole zoom step, holding the spot the pinch grabbed.
   * @param {{ mid?: {x: number, y: number} }} event
   */
  finishNavigation(event) {
    const level = this.view.zoomLevel || 1;
    const effective = level * this.scale;
    let index = 0;
    let best = Infinity;
    this.levels.forEach((step, i) => {
      const gapToStep = Math.abs(step - effective);
      if (gapToStep < best) {
        best = gapToStep;
        index = i;
      }
    });
    const screen = event.mid || this.anchor;
    const page = this.anchorPage;
    this.resetTransform();
    this.navigating = false;
    this.scale = 1;
    this.emit('comic:gesture-end', { zoomLevel: level });
    if (page && typeof this.view.setZoom === 'function') this.view.setZoom(index, { page, screen });
  }

  /** Put the page back on its normal box, ready for the redraw. */
  resetTransform() {
    const wrapper = this.wrapperEl();
    if (wrapper && wrapper.style) {
      wrapper.style.transform = '';
      wrapper.style.transformOrigin = '';
    }
    if (this.stage) this.stage.style.overflow = this.savedOverflow || '';
    this.savedOverflow = '';
  }

  armLongPress() {
    this.disarmLongPress();
    // Drawing owns the canvas while it is on: a long press there is a stroke.
    if (this.canvas && this.canvas.skipTargetFind) return;
    // Each new press starts with no drag behind it.
    this.dragging = false;
    this.longPressTimer = setTimeout(() => {
      this.longPressTimer = null;
      // A slow drag that pauses is a drag: the finger has drifted, or Fabric
      // is already moving an object under it.
      if (this.dragging || this.hasMovedTarget()) return;
      if (!this.tracker.longPressDue()) return;
      this.onLongPress();
    }, this.tracker.longPressMs);
  }

  /**
   * Is Fabric holding a transform that has already changed the object? A
   * finger that pressed on an object has one from the moment it went down, so
   * only a change of geometry means the drag has begun.
   * @returns {boolean}
   */
  hasMovedTarget() {
    const transform = this.canvas && this.canvas._currentTransform;
    if (!transform || !transform.target || !transform.original) return false;
    const target = transform.target;
    const original = transform.original;
    return TRANSFORM_FIELDS.some((field) => (
      original[field] !== undefined && target[field] !== undefined && target[field] !== original[field]
    ));
  }

  disarmLongPress() {
    if (this.longPressTimer) clearTimeout(this.longPressTimer);
    this.longPressTimer = null;
  }

  /**
   * A double-tap is answered by the canvas's own mouse double-click, which is
   * what the app already listens for, so nothing is duplicated.
   */
  fireDoubleClick() {
    // Drawing owns the canvas while it is on: two quick pen dots are two dots,
    // never the words editor.
    if (this.canvas && this.canvas.skipTargetFind) return;
    if (this.canvas && typeof this.canvas.fire === 'function') this.canvas.fire('mouse:dblclick', {});
  }

  /** Long press: press ✏️ Edit, which opens the words editor for the selection. */
  openEdit() {
    const dialog = document.getElementById('words-dialog');
    if (dialog && dialog.open) return;
    const button = document.getElementById('edit-words');
    if (button && !button.hidden) button.click();
  }

  /**
   * @param {string} type `comic:gesture-start` or `comic:gesture-end`
   * @param {object} [detail]
   */
  emit(type, detail = {}) {
    if (!this.stage || typeof this.stage.dispatchEvent !== 'function') return;
    // Bubbles, so a listener on window hears it too, once.
    this.stage.dispatchEvent(new CustomEvent(type, { detail, bubbles: true }));
  }
}

/** Keep an event away from Fabric, the packages and the rest of the page. */
function stop(e) {
  if (typeof e.stopPropagation === 'function') e.stopPropagation();
  if (typeof e.preventDefault === 'function') e.preventDefault();
}
