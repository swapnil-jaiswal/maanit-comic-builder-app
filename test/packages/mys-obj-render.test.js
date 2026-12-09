// @vitest-environment jsdom
/**
 * The sticker renderer draws the child's own picture (format v6).
 *
 * A picture sticker is drawn inside the SAME inner part that applies turnY and
 * tipX, so Turn/Tip and the mirrors work exactly as they do for a pack sticker,
 * and `tint` is ignored: recolouring is pack art only.
 *
 * The packs and the picture store are stood in for, so the numbers checked here
 * are the app's own.
 */
import { describe, expect, it, vi } from 'vitest';

vi.mock('../../src/assets/packs.js', () => ({
  svgText: async () => '<svg viewBox="0 0 100 100"></svg>',
  recolour: (svg) => svg,
  loadPack: async () => ({ items: [] }),
  findItem: async () => ({ item: { file: 'star.svg' }, pack: {} }),
}));

/** The picture the store hands back, 400 x 400 pixels of it. */
const PIXELS = { naturalWidth: 400, naturalHeight: 400 };
vi.mock('../../src/packages/images/index.js', () => ({
  loadPicture: async (assets, hash) => (hash === 'missing' ? null : { ...PIXELS, hash }),
}));

const { renderers } = await import('../../src/core/renderers.js');
await import('../../src/packages/characters/index.js');
const { createObject } = await import('../../src/format/comic.js');

/** A part as Fabric hands one back: values set by fit, changed by set(). */
function part(props = {}) {
  return {
    left: 0,
    top: 0,
    width: 100,
    height: 100,
    scaleX: 1,
    scaleY: 1,
    ...props,
    set(values) { Object.assign(this, values); return this; },
    setCoords() { this.coordsSet = (this.coordsSet || 0) + 1; },
  };
}

/** A Fabric stand-in, with the parts the sticker renderer sees. */
function fakeFabric() {
  return {
    FabricImage: class {
      constructor(element, options = {}) {
        Object.assign(this, options);
        this.element = element;
      }
      set(values) { Object.assign(this, values); return this; }
    },
    loadSVGFromString: async () => ({
      objects: [part()],
      options: { viewBoxWidth: 100, viewBoxHeight: 100, width: 100, height: 100 },
    }),
    util: { groupSVGElements: (parts) => parts[0] },
  };
}

/** The group a sticker's renderer makes for one object. */
async function groupFor(comicProps = {}, objectProps = {}) {
  const sticker = createObject('sticker', { w: 200, h: 200, ...comicProps, ...objectProps });
  const made = [];
  const ctx = {
    fabric: fakeFabric(),
    comic: { characters: [] },
    assets: {},
    fixedGroup: (children, w, h, options = {}) => {
      const group = { children, width: w, height: h, options };
      made.push(group);
      return group;
    },
  };
  const group = await renderers.get('sticker').create(sticker, ctx);
  return { group, sticker, art: group.children[0] };
}

const HASH = 'a'.repeat(64);
const cos = (degrees) => Math.cos((degrees * Math.PI) / 180);

describe('a sticker that holds a picture', () => {
  it('draws the picture, fitted to the sticker box', async () => {
    const { art } = await groupFor({ assetHash: HASH });
    expect(art.element.hash).toBe(HASH);
    expect(art.scaleX).toBe(0.5); // 400 px into a 200-unit box
    expect(art.scaleY).toBe(0.5);
    expect(art.left).toBe(0);
  });

  it('ignores a colour: a picture is never recoloured', async () => {
    const packs = await import('../../src/assets/packs.js');
    const recolourSpy = vi.spyOn(packs, 'recolour');
    const { art } = await groupFor({ assetHash: HASH, tint: '#e53935' });
    expect(recolourSpy).not.toHaveBeenCalled();
    expect(art.element.hash).toBe(HASH);
  });

  it('turns inside the same box, exactly as a pack sticker does', async () => {
    const flat = await groupFor({ assetHash: HASH });
    const turned = await groupFor({ assetHash: HASH, turnY: 60 });
    // The box does not move: selection, snapping, thumbnails and exports keep it.
    expect([turned.group.width, turned.group.height]).toEqual([200, 200]);
    expect([turned.art.left, turned.art.top]).toEqual([100, 100]);
    expect(turned.art.originX).toBe('center');
    expect(turned.art.scaleX).toBeCloseTo(flat.art.scaleX * cos(60), 6);
    expect(turned.art.scaleY).toBe(flat.art.scaleY);
  });

  it('tips the picture the other way, and mirrors are left to Fabric', async () => {
    const { art, group } = await groupFor({ assetHash: HASH, tipX: 30, flipX: true });
    expect(art.scaleY).toBeCloseTo(0.5 * cos(30), 6);
    expect(art.scaleX).toBe(0.5);
    expect(group.width).toBe(200);
  });

  it('draws nothing when the picture cannot be read, rather than a pack sticker', async () => {
    const { group } = await groupFor({ assetHash: 'missing' });
    expect(group.children).toEqual([]);
  });
});
