// @vitest-environment jsdom
/**
 * R1: a turn pressed on a figure that is already drawn must land where the
 * same turn lands when the figure is drawn with it.
 *
 * Fabric's fixed group centres its children on the box, so a part's own
 * left/top is the box coordinate minus half the box (the real thing was
 * checked in a browser against fabric 7: a 326x978 block-world figure's parts
 * come out shifted by exactly (-163, -489)). Writing box coordinates into that
 * plane threw the figure 163 across and 489 down, and pressing Flat again put
 * it back in the wrong place. The stub group below reproduces that shift.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { renderers } from '../src/core/renderers.js';
import { createObject } from '../src/format/comic.js';
import { BLOCKWORLD_PACK, blankBlockworld } from '../src/packages/characters/blockworld.js';
import { turnCharacterPart } from '../src/packages/characters/turn.js';
// Registering the renderers is the side effect these tests need.
import '../src/packages/characters/index.js';

const W = 326;
const H = 978;
const ch = (p = {}) => ({ type: 'character', characterId: 'c', w: W, h: H, flipX: false, flipY: false, ...p });

const PACK_JSON = readFileSync(`public/packs/${BLOCKWORLD_PACK}/pack.json`, 'utf8');
/** A tiny filled SVG: enough for sanitizeSvg and the empty-layer check. */
const PART_SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 300 900">'
  + '<rect x="0" y="0" width="10" height="10" fill="#2a2430"/></svg>';

/** Serve the real pack index and a stand-in for every part file. */
function stubPacks() {
  vi.stubGlobal('fetch', vi.fn(async (url) => {
    const href = String(url);
    if (href.endsWith(`/${BLOCKWORLD_PACK}/pack.json`)) {
      return { ok: true, json: async () => JSON.parse(PACK_JSON), text: async () => PACK_JSON };
    }
    return { ok: true, text: async () => PART_SVG };
  }));
}

/** A stand-in for the Fabric classes a renderer builds. */
function makeFabric() {
  class Shape {
    constructor(props = {}) {
      Object.assign(this, props);
    }

    set(props) {
      Object.assign(this, props);
      return this;
    }

    clone() {
      // Fabric's clone is a copy. Sharing one object between two figures would
      // make a press on one turn the other.
      return new Shape({ ...this });
    }
  }
  return {
    Rect: Shape,
    Group: Shape,
    Textbox: Shape,
    FabricImage: Shape,
    loadSVGFromString: async () => ({
      objects: [new Shape({ left: 0, top: 0, width: 300, height: 900 })],
      options: { viewBoxWidth: 300, viewBoxHeight: 900 },
    }),
    util: { groupSVGElements: () => new Shape({ left: 0, top: 0, width: 300, height: 900 }) },
  };
}

/**
 * A fixed group as Fabric 7 makes one: every child is moved into the group's
 * centred plane, so its own left/top is a box coordinate minus half the box.
 */
function makeGroup(children, w, h) {
  const group = { children, w, h };
  for (const child of children) {
    child.set({ left: child.left - w / 2, top: child.top - h / 2 });
  }
  return group;
}

/** A group that does not move its children: art that fills its box exactly. */
const stillGroup = (children, w, h) => ({ children, w, h });

/** A ctx like src/canvas/page.js renderContext(), with Fabric stubbed out. */
function makeCtx(comic, group = makeGroup) {
  return {
    fabric: makeFabric(),
    assets: null,
    comic,
    fontFamily: (ref) => ref,
    packUrl: (ref) => `/${ref}/`,
    fixedGroup: group,
    replaceGroupParts: () => {},
  };
}

/** Where a layer's own numbers put it in the box: the part's value plus the plane. */
const boxed = (part, plane) => ({
  left: Number(part.left) + plane.x,
  top: Number(part.top) + plane.y,
  right: Number(part.left) + plane.x + Number(part.width) * Number(part.scaleX),
  bottom: Number(part.top) + plane.y + Number(part.height) * Number(part.scaleY),
});

const near = (a, b, message) => {
  expect(Number(a.toFixed(4)), message).toBeCloseTo(Number(b.toFixed(4)), 3);
};

afterEach(() => {
  vi.unstubAllGlobals();
});

async function figure(turn = {}, group = makeGroup) {
  stubPacks();
  const character = blankBlockworld('char_bw');
  const ctx = makeCtx({ characters: [character] }, group);
  const renderer = renderers.get('character');
  const flat = createObject('character', { characterId: character.id, w: W, h: H });
  return { renderer, ctx, flat, view: await renderer.create({ ...flat, ...turn }, ctx) };
}

describe('a press of Turn on a figure that is already drawn', () => {
  it('records the plane the group put its layers in', async () => {
    const { view } = await figure();
    // Half the box: the shift a fixed group's centring leaves behind.
    expect(view.characterPlane).toEqual({ x: W / 2, y: H / 2 });
  });

  it('lands every layer where a figure drawn with that turn puts it', async () => {
    const { renderer, ctx, flat, view } = await figure();
    const plane = view.characterPlane;
    // The same figure, drawn with the turn already on, is the yardstick.
    const drawnTurn = await figure({ turnY: 15 });
    const drawnTip = await figure({ tipX: 30 });

    const wantTurn = drawnTurn.view.characterParts.map((p) => boxed(p, drawnTurn.view.characterPlane));
    const wantTip = drawnTip.view.characterParts.map((p) => boxed(p, drawnTip.view.characterPlane));

    expect(renderer.update(view, { ...flat, turnY: 15 }, ctx)).toBe(undefined);
    view.characterParts.forEach((part, i) => {
      const got = boxed(part, plane);
      near(got.left, wantTurn[i].left, `turn: layer ${i} left`);
      near(got.top, wantTurn[i].top, `turn: layer ${i} top`);
      near(got.right, wantTurn[i].right, `turn: layer ${i} right`);
      near(got.bottom, wantTurn[i].bottom, `turn: layer ${i} bottom`);
    });

    expect(renderer.update(view, { ...flat, tipX: 30 }, ctx)).toBe(undefined);
    view.characterParts.forEach((part, i) => {
      const got = boxed(part, plane);
      near(got.left, wantTip[i].left, `tip: layer ${i} left`);
      near(got.top, wantTip[i].top, `tip: layer ${i} top`);
      near(got.right, wantTip[i].right, `tip: layer ${i} right`);
      near(got.bottom, wantTip[i].bottom, `tip: layer ${i} bottom`);
    });
  });

  it('puts every layer back exactly when the figure is flattened again', async () => {
    const { renderer, ctx, flat, view } = await figure();
    const plane = view.characterPlane;
    const born = view.characterParts.map((p) => ({ left: p.left, top: p.top, scaleX: p.scaleX, scaleY: p.scaleY }));

    renderer.update(view, { ...flat, tipX: 30 }, ctx);
    renderer.update(view, { ...flat, turnY: 15 }, ctx);
    renderer.update(view, flat, ctx);

    view.characterParts.forEach((part, i) => {
      near(part.left, born[i].left, `layer ${i} left after Flat`);
      near(part.top, born[i].top, `layer ${i} top after Flat`);
      near(part.scaleX, born[i].scaleX, `layer ${i} scaleX after Flat`);
      near(part.scaleY, born[i].scaleY, `layer ${i} scaleY after Flat`);
      // And it is a box coordinate only through the plane: the art has not
      // been written in the box's own plane.
      near(boxed(part, plane).top, Number(born[i].top) + plane.y, `layer ${i} ground line`);
    });
  });

  it('keeps the feet on the ground line through a tip and back', async () => {
    const { renderer, ctx, flat, view } = await figure();
    const plane = view.characterPlane;
    const feet = () => Math.max(...view.characterParts.map((p) => boxed(p, plane).bottom));
    const bornFeet = feet();
    // A figure drawn with the tip on is again the yardstick: the same feet.
    const drawnTip = await figure({ tipX: 30 });
    const wantFeet = Math.max(...drawnTip.view.characterParts
      .map((p) => boxed(p, drawnTip.view.characterPlane).bottom));

    renderer.update(view, { ...flat, tipX: 30 }, ctx);
    near(feet(), wantFeet, 'tipped feet where a drawn tip puts them');
    renderer.update(view, flat, ctx);
    near(feet(), bornFeet, 'flat again, feet back on the ground line');
  });
});

describe('art that fills its box exactly', () => {
  it('records a zero plane and turns as it always did', async () => {
    // A picture's art is (0, 0)-(w, h), so the group has nothing to centre and
    // the layers keep box coordinates: a press must write them unchanged.
    const { renderer, ctx, flat, view } = await figure({}, stillGroup);
    expect(view.characterPlane).toEqual({ x: 0, y: 0 });
    const born = view.characterParts.map((p) => ({ left: p.left, top: p.top }));

    renderer.update(view, { ...flat, tipX: 30 }, ctx);
    view.characterParts.forEach((part, i) => {
      // The same figure drawn with the tip on: same numbers, no plane added.
      expect(part.left).toBeCloseTo(born[i].left, 6);
      expect(part.top).toBeCloseTo(H + (born[i].top - H) * Math.cos(Math.PI / 6), 6);
    });

    renderer.update(view, flat, ctx);
    view.characterParts.forEach((part, i) => {
      expect(part.left).toBeCloseTo(born[i].left, 6);
      expect(part.top).toBeCloseTo(born[i].top, 6);
    });
  });
});

/** A layer as the drawing leaves it: origin at its own top-left. */
const layer = (left, top, base) => ({
  scaleX: 1, scaleY: 1, skewX: 0, left, top, width: 100, height: 200, characterBase: base,
  set(o) { Object.assign(this, o); return this; }, setCoords() {},
});

describe('turnCharacterPart and the plane', () => {
  const flat = ch({ w: 100, h: 200 });
  const box = { left: 0, top: 0, scaleX: 1, scaleY: 1, skewX: 0 };
  const cos30 = Math.cos(Math.PI / 6);

  it('writes a layer that is not grouped yet in the box\'s own coordinates', () => {
    // The layer's feet are the box's floor: (0, 0) plus its 200 height.
    const part = layer(0, 0, box);
    turnCharacterPart(part, { ...flat, tipX: 30 });
    // A tip foreshortens the height only, about the floor.
    expect(part.left).toBe(0);
    expect(part.scaleY).toBeCloseTo(cos30, 6);
    expect(part.top).toBeCloseTo(200 + (0 - 200) * cos30, 6);
    // Squeezed about the floor: the bottom edge stays where it was.
    expect(part.top + part.height * part.scaleY).toBeCloseTo(200, 6);
  });

  it('writes a grouped layer into the plane the group put it in', () => {
    // Inside a 100 x 200 group the same layer's numbers start half a box back.
    const part = layer(-50, -100, box);
    turnCharacterPart(part, { ...flat, tipX: 30 }, { x: 50, y: 100 });
    expect(part.left).toBe(-50);
    expect(part.top).toBeCloseTo(200 + (0 - 200) * cos30 - 100, 6);
    // In box coordinates the bottom is still the floor it was drawn on.
    expect(part.top + 100 + part.height * part.scaleY).toBeCloseTo(200, 6);
  });

  it('and puts it back in that plane when it is flattened again', () => {
    const part = layer(-50, -100, box);
    turnCharacterPart(part, { ...flat, tipX: 30 }, { x: 50, y: 100 });
    turnCharacterPart(part, flat, { x: 50, y: 100 });
    expect(part.left).toBe(-50);
    expect(part.top).toBe(-100);
    expect(part.scaleY).toBe(1);
  });
});
