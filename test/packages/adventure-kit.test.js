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
import { createComic, createPage } from '../../src/format/comic.js';
import { pictureCharacter } from '../../src/packages/mychars/poses.js';
import { effectivePanels } from '../../src/packages/panels/effective.js';
import { readingOrder } from '../../src/packages/publish/panelOrder.js';
import { adventureBoard, kitArt } from '../../src/packages/storyboard/kit.js';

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
