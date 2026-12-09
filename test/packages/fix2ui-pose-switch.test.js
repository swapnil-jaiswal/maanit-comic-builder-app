// @vitest-environment jsdom
/**
 * PR 41 review round 2, item 1: switching a placed picture character's pose
 * must keep the size the child gave it.
 *
 * A child shrinks the figure to half the box it was placed in. Choosing another
 * pose in the real pose bar used to put the figure back to the new pose's box,
 * as if it had just been placed (150 x 300 became 900 x 600). The box's own
 * ratio is applied to the figure's size instead, with its feet left where they
 * were, so the child's scale survives the switch.
 */
import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Editor } from '../../src/core/editor.js';
import { createComic, createObject } from '../../src/format/comic.js';
import { poseBoxFor } from '../../src/packages/mychars/poses.js';
import { setup } from '../../src/packages/mychars/index.js';

/** A hash that is always 64 hex letters. */
const H = (n) => String(n).padStart(2, '0').repeat(32);

const STANDING = H(1);
const WAVING = H(2);

/** A comic with one picture character in two poses of different shapes. */
function comicWithTwoPoses() {
  const comic = createComic('poses');
  comic.assets[STANDING] = { hash: STANDING, mime: 'image/png', width: 400, height: 800 };
  comic.assets[WAVING] = { hash: WAVING, mime: 'image/png', width: 1200, height: 800 };
  comic.characters.push({
    id: 'char_1',
    name: 'Mia',
    style: 'picture',
    parts: {},
    colors: {},
    poses: [{ name: 'standing', hash: STANDING }, { name: 'waving', hash: WAVING }],
  });
  return comic;
}

afterEach(() => {
  vi.unstubAllGlobals();
  document.body.textContent = '';
});

describe('the pose bar keeps the size the child gave the figure', () => {
  it('applies the new pose box as a ratio, feet on the same spot', () => {
    const comic = comicWithTwoPoses();
    const editor = new Editor({ comic });
    const object = createObject('character', {
      characterId: 'char_1', expression: 'standing', x: 100, y: 200, w: 150, h: 300,
    });
    comic.pages[0].objects.push(object);
    const off = setup(editor);
    editor.select([object.id]);

    const bar = document.querySelector('.mychars-bar');
    expect(bar).not.toBe(null);
    const waving = [...bar.querySelectorAll('button')].find((b) => b.textContent === 'waving');
    expect(waving).not.toBeUndefined();
    waving.click();

    const character = comic.characters[0];
    const standBox = poseBoxFor(character, character.poses[0], comic.assets, comic.page);
    const waveBox = poseBoxFor(character, character.poses[1], comic.assets, comic.page);
    const changed = comic.pages[0].objects.find((o) => o.id === object.id);
    expect(changed.expression).toBe('waving');

    // The size is the child's own scale of the box, not the box itself: half.
    expect(changed.w).toBe(Math.round(150 * (waveBox.w / standBox.w)));
    expect(changed.h).toBe(Math.round(300 * (waveBox.h / standBox.h)));
    expect(changed.w).not.toBe(waveBox.w);
    // Feet stay on the same spot, and the figure stays in the middle.
    expect(changed.y + changed.h).toBe(object.y + object.h);
    expect(changed.x + changed.w / 2).toBe(object.x + object.w / 2);
    off();
  });
});
