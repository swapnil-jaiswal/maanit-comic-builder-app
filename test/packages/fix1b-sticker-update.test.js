// @vitest-environment jsdom
/**
 * A press of Turn or Tip does not draw the sticker again (fix1b, finding 5).
 *
 * Every Turn press used to rebuild the whole group, and for a picture sticker
 * that meant reading its bytes out of IndexedDB and decoding them again — for
 * art that had not changed at all. The renderer now has an `update()` path: a
 * change of `turnY`/`tipX` alone turns the art it already holds, and anything
 * else (new art, a new colour, a new box) still asks the core to rebuild.
 *
 * The picture loader is stood in for and counted: it is the only way a picture
 * sticker reaches the store, so a count of one for two presses is the finding.
 */
import { describe, expect, it, vi } from 'vitest';

const loads = vi.hoisted(() => ({ count: 0 }));

vi.mock('../../src/packages/images/index.js', () => ({
  loadPicture: async () => {
    loads.count += 1;
    return { naturalWidth: 100, naturalHeight: 100 };
  },
}));

vi.mock('../../src/assets/packs.js', () => ({
  svgText: async () => '<svg viewBox="0 0 100 100"></svg>',
  recolour: (svg) => svg,
  loadPack: async () => ({ items: [] }),
  findItem: async () => ({ item: { file: 'star.svg' }, pack: {} }),
}));

const { renderers } = await import('../../src/core/renderers.js');
await import('../../src/packages/characters/index.js');
const { createObject } = await import('../../src/format/comic.js');

const HASH = 'c'.repeat(64);

/** Enough of Fabric for the picture path, and a fixedGroup like the app's. */
function context() {
  class FabricImage {
    constructor(element, options = {}) {
      Object.assign(this, options);
      this.element = element;
      this.set = (props) => { Object.assign(this, props); return this; };
      this.setCoords = () => {};
    }
  }
  return {
    fabric: { FabricImage },
    comic: { characters: [] },
    assets: { get: () => { throw new Error('the store must not be read for a turn'); } },
    fixedGroup: (children, w, h, options = {}) => ({
      children,
      width: w,
      height: h,
      options,
      getObjects: () => children,
    }),
  };
}

/** A picture sticker as the app makes one. */
function pictureSticker(props = {}) {
  return createObject('sticker', { assetHash: HASH, w: 200, h: 200, ...props });
}

describe('the sticker renderer\'s update path', () => {
  it('keeps the group and the art, and turns the art it holds', async () => {
    loads.count = 0;
    const ctx = context();
    const renderer = renderers.get('sticker');
    const sticker = pictureSticker();
    const view = await renderer.create(sticker, ctx);
    expect(loads.count).toBe(1);
    const part = view.getObjects()[0];
    expect(part.scaleX).toBe(2); // the 100 x 100 picture fills the 200 box, flat

    // A press of ➡️: only turnY changed.
    const turned = { ...sticker, turnY: 15 };
    expect(renderer.update(view, turned, ctx)).toBeUndefined();
    expect(loads.count).toBe(1); // nothing read again, nothing decoded again
    expect(part.scaleX).toBeCloseTo(2 * Math.cos((15 * Math.PI) / 180), 6);
    expect(view.dirty).toBe(true); // the group's own drawing is made again

    // A second press works one step further from the flat art, not twice over.
    const further = { ...sticker, turnY: 30 };
    expect(renderer.update(view, further, ctx)).toBeUndefined();
    expect(loads.count).toBe(1);
    expect(part.scaleX).toBeCloseTo(2 * Math.cos((30 * Math.PI) / 180), 6);
  });

  it('puts the art back flat when the turn is taken off', async () => {
    loads.count = 0;
    const ctx = context();
    const renderer = renderers.get('sticker');
    const sticker = pictureSticker();
    const view = await renderer.create({ ...sticker, turnY: 45 }, ctx);
    const part = view.getObjects()[0];
    renderer.update(view, sticker, ctx);
    expect(loads.count).toBe(1);
    expect(part.scaleX).toBe(2); // the art as it was made
    expect(part.skewX).toBe(0);
    expect(part.originX).toBe('left');
  });

  it('hands a new picture, colour or box back to the core to rebuild', async () => {
    const ctx = context();
    const renderer = renderers.get('sticker');
    const sticker = pictureSticker();
    const view = await renderer.create(sticker, ctx);
    expect(renderer.update(view, pictureSticker({ assetHash: 'd'.repeat(64) }), ctx)).toBe('rebuild');
    expect(renderer.update(view, pictureSticker({ w: 260 }), ctx)).toBe('rebuild');
    expect(renderer.update(view, pictureSticker({ assetRef: 'blocky-basic/star', assetHash: undefined }), ctx)).toBe('rebuild');
  });
});
