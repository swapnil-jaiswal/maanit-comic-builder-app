// @vitest-environment jsdom
/**
 * The sticker renderer's turn (format 6, finding 3).
 *
 * The art is turned INSIDE the sticker's own w x h box: it is scaled about the
 * middle of the box and leans by a small skew when only one of the two turns is
 * set. The box does not move, so selection, snapping, panel order, thumbnails,
 * the flipbook and every export keep the same rectangle.
 *
 * The packs are stood in for (one small SVG, no fetch) and Fabric's SVG parse
 * gives one plain part, so the numbers checked here are the app's own.
 */
import { describe, expect, it, vi } from 'vitest';

vi.mock('../../src/assets/packs.js', () => ({
  svgText: async () => '<svg viewBox="0 0 100 100"></svg>',
  recolour: (svg) => svg,
  loadPack: async () => ({ items: [] }),
  findItem: async () => ({ item: { file: 'star.svg' }, pack: {} }),
}));

const { renderers } = await import('../../src/core/renderers.js');
await import('../../src/packages/characters/index.js');
const { stickerTurn, turnStickerPart } = await import('../../src/packages/characters/index.js');
const { createObject } = await import('../../src/format/comic.js');

/** A part as Fabric hands one back: values set by fitInBox, changed by set(). */
function part() {
  return {
    left: 0,
    top: 0,
    width: 100,
    height: 100,
    scaleX: 1,
    scaleY: 1,
    set(props) { Object.assign(this, props); return this; },
    setCoords() { this.coordsSet = (this.coordsSet || 0) + 1; },
  };
}

/** A Fabric stand-in for the SVG parse, and a fixedGroup like the app's own. */
function fakeFabric() {
  return {
    loadSVGFromString: async () => ({
      objects: [part()],
      options: { viewBoxWidth: 100, viewBoxHeight: 100, width: 100, height: 100 },
    }),
    util: { groupSVGElements: (parts) => parts[0] },
  };
}

/** The group a sticker's renderer makes for one object. */
async function groupFor(props = {}) {
  const sticker = createObject('sticker', { assetRef: 'blocky-basic/star', w: 200, h: 200, ...props });
  const made = [];
  const ctx = {
    fabric: fakeFabric(),
    comic: { characters: [] },
    fixedGroup: (children, w, h, options = {}) => {
      const group = { children, width: w, height: h, options };
      made.push(group);
      return group;
    },
  };
  const group = await renderers.get('sticker').create(sticker, ctx);
  return { group, sticker, art: group.children[0] };
}

const cos = (degrees) => Math.cos((degrees * Math.PI) / 180);
const sin = (degrees) => Math.sin((degrees * Math.PI) / 180);

describe('stickerTurn', () => {
  it('is flat when neither turn is set', () => {
    expect(stickerTurn({})).toEqual({ turnY: 0, tipX: 0, scaleX: 1, scaleY: 1, skewX: 0 });
  });

  it('foreshortens each side by its own turn', () => {
    const turn = stickerTurn({ turnY: 60, tipX: 0 });
    expect(turn.scaleX).toBeCloseTo(cos(60), 6);
    expect(turn.scaleY).toBe(1);
    const tip = stickerTurn({ turnY: 0, tipX: 45 });
    expect(tip.scaleX).toBe(1);
    expect(tip.scaleY).toBeCloseTo(cos(45), 6);
  });

  it('leans the art only while one of the two turns is set', () => {
    expect(stickerTurn({ turnY: 60 }).skewX).toBeCloseTo(10 * sin(60), 6);
    expect(stickerTurn({ tipX: 60 }).skewX).toBeCloseTo(-10 * sin(60), 6);
    // Two turns already read as 3D: no extra lean.
    expect(stickerTurn({ turnY: 45, tipX: 30 }).skewX).toBe(0);
  });

  it('never folds a sticker past the format limits', () => {
    expect(stickerTurn({ turnY: 200 }).scaleX).toBeCloseTo(cos(60), 6);
    expect(stickerTurn({ tipX: -200 }).scaleY).toBeCloseTo(cos(60), 6);
  });
});

describe('the sticker renderer', () => {
  it('leaves a flat sticker exactly as it was, box and art', async () => {
    const { group, art } = await groupFor();
    expect([group.width, group.height]).toEqual([200, 200]);
    expect(art.scaleX).toBe(2); // the art fills the 200 x 200 box: untouched
    expect(art.scaleY).toBe(2);
    expect(art.originX).toBeUndefined();
    expect(art.skewX).toBeUndefined();
  });

  it('turns the art about the middle of the box and leaves the box alone', async () => {
    const { group, art } = await groupFor({ turnY: 60 });
    // The outer box is the sticker's own w x h, whatever the turn.
    expect([group.width, group.height]).toEqual([200, 200]);
    expect(art.originX).toBe('center');
    expect(art.originY).toBe('center');
    expect([art.left, art.top]).toEqual([100, 100]);
    expect(art.scaleX).toBeCloseTo(2 * cos(60), 6);
    expect(art.scaleY).toBe(2);
    expect(art.skewX).toBeCloseTo(10 * sin(60), 6);
  });

  it('tips the art without moving the box', async () => {
    const { group, art } = await groupFor({ tipX: 30 });
    expect([group.width, group.height]).toEqual([200, 200]);
    expect([art.left, art.top]).toEqual([100, 100]);
    expect(art.scaleX).toBe(2);
    expect(art.scaleY).toBeCloseTo(2 * cos(30), 6);
    expect(art.skewX).toBeCloseTo(-10 * sin(30), 6);
  });

  it('adds no lean once both turns are set', async () => {
    const { art } = await groupFor({ turnY: 30, tipX: 30 });
    expect(art.skewX).toBe(0);
  });

  it('keeps a non-square box the same size', async () => {
    const { group, art } = await groupFor({ w: 220, h: 320, turnY: 45 });
    expect([group.width, group.height]).toEqual([220, 320]);
    expect([art.left, art.top]).toEqual([110, 160]);
  });

  it('turns the art a hand-made file asks for, inside the format limits', async () => {
    const { art } = await groupFor({ turnY: 900 });
    expect(art.scaleX).toBeCloseTo(2 * cos(60), 6);
  });

  it('is applied by turnStickerPart alone, so the renderer cannot forget it', () => {
    const art = part();
    art.scaleX = 2;
    art.scaleY = 2;
    expect(turnStickerPart(art, { turnY: 0 })).toBe(art);
    expect(art.originX).toBeUndefined();
    turnStickerPart(art, { turnY: 15, w: 200, h: 200 });
    expect(art.originX).toBe('center');
    expect(art.left).toBe(100);
  });
});
