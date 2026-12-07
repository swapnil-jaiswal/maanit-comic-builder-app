// @vitest-environment jsdom
/* global document, window, Event, CustomEvent -- this test runs in the jsdom environment */
/**
 * Drawing with a finger (plan piece "mob-draw").
 *
 * Two promises are tested here, both of them about the moment a stroke is
 * interrupted rather than finished:
 *  - the browser taking the pointer away (`pointercancel`) and a second finger
 *    arriving (the `comic:gesture-start` the stage fires) both throw the
 *    unfinished stroke away: no line on the page, no Undo step;
 *  - one finger's stroke is one saved path however many points it collects,
 *    so a long scribble never becomes several drawings and several Undo steps.
 *
 * A fake canvas records the handlers drawing mode puts on Fabric, so the same
 * event flow the real app gets (mouse:down, mouse:move, mouse:up) can be
 * played by hand without a browser.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { thinStroke } from '../../src/packages/drawing/index.js';
import { registry } from '../../src/core/registry.js';

/** A fake editor with a fake Fabric canvas that records its own handlers. */
function harness() {
  const calls = [];
  const live = [];
  const canvas = {
    selection: true,
    skipTargetFind: false,
    upperCanvasEl: document.createElement('div'),
    handlers: new Map(),
    on(name, fn) {
      this.handlers.set(name, fn);
    },
    off(name) {
      this.handlers.delete(name);
    },
    requestRenderAll() {},
    add(view) {
      live.push(view);
    },
    remove(view) {
      const at = live.indexOf(view);
      if (at >= 0) live.splice(at, 1);
    },
    getObjects() {
      return live.slice();
    },
    discardActiveObject() {},
  };
  document.body.append(canvas.upperCanvasEl);
  const page = { id: 'page-1', objects: [] };
  const editor = {
    view: { canvas, zoom: 1, screenToPage: (p) => ({ x: p.x, y: p.y }) },
    comic: { page: { width: 1000, height: 1000 }, pages: [page], assets: {}, characters: [] },
    currentPage: page,
    selection: [],
    select() {},
    leaveTool() {},
    stack: {
      execute(command) {
        calls.push(command);
      },
      sealLast() {},
    },
  };
  const tool = registry.tools.get('draw');
  tool.activate(editor);
  return {
    editor,
    canvas,
    calls,
    live,
    stop() {
      tool.deactivate(editor);
      canvas.upperCanvasEl.remove();
    },
  };
}

/** One Fabric pointer event, already in page units. */
function at(x, y, pointerType = 'touch', buttons = 1) {
  return { scenePoint: { x, y }, e: { pointerType, buttons } };
}

/** The browser takes the finger away (a call, a scroll, the app switching). */
function cancelPointer(canvas) {
  canvas.upperCanvasEl.dispatchEvent(new Event('pointercancel', { bubbles: true }));
}

/**
 * One step of a finger stroke the way Fabric's TouchEvents hand it to the
 * app: a TouchEvent has no `pointerType` at all, only lists of touches.
 */
function atTouch(x, y) {
  return { scenePoint: { x, y }, e: { touches: [{ clientX: x, clientY: y }], changedTouches: [{ clientX: x, clientY: y }] } };
}

/** The stage says a second finger arrived, which is how a pinch starts. */
function secondFinger() {
  window.dispatchEvent(new CustomEvent('comic:gesture-start', { detail: {}, bubbles: true }));
}

/** A pointer going down or up anywhere on the page, as a phone sends it. */
function pointerEvent(type, pointerId, isPrimary = false) {
  const event = new window.Event(type, { bubbles: true });
  Object.defineProperty(event, 'pointerId', { value: pointerId });
  Object.defineProperty(event, 'isPrimary', { value: isPrimary });
  return event;
}

/** Tap a tool on the bar the way a child does. */
function pickTool(id) {
  document.querySelector(`.draw-bar [data-drawing-tool="${id}"]`).click();
}

let open = null;
afterEach(() => {
  if (open) open.stop();
  open = null;
});

describe('thinStroke', () => {
  it('keeps every other point and always the last one', () => {
    expect(thinStroke([0, 0, 1, 1, 2, 2, 3, 3, 4, 4])).toEqual([0, 0, 2, 2, 4, 4]);
    // An odd number of points keeps the last one even when it is a leftover.
    expect(thinStroke([0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5])).toEqual([0, 0, 2, 2, 4, 4, 5, 5]);
  });

  it('halves the points of a long stroke, in order', () => {
    const flat = [];
    for (let i = 0; i < 20; i += 1) flat.push(i, i * 2);
    const thin = thinStroke(flat);
    expect(thin).toHaveLength(22);
    expect(thin.slice(0, 2)).toEqual([0, 0]);
    expect(thin.slice(-2)).toEqual([19, 38]);
    for (let i = 2; i < thin.length; i += 2) {
      expect(thin[i]).toBeGreaterThan(thin[i - 2]);
    }
  });

  it('leaves a stroke too short to bother with alone', () => {
    expect(thinStroke([0, 0, 5, 5])).toEqual([0, 0, 5, 5]);
    expect(thinStroke([])).toEqual([]);
  });
});

describe('an interrupted finger stroke', () => {
  it('is thrown away when the browser cancels the pointer', () => {
    open = harness();
    const { canvas, calls, live } = open;
    canvas.handlers.get('mouse:down')(at(100, 100));
    canvas.handlers.get('mouse:move')(at(140, 130));
    expect(live.length).toBe(1); // the line so far is a preview, not a saved line
    cancelPointer(canvas);
    expect(live).toEqual([]); // the preview is gone
    expect(calls).toEqual([]); // no line saved, no Undo step
    // The finger coming back up must not save the stroke either.
    canvas.handlers.get('mouse:up')(at(150, 150));
    expect(calls).toEqual([]);
  });

  it('is thrown away when a second finger arrives for a pinch', () => {
    open = harness();
    const { canvas, calls, live } = open;
    canvas.handlers.get('mouse:down')(at(100, 100));
    canvas.handlers.get('mouse:move')(at(120, 120));
    secondFinger();
    expect(live).toEqual([]);
    expect(calls).toEqual([]);
    canvas.handlers.get('mouse:up')(at(130, 130));
    expect(calls).toEqual([]);
  });

  it('is thrown away while a shape is being dragged out', () => {
    open = harness();
    const { canvas, calls, live } = open;
    pickTool('rect');
    canvas.handlers.get('mouse:down')(at(100, 100));
    canvas.handlers.get('mouse:move')(at(180, 160));
    expect(live.length).toBe(1);
    cancelPointer(canvas);
    expect(live).toEqual([]);
    canvas.handlers.get('mouse:up')(at(180, 160));
    expect(calls).toEqual([]);
    pickTool('pencil');
  });

  it('does not start a stroke of its own when a second finger is down', () => {
    open = harness();
    const { canvas, calls } = open;
    // A phone's touchstart reaches Fabric as `mouse:down`, so two fingers send
    // two of them; the second one is the page being moved, not a stroke.
    window.dispatchEvent(pointerEvent('pointerdown', 1));
    canvas.handlers.get('mouse:down')(at(100, 100));
    window.dispatchEvent(pointerEvent('pointerdown', 2));
    canvas.handlers.get('mouse:down')(at(200, 200));
    canvas.handlers.get('mouse:move')(at(220, 220));
    canvas.handlers.get('mouse:up')(at(220, 220));
    expect(calls).toEqual([]);
    window.dispatchEvent(pointerEvent('pointerup', 1));
    window.dispatchEvent(pointerEvent('pointerup', 2));
  });

  it('is thrown away while a whole finger stroke is being drawn', () => {
    // Fabric is driven by TouchEvents on a phone, so a finger arrives with no
    // pointerType at all. It must still be a finger: a stroke saved in pieces
    // as it grows cannot be taken back by a cancel.
    open = harness();
    const { canvas, calls, live } = open;
    canvas.handlers.get('mouse:down')(atTouch(100, 100));
    for (let i = 1; i <= 2200; i += 1) canvas.handlers.get('mouse:move')(atTouch(100 + (i % 40) * 3, 100 + Math.floor(i / 40) * 3));
    expect(calls).toEqual([]); // nothing saved in pieces while the finger is down
    cancelPointer(canvas);
    expect(live).toEqual([]);
    expect(calls).toEqual([]); // no line, no Undo step
    // The finger coming back up must not save the stroke either.
    canvas.handlers.get('mouse:up')(atTouch(150, 150));
    expect(calls).toEqual([]);
  });

  it('saves one long finger stroke as one undo step', () => {
    open = harness();
    const { canvas, calls } = open;
    canvas.handlers.get('mouse:down')(atTouch(100, 100));
    for (let i = 1; i <= 2200; i += 1) canvas.handlers.get('mouse:move')(atTouch(100 + (i % 40) * 3, 100 + Math.floor(i / 40) * 3));
    canvas.handlers.get('mouse:up')(atTouch(100, 260));
    expect(calls).toHaveLength(1);
    expect(calls[0].label).toBe('add drawing');
  });

  it('forgets a pointer that never came back up', () => {
    open = harness();
    const { canvas, calls } = open;
    // A first finger whose up the phone never sent (the usual iOS loss).
    window.dispatchEvent(pointerEvent('pointerdown', 11, true));
    // The next stroke starts with a primary pointer, which is a fresh start.
    window.dispatchEvent(pointerEvent('pointerdown', 12, true));
    canvas.handlers.get('mouse:down')(at(100, 100));
    canvas.handlers.get('mouse:move')(at(140, 130));
    canvas.handlers.get('mouse:up')(at(140, 130));
    expect(calls).toHaveLength(1);
    window.dispatchEvent(pointerEvent('pointerup', 12, true));
  });

  it('forgets lost pointers when the page is put away or loses focus', () => {
    open = harness();
    const { canvas, calls } = open;
    window.dispatchEvent(pointerEvent('pointerdown', 21, true));
    window.dispatchEvent(pointerEvent('blur'));
    canvas.handlers.get('mouse:down')(at(100, 100));
    canvas.handlers.get('mouse:move')(at(150, 150));
    canvas.handlers.get('mouse:up')(at(150, 150));
    expect(calls).toHaveLength(1);

    window.dispatchEvent(pointerEvent('pointerdown', 22, true));
    document.dispatchEvent(new window.Event('visibilitychange'));
    canvas.handlers.get('mouse:down')(at(200, 200));
    canvas.handlers.get('mouse:move')(at(250, 250));
    canvas.handlers.get('mouse:up')(at(250, 250));
    expect(calls).toHaveLength(2);
    window.dispatchEvent(pointerEvent('pointerup', 22, true));
  });

  it('leaves the next stroke alone: one tap, one saved path', () => {
    open = harness();
    const { canvas, calls } = open;
    canvas.handlers.get('mouse:down')(at(100, 100));
    canvas.handlers.get('mouse:move')(at(160, 160));
    cancelPointer(canvas);
    canvas.handlers.get('mouse:down')(at(300, 300));
    canvas.handlers.get('mouse:move')(at(360, 340));
    canvas.handlers.get('mouse:up')(at(360, 340));
    expect(calls).toHaveLength(1);
  });
});

describe('the bar on a phone', () => {
  it('gives the colours line to the shapes while they are open', () => {
    open = harness();
    const bar = document.querySelector('.draw-bar');
    expect(bar.classList.contains('draw-shapes-open')).toBe(false);
    // src/ui/mobile-draw.css hides the colours with this class, so the bar
    // keeps two lines and nothing is half under its edge.
    document.querySelector('.draw-bar [aria-expanded]').click();
    expect(bar.classList.contains('draw-shapes-open')).toBe(true);
    // Picking any tool closes the shapes, so the colours come back.
    pickTool('pencil');
    expect(bar.classList.contains('draw-shapes-open')).toBe(false);
  });
});

describe('a whole finger stroke', () => {
  it('is saved once, as one undo step', () => {
    open = harness();
    const { canvas, calls } = open;
    canvas.handlers.get('mouse:down')(at(100, 100));
    for (let i = 1; i <= 20; i += 1) canvas.handlers.get('mouse:move')(at(100 + i * 5, 100 + i * 3));
    canvas.handlers.get('mouse:up')(at(200, 160));
    expect(calls).toHaveLength(1);
    expect(calls[0].label).toBe('add drawing');
  });

  it('stays one undo step however long it gets', () => {
    open = harness();
    const { canvas, calls } = open;
    canvas.handlers.get('mouse:down')(at(200, 200));
    // Far past the point where a mouse stroke is saved in pieces, twice over.
    for (let i = 1; i <= 4200; i += 1) {
      canvas.handlers.get('mouse:move')(at(200 + (i % 40) * 3, 200 + Math.floor(i / 40) * 3));
    }
    canvas.handlers.get('mouse:up')(at(200, 260));
    expect(calls).toHaveLength(1);
  });

  it('still saves a mouse stroke exactly as before', () => {
    open = harness();
    const { canvas, calls } = open;
    canvas.handlers.get('mouse:down')(at(100, 100, 'mouse'));
    canvas.handlers.get('mouse:move')(at(160, 150, 'mouse'));
    canvas.handlers.get('mouse:up')(at(160, 150, 'mouse'));
    expect(calls).toHaveLength(1);
    expect(calls[0].label).toBe('add drawing');
  });
});
