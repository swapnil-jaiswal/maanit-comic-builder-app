// @vitest-environment jsdom
/**
 * A placed block-world figure is not rebuilt by a move or a resize.
 *
 * The block-world renderer draws 14 layered parts from the pack, which is far
 * more work than moving a group that is already drawn. Like the modern style,
 * the drawing depends only on the expression, the parts and the colours; the
 * box (and a move or a resize) is geometry the canvas applies to the group it
 * already has. update() therefore compares blockworldSignature and keeps the
 * group unless a layer would really draw differently.
 *
 * Fabric is stubbed, as in the other renderer tests: a real Fabric canvas needs
 * a browser, and this test only checks whether a rebuild is asked for.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { renderers } from '../../src/core/renderers.js';
import { createObject } from '../../src/format/comic.js';
import {
  BLOCKWORLD_PACK, blankBlockworld, blockworldSignature,
} from '../../src/packages/characters/blockworld.js';
// Registering the renderers is the side effect this test needs.
import '../../src/packages/characters/index.js';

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
    // The layer is parsed and then fitted; an empty drawing is enough here.
    loadSVGFromString: async () => ({ objects: [], options: {} }),
    util: { groupSVGElements: () => new Shape() },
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

/** @param {object} character @param {object} [props] */
function objectFor(character, props = {}) {
  return createObject('character', { characterId: character.id, w: 326, h: 978, ...props });
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('a placed block-world figure', () => {
  it('is kept when it only moves or is resized', async () => {
    stubPacks();
    const character = blankBlockworld('char_bw');
    const ctx = makeCtx({ characters: [character] });
    const renderer = renderers.get('character');
    const view = await renderer.create(objectFor(character), ctx);
    expect(view.blockworldSignature).toBe(blockworldSignature(character, null));

    // A move, then a resize: same layers, so the group stays and the canvas
    // scales it (a rebuild would re-read and re-parse all 14 parts).
    const moved = objectFor(character, { x: 400, y: 300 });
    expect(renderer.update(view, moved, ctx)).toBe(undefined);
    const resized = objectFor(character, { x: 400, y: 300, w: 400, h: 1200 });
    expect(renderer.update(view, resized, ctx)).toBe(undefined);
  });

  it('is rebuilt when its expression, parts or colours change', async () => {
    stubPacks();
    const character = blankBlockworld('char_bw');
    const ctx = makeCtx({ characters: [character] });
    const renderer = renderers.get('character');
    const view = await renderer.create(objectFor(character), ctx);

    const sad = objectFor(character, { expression: 'sad' });
    expect(renderer.update(view, sad, ctx)).toBe('rebuild');
    // No expression and "happy" are the same face, so the same signature.
    expect(renderer.update(view, objectFor(character, { expression: 'happy' }), ctx)).toBe(undefined);

    // A different shirt is different ink; so is a different part.
    const recoloured = { ...character, colors: { ...character.colors, shirt: '#123456' } };
    ctx.comic.characters = [recoloured];
    expect(renderer.update(view, objectFor(recoloured), ctx)).toBe('rebuild');

    ctx.comic.characters = [{ ...character, parts: { ...character.parts, hat: `${BLOCKWORLD_PACK}/hat-crown` } }];
    expect(renderer.update(view, objectFor(character), ctx)).toBe('rebuild');
  });

  it('keeps the old blocky rule: a blocky kid still rebuilds on a move', async () => {
    stubPacks();
    const blocky = { id: 'char_blocky', name: 'JJ', style: 'blocky', parts: {}, colors: {} };
    const ctx = makeCtx({ characters: [blocky] });
    const renderer = renderers.get('character');
    const object = createObject('character', { characterId: blocky.id, w: 300, h: 600 });
    expect(renderer.update({ children: [] }, { ...object, x: 10 }, ctx)).toBe('rebuild');
  });
});
