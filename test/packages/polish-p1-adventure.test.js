/**
 * Polish P1, item 1: the 4-page adventure puts the hero in EVERY panel.
 * Fails on main: kitArt puts the hero only in the first panel of each page.
 *
 * Wanted: one hero per panel (inside it, on top of that panel's background);
 * on every page with 2+ panels exactly one hero is mirrored (flipX true, the
 * second in reading order) and the rest are not; on every page with 3 panels
 * one hero (the third in reading order) is clearly bigger than the first, and
 * still inside its panel. The cover (1 panel) has one hero, not mirrored.
 * The white band under the panels is the story-text strip and stays.
 */
import { describe, it, expect } from 'vitest';
import { createComic, createPage } from '../../src/format/comic.js';
import { pictureCharacter } from '../../src/packages/mychars/poses.js';
import { effectivePanels } from '../../src/packages/panels/effective.js';
import { readingOrder } from '../../src/packages/publish/panelOrder.js';
import { kitArt } from '../../src/packages/storyboard/kit.js';

const H = (c) => c.repeat(64);
const LAYOUTS = ['1', '3', '3', '2'];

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
const inside = (o, f) => o.x >= f.x && o.y >= f.y && o.x + o.w <= f.x + f.w + 0.5 && o.y + o.h <= f.y + f.h + 0.5;

/** The heroes of one page, matched to the panel they stand in, in reading order. */
function heroesByPanel(comic, page, objects) {
  const frames = effectivePanels(comic, page);
  const order = readingOrder(frames).map((i) => frames[i]);
  const heroes = objects.filter((o) => o.type === 'character' && o.characterId === 'char_hero');
  return order.map((frame) => ({ frame, heroes: heroes.filter((h) => inside(h, frame)) }));
}

describe('kitArt: the hero in every panel', () => {
  it('puts exactly one hero inside every panel of every page', () => {
    const comic = kitComic();
    const art = kitArt(comic, comic.pages, options);
    comic.pages.forEach((page, i) => {
      const rows = heroesByPanel(comic, page, art[i]);
      const all = art[i].filter((o) => o.type === 'character');
      expect(all).toHaveLength(rows.length);
      for (const row of rows) expect(row.heroes).toHaveLength(1);
    });
  });

  it('keeps every background below every hero', () => {
    const comic = kitComic();
    for (const objects of kitArt(comic, comic.pages, options)) {
      const firstHero = objects.findIndex((o) => o.type === 'character');
      const lastBack = objects.map((o) => o.assetHash === H('s')).lastIndexOf(true);
      expect(firstHero).toBeGreaterThan(lastBack);
    }
  });

  it('mirrors exactly one hero on every page with 2 or more panels (the second), none on the cover', () => {
    const comic = kitComic();
    const art = kitArt(comic, comic.pages, options);
    comic.pages.forEach((page, i) => {
      const rows = heroesByPanel(comic, page, art[i]);
      const flips = rows.map((r) => r.heroes[0].flipX === true);
      for (const r of rows) expect(typeof r.heroes[0].flipX).toBe('boolean');
      if (rows.length < 2) expect(flips).toEqual([false]);
      else {
        expect(flips.filter(Boolean)).toHaveLength(1);
        expect(flips[1]).toBe(true);
      }
    });
  });

  it('makes the hero clearly bigger in the third panel of a 3-panel page, still inside it and on its floor', () => {
    const comic = kitComic();
    const art = kitArt(comic, comic.pages, options);
    comic.pages.forEach((page, i) => {
      const rows = heroesByPanel(comic, page, art[i]);
      if (rows.length !== 3) return;
      const first = rows[0].heroes[0];
      const big = rows[2].heroes[0];
      expect(big.h).toBeGreaterThanOrEqual(first.h * 1.1);
      expect(inside(big, rows[2].frame)).toBe(true);
      // Same floor rule as every placed character: feet near the panel bottom.
      const floor = rows[2].frame.y + rows[2].frame.h;
      expect(floor - (big.y + big.h)).toBeLessThanOrEqual(rows[2].frame.h * 0.06);
    });
  });
});
