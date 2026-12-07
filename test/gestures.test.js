// @vitest-environment jsdom
/**
 * One finger edits, two fingers move the page (plan item "Gestures", piece
 * mob-gestures).
 *
 * The plan's promise for a phone is that a pinch never changes the comic: a
 * second finger throws away an unfinished drag by putting the object back
 * where it started, and nothing reaches Undo. A double-tap opens the words
 * editor through the path a mouse double-click already uses, and a long press
 * opens Edit.
 *
 * Three layers are tested, each on its own:
 *  1. GestureTracker, the plain state machine that reads pointer positions.
 *  2. StageGestures wired to a fake canvas and view, driven by real DOM
 *     pointer events.
 *  3. backingPixelRatio, the capped Retina rule for a touch screen.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  GestureTracker,
  StageGestures,
  backingPixelRatio,
  DOUBLE_TAP_MS,
  DOUBLE_TAP_PX,
  LONG_PRESS_MS,
  MAX_PIXEL_RATIO,
  MAX_BACKING_PIXELS,
} from '../src/canvas/gestures.js';

/** A pointer event jsdom can dispatch, with the fields the code reads. */
function pointerEvent(type, { id = 1, x = 0, y = 0, pointerType = 'touch' } = {}) {
  const e = new Event(type, { bubbles: true, cancelable: true });
  Object.assign(e, { pointerId: id, pointerType, clientX: x, clientY: y });
  return e;
}

describe('GestureTracker', () => {
  it('a single finger is a tap, not a pinch', () => {
    const tracker = new GestureTracker({});
    expect(tracker.down(1, 10, 10, 0)).toEqual([{ type: 'down', count: 1, x: 10, y: 10 }]);
    expect(tracker.move(1, 12, 11, 40)).toEqual([]);
    const up = tracker.up(1, 12, 11, 60);
    expect(up.map((e) => e.type)).toEqual(['tap', 'release']);
    expect(up[1]).toMatchObject({ count: 0, pinched: false });
  });

  it('a second finger starts a pinch whose scale follows the finger gap', () => {
    const tracker = new GestureTracker({});
    tracker.down(1, 100, 100, 0);
    const started = tracker.down(2, 200, 100, 10);
    expect(started).toEqual([{ type: 'pinch-start', scale: 1, mid: { x: 150, y: 100 } }]);
    expect(tracker.navigating).toBe(true);

    // Fingers 100 apart, then 200 apart: twice the size.
    const moved = tracker.move(2, 300, 100, 20);
    expect(moved).toHaveLength(1);
    expect(moved[0].type).toBe('pinch');
    expect(moved[0].scale).toBeCloseTo(2, 5);
    expect(moved[0].mid).toEqual({ x: 200, y: 100 });

    // One finger lifting freezes the pinch and reports the pair's middle, so
    // the leftover finger cannot jump the page about.
    const half = tracker.up(2, 300, 100, 30);
    expect(half.map((e) => e.type)).toEqual(['pinch-end', 'release']);
    expect(half[0].mid).toEqual({ x: 200, y: 100 });
    expect(half[1]).toMatchObject({ count: 1, pinched: true });
    expect(tracker.move(1, 400, 400, 40)).toEqual([]);

    const rest = tracker.up(1, 400, 400, 50);
    expect(rest.map((e) => e.type)).toEqual(['release']);
    expect(rest[0]).toMatchObject({ count: 0, pinched: true, mid: { x: 200, y: 100 } });
  });

  it('a second finger is never a tap or a long press', () => {
    const tracker = new GestureTracker({});
    tracker.down(1, 10, 10, 0);
    tracker.down(2, 60, 10, 100);
    expect(tracker.longPressDue(5000)).toBe(false);
    const up = tracker.up(2, 60, 10, 5100);
    tracker.up(1, 10, 10, 5200);
    expect(up.some((e) => e.type === 'tap' || e.type === 'double-tap')).toBe(false);
  });

  it('two quick taps in nearly the same spot are a double-tap', () => {
    const tracker = new GestureTracker({});
    tracker.down(1, 50, 50, 0);
    tracker.up(1, 51, 50, 80);
    tracker.down(2, 55, 52, 200);
    const up = tracker.up(2, 55, 52, 260);
    expect(up.map((e) => e.type)).toEqual(['double-tap', 'release']);
    expect(up[0]).toMatchObject({ x: 55, y: 52 });
  });

  it('a slow second tap, or one far away, is only a tap', () => {
    const slow = new GestureTracker({});
    slow.down(1, 50, 50, 0);
    slow.up(1, 50, 50, 10);
    slow.down(2, 50, 50, 10 + DOUBLE_TAP_MS + 1);
    expect(slow.up(2, 50, 50, 400).map((e) => e.type)).toEqual(['tap', 'release']);

    const far = new GestureTracker({});
    far.down(1, 50, 50, 0);
    far.up(1, 50, 50, 10);
    far.down(2, 50 + DOUBLE_TAP_PX + 2, 50, 100);
    expect(far.up(2, 50 + DOUBLE_TAP_PX + 2, 50, 150).map((e) => e.type)).toEqual(['tap', 'release']);
  });

  it('a long press needs 500 ms with one finger that stays still', () => {
    const still = new GestureTracker({});
    still.down(1, 10, 10, 0);
    expect(still.longPressDue(LONG_PRESS_MS - 1)).toBe(false);
    expect(still.longPressDue(LONG_PRESS_MS)).toBe(true);
    expect(still.longPressDue(LONG_PRESS_MS + 100)).toBe(false); // only once

    const moved = new GestureTracker({});
    moved.down(1, 10, 10, 0);
    moved.move(1, 10, 10 + DOUBLE_TAP_PX + 1, 10);
    expect(moved.longPressDue(LONG_PRESS_MS + 10)).toBe(false);

    const lifted = new GestureTracker({});
    lifted.down(1, 10, 10, 0);
    lifted.up(1, 10, 10, 10);
    expect(lifted.longPressDue(LONG_PRESS_MS + 10)).toBe(false);
  });
});

/** A fake Fabric canvas: records what it is told, fires to its handlers. */
function fakeCanvas() {
  return {
    upperCanvasEl: null,
    wrapperEl: null,
    handlers: new Map(),
    fired: [],
    _currentTransform: null,
    _groupSelector: { x: 0, y: 0 },
    requestRenderAll() { this.renders += 1; },
    renders: 0,
    on(name, fn) {
      if (!this.handlers.has(name)) this.handlers.set(name, []);
      this.handlers.get(name).push(fn);
    },
    fire(name, arg) {
      this.fired.push(name);
      for (const fn of this.handlers.get(name) || []) fn(arg);
    },
    // Fabric's own cache of the touch it is processing, cleared after each.
    _resetTransformEventData() {
      this._targetInfo = undefined;
      this._viewportPoint = undefined;
      this._scenePoint = undefined;
    },
  };
}

/** A fake view: the stage, a wrapper to scale, and a zoom step to snap to. */
function fakeView({ zoomLevel = 1 } = {}) {
  document.body.textContent = '';
  const stage = document.createElement('div');
  const wrapper = document.createElement('div');
  const lower = document.createElement('canvas');
  stage.append(wrapper);
  wrapper.append(lower);
  document.body.append(stage);
  // jsdom lays nothing out: give the page a 200 x 100 box in the middle.
  wrapper.getBoundingClientRect = () => ({ left: 0, top: 0, width: 200, height: 100, right: 200, bottom: 100, x: 0, y: 0 });
  const canvas = fakeCanvas();
  canvas.upperCanvasEl = lower;
  canvas.lowerCanvasEl = lower;
  canvas.wrapperEl = wrapper;
  const view = {
    canvas,
    stage,
    zoom: 1,
    zoomLevel,
    levels: [1, 1.5, 2, 2.5],
    zoomCalls: [],
    setZoom(index, anchor) {
      this.zoomCalls.push({ index, anchor });
      this.zoomLevel = this.levels[index];
      return this.zoomLevel;
    },
    // One page unit per 100 screen pixels, counted from the stage's corner.
    screenToPage(p) { return { x: p.x / 100, y: p.y / 100 }; },
  };
  let stackCalls = 0;
  view.editor = { stack: { transaction() { stackCalls += 1; }, execute() { stackCalls += 1; } } };
  view.stackCalls = () => stackCalls;
  return { view, canvas, stage, wrapper };
}

/** An object mid-drag, as Fabric holds it: geometry plus where it started. */
function draggedObject() {
  return {
    left: 50,
    top: 60,
    scaleX: 2,
    scaleY: 2,
    angle: 15,
    skewX: 0,
    skewY: 0,
    width: 100,
    height: 80,
    set(patch) { Object.assign(this, patch); },
    setCoords() { this.coordsSet = true; },
  };
}

describe('StageGestures', () => {
  beforeEach(() => {
    document.body.textContent = '';
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('a second finger puts the dragged object back and tells everyone', () => {
    const { view, canvas, stage } = fakeView();
    const target = draggedObject();
    canvas._currentTransform = {
      target,
      original: { left: 10, top: 20, scaleX: 1, scaleY: 1, angle: 0, skewX: 0, skewY: 0, width: 100, height: 80 },
    };
    const gestures = new StageGestures(view);
    const seen = [];
    window.addEventListener('comic:gesture-start', (e) => seen.push(e.type));
    stage.addEventListener('comic:gesture-start', (e) => seen.push(`stage:${e.type}`));

    stage.dispatchEvent(pointerEvent('pointerdown', { id: 1, x: 100, y: 100 }));
    stage.dispatchEvent(pointerEvent('pointerdown', { id: 2, x: 200, y: 100 }));

    // Put back where the drag started, and Fabric is told nothing is moving,
    // so object:modified never fires and Undo gains no step.
    expect(target.left).toBe(10);
    expect(target.top).toBe(20);
    expect(target.scaleX).toBe(1);
    expect(target.angle).toBe(0);
    expect(canvas._currentTransform).toBeNull();
    expect(canvas._groupSelector).toBeNull();
    // Both the window and the stage hear it.
    expect(seen).toEqual(['stage:comic:gesture-start', 'comic:gesture-start']);
    expect(gestures.navigating).toBe(true);

    stage.dispatchEvent(pointerEvent('pointerup', { id: 2, x: 200, y: 100 }));
    expect(gestures.navigating).toBe(true); // one finger left: still moving the page
    stage.dispatchEvent(pointerEvent('pointerup', { id: 1, x: 100, y: 100 }));
    expect(gestures.navigating).toBe(false);
  });

  it('scales the page with a CSS transform while the fingers move, then snaps once', () => {
    const { view, canvas, stage, wrapper } = fakeView();
    new StageGestures(view);
    const ends = [];
    window.addEventListener('comic:gesture-end', () => ends.push(1));

    stage.dispatchEvent(pointerEvent('pointerdown', { id: 1, x: 100, y: 100 }));
    stage.dispatchEvent(pointerEvent('pointerdown', { id: 2, x: 200, y: 100 }));
    expect(wrapper.style.transform).toBe('');
    // Starting the pinch draws the page once, to put the drag back.
    const drawn = canvas.renders;

    // Nothing more is redrawn while the fingers are down.
    stage.dispatchEvent(pointerEvent('pointermove', { id: 2, x: 240, y: 100 }));
    expect(wrapper.style.transform).toContain('scale(1.4)');
    expect(canvas.renders).toBe(drawn);

    stage.dispatchEvent(pointerEvent('pointerup', { id: 2, x: 240, y: 100 }));
    stage.dispatchEvent(pointerEvent('pointerup', { id: 1, x: 100, y: 100 }));

    // Back to a whole-canvas zoom step: 1.4 is nearest 1.5, and it redraws once.
    expect(wrapper.style.transform).toBe('');
    expect(view.zoomCalls).toHaveLength(1);
    expect(view.zoomCalls[0].index).toBe(1);
    expect(view.zoomCalls[0].anchor.page).toEqual({ x: 1.5, y: 1 });
    expect(ends).toHaveLength(1);
    expect(view.stackCalls()).toBe(0);
  });

  it('never zooms past the 2.5x ceiling, and never below fit', () => {
    const { view, stage, wrapper } = fakeView();
    new StageGestures(view);
    stage.dispatchEvent(pointerEvent('pointerdown', { id: 1, x: 100, y: 100 }));
    stage.dispatchEvent(pointerEvent('pointerdown', { id: 2, x: 200, y: 100 }));

    stage.dispatchEvent(pointerEvent('pointermove', { id: 2, x: 600, y: 100 })); // five times the gap
    expect(wrapper.style.transform).toContain('scale(2.5)');

    stage.dispatchEvent(pointerEvent('pointermove', { id: 2, x: 120, y: 100 })); // a fifth of the gap
    expect(wrapper.style.transform).toContain('scale(1)');

    stage.dispatchEvent(pointerEvent('pointerup', { id: 2, x: 120, y: 100 }));
    stage.dispatchEvent(pointerEvent('pointerup', { id: 1, x: 100, y: 100 }));
    expect(view.zoomCalls[0].index).toBe(0);
  });

  it('leaves a mouse completely alone', () => {
    const { view, canvas, stage } = fakeView();
    const target = draggedObject();
    canvas._currentTransform = { target, original: { left: 10, top: 20 } };
    const gestures = new StageGestures(view);
    const seen = [];
    stage.addEventListener('comic:gesture-start', () => seen.push(1));

    stage.dispatchEvent(pointerEvent('pointerdown', { id: 1, pointerType: 'mouse', x: 100, y: 100 }));
    stage.dispatchEvent(pointerEvent('pointerdown', { id: 2, pointerType: 'mouse', x: 200, y: 100 }));
    expect(seen).toEqual([]);
    expect(gestures.navigating).toBe(false);
    expect(target.left).toBe(50);
    expect(canvas._currentTransform).not.toBeNull();
  });

  it('a double-tap fires the mouse double-click the app already answers', () => {
    const { view, canvas, stage } = fakeView();
    new StageGestures(view);
    stage.dispatchEvent(pointerEvent('pointerdown', { id: 1, x: 50, y: 60 }));
    stage.dispatchEvent(pointerEvent('pointerup', { id: 1, x: 50, y: 60 }));
    stage.dispatchEvent(pointerEvent('pointerdown', { id: 2, x: 52, y: 61 }));
    stage.dispatchEvent(pointerEvent('pointerup', { id: 2, x: 52, y: 61 }));
    expect(canvas.fired).toContain('mouse:dblclick');
  });

  it('a long press clicks the Edit button, once, even while drawing is on', () => {
    vi.useFakeTimers();
    const { view, canvas, stage } = fakeView();
    const edit = document.createElement('button');
    edit.id = 'edit-words';
    const clicks = [];
    edit.addEventListener('click', () => clicks.push(1));
    document.body.append(edit);
    const gestures = new StageGestures(view);
    expect(gestures).toBeTruthy();

    stage.dispatchEvent(pointerEvent('pointerdown', { id: 1, x: 50, y: 60 }));
    vi.advanceTimersByTime(LONG_PRESS_MS - 1);
    expect(clicks).toHaveLength(0);
    vi.advanceTimersByTime(1);
    expect(clicks).toHaveLength(1);

    // Drawing owns the canvas: a long press must not open the words editor.
    canvas.skipTargetFind = true;
    stage.dispatchEvent(pointerEvent('pointerdown', { id: 3, x: 50, y: 60 }));
    vi.advanceTimersByTime(LONG_PRESS_MS + 50);
    expect(clicks).toHaveLength(1);
  });

  it('lets the last finger of a pinch go, so the page learns the touch ended', () => {
    const { view, canvas, stage } = fakeView();
    new StageGestures(view);
    // Anything listening where Fabric listens (the event's own target, after
    // the stage's capture handlers) only sees an up if the stage lets it past.
    const seen = [];
    stage.addEventListener('pointerup', (e) => seen.push(e.pointerId));
    stage.dispatchEvent(pointerEvent('pointerdown', { id: 1, x: 100, y: 100 }));
    stage.dispatchEvent(pointerEvent('pointerdown', { id: 2, x: 200, y: 100 }));
    // One finger lifting while the pinch goes on is the page's business.
    stage.dispatchEvent(pointerEvent('pointerup', { id: 2, x: 200, y: 100 }));
    expect(seen).toEqual([]);
    // The last finger ends the pinch, and that up must reach Fabric, or it
    // keeps waiting for a finger that is no longer there.
    stage.dispatchEvent(pointerEvent('pointerup', { id: 1, x: 100, y: 100 }));
    expect(seen).toEqual([1]);
    expect(canvas._currentTransform).toBeNull();
    expect(view.zoomCalls).toHaveLength(1);
  });

  it('a cancelled finger puts a dragged object back and hides it from Fabric', () => {
    const { view, canvas, stage } = fakeView();
    const target = draggedObject();
    canvas._currentTransform = {
      target,
      original: { left: 10, top: 20, scaleX: 1, scaleY: 1, angle: 0, skewX: 0, skewY: 0, width: 100, height: 80 },
    };
    // Fabric's own touch state while a finger is down: the touch id it is
    // following and the event data it cached for that touch.
    canvas.mainTouchId = 7;
    canvas._targetInfo = { target };
    canvas._scenePoint = { x: 50, y: 60 };
    new StageGestures(view);

    stage.dispatchEvent(pointerEvent('pointerdown', { id: 1, x: 50, y: 60 }));
    stage.dispatchEvent(pointerEvent('pointercancel', { id: 1, x: 50, y: 60 }));

    // The object is where the drag found it, and nothing was saved.
    expect(target.left).toBe(10);
    expect(target.top).toBe(20);
    expect(target.scaleX).toBe(1);
    expect(target.angle).toBe(0);
    expect(view.stackCalls()).toBe(0);
    expect(canvas.fired).not.toContain('object:modified');
    // Fabric no longer believes a finger is still dragging that object.
    expect(canvas._currentTransform).toBeNull();
    expect(canvas.mainTouchId).toBeUndefined();
    expect(canvas._targetInfo).toBeUndefined();
    expect(canvas._scenePoint).toBeUndefined();
  });

  it('never fires a double-tap while drawing is on', () => {
    const { view, canvas, stage } = fakeView();
    // Drawing mode owns the canvas: a tap there is a pen dot, never Edit.
    canvas.skipTargetFind = true;
    new StageGestures(view);
    stage.dispatchEvent(pointerEvent('pointerdown', { id: 1, x: 50, y: 60 }));
    stage.dispatchEvent(pointerEvent('pointerup', { id: 1, x: 50, y: 60 }));
    stage.dispatchEvent(pointerEvent('pointerdown', { id: 2, x: 52, y: 61 }));
    stage.dispatchEvent(pointerEvent('pointerup', { id: 2, x: 52, y: 61 }));
    expect(canvas.fired).not.toContain('mouse:dblclick');
  });

  it('a slow drag with a pause is not a long press', () => {
    vi.useFakeTimers();
    const { view, canvas, stage } = fakeView();
    const edit = document.createElement('button');
    edit.id = 'edit-words';
    const clicks = [];
    edit.addEventListener('click', () => clicks.push(1));
    document.body.append(edit);
    new StageGestures(view);
    stage.dispatchEvent(pointerEvent('pointerdown', { id: 1, x: 50, y: 60 }));
    // A few pixels: not enough to count as a drag elsewhere, but a finger on
    // the move is never a press held still.
    stage.dispatchEvent(pointerEvent('pointermove', { id: 1, x: 58, y: 60 }));
    vi.advanceTimersByTime(LONG_PRESS_MS + 50);
    expect(clicks).toHaveLength(0);

    // And once Fabric is moving an object, the finger belongs to the drag:
    // the press lands, then Fabric reports the object moving under it.
    stage.dispatchEvent(pointerEvent('pointerup', { id: 1, x: 58, y: 60 }));
    const target = draggedObject();
    canvas._currentTransform = { target, original: { left: 50, top: 60 } };
    stage.dispatchEvent(pointerEvent('pointerdown', { id: 2, x: 58, y: 60 }));
    canvas.fire('object:moving', { target });
    vi.advanceTimersByTime(LONG_PRESS_MS + 50);
    expect(clicks).toHaveLength(0);

    // The same, when only the object's own geometry shows the drag: a press
    // that has already moved the object is never a press held still.
    stage.dispatchEvent(pointerEvent('pointerup', { id: 2, x: 58, y: 60 }));
    const moved = draggedObject();
    moved.left = 66;
    canvas._currentTransform = { target: moved, original: { left: 50, top: 60 } };
    stage.dispatchEvent(pointerEvent('pointerdown', { id: 3, x: 50, y: 60 }));
    vi.advanceTimersByTime(LONG_PRESS_MS + 50);
    expect(clicks).toHaveLength(0);
  });

  it('a finger that moves is only a drag: no long press', () => {
    vi.useFakeTimers();
    const { view, stage } = fakeView();
    const edit = document.createElement('button');
    edit.id = 'edit-words';
    const clicks = [];
    edit.addEventListener('click', () => clicks.push(1));
    document.body.append(edit);
    new StageGestures(view);
    stage.dispatchEvent(pointerEvent('pointerdown', { id: 1, x: 50, y: 60 }));
    stage.dispatchEvent(pointerEvent('pointermove', { id: 1, x: 90, y: 60 }));
    vi.advanceTimersByTime(LONG_PRESS_MS + 50);
    expect(clicks).toHaveLength(0);
  });
});

describe('backingPixelRatio', () => {
  const at = (over) => backingPixelRatio({ touch: true, devicePixelRatio: 3, zoomLevel: 1, width: 400, height: 560, ...over });

  it('is 1x for a mouse laptop, whatever its screen', () => {
    expect(at({ touch: false })).toBe(1);
  });

  it('is 1x when zoomed in, so a big page never eats memory', () => {
    expect(at({ zoomLevel: 1.5 })).toBe(1);
    expect(at({ zoomLevel: 2.5 })).toBe(1);
  });

  it('is at most 2x on a touch screen', () => {
    expect(at({})).toBe(2);
    expect(at({ devicePixelRatio: 1 })).toBe(1);
  });

  it('keeps the canvas backing under 3 megapixels', () => {
    const ratio = at({ width: 1000, height: 1000 }); // 1 megapixel at 1x
    expect(ratio).toBeLessThan(MAX_PIXEL_RATIO);
    expect(ratio * 1000 * ratio * 1000).toBeLessThanOrEqual(MAX_BACKING_PIXELS);
    // A page already bigger than the cap cannot be drawn below 1x, so it stays sharp 1x.
    expect(at({ width: 2000, height: 2000 })).toBe(1);
  });
});
