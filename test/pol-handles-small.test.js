// @vitest-environment jsdom
/**
 * Handles stand off a small object on a phone (decision.md 1, piece "handles").
 *
 * Four 24 px blue dots on the corners of a small sticker cover it, which is
 * what the phone screenshot of a block sticker showed. On a touch screen a
 * small object (under three 44 px fingertips across) now has its handles
 * pushed clear of its box — 12 px of handle plus a 4 px gap — so the artwork
 * stays visible, while a big object keeps the 6 px it always had. The mouse
 * laptop keeps 6 px whatever the size, so laptop-same.spec.js stays identical.
 *
 * page.js decides the touch answer once, when it is loaded, so the touch case
 * has to be in place before the module is imported (canvas-corners.test.js
 * does the same).
 */
import { describe, it, expect, vi, afterEach } from 'vitest';

/** Load page.js for a touch screen or for a mouse. */
async function pageFor(touch) {
  vi.resetModules();
  vi.stubGlobal('matchMedia', () => ({ matches: touch }));
  await import('fabric');
  return import('../src/canvas/page.js');
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('handle padding', () => {
  it('moves a small object\'s handles outside its box on a touch screen', async () => {
    const page = await pageFor(true);
    // A 40 px sticker at 2x zoom: 80 px, well under three fingertips (132 px).
    expect(page.handlePadding(80, 80, true)).toBe(page.HANDLE.corner / 2 + page.HANDLE_GAP);
    expect(page.handlePadding(80, 80, true)).toBe(16);
    // One side small is enough: a long thin bubble's dots still cover it.
    expect(page.handlePadding(300, 60, true)).toBe(16);
  });

  it('leaves a big object\'s handles where they were', async () => {
    const page = await pageFor(true);
    // Wider and taller than 132 px on both sides at the 3-fingertips line.
    expect(page.handlePadding(400, 400, true)).toBe(page.PADDING);
    expect(page.handlePadding(page.SMALL_ON_SCREEN, page.SMALL_ON_SCREEN, true)).toBe(page.PADDING);
    expect(page.handlePadding(page.SMALL_ON_SCREEN - 1, 400, true)).toBe(16);
  });

  it('keeps the mouse laptop at 6 px, small object or big', async () => {
    const page = await pageFor(false);
    expect(page.handlePadding(20, 20, false)).toBe(6);
    expect(page.handlePadding(2000, 2000, false)).toBe(6);
    // The rule defaults to this device, which is a mouse here.
    expect(page.handlePadding(20, 20)).toBe(6);
  });
});

describe('the object page.js builds', () => {
  /** A renderer that draws a plain rectangle, so no canvas is needed. */
  async function registerBox() {
    const { renderers } = await import('../src/core/renderers.js');
    const fabric = await import('fabric');
    renderers.register({
      type: 'sticker',
      create: (object) => new fabric.Rect({ width: object.w, height: object.h }),
    });
  }

  it('measures itself on screen and pads its handles on touch', async () => {
    const page = await pageFor(true);
    await registerBox();
    const small = await page.buildObject({ id: 'a', type: 'sticker', x: 0, y: 0, w: 40, h: 40, rotation: 0 }, {});
    small.canvas = /** @type {any} */ ({ getZoom: () => 2 });
    expect(page.screenSize(small)).toEqual({ width: 80, height: 80 });
    expect(small.padding).toBe(16);

    const big = await page.buildObject({ id: 'b', type: 'sticker', x: 0, y: 0, w: 200, h: 200, rotation: 0 }, {});
    big.canvas = /** @type {any} */ ({ getZoom: () => 2 });
    expect(big.padding).toBe(6);
  });

  it('keeps the plain 6 px on a mouse', async () => {
    const page = await pageFor(false);
    await registerBox();
    const small = await page.buildObject({ id: 'a', type: 'sticker', x: 0, y: 0, w: 40, h: 40, rotation: 0 }, {});
    small.canvas = /** @type {any} */ ({ getZoom: () => 2 });
    expect(small.padding).toBe(6);
  });
});
