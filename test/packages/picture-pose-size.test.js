/**
 * The same size in every pose (My cast, wave 2 "picture" piece): the box a
 * pose of a placed character needs.
 *
 * poses.js could work out how much bigger a wide pose has to be drawn
 * (poseScale) and poseBox could apply a stored scale, but nothing called
 * either when a pose was switched, so a character with its arms out came out
 * smaller than the same character standing. poseBoxFor is the caller: it uses
 * a stored scale when the file has one and works one out against the first
 * pose when it does not, so every pose of a character is the same height.
 */
import { describe, it, expect } from 'vitest';
import { PAGE_SIZE } from '../../src/format/comic.js';
import {
  pictureCharacter, poseBox, poseBoxFor, poseFactorFor, poseScale,
} from '../../src/packages/mychars/poses.js';

const ONE = 'a1'.repeat(32);
const WIDE = 'a2'.repeat(32);

/** One picture entry, as `comic.assets` holds it. */
function picture(hash, width, height) {
  return { hash, mime: 'image/png', width, height };
}

const ASSETS = { [ONE]: picture(ONE, 400, 800), [WIDE]: picture(WIDE, 1200, 800) };

/** A character standing, with a wide pose beside it. */
function mia(widePose = { name: 'arms out', hash: WIDE }) {
  const standing = pictureCharacter({ id: 'char_mia', name: 'Mia', hash: ONE, poseName: 'standing' });
  return { ...standing, poses: [...standing.poses, widePose] };
}

describe('poseBoxFor', () => {
  it('draws a wide pose bigger, so the figure keeps its height', () => {
    const character = mia();
    const first = poseBoxFor(character, character.poses[0], ASSETS, PAGE_SIZE);
    const wide = poseBoxFor(character, character.poses[1], ASSETS, PAGE_SIZE);
    // 400 x 800 fitted into the 300 x 600 place box is the whole box.
    expect(first).toEqual({ w: 300, h: 600 });
    // 1200 x 800 fitted is 300 x 200; three times that is 900 x 600.
    expect(wide).toEqual({ w: 900, h: 600 });
    expect(poseFactorFor(character, character.poses[1], ASSETS))
      .toBe(poseScale(ASSETS[ONE], ASSETS[WIDE]));
  });

  it('is the plain fit when either picture is unknown', () => {
    const character = mia({ name: 'arms out', hash: 'b9'.repeat(32) });
    expect(poseBoxFor(character, character.poses[1], ASSETS, PAGE_SIZE)).toEqual({ w: 300, h: 600 });
    expect(poseFactorFor(character, character.poses[1], {})).toBe(1);
  });

  it('uses the scale the file stored, and the plain fit for the first pose', () => {
    const character = mia({ name: 'arms out', hash: WIDE, scale: 2 });
    expect(poseFactorFor(character, character.poses[1], ASSETS)).toBe(2);
    expect(poseBoxFor(character, character.poses[1], ASSETS, PAGE_SIZE)).toEqual({ w: 600, h: 400 });
    // The first pose is the one every other pose is measured against.
    expect(poseFactorFor(character, character.poses[0], ASSETS)).toBe(1);
    // And with no stored scale anywhere, it is still the plain fit.
    expect(poseBoxFor({ poses: [{ hash: ONE }] }, { hash: ONE }, ASSETS, PAGE_SIZE))
      .toEqual(poseBox({ hash: ONE }, ASSETS, PAGE_SIZE));
  });
});
