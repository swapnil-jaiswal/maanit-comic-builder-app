/**
 * Piece C2-core: the 4-page adventure, the pure part.
 * Fails today: src/packages/storyboard/kit.js does not exist yet.
 *
 * Shapes assumed (the plan leaves them open): adventureBoard returns a
 * storyboard ({ panelsPerPage, beats }) with one beat per panel (1+3+3+2 = 9)
 * and no words; kitArt takes the comic's page objects and returns one array of
 * plain objects per page, backgrounds first, then the hero.
 */
import { describe, it, expect } from 'vitest';
import { createComic, createObject, createPage } from '../../src/format/comic.js';
import { pictureCharacter } from '../../src/packages/mychars/poses.js';
import { effectivePanels } from '../../src/packages/panels/effective.js';
import { readingOrder } from '../../src/packages/publish/panelOrder.js';
import {
  adventureBoard, kitArt, kitHeroOf, kitHeroes, kitPlaces, readableCastHero,
} from '../../src/packages/storyboard/kit.js';

const H = (c) => c.repeat(64);
const LAYOUTS = ['1', '3', '3', '2'];
const PANEL_COUNTS = [1, 3, 3, 2];

function kitComic() {
  const comic = createComic('test');
  comic.assets[H('a')] = { hash: H('a'), mime: 'image/png', width: 300, height: 600 };
  comic.assets[H('s')] = {
    hash: H('s'), mime: 'image/png', width: 1600, height: 1200, shelf: 'background', label: 'Hill', shelvedAt: '2026-12-10T10:00:00.000Z',
  };
  comic.characters.push(pictureCharacter({ id: 'char_hero', name: 'Robo', hash: H('a') }));
  comic.pages = LAYOUTS.map((layout, i) => createPage(i === 0 ? 'cover' : 'story', layout));
  return comic;
}

const options = { heroId: 'char_hero', settingHash: H('s') };

describe('adventureBoard', () => {
  it('plans 4 pages of 1, 3, 3 and 2 panels with no words in them', () => {
    const board = adventureBoard(options);
    expect(Array.isArray(board.beats)).toBe(true);
    expect(board.beats).toHaveLength(PANEL_COUNTS.reduce((a, b) => a + b, 0));
    for (const beat of board.beats) {
      expect(beat.what).toBe('');
      expect(beat.lines).toEqual([]);
    }
  });
});

describe('kitArt', () => {
  it('gives one list of objects for each of the 4 pages', () => {
    const comic = kitComic();
    const art = kitArt(comic, comic.pages, options);
    expect(art).toHaveLength(4);
  });

  it('puts the setting behind every panel: one background per panel, exactly the panel box', () => {
    const comic = kitComic();
    const art = kitArt(comic, comic.pages, options);
    comic.pages.forEach((page, i) => {
      const frames = effectivePanels(comic, page);
      const backgrounds = art[i].filter((o) => o.type === 'image' && o.assetHash === H('s'));
      expect(backgrounds).toHaveLength(PANEL_COUNTS[i]);
      const boxes = backgrounds.map((o) => `${o.x},${o.y},${o.w},${o.h}`).sort();
      const want = frames.map((f) => `${f.x},${f.y},${f.w},${f.h}`).sort();
      expect(boxes).toEqual(want);
    });
  });

  it('the hero stands once on each page, in the first panel in reading order', () => {
    const comic = kitComic();
    const art = kitArt(comic, comic.pages, options);
    comic.pages.forEach((page, i) => {
      const heroes = art[i].filter((o) => o.type === 'character' && o.characterId === 'char_hero');
      expect(heroes).toHaveLength(1);
      const frames = effectivePanels(comic, page);
      const first = frames[readingOrder(frames)[0]];
      const h = heroes[0];
      expect(h.x).toBeGreaterThanOrEqual(first.x);
      expect(h.y).toBeGreaterThanOrEqual(first.y);
      expect(h.x + h.w).toBeLessThanOrEqual(first.x + first.w);
      expect(h.y + h.h).toBeLessThanOrEqual(first.y + first.h);
    });
  });

  it('stacks the backgrounds below the hero on every page', () => {
    const comic = kitComic();
    const art = kitArt(comic, comic.pages, options);
    for (const objects of art) {
      const hero = objects.findIndex((o) => o.type === 'character');
      const lastBackground = objects.map((o) => o.assetHash === H('s')).lastIndexOf(true);
      expect(lastBackground).toBeGreaterThanOrEqual(0);
      expect(lastBackground).toBeLessThan(hero);
    }
  });

  it('puts no words anywhere', () => {
    const comic = kitComic();
    const art = kitArt(comic, comic.pages, options);
    for (const objects of art) {
      for (const o of objects) {
        expect(['caption', 'bubble']).not.toContain(o.type);
        expect(o.text || '').toBe('');
      }
    }
  });
});

describe('the picks have to be real (review C2-2)', () => {
  it('offers a picture character whose pose picture is in the comic', () => {
    const comic = kitComic();
    expect(kitHeroes(comic).map((one) => one.name)).toEqual(['Robo']);
  });

  it('leaves out a picture character whose pose picture was taken away', () => {
    const comic = kitComic();
    comic.characters.push(pictureCharacter({ id: 'char_ghost', name: 'Ghost', hash: H('z') }));
    expect(kitHeroes(comic).map((one) => one.name)).toEqual(['Robo']);
    expect(kitHeroOf(comic, 'char_ghost')).toBeNull();
  });

  it('draws the first pose that still has a picture, not just the first pose', () => {
    const comic = kitComic();
    const robo = comic.characters[0];
    robo.poses = [
      { name: 'gone', hash: H('q') },
      { name: 'standing', hash: H('a') },
    ];
    const hero = kitHeroOf(comic, 'char_hero');
    expect(hero).not.toBeNull();
    expect(hero.poseName).toBe('standing');
    const art = kitArt(comic, comic.pages, options);
    expect(art[0].filter((o) => o.type === 'character')).toHaveLength(1);
  });

  it('offers a My cast character only when its own picture can be read', () => {
    const readable = {
      castId: 'cast_1',
      name: 'Robo',
      poses: [{ name: 'standing', hash: H('a') }],
      assets: { [H('a')]: { mime: 'image/png', width: 300, height: 600 } },
    };
    expect(readableCastHero(readable)).toBe(true);
    expect(readableCastHero({ ...readable, assets: {} })).toBe(false);
    expect(readableCastHero({ ...readable, poses: [] })).toBe(false);
    expect(readableCastHero(null)).toBe(false);
  });
});

describe('the places the kit offers (review C2-4)', () => {
  const FRAME = { id: 'panel_1', x: 10, y: 20, w: 600, h: 800 };

  function placedComic() {
    const comic = createComic('test');
    comic.assets[H('s')] = {
      hash: H('s'), mime: 'image/png', width: 1600, height: 1200,
      shelf: 'background', label: 'Hill', shelvedAt: '2026-12-10T10:00:00.000Z',
    };
    // A background that is already in the comic, with nothing on a shelf.
    comic.assets[H('c')] = { hash: H('c'), mime: 'image/png', width: 800, height: 600 };
    // An object picture: not a background, however it was placed.
    comic.assets[H('o')] = { hash: H('o'), mime: 'image/png', width: 200, height: 200 };
    const page = createPage('story', '1');
    page.panels = [{ ...FRAME }];
    page.objects = [
      createObject('image', { assetHash: H('c'), x: FRAME.x, y: FRAME.y, w: FRAME.w, h: FRAME.h, panelId: FRAME.id }),
      createObject('image', { assetHash: H('o'), x: 100, y: 200, w: 150, h: 150, panelId: FRAME.id }),
      // A picture whose entry is gone cannot be a place.
      createObject('image', { assetHash: H('z'), x: FRAME.x, y: FRAME.y, w: FRAME.w, h: FRAME.h, panelId: FRAME.id }),
    ];
    comic.pages = [page];
    return comic;
  }

  it('lists the background shelf and the backgrounds already in this comic, by hash', () => {
    const places = kitPlaces(placedComic());
    expect(places.map((one) => one.hash)).toEqual([H('s'), H('c')]);
  });

  it('names the shelf picture and the one already in the comic', () => {
    const places = kitPlaces(placedComic());
    expect(places[0].label).toBe('Hill');
    expect(places[1].label).toBe('In this comic');
  });

  it('lists one picture once, even when it is on the shelf and drawn in the comic', () => {
    const comic = placedComic();
    const page = comic.pages[0];
    page.objects.push(createObject('image', {
      assetHash: H('s'), x: FRAME.x, y: FRAME.y, w: FRAME.w, h: FRAME.h, panelId: FRAME.id,
    }));
    expect(kitPlaces(comic).filter((one) => one.hash === H('s'))).toHaveLength(1);
  });

  it('keeps the shelf order and adds the comic backgrounds after it', () => {
    const comic = placedComic();
    comic.assets[H('t')] = {
      hash: H('t'), mime: 'image/png', width: 900, height: 700,
      shelf: 'background', label: 'Sea', shelvedAt: '2026-12-11T10:00:00.000Z',
    };
    expect(kitPlaces(comic).map((one) => one.label)).toEqual(['Sea', 'Hill', 'In this comic']);
  });

  it('offers nothing when the comic has no shelf and no background', () => {
    const comic = createComic('test');
    comic.pages = [createPage('story', '1')];
    expect(kitPlaces(comic)).toEqual([]);
  });
});
