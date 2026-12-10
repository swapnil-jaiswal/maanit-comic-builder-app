import { describe, it, expect } from 'vitest';
import { removeBackground, trimTransparent, backgroundProblem, SOFT_ALPHA, TRIM_ALPHA, NO_BACKGROUND_MESSAGE, PHOTO_MESSAGE } from '../../src/packages/mychars/background.js';
import {
  DEFAULT_POSE, MAX_NAME, MAX_POSE_NAME, cleanLabel, characterNameProblem, fitInBox, pictureCharacter,
  placeSize, libraryPlacement, freePoseName, poseFor, poseNameProblem, withPose, withoutPose,
} from '../../src/packages/mychars/poses.js';
import { MAX_POSES, PAGE_SIZE, createComic, createObject, validateComic } from '../../src/format/comic.js';
import { Editor } from '../../src/core/editor.js';
import { addObject } from '../../src/core/edits.js';
import { addCharacterPose, addPictureCharacter, removeCharacterPose } from '../../src/packages/mychars/save.js';

/** A width x height picture filled with one colour. */
function filled(width, height, [r, g, b, a = 255]) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    data[i * 4] = r;
    data[i * 4 + 1] = g;
    data[i * 4 + 2] = b;
    data[i * 4 + 3] = a;
  }
  return data;
}

/** Paint one pixel. */
function put(data, width, x, y, [r, g, b, a = 255]) {
  const at = (y * width + x) * 4;
  data[at] = r;
  data[at + 1] = g;
  data[at + 2] = b;
  data[at + 3] = a;
}

/** Read one pixel's alpha. */
function alpha(data, width, x, y) {
  return data[(y * width + x) * 4 + 3];
}

describe('removeBackground', () => {
  it('clears a plain white background and keeps the character', () => {
    const w = 6;
    const h = 6;
    const data = filled(w, h, [255, 255, 255]);
    for (let y = 2; y <= 3; y++) for (let x = 2; x <= 3; x++) put(data, w, x, y, [200, 30, 30]);
    removeBackground(data, w, h);
    expect(alpha(data, w, 0, 0)).toBe(0);
    expect(alpha(data, w, 5, 5)).toBe(0);
    expect(alpha(data, w, 2, 2)).toBe(255);
    expect(alpha(data, w, 3, 3)).toBe(255);
  });

  it('softens the edge: filled pixels touching the character become half see-through', () => {
    const w = 6;
    const h = 6;
    const data = filled(w, h, [255, 255, 255]);
    for (let y = 2; y <= 3; y++) for (let x = 2; x <= 3; x++) put(data, w, x, y, [200, 30, 30]);
    removeBackground(data, w, h);
    expect(alpha(data, w, 1, 2)).toBe(SOFT_ALPHA); // left of the character
    expect(alpha(data, w, 2, 1)).toBe(SOFT_ALPHA); // above it
    expect(alpha(data, w, 0, 2)).toBe(0); // one step further out stays clear
  });

  it('works for a flat colour that is not white', () => {
    const w = 4;
    const h = 4;
    const data = filled(w, h, [40, 120, 200]);
    put(data, w, 1, 1, [0, 0, 0]);
    removeBackground(data, w, h);
    expect(alpha(data, w, 3, 3)).toBe(0);
    expect(alpha(data, w, 0, 0)).toBe(SOFT_ALPHA); // touches the character corner to corner
    expect(alpha(data, w, 1, 1)).toBe(255);
  });

  it('keeps colours further away than the tolerance', () => {
    const w = 3;
    const h = 3;
    const data = filled(w, h, [255, 255, 255]);
    // 60 away in one channel: past the default tolerance of 40.
    put(data, w, 1, 1, [195, 255, 255]);
    removeBackground(data, w, h);
    expect(alpha(data, w, 1, 1)).toBe(255);
  });

  it('removes a colour within the tolerance', () => {
    const w = 3;
    const h = 3;
    const data = filled(w, h, [255, 255, 255]);
    put(data, w, 1, 1, [235, 250, 245]); // about 25 away
    removeBackground(data, w, h);
    expect(alpha(data, w, 1, 1)).toBe(0);
  });

  it('follows the tolerance it is given', () => {
    const data = filled(3, 3, [255, 255, 255]);
    put(data, 3, 1, 1, [195, 255, 255]);
    removeBackground(data, 3, 3, { tolerance: 80 });
    expect(alpha(data, 3, 1, 1)).toBe(0);
  });

  it('leaves a white hole inside the character alone (it is not the border)', () => {
    const w = 5;
    const h = 5;
    const data = filled(w, h, [255, 255, 255]);
    for (let y = 1; y <= 3; y++) for (let x = 1; x <= 3; x++) put(data, w, x, y, [20, 20, 20]);
    put(data, w, 2, 2, [255, 255, 255]); // an eye
    removeBackground(data, w, h);
    expect(alpha(data, w, 2, 2)).toBe(255);
    expect(alpha(data, w, 0, 0)).toBe(SOFT_ALPHA); // the border meets the ring at a corner
  });

  it('leaves a picture that is all background fully clear, with no edge', () => {
    const data = filled(4, 4, [255, 255, 255]);
    removeBackground(data, 4, 4);
    for (let i = 0; i < 16; i++) expect(data[i * 4 + 3]).toBe(0);
  });

  it('does not overflow on a 1600 x 1600 picture (no recursion)', () => {
    const size = 1600;
    const data = filled(size, size, [255, 255, 255]);
    // A dark band across the middle, clear of the borders: the biggest case
    // the format allows.
    for (let y = 700; y < 900; y++) for (let x = 100; x < 1500; x++) put(data, size, x, y, [10, 10, 10]);
    removeBackground(data, size, size);
    expect(alpha(data, size, 0, 0)).toBe(0);
    expect(alpha(data, size, 800, 800)).toBe(255);
  });

  it('ignores a size it cannot work with', () => {
    const data = filled(2, 2, [255, 255, 255]);
    const none = removeBackground(data, 0, 2);
    expect(none.width).toBe(0);
    expect(none.total).toBe(0);
    expect(() => removeBackground(data, 4, 4)).toThrow();
  });

  it('says how much it took', () => {
    const w = 6;
    const h = 6;
    const data = filled(w, h, [255, 255, 255]);
    for (let y = 2; y <= 3; y++) for (let x = 2; x <= 3; x++) put(data, w, x, y, [200, 30, 30]);
    const result = removeBackground(data, w, h);
    expect(result.total).toBe(36);
    expect(result.filled).toBe(32); // everything but the 2 x 2 character
    expect(result.transparent).toBe(0);
    expect(result.dominant).toBe(1);
  });

  it('keeps a black outline on a picture that is already see-through', () => {
    const w = 7;
    const h = 7;
    // A transparent background whose RGB is meaningless black, and a black
    // ring standing on it: the ring must survive, not be taken for background.
    const data = filled(w, h, [0, 0, 0, 0]);
    for (let y = 2; y <= 4; y++) for (let x = 2; x <= 4; x++) put(data, w, x, y, [0, 0, 0]);
    const result = removeBackground(data, w, h);
    expect(alpha(data, w, 3, 3)).toBe(255); // the middle stays
    expect(alpha(data, w, 2, 2)).toBe(255); // and so does the outline
    expect(alpha(data, w, 0, 0)).toBe(0);
    expect(result.filled).toBe(0); // there was no opaque background to take
    expect(result.transparent).toBe(40);
  });

  it('keeps a character that touches the bottom edge', () => {
    const w = 6;
    const h = 6;
    const data = filled(w, h, [255, 255, 255]);
    // A red figure running off the bottom of the picture: two of its pixels
    // are border pixels, with their own colour.
    for (let y = 2; y < h; y++) for (let x = 2; x <= 3; x++) put(data, w, x, y, [200, 30, 30]);
    removeBackground(data, w, h);
    expect(alpha(data, w, 2, 5)).toBe(255); // stands on the very bottom
    expect(alpha(data, w, 2, 2)).toBe(255);
    expect(alpha(data, w, 0, 0)).toBe(0); // the white came off
  });

  it('keeps a wide character that stands on the bottom edge', () => {
    const w = 40;
    const h = 40;
    const data = filled(w, h, [255, 255, 255]);
    // 20 of the 40 pixels wide, running off the bottom: a waist-up character.
    // Those 20 pixels are 12.5 per cent of the border, but they all lie on the
    // one edge, so that colour is not a background.
    for (let y = 20; y < h; y++) for (let x = 10; x < 30; x++) put(data, w, x, y, [200, 30, 30]);
    const result = removeBackground(data, w, h);
    expect(alpha(data, w, 20, 39)).toBe(255); // still standing on the bottom
    expect(alpha(data, w, 10, 39)).toBe(255);
    expect(alpha(data, w, 20, 20)).toBe(255);
    expect(alpha(data, w, 0, 0)).toBe(0); // the white came off
    expect(alpha(data, w, 39, 0)).toBe(0);
    expect(result.filled).toBeGreaterThan(0);
    expect(backgroundProblem(result, trimTransparent(data, w, h))).toBe(null);
  });

  it('keeps a character that stands on the bottom and left edges', () => {
    const w = 40;
    const h = 40;
    const data = filled(w, h, [255, 255, 255]);
    // The same figure pushed into the corner: two edges and one corner, so it
    // is still not a background colour.
    for (let y = 20; y < h; y++) for (let x = 0; x < 20; x++) put(data, w, x, y, [200, 30, 30]);
    const result = removeBackground(data, w, h);
    expect(alpha(data, w, 0, 39)).toBe(255); // the corner it owns
    expect(alpha(data, w, 0, 20)).toBe(255);
    expect(alpha(data, w, 19, 30)).toBe(255);
    expect(alpha(data, w, 39, 0)).toBe(0);
    expect(alpha(data, w, 39, 39)).toBe(0); // the white came off the bottom too
    expect(result.filled).toBeGreaterThan(0);
    expect(backgroundProblem(result, trimTransparent(data, w, h))).toBe(null);
  });

  it('calls a picture of noise a photo, even though nothing came off', () => {
    const w = 40;
    const h = 40;
    const data = new Uint8ClampedArray(w * h * 4);
    let seed = 20251206;
    const next = () => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed >>> 24;
    };
    for (let i = 0; i < w * h; i++) {
      data[i * 4] = next();
      data[i * 4 + 1] = next();
      data[i * 4 + 2] = next();
      data[i * 4 + 3] = 255;
    }
    const result = removeBackground(data, w, h);
    expect(result.dominant).toBe(0); // no plain colour to start a fill from
    expect(result.filled).toBe(0);
    expect(result.groups).toBeGreaterThan(3); // every border colour counts
    expect(backgroundProblem(result, trimTransparent(data, w, h))).toBe(PHOTO_MESSAGE);
  });

  it('takes a whole picture of one colour away, and reports it', () => {
    const w = 4;
    const h = 4;
    const data = filled(w, h, [120, 120, 120]);
    const result = removeBackground(data, w, h);
    expect(result.filled).toBe(16);
    expect(trimTransparent(data, w, h)).toBe(null);
    expect(backgroundProblem(result, null)).toBe(NO_BACKGROUND_MESSAGE);
  });

  it('takes a white character on white away, and reports it', () => {
    const w = 5;
    const h = 5;
    const data = filled(w, h, [255, 255, 255]);
    for (let y = 1; y <= 3; y++) for (let x = 1; x <= 3; x++) put(data, w, x, y, [252, 252, 252]);
    const result = removeBackground(data, w, h);
    expect(trimTransparent(data, w, h)).toBe(null);
    expect(backgroundProblem(result, null)).toBe(NO_BACKGROUND_MESSAGE);
  });

  it('warns that a busy picture that lost most of itself may be a photo', () => {
    const photo = { filled: 70, total: 100, transparent: 0, groups: 9, dominant: 3 };
    expect(backgroundProblem(photo, { x: 0, y: 0, w: 3, h: 3 })).toBe(PHOTO_MESSAGE);
    const noDominant = { filled: 70, total: 100, transparent: 0, groups: 2, dominant: 0 };
    expect(backgroundProblem(noDominant, { x: 0, y: 0, w: 3, h: 3 })).toBe(PHOTO_MESSAGE);
    const fine = { filled: 30, total: 100, transparent: 0, groups: 1, dominant: 1 };
    expect(backgroundProblem(fine, { x: 0, y: 0, w: 3, h: 3 })).toBe(null);
    // An already see-through picture needs no warning.
    const clear = { filled: 0, total: 100, transparent: 40, groups: 0, dominant: 0 };
    expect(backgroundProblem(clear, { x: 0, y: 0, w: 3, h: 3 })).toBe(null);
  });
});

describe('trimTransparent', () => {
  it('finds the smallest box round the visible pixels', () => {
    const w = 6;
    const h = 6;
    const data = filled(w, h, [0, 0, 0, 0]);
    put(data, w, 2, 1, [10, 10, 10]);
    put(data, w, 4, 3, [10, 10, 10]);
    expect(trimTransparent(data, w, h)).toEqual({ x: 2, y: 1, w: 3, h: 3 });
  });

  it('is null when every pixel is see-through', () => {
    expect(trimTransparent(filled(3, 3, [0, 0, 0, 0]), 3, 3)).toBe(null);
  });

  it('ignores pixels at or below the trim alpha', () => {
    const data = filled(2, 1, [0, 0, 0, TRIM_ALPHA]);
    expect(trimTransparent(data, 2, 1)).toBe(null);
  });

  it('works with the alpha a softened edge leaves behind', () => {
    const w = 5;
    const h = 5;
    const data = filled(w, h, [255, 255, 255]);
    for (let y = 1; y <= 3; y++) for (let x = 1; x <= 3; x++) put(data, w, x, y, [200, 30, 30]);
    removeBackground(data, w, h);
    // The half-see-through edge counts as part of the character.
    expect(trimTransparent(data, w, h)).toEqual({ x: 0, y: 0, w: 5, h: 5 });
  });
});

describe('saving a picture character', () => {
  /** @returns {{ editor: Editor, entry: object }} */
  function fresh() {
    const editor = new Editor({ comic: createComic('test') });
    return { editor, entry: { hash: 'a'.repeat(64), mime: 'image/png', width: 300, height: 600 } };
  }

  it('adds the picture, the character and the object in one go', () => {
    const { editor, entry } = fresh();
    const object = addPictureCharacter(editor, { name: 'Mia', poseName: 'standing', entry });
    const comic = editor.comic;
    // The entry carries the time it came into the comic (`addedAt`), which is
    // what "🕘 Use again" sorts on.
    expect(comic.assets[entry.hash]).toEqual({
      hash: entry.hash, mime: 'image/png', width: 300, height: 600, addedAt: expect.any(String),
    });
    expect(comic.characters).toHaveLength(1);
    expect(comic.characters[0].name).toBe('Mia');
    expect(comic.characters[0].poses).toEqual([{ name: 'standing', hash: entry.hash }]);
    expect(comic.pages[0].objects).toHaveLength(1);
    expect(object.expression).toBe('standing');
    expect(object.w).toBe(300);
    expect(object.h).toBe(600);
    expect(object.x).toBe((PAGE_SIZE.width - 300) / 2);
    expect(editor.selection).toEqual([object.id]);
    expect(validateComic(comic)).toEqual({ ok: true, errors: [] });
  });

  it('undoes the picture, the character and the object together', () => {
    const { editor, entry } = fresh();
    addPictureCharacter(editor, { name: 'Mia', poseName: 'standing', entry });
    editor.stack.undo();
    const comic = editor.comic;
    expect(comic.pages[0].objects).toHaveLength(0);
    expect(comic.characters).toHaveLength(0);
    expect(comic.assets).toEqual({});
    expect(editor.selection).toEqual([]);
    expect(validateComic(comic)).toEqual({ ok: true, errors: [] });
  });

  it('uses one undo step, so redo puts it all back', () => {
    const { editor, entry } = fresh();
    addPictureCharacter(editor, { name: 'Mia', poseName: 'standing', entry });
    editor.stack.undo();
    editor.stack.redo();
    expect(editor.comic.characters).toHaveLength(1);
    expect(editor.comic.pages[0].objects).toHaveLength(1);
    expect(editor.comic.assets[entry.hash]).toBeTruthy();
  });

  it('adds a pose, keeps the first, and undoes it alone', () => {
    const { editor, entry } = fresh();
    addPictureCharacter(editor, { name: 'Mia', poseName: 'standing', entry });
    const second = { hash: 'b'.repeat(64), mime: 'image/png', width: 300, height: 600 };
    const updated = addCharacterPose(editor, editor.comic.characters[0].id, { poseName: 'jumping', entry: second });
    expect(updated.poses.map((p) => p.name)).toEqual(['standing', 'jumping']);
    expect(editor.comic.assets[second.hash]).toBeTruthy();
    editor.stack.undo();
    expect(editor.comic.characters[0].poses).toHaveLength(1);
    expect(editor.comic.assets[second.hash]).toBeUndefined();
    expect(editor.comic.assets[entry.hash]).toBeTruthy();
    expect(editor.comic.pages[0].objects[0].expression).toBe('standing');
    expect(validateComic(editor.comic)).toEqual({ ok: true, errors: [] });
  });

  it('refuses a pose name it already has, and changes nothing', () => {
    const { editor, entry } = fresh();
    addPictureCharacter(editor, { name: 'Mia', poseName: 'standing', entry });
    expect(() => addCharacterPose(editor, editor.comic.characters[0].id, { poseName: 'standing', entry }))
      .toThrow(/already has/);
    expect(editor.comic.characters[0].poses).toHaveLength(1);
    // No stray undo step was made: one undo still takes the whole character away.
    editor.stack.undo();
    expect(editor.comic.characters).toHaveLength(0);
  });

  it('takes the removed pose\'s picture away, and undo brings both back', () => {
    const { editor, entry } = fresh();
    addPictureCharacter(editor, { name: 'Mia', poseName: 'standing', entry });
    const id = editor.comic.characters[0].id;
    const second = { hash: 'b'.repeat(64), mime: 'image/png', width: 300, height: 600 };
    addCharacterPose(editor, id, { poseName: 'jumping', entry: second });
    removeCharacterPose(editor, id, 'jumping');
    expect(editor.comic.characters[0].poses.map((p) => p.name)).toEqual(['standing']);
    expect(editor.comic.assets[second.hash]).toBeUndefined();
    expect(editor.comic.assets[entry.hash]).toBeTruthy();
    expect(validateComic(editor.comic)).toEqual({ ok: true, errors: [] });
    // One Ctrl+Z puts the pose and its picture back.
    editor.stack.undo();
    expect(editor.comic.characters[0].poses.map((p) => p.name)).toEqual(['standing', 'jumping']);
    expect(editor.comic.assets[second.hash]).toBeTruthy();
    expect(validateComic(editor.comic)).toEqual({ ok: true, errors: [] });
    // And redo takes them away again.
    editor.stack.redo();
    expect(editor.comic.characters[0].poses.map((p) => p.name)).toEqual(['standing']);
    expect(editor.comic.assets[second.hash]).toBeUndefined();
  });

  it('keeps a picture another pose or object still shows', () => {
    const { editor, entry } = fresh();
    addPictureCharacter(editor, { name: 'Mia', poseName: 'standing', entry });
    const id = editor.comic.characters[0].id;
    // A second pose that reuses the first pose's picture.
    addCharacterPose(editor, id, { poseName: 'copy', entry });
    // And a picture object showing it on the page.
    const object = createObject('image', { assetHash: entry.hash, w: 100, h: 100 });
    addObject(editor.comic, editor.currentPageId, object).do();
    removeCharacterPose(editor, id, 'copy');
    expect(editor.comic.characters[0].poses.map((p) => p.name)).toEqual(['standing']);
    expect(editor.comic.assets[entry.hash]).toBeTruthy();
    expect(validateComic(editor.comic)).toEqual({ ok: true, errors: [] });
  });
});

describe('poses', () => {
  const hero = pictureCharacter({ id: 'char-a', name: 'Mia', hash: 'a'.repeat(64), poseName: 'standing' });

  it('makes a picture character the format accepts', () => {
    expect(hero.style).toBe('picture');
    expect(hero.parts).toEqual({});
    expect(hero.colors).toEqual({});
    expect(hero.poses).toEqual([{ name: 'standing', hash: 'a'.repeat(64) }]);
    const comic = createComic('test');
    comic.characters.push(hero);
    comic.assets['a'.repeat(64)] = { hash: 'a'.repeat(64), mime: 'image/png', width: 300, height: 600 };
    const object = createObject('character', { characterId: 'char-a', expression: 'standing', w: 300, h: 600 });
    comic.pages[0].objects.push(object);
    expect(validateComic(comic)).toEqual({ ok: true, errors: [] });
  });

  it('keeps a missing name from breaking the format', () => {
    expect(pictureCharacter({ id: 'char-b', name: '   ', hash: 'b'.repeat(64) }).name).toBe('My character');
    expect(pictureCharacter({ id: 'char-c', name: 'Robo', hash: 'c'.repeat(64) }).poses[0].name).toBe(DEFAULT_POSE);
  });

  it('finds the pose named by an expression, else the first', () => {
    const two = withPose(hero, { name: 'jumping', hash: 'b'.repeat(64) });
    expect(poseFor(two, 'jumping').name).toBe('jumping');
    expect(poseFor(two, 'gone').name).toBe('standing');
    expect(poseFor(two, undefined).name).toBe('standing');
    expect(poseFor({ poses: [] }, 'standing')).toBe(null);
    expect(poseFor(null, 'standing')).toBe(null);
  });

  it('adds a pose without changing the character it was given', () => {
    const two = withPose(hero, { name: 'jumping', hash: 'b'.repeat(64) });
    expect(hero.poses).toHaveLength(1);
    expect(two.poses.map((p) => p.name)).toEqual(['standing', 'jumping']);
  });

  it('refuses a duplicate or blank pose name, and more than the limit', () => {
    expect(() => withPose(hero, { name: 'standing', hash: 'b'.repeat(64) })).toThrow(/already has/);
    expect(() => withPose(hero, { name: '  ', hash: 'b'.repeat(64) })).toThrow(/name/);
    let many = hero;
    for (let i = 1; i < MAX_POSES; i++) many = withPose(many, { name: `pose ${i}`, hash: 'b'.repeat(64) });
    expect(many.poses).toHaveLength(MAX_POSES);
    expect(() => withPose(many, { name: 'one more', hash: 'b'.repeat(64) })).toThrow(/up to/);
  });

  it('removes a pose but never the last one', () => {
    const two = withPose(hero, { name: 'jumping', hash: 'b'.repeat(64) });
    expect(withoutPose(two, 'jumping').poses.map((p) => p.name)).toEqual(['standing']);
    expect(() => withoutPose(hero, 'standing')).toThrow(/at least one/);
    expect(() => withoutPose(two, 'missing')).toThrow(/not on this character/);
  });

  it('only accepts short, usable names', () => {
    expect(characterNameProblem('')).toMatch(/name/);
    expect(characterNameProblem('   ')).toMatch(/name/);
    expect(characterNameProblem('x'.repeat(MAX_NAME + 1))).toMatch(/40/);
    expect(characterNameProblem('Mia', [hero])).toMatch(/already a character/);
    expect(characterNameProblem('Nia')).toBe(null);
    expect(poseNameProblem('', hero)).toMatch(/name/);
    expect(poseNameProblem('standing', hero)).toMatch(/already has/);
    expect(poseNameProblem('x'.repeat(MAX_POSE_NAME + 1), hero)).toMatch(/24/);
    expect(poseNameProblem('jumping', hero)).toBe(null);
  });

  it('starts a new pose with a name the character does not have yet', () => {
    expect(freePoseName(null)).toBe('standing');
    expect(freePoseName({ poses: [] })).toBe('standing');
    expect(freePoseName(hero)).toBe('standing 2');
    // Case and stray spaces do not make a name free.
    expect(freePoseName({ poses: [{ name: 'standing' }, { name: '  Standing 2 ' }] })).toBe('standing 3');
  });

  it('cleans up the spaces a child types', () => {
    expect(cleanLabel('  Mia   the  Brave ')).toBe('Mia the Brave');
    expect(cleanLabel(undefined)).toBe('');
  });

  it('fits a picture inside a box and keeps its shape', () => {
    expect(fitInBox(600, 1200, 300, 600)).toEqual({ width: 300, height: 600 });
    expect(fitInBox(1200, 600, 300, 600)).toEqual({ width: 300, height: 150 });
    expect(fitInBox(100, 400, 300, 600)).toEqual({ width: 150, height: 600 });
    expect(fitInBox(0, 0, 300, 600)).toEqual({ width: 300, height: 600 });
  });

  it('places a character centred in its 300 x 600 box', () => {
    const size = placeSize(600, 1200, PAGE_SIZE);
    expect(size).toEqual({ x: (PAGE_SIZE.width - 300) / 2, y: (PAGE_SIZE.height - 600) / 2, w: 300, h: 600 });
    const wide = placeSize(1200, 600, PAGE_SIZE);
    expect(wide.w).toBe(300);
    expect(wide.h).toBe(150);
    expect(wide.x).toBe((PAGE_SIZE.width - 300) / 2);
    expect(wide.y).toBe((PAGE_SIZE.height - 150) / 2);
  });

  it('places a library character in its first pose, in the picture\'s own shape', () => {
    const two = withPose(hero, { name: 'jumping', hash: 'b'.repeat(64) });
    const assets = {
      [hero.poses[0].hash]: { hash: hero.poses[0].hash, mime: 'image/png', width: 1200, height: 600 },
    };
    // Not 'happy': a picture character has no such pose.
    expect(libraryPlacement(two, assets, PAGE_SIZE)).toEqual({ expression: 'standing', w: 300, h: 150 });
    // A picture whose entry is missing still gets a full box.
    expect(libraryPlacement(hero, {}, PAGE_SIZE)).toEqual({ expression: 'standing', w: 300, h: 600 });
    // A pack character keeps its happy pose and its box.
    expect(libraryPlacement({ id: 'c', name: 'Sam', style: 'blocky', parts: {}, colors: {} }, {}, PAGE_SIZE))
      .toEqual({ expression: 'happy', w: 300, h: 600 });
  });
});
