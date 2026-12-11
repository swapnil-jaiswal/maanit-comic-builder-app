// @vitest-environment jsdom
/**
 * The same size in every pose (My cast, wave 2 part B): a pose's optional
 * `scale`, the box it gives a placed character, and how an old file without one
 * keeps opening and drawing exactly as it did.
 *
 * The renderer test at the end stubs Fabric, because a real Fabric canvas needs
 * a browser; the picture source hands out an <img> of the size the pose's
 * `assets` entry says, so the drawn height can be measured.
 */
/* global document -- provided by the jsdom environment */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderers } from '../../src/core/renderers.js';
import {
  FORMAT_VERSION, PAGE_SIZE, POSE_SCALE_MAX, POSE_SCALE_MIN,
  createComic, createObject, validateComic,
} from '../../src/format/comic.js';
import {
  libraryPlacement, pictureCharacter, placeSize, poseBox, poseScale, withPose, withoutPose,
} from '../../src/packages/mychars/poses.js';
// Registering the renderers is the side effect this file needs.
import '../../src/packages/characters/index.js';

/** A lowercase SHA-256 shaped hash, built from a tag so no two tests share one. */
function hash(tag) {
  return tag.repeat(32).slice(0, 64);
}

/** One picture entry, as `comic.assets` holds it. */
function picture(h, width, height) {
  return { hash: h, mime: 'image/png', width, height };
}

/** A comic holding one picture character with these poses, already valid. */
function comicWith(poses) {
  const standing = hash('a1');
  const comic = createComic('scales');
  comic.assets[standing] = picture(standing, 400, 800);
  for (const pose of poses) comic.assets[pose.hash] = picture(pose.hash, pose.width || 400, pose.height || 800);
  comic.characters.push({
    id: 'char-scales', name: 'Mia', style: 'picture', parts: {}, colors: {},
    poses: [{
      name: 'standing',
      hash: standing,
    }, ...poses.map((pose) => {
      const out = { name: pose.name, hash: pose.hash };
      if (pose.scale !== undefined) out.scale = pose.scale;
      return out;
    })],
  });
  return comic;
}

describe('a pose without a scale', () => {
  it('an old file without pose.scale still validates and places as before', () => {
    const comic = comicWith([]);
    expect(comic.characters[0].poses[0].scale).toBeUndefined();
    comic.pages[0].objects.push(createObject('character', {
      characterId: 'char-scales', expression: 'standing', w: 300, h: 600,
    }));
    expect(validateComic(comic)).toEqual({ ok: true, errors: [] });
    // The same numbers the app placed with before the field existed.
    expect(libraryPlacement(comic.characters[0], comic.assets, PAGE_SIZE))
      .toEqual({ expression: 'standing', w: 300, h: 600 });
    expect(poseBox(comic.characters[0].poses[0], comic.assets, PAGE_SIZE)).toEqual({ w: 300, h: 600 });
    expect(placeSize(400, 800, PAGE_SIZE)).toEqual({
      x: Math.round((PAGE_SIZE.width - 300) / 2),
      y: Math.round((PAGE_SIZE.height - 600) / 2),
      w: 300,
      h: 600,
    });
    // Nothing about a new optional field is a format version of its own: pose
    // `scale` left the version where it was. The version is 7 for the character
    // turns and the moves (format 7), which this pose test has nothing to do with.
    expect(FORMAT_VERSION).toBe(7);
  });

  it('draws the picture at the size the plain fit gives it', () => {
    // A second pose with no scale of its own keeps the old fitting: the box is
    // the same 300 x 600 and the wide picture is drawn smaller inside it.
    const wide = hash('b2');
    const comic = comicWith([{ name: 'arms out', hash: wide, width: 1200, height: 800 }]);
    expect(poseBox(comic.characters[0].poses[1], comic.assets, PAGE_SIZE)).toEqual({ w: 300, h: 200 });
  });
});

describe('poseScale', () => {
  it('a wide second pose gets a scale above 1 so the figure keeps its height', () => {
    const base = picture('x', 400, 800);
    const wide = picture('y', 1200, 800);
    const scale = poseScale(base, wide);
    // Fitted into 300 x 600 the standing figure is 600 high and the wide one
    // only 200, so the wide picture has to be drawn three times as big...
    expect(scale).toBeGreaterThan(1);
    expect(scale).toBe(3);
    // ...which gives it a box of the same height, wider by the arms.
    const assets = { y: wide };
    const box = poseBox({ hash: 'y', scale }, assets, PAGE_SIZE);
    expect(box.h).toBe(600);
    expect(box.w).toBe(900);
  });

  it('gives 1 to a pose whose picture has the first pose\'s shape', () => {
    expect(poseScale(picture('x', 400, 800), picture('y', 800, 1600))).toBe(1);
    expect(poseScale(picture('x', 300, 600), picture('y', 300, 600))).toBe(1);
  });

  it('stays inside 0.25 to 4, and 1 when a size is unknown', () => {
    // A very flat picture would need ten times the size to keep the height.
    expect(poseScale(picture('x', 400, 800), picture('y', 4000, 800))).toBe(POSE_SCALE_MAX);
    // A wide first pose and a tall second one would ask for a quarter.
    expect(poseScale(picture('x', 400, 100), picture('y', 100, 2000))).toBe(POSE_SCALE_MIN);
    expect(poseScale(null, picture('y', 1200, 800))).toBe(1);
    expect(poseScale(picture('x', 400, 800), null)).toBe(1);
    expect(poseScale({ width: 0, height: 0 }, picture('y', 1200, 800))).toBe(1);
  });
});

describe('the scale in a saved file', () => {
  it('scale outside 0.25..4 fails validation', () => {
    const wide = hash('d4');
    const message = `characters[0].poses[1].scale: must be ${POSE_SCALE_MIN} to ${POSE_SCALE_MAX}`;
    expect(validateComic(comicWith([{ name: 'arms out', hash: wide, scale: 8 }])).errors).toEqual([message]);
    expect(validateComic(comicWith([{ name: 'arms out', hash: wide, scale: 0.1 }])).errors).toEqual([message]);
    expect(validateComic(comicWith([{ name: 'arms out', hash: wide, scale: 'big' }])).errors).toEqual([message]);
  });

  it('accepts a scale anywhere inside the limits, and the edge values', () => {
    const wide = hash('d4');
    for (const scale of [0.25, 1, 1.5, 3, 4]) {
      expect(validateComic(comicWith([{ name: 'arms out', hash: wide, scale }]))).toEqual({ ok: true, errors: [] });
    }
  });
});

describe('withPose', () => {
  const standing = hash('f6');

  it('withPose keeps the scale', () => {
    const hero = pictureCharacter({ id: 'char-keep', name: 'Mia', hash: standing, poseName: 'standing' });
    const two = withPose(hero, { name: 'arms out', hash: hash('f7'), scale: 3 });
    expect(two.poses[1]).toEqual({ name: 'arms out', hash: hash('f7'), scale: 3 });
    // A pose added without one stays without one: no 1 is written into the file.
    expect(withPose(hero, { name: 'sitting', hash: hash('f8') }).poses[1].scale).toBeUndefined();
    // A scale from somewhere rougher is kept inside the field's own limits.
    expect(withPose(hero, { name: 'big', hash: hash('f9'), scale: 20 }).poses[1].scale).toBe(POSE_SCALE_MAX);
  });

  it('lets the pose that becomes first lose its scale', () => {
    const hero = pictureCharacter({ id: 'char-first', name: 'Mia', hash: standing, poseName: 'standing' });
    const two = withPose(hero, { name: 'arms out', hash: hash('f7'), scale: 3 });
    // The first pose is what the others are measured against, so the pose left
    // first after a removal has nothing to match and is drawn as it was.
    expect(withoutPose(two, 'standing').poses[0].scale).toBeUndefined();
    // Removing a later pose leaves the first alone.
    const three = withPose(two, { name: 'sitting', hash: hash('f8'), scale: 2 });
    expect(withoutPose(three, 'sitting').poses[0].scale).toBeUndefined();
    expect(withoutPose(three, 'sitting').poses[1].scale).toBe(3);
  });
});

/** A stand-in for the Fabric classes the renderer builds. */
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

describe('the renderer with a scaled pose', () => {
  const realCreate = document.createElement.bind(document);
  /** @type {ReturnType<typeof vi.spyOn> | null} */
  let createElement = null;
  /** The size the picture being decoded has, from the entry its hash names. */
  let decoding = { width: 400, height: 800 };

  beforeEach(() => {
    createElement = vi.spyOn(document, 'createElement').mockImplementation((tag, options) => {
      if (tag !== 'img') return realCreate(tag, options);
      return {
        src: '',
        naturalWidth: decoding.width,
        naturalHeight: decoding.height,
        width: decoding.width,
        height: decoding.height,
        decode: () => Promise.resolve(),
      };
    });
    URL.createObjectURL = () => 'blob:test';
    URL.revokeObjectURL = () => {};
  });

  afterEach(() => {
    if (createElement) createElement.mockRestore();
    vi.restoreAllMocks();
  });

  /** An asset store whose pictures are one size each, keyed by hash. */
  function picturesFrom(assets) {
    return {
      get: async (h) => {
        const entry = assets[h];
        if (!entry) return null;
        decoding = { width: entry.width, height: entry.height };
        return { type: entry.mime };
      },
    };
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

  it('the renderer draws a scaled pose the same height as pose 1', async () => {
    const one = hash('c1');
    const two = hash('c2');
    const assets = { [one]: picture(one, 400, 800), [two]: picture(two, 1200, 800) };
    const standing = pictureCharacter({ id: 'char-wide', name: 'Mia', hash: one, poseName: 'standing' });
    const scale = poseScale(assets[one], assets[two]);
    const character = withPose(standing, { name: 'arms out', hash: two, scale });
    expect(scale).toBe(3);
    const ctx = makeCtx({ characters: [character] }, picturesFrom(assets));

    // In its first pose, in the box the library gives it.
    const firstBox = libraryPlacement(standing, assets, PAGE_SIZE);
    const first = await renderers.get('character').create(
      createObject('character', { characterId: character.id, expression: 'standing', w: firstBox.w, h: firstBox.h }),
      ctx,
    );
    // In the wide pose, in the box that pose asks for.
    const wideBox = poseBox(character.poses[1], assets, PAGE_SIZE);
    const other = await renderers.get('character').create(
      createObject('character', { characterId: character.id, expression: 'arms out', w: wideBox.w, h: wideBox.h }),
      ctx,
    );

    const [a] = first.children;
    const [b] = other.children;
    // A FabricImage keeps its own pixels and scales them, so the drawn height
    // is the picture's height times the scale the fit gave it.
    expect(a.height * a.scaleY).toBeCloseTo(600);
    expect(b.height * b.scaleY).toBeCloseTo(600);
    expect(b.width * b.scaleX).toBeCloseTo(900);
    // Both stand on the floor of their box.
    expect(a.top + a.height * a.scaleY).toBeCloseTo(600);
    expect(b.top + b.height * b.scaleY).toBeCloseTo(600);
  });
});
