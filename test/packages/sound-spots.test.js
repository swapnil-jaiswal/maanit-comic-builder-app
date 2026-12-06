/**
 * Unit tests for sound spots (next wave, piece 7): where the published reader
 * puts its 🔊 buttons, and the check the gallery builder runs on the list it
 * reads back out of publication.json.
 */
import { describe, it, expect } from 'vitest';
import { soundSpots, cleanSpots, SOUND_IDS } from '../../src/packages/publish/soundSpots.js';

/** A comic with one page of the given size and the given objects on it. */
function comicWith(objects, page = { width: 1240, height: 1754 }) {
  return { page, pages: [{ id: 'page_1', kind: 'story', layout: 'splash', objects }] };
}

/** An sfx object; boxes are in page units. */
function sfx(props = {}) {
  return { id: 'obj_1', type: 'sfx', x: 0, y: 0, w: 200, h: 120, rotation: 0, text: 'BOOM!', ...props };
}

describe('soundSpots', () => {
  it('ignores an sfx without a sound and a bubble that has one', () => {
    const comic = comicWith([
      sfx({ id: 'obj_1', sound: undefined }),
      sfx({ id: 'obj_2', sound: 'not-a-sound' }),
      { id: 'obj_3', type: 'bubble', x: 0, y: 0, w: 200, h: 120, rotation: 0, style: 'speech', tail: { x: 10, y: 10 }, text: 'Hi', sound: 'boom' },
    ]);
    expect(soundSpots(comic, 0)).toEqual([]);
  });

  it('turns a tall page box into fractions of the page', () => {
    const comic = comicWith([
      sfx({ x: 124, y: 877, w: 248, h: 175.4, sound: 'boom' }),
    ]);
    expect(soundSpots(comic, 0)).toEqual([
      { page: 0, x: 0.1, y: 0.5, w: 0.2, h: 0.1, sound: 'boom' },
    ]);
  });

  it('uses the wide page size when the comic is wide', () => {
    const comic = comicWith(
      [sfx({ x: 176, y: 99, w: 352, h: 198, sound: 'zap' })],
      { width: 1760, height: 990 },
    );
    expect(soundSpots(comic, 0)).toEqual([
      { page: 0, x: 0.1, y: 0.1, w: 0.2, h: 0.2, sound: 'zap' },
    ]);
  });

  it('keeps at most 30 spots a page, in page order', () => {
    const objects = [];
    for (let i = 0; i < 31; i++) {
      objects.push(sfx({ id: `obj_${i}`, x: i * 10, y: i * 10, w: 100, h: 100, sound: SOUND_IDS[i % SOUND_IDS.length] }));
    }
    const spots = soundSpots(comicWith(objects), 0);
    expect(spots).toHaveLength(30);
    expect(spots[0].x).toBe(0);
    expect(spots[29].x).toBe(0.2339);
  });

  it('uses the axis-aligned bounds of a rotated sfx and clamps to the page', () => {
    // A 100 x 100 box at (100, 100) turned 45 degrees about its top-left
    // corner: bounds are about (29.29, 100) to (170.71, 241.42).
    const comic = comicWith([sfx({ x: 100, y: 100, w: 100, h: 100, rotation: 45, sound: 'pow' })]);
    const [spot] = soundSpots(comic, 0);
    expect(spot.x).toBe(0.0236);
    expect(spot.y).toBe(0.057);
    expect(spot.w).toBe(0.114);
    expect(spot.h).toBe(0.0806);

    // Half off the left edge is clamped to 0, and the width still covers the
    // part that is on the page.
    const hanging = soundSpots(comicWith([sfx({ x: -620, y: 0, w: 1240, h: 100, sound: 'ding' })]), 0);
    expect(hanging).toEqual([{ page: 0, x: 0, y: 0, w: 0.5, h: 0.057, sound: 'ding' }]);
  });

  it('uses each corner\'s own y for a rotated sfx, not its x', () => {
    // x and y differ, so a corner list that puts x where y belongs shows up:
    // a 200 x 100 box at (800, 100) turned 10 degrees covers y 100..233.21 and
    // x 782.64..996.96. Reading y from x gives a top of 800 (0.4561), so the
    // child would tap a spot 0.4 pages below the word.
    const comic = comicWith([sfx({ x: 800, y: 100, w: 200, h: 100, rotation: 10, sound: 'boom' })]);
    expect(soundSpots(comic, 0)).toEqual([
      { page: 0, x: 0.6312, y: 0.057, w: 0.1728, h: 0.0759, sound: 'boom' },
    ]);
  });

  it('has no keys other than page, x, y, w, h, sound', () => {
    const comic = comicWith([
      sfx({ x: 124, y: 877, w: 248, h: 175.4, sound: 'boom', art: 'burst', fill2: '#ff0000', text: 'BOOM!' }),
    ]);
    const json = JSON.parse(JSON.stringify(soundSpots(comic, 0)));
    expect(json).toEqual([{ page: 0, x: 0.1, y: 0.5, w: 0.2, h: 0.1, sound: 'boom' }]);
    expect(Object.keys(json[0])).toEqual(['page', 'x', 'y', 'w', 'h', 'sound']);
  });

  it('returns nothing for a page that is not there', () => {
    expect(soundSpots(comicWith([]), 7)).toEqual([]);
    expect(soundSpots(null, 0)).toEqual([]);
    expect(soundSpots({ page: { width: 1240, height: 1754 } }, 0)).toEqual([]);
  });
});

describe('cleanSpots', () => {
  const good = { page: 0, x: 0.1, y: 0.5, w: 0.2, h: 0.1, sound: 'boom' };

  it('drops unknown sounds, numbers out of range and things that are not spots', () => {
    const list = [
      good,
      { ...good, sound: 'moo' },
      { ...good, x: 2 },
      { ...good, y: -0.1 },
      { ...good, w: 'wide' },
      { ...good, page: -1 },
      'boom',
      null,
      [],
    ];
    expect(cleanSpots(list)).toEqual([good]);
  });

  it('keeps good spots unchanged', () => {
    const list = [
      good,
      { page: 2, x: 0, y: 0, w: 1, h: 1, sound: 'pop' },
      { page: 2, x: 0.25, y: 0.25, w: 0.5, h: 0.5, sound: 'whoosh' },
    ];
    expect(cleanSpots(list)).toEqual(list);
  });

  it('keeps at most 30 spots a page', () => {
    const list = [];
    for (let i = 0; i < 32; i++) list.push({ ...good, x: i / 100 });
    expect(cleanSpots(list)).toHaveLength(30);
  });

  it('takes anything that is not a list as no spots', () => {
    expect(cleanSpots(undefined)).toEqual([]);
    expect(cleanSpots({ sounds: [] })).toEqual([]);
  });
});

describe('one sound list', () => {
  it('uses the format module\'s SOUND_IDS, not a second copy', async () => {
    const look = await import('../../src/format/look.js');
    expect(SOUND_IDS).toBe(look.SOUND_IDS);
    expect(SOUND_IDS).toEqual(['boom', 'zap', 'crash', 'pow', 'whoosh', 'splat', 'ding', 'boing', 'zoom', 'pop']);
  });
});
