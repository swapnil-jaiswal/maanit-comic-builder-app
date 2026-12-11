// @vitest-environment jsdom
/** A3: drawing a turned character (characters/turn.js + updateCharacter). Failing first. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { renderers } from '../src/core/renderers.js';
import { createObject } from '../src/format/comic.js';
import { characterTurn, characterTurnKey, turnCharacterPart } from '../src/packages/characters/turn.js';
import { BLOCKWORLD_PACK, blankBlockworld } from '../src/packages/characters/blockworld.js';
// Registering the renderers is the side effect the update test needs.
import '../src/packages/characters/index.js';

const ch = (p = {}) => ({ type: 'character', characterId: 'c', w: 100, h: 200, flipX: false, flipY: false, ...p });

describe('characterTurn', () => {
  it('is flat with no fields', () => {
    const t = characterTurn(ch());
    expect(t).toMatchObject({ turnY: 0, tipX: 0, scaleX: 1, scaleY: 1, skewX: 0, anchorY: 'bottom' });
  });
  it('foreshortens by cos and clamps at 45', () => {
    const t = characterTurn(ch({ turnY: 60, tipX: 30 }));
    expect(t.turnY).toBe(45);
    expect(t.scaleX).toBeCloseTo(Math.cos(Math.PI / 4), 5);
    expect(t.scaleY).toBeCloseTo(Math.cos(Math.PI / 6), 5);
  });
  it('key changes on every press and on flips', () => {
    const keys = new Set([ch(), ch({ turnY: 15 }), ch({ tipX: 15 }), ch({ flipY: true }), ch({ flipX: true })].map(characterTurnKey));
    expect(keys.size).toBe(5);
    expect(characterTurnKey(ch())).toBe('');
  });
  it('turns from the flat art, never from the last turn, keeping the feet', () => {
    const part = { scaleX: 1, scaleY: 1, skewX: 0, left: 0, top: 0, width: 100, height: 200,
      set(o) { Object.assign(this, o); return this; }, setCoords() {} };
    turnCharacterPart(part, ch({ tipX: 30 }));
    const once = { scaleY: part.scaleY, top: part.top };
    turnCharacterPart(part, ch({ tipX: 30 }));
    expect(part.scaleY).toBeCloseTo(once.scaleY, 6);
    expect(part.top).toBeCloseTo(once.top, 6);
    // bottom edge stays where the flat art's bottom was
    expect(part.top + part.height * part.scaleY).toBeCloseTo(200, 3);
    turnCharacterPart(part, ch());
    expect(part.scaleY).toBe(1);
  });
});

// --- updateCharacter: a press turns the group that is already drawn ---
// Fabric is stubbed, as in the other renderer tests: a real Fabric canvas needs
// a browser, and this checks only what a press does to the group.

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
      return this;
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

/** A ctx like src/canvas/page.js renderContext(), with Fabric stubbed out. */
function makeCtx(comic) {
  return {
    fabric: makeFabric(),
    assets: null,
    comic,
    fontFamily: (ref) => ref,
    packUrl: (ref) => `/${ref}/`,
    fixedGroup: (children, w, h) => ({ children, w, h }),
    replaceGroupParts: () => {},
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('a press of Turn on a placed figure', () => {
  it('keeps the group and turns the layers it already drew', async () => {
    stubPacks();
    const character = blankBlockworld('char_bw');
    const ctx = makeCtx({ characters: [character] });
    const renderer = renderers.get('character');
    const flat = createObject('character', { characterId: character.id, w: 326, h: 978 });
    const view = await renderer.create(flat, ctx);
    // Drawn flat: nothing is turned and the group knows it.
    expect(view.characterTurnKey).toBe('');
    const parts = view.characterParts;
    expect(parts.length).toBeGreaterThan(0);
    const bases = parts.map((p) => ({ left: p.left, top: p.top, scaleX: p.scaleX, scaleY: p.scaleY }));

    // One press: the same group, its layers turned, no rebuild.
    const turned = { ...flat, turnY: 15 };
    expect(renderer.update(view, turned, ctx)).toBe(undefined);
    expect(view.characterTurnKey).toBe('turn15');
    expect(view.dirty).toBe(true);
    parts.forEach((p, i) => {
      expect(p.scaleX).toBeCloseTo(bases[i].scaleX * Math.cos(Math.PI / 12), 6);
      // The feet stay on the ground line, so the art never moves downwards.
      expect(p.top).toBeCloseTo(bases[i].top, 6);
    });

    // "Flat again": the very same layers, back where they were made.
    expect(renderer.update(view, flat, ctx)).toBe(undefined);
    expect(view.characterTurnKey).toBe('');
    parts.forEach((p, i) => {
      expect(p.scaleX).toBeCloseTo(bases[i].scaleX, 9);
      expect(p.top).toBeCloseTo(bases[i].top, 9);
    });
  });
});
