// @vitest-environment jsdom
/**
 * Big handles for a finger, small ones for a mouse (PR 27 review, group G, G8).
 *
 * A phone needs a 44 px target to hit a corner, but drawing the corner at
 * 44 px puts four huge blue dots on a small sticker and hides the artwork. So
 * on a touch screen the handle is drawn at 24 px and only its touch area is
 * 44 px (Fabric's touchCornerSize). The laptop keeps its own sizes exactly.
 *
 * page.js decides this once, when it is loaded, so the touch answer has to be
 * in place before the module is imported.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';

async function defaultsFor(touch) {
  vi.resetModules();
  vi.stubGlobal('matchMedia', () => ({ matches: touch }));
  const fabric = await import('fabric');
  await import('../src/canvas/page.js');
  return fabric.InteractiveFabricObject.ownDefaults;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('corner handles', () => {
  it('draws 24 px handles on a touch screen, with a 44 px touch area', async () => {
    const defaults = await defaultsFor(true);
    expect(defaults.cornerSize).toBe(24);
    expect(defaults.touchCornerSize).toBe(44);
  });

  it('keeps the laptop handles exactly as they were', async () => {
    const defaults = await defaultsFor(false);
    expect(defaults.cornerSize).toBe(22);
    expect(defaults.touchCornerSize).toBe(34);
  });
});
