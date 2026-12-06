// @vitest-environment jsdom
/**
 * The characters renderer's picture branch (package mychars): a picture
 * character draws the pose named by the object's expression, fitted inside the
 * box with its feet on the floor, and a missing picture draws a dashed
 * placeholder box with the name instead of throwing.
 *
 * Fabric is stubbed, because a real Fabric canvas needs a browser; the
 * renderers only ask it for the classes they build.
 *
 * The decoded pictures live in one bounded cache in the images package, keyed
 * by hash, so every test here uses a pose hash of its own.
 */
/* global document -- provided by the jsdom environment */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderers } from '../../src/core/renderers.js';
import { createObject } from '../../src/format/comic.js';
import { pictureCharacter } from '../../src/packages/mychars/poses.js';
// Registering the renderers is the side effect this test needs.
import '../../src/packages/characters/index.js';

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
  }
  /** Textbox takes the words first, then the options, like Fabric's own. */
  class Textbox extends Shape {
    constructor(text, props = {}) {
      super(props);
      this.text = text;
    }
  }
  return { Rect: Shape, Textbox, FabricImage: Shape, Group: Shape };
}

/** A ctx like src/canvas/page.js renderContext(), with Fabric stubbed out. */
function makeCtx(comic, assets) {
  return {
    fabric: makeFabric(),
    assets,
    comic,
    fontFamily: (ref) => ref,
    packUrl: (ref) => `/${ref}/`,
    fixedGroup: (children, w, h) => ({ children, w, h }),
    replaceGroupParts: () => {},
  };
}

let made = 0;
/**
 * A picture character whose pose hashes no other test has used: the decoded
 * picture cache is keyed by hash and outlives a single test.
 * @param {number} [poses] how many poses it has
 */
function newCharacter(poses = 1) {
  made++;
  const hashFor = (i) => `h${made}p${i}`.padEnd(64, 'x');
  const list = [];
  for (let i = 0; i < poses; i++) list.push({ name: i === 0 ? 'standing' : `pose${i}`, hash: hashFor(i) });
  const character = pictureCharacter({ id: `char-${made}`, name: 'Mia', hash: list[0].hash, poseName: 'standing' });
  character.poses = list;
  return character;
}

/** @param {object} character */
function objectFor(character, expression = 'standing', size = {}) {
  return createObject('character', { characterId: character.id, expression, w: 300, h: 600, ...size });
}

describe('the picture character renderer', () => {
  /** @type {ReturnType<typeof vi.spyOn> | null} */
  let createElement = null;
  const realCreate = document.createElement.bind(document);

  beforeEach(() => {
    URL.createObjectURL = () => 'blob:test';
    URL.revokeObjectURL = () => {};
    createElement = null;
  });

  afterEach(() => {
    if (createElement) createElement.mockRestore();
    vi.restoreAllMocks();
  });

  /** Make every <img> decode to a picture of this size. */
  function picturesAre(width, height) {
    createElement = vi.spyOn(document, 'createElement').mockImplementation((tag, options) => {
      if (tag !== 'img') return realCreate(tag, options);
      return {
        src: '',
        naturalWidth: width,
        naturalHeight: height,
        width,
        height,
        decode: () => Promise.resolve(),
      };
    });
  }

  it('is registered by the characters package', () => {
    const renderer = renderers.get('character');
    expect(renderer).toBeTruthy();
    expect(typeof renderer.create).toBe('function');
    expect(typeof renderer.update).toBe('function');
  });

  it('fits a square picture into a tall box, standing on the floor', async () => {
    picturesAre(400, 400);
    const character = newCharacter();
    const assets = { get: async () => ({ type: 'image/png' }) };
    const view = await renderers.get('character').create(objectFor(character), makeCtx({ characters: [character] }, assets));
    expect(view.w).toBe(300);
    expect(view.h).toBe(600);
    const [image] = view.children;
    // 400 x 400 pixels scaled by 0.75 to be 300 wide, sitting on the bottom.
    expect(image.width).toBe(400);
    expect(image.height).toBe(400);
    expect(image.scaleX).toBeCloseTo(0.75);
    expect(image.scaleY).toBeCloseTo(0.75);
    expect(image.left).toBe(0);
    expect(image.top).toBe(300);
  });

  it('fits a tall picture to the full height, centred across', async () => {
    picturesAre(200, 800);
    const character = newCharacter();
    const assets = { get: async () => ({ type: 'image/png' }) };
    const view = await renderers.get('character').create(objectFor(character), makeCtx({ characters: [character] }, assets));
    const [image] = view.children;
    // 200 x 800 scaled by 0.75: 150 wide, 600 tall, in the middle of 300.
    expect(image.scaleX).toBeCloseTo(0.75);
    expect(image.left).toBe(75);
    expect(image.top).toBe(0);
  });

  it('draws a dashed box with the name when the picture is missing', async () => {
    picturesAre(400, 400);
    const character = newCharacter();
    const assets = { get: async () => null };
    const view = await renderers.get('character').create(objectFor(character), makeCtx({ characters: [character] }, assets));
    const [box, label] = view.children;
    expect(box.strokeDashArray).toEqual([16, 12]);
    expect(label.text).toBe('Mia');
    expect(view.w).toBe(300);
  });

  it('draws the placeholder when the picture cannot be read at all', async () => {
    picturesAre(400, 400);
    const character = newCharacter();
    const assets = { get: async () => { throw new Error('gone'); } };
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const view = await renderers.get('character').create(objectFor(character), makeCtx({ characters: [character] }, assets));
    expect(view.children).toHaveLength(2);
    expect(view.children[1].text).toBe('Mia');
  });

  it('falls back to the first pose when the expression names a pose that has gone', async () => {
    picturesAre(400, 400);
    const character = newCharacter();
    /** @type {string[]} */
    const asked = [];
    const assets = { get: async (hash) => { asked.push(hash); return { type: 'image/png' }; } };
    await renderers.get('character').create(objectFor(character, 'flying'), makeCtx({ characters: [character] }, assets));
    expect(asked).toEqual([character.poses[0].hash]);
  });

  it('reads and decodes one pose once for ten copies of it', async () => {
    picturesAre(400, 400);
    const character = newCharacter();
    let reads = 0;
    const assets = { get: async () => { reads++; return { type: 'image/png' }; } };
    const ctx = makeCtx({ characters: [character] }, assets);
    const views = await Promise.all(Array.from({ length: 10 }, () => renderers.get('character').create(objectFor(character), ctx)));
    expect(views).toHaveLength(10);
    expect(reads).toBe(1);
    // A redraw of the same page reads nothing new either.
    await renderers.get('character').create(objectFor(character), ctx);
    expect(reads).toBe(1);
  });

  it('does not decode again when a character is moved', async () => {
    picturesAre(400, 400);
    const character = newCharacter();
    let reads = 0;
    const assets = { get: async () => { reads++; return { type: 'image/png' }; } };
    const ctx = makeCtx({ characters: [character] }, assets);
    const view = await renderers.get('character').create(objectFor(character), ctx);
    const moved = { ...objectFor(character), x: 500, y: 700 };
    expect(renderers.get('character').update(view, moved, ctx)).toBe(undefined);
    expect(reads).toBe(1);
  });

  it('asks for a rebuild when the pose or the size changes', async () => {
    picturesAre(400, 400);
    const character = newCharacter(2);
    const assets = { get: async () => ({ type: 'image/png' }) };
    const ctx = makeCtx({ characters: [character] }, assets);
    const view = await renderers.get('character').create(objectFor(character), ctx);
    expect(renderers.get('character').update(view, objectFor(character, 'pose1'), ctx)).toBe('rebuild');
    expect(renderers.get('character').update(view, objectFor(character, 'standing', { w: 150 }), ctx)).toBe('rebuild');
  });

  it('leaves the other character styles to be rebuilt, as before', async () => {
    picturesAre(400, 400);
    const blocky = { id: 'char-blocky', name: 'Sam', style: 'blocky', parts: {}, colors: {} };
    const object = createObject('character', { characterId: 'char-blocky', w: 300, h: 600 });
    expect(renderers.get('character').update({ children: [] }, object, makeCtx({ characters: [blocky] }, null))).toBe('rebuild');
  });
});
