// @vitest-environment jsdom
/**
 * R4: Try it must be drawn where the page is drawn.
 *
 * Sol's blocker: the preview was sized and placed from the whole stage, so on a
 * 1280x720 laptop it drew a 1112-wide page over a 371-wide canvas — the page
 * jumped, grew, and was clipped by the overlay. The stage is not the page; the
 * displayed Fabric canvas is. These tests fail before the fix (the overlay then
 * takes the stage's box and scale) and pass after it.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({ calls: [], finish: null }));

vi.mock('../src/packages/export/motion/layer.js', () => ({
  pageHasMotion: () => true,
  mountMotion: (opts) => {
    state.calls.push(opts);
    let resolve = () => {};
    const finished = new Promise((r) => { resolve = r; });
    state.finish = resolve;
    const layer = {
      finished,
      destroyed: false,
      destroy() { layer.destroyed = true; },
    };
    return Promise.resolve(layer);
  },
}));

vi.mock('../src/canvas/view.js', () => ({
  renderPageImage: async () => 'data:image/jpeg;base64,',
}));

const { tryIt, pageBoxOnScreen } = await import('../src/packages/objects/moveBar.js');

const PAGE = { width: 620, height: 878 };

/** A rect object, the shape getBoundingClientRect returns. */
const rect = (left, top, width, height) => ({
  left, top, width, height, right: left + width, bottom: top + height, x: left, y: top,
});

/** A stage like the app's: a big grey area with the page canvas inside it. */
function fakeStage({ stageRect, canvasRect, withView = false }) {
  document.body.textContent = '';
  const stage = document.createElement('div');
  stage.id = 'stage';
  const canvas = document.createElement('canvas');
  canvas.className = 'upper-canvas';
  canvas.getBoundingClientRect = () => canvasRect;
  stage.append(canvas);
  stage.getBoundingClientRect = () => stageRect;
  document.body.append(stage);
  const editor = {
    comic: { page: { ...PAGE }, pages: [] },
    currentPage: { id: 'p1', objects: [{ id: 'a', type: 'character', move: 'bob' }] },
  };
  if (withView) {
    editor.view = { canvas: { upperCanvasEl: canvas } };
    // The stage lookup must not be needed when the view knows its canvas.
    canvas.className = '';
    stage.querySelector = () => null;
  }
  return { stage, canvas, editor };
}

/** Let tryIt reach mountMotion, then hand back the box it drew. */
async function placed(editor, stage) {
  state.calls.length = 0;
  state.finish = null;
  let done = false;
  const run = tryIt(editor, stage).then(() => { done = true; });
  for (let i = 0; i < 50 && state.calls.length === 0; i += 1) await Promise.resolve();
  const overlay = document.body.lastElementChild;
  const frame = overlay && overlay.firstElementChild;
  return {
    overlay, frame, done: () => done, run,
    async finish() {
      if (state.finish) state.finish();
      await run;
    },
  };
}

afterEach(() => {
  document.body.textContent = '';
  state.calls.length = 0;
  state.finish = null;
});

describe('pageBoxOnScreen', () => {
  it('is the displayed canvas box, not the stage box (1280x720)', () => {
    // Sol's measured 1280x720 geometry.
    const { stage, editor } = fakeStage({
      stageRect: rect(168, 120, 1112, 549.22),
      canvasRect: rect(538.5, 132, 371, 525),
    });
    const box = pageBoxOnScreen(editor, stage);
    expect(box).toEqual({ left: 538.5, top: 132, width: 371, height: 525, scale: 371 / 620 });
  });

  it('reads the view canvas first (1366x768)', () => {
    const { stage, editor } = fakeStage({
      stageRect: rect(168, 120, 1198, 581),
      canvasRect: rect(577.25, 132, 390, 552),
      withView: true,
    });
    expect(pageBoxOnScreen(editor, stage)).toEqual({
      left: 577.25, top: 132, width: 390, height: 552, scale: 390 / 620,
    });
  });

  it('falls back to the stage when the canvas has no box yet', () => {
    const { stage, editor } = fakeStage({
      stageRect: rect(168, 120, 1112, 549.22),
      canvasRect: rect(0, 0, 0, 0),
    });
    expect(pageBoxOnScreen(editor, stage)).toEqual({
      left: 168, top: 120, width: 1112, height: 549.22, scale: 1112 / 620,
    });
  });
});

describe('Try it', () => {
  it('covers the page, at the page scale, on a 1280x720 laptop', async () => {
    const { stage, editor } = fakeStage({
      stageRect: rect(168, 120, 1112, 549.22),
      canvasRect: rect(538.5, 132, 371, 525),
    });
    const at = await placed(editor, stage);
    expect(at.overlay.style.left).toBe('538.5px');
    expect(at.overlay.style.top).toBe('132px');
    expect(at.overlay.style.width).toBe('371px');
    expect(at.overlay.style.height).toBe('525px');
    // The page is drawn at the editor's own scale, so nothing jumps or grows.
    expect(at.frame.style.left).toBe('0px');
    expect(at.frame.style.top).toBe('0px');
    expect(state.calls[0].host).toBe(at.frame);
    expect(state.calls[0].scale).toBeCloseTo(371 / 620, 10);
    await at.finish();
    expect(at.overlay.isConnected).toBe(false);
    expect(document.getElementById('stage')).not.toBeNull();
  });

  it('covers the page on a 1366x768 laptop', async () => {
    const { stage, editor } = fakeStage({
      stageRect: rect(168, 120, 1198, 581),
      canvasRect: rect(577.25, 132, 390, 552),
      withView: true,
    });
    const at = await placed(editor, stage);
    expect(at.overlay.style.left).toBe('577.25px');
    expect(at.overlay.style.width).toBe('390px');
    expect(state.calls[0].scale).toBeCloseTo(390 / 620, 10);
    await at.finish();
  });

  it('is clipped to the stage when the page is zoomed past it', async () => {
    // Zoomed 2x: the page canvas is wider and taller than the stage and scrolls
    // inside it, so the preview is cut to the stage and the page slid back.
    const { stage, editor } = fakeStage({
      stageRect: rect(168, 120, 1198, 581),
      canvasRect: rect(100, 40, 1240, 1756),
      withView: true,
    });
    const at = await placed(editor, stage);
    expect(at.overlay.style.left).toBe('168px');
    expect(at.overlay.style.top).toBe('120px');
    expect(at.overlay.style.width).toBe('1172px');
    expect(at.overlay.style.height).toBe('581px');
    expect(at.frame.style.left).toBe('-68px');
    expect(at.frame.style.top).toBe('-80px');
    expect(at.frame.style.width).toBe('1240px');
    await at.finish();
  });

  it('does nothing when no part of the page is on screen', async () => {
    const { stage, editor } = fakeStage({
      stageRect: rect(168, 120, 1198, 581),
      // Scrolled far above the stage.
      canvasRect: rect(577, -900, 390, 552),
      withView: true,
    });
    await expect(tryIt(editor, stage)).resolves.toBeUndefined();
    expect(document.body.querySelectorAll('div').length).toBe(1); // the stage only
    expect(state.calls.length).toBe(0);
  });
});
