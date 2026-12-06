/**
 * The next episode keeps the page shape (page shapes piece 15).
 *
 * "Next episode" throws the pages away and starts a fresh cover with the same
 * cast. Before page shapes every comic was Tall, so keeping the shape was not a
 * question; now a Wide comic's episode 2 must be Wide too, or the child's
 * series would silently change shape halfway.
 */
import { describe, it, expect } from 'vitest';
import { nextEpisodeComic, nextEpisodeTitle } from '../../src/packages/export/episode.js';
import { createComic } from '../../src/format/comic.js';
import { PAGE_SIZES, shapeOf } from '../../src/format/shapes.js';

describe('nextEpisodeComic keeps the page size', () => {
  it('a Wide comic starts a Wide episode', () => {
    const wide = createComic('Wide one', 'wide');
    const next = nextEpisodeComic(wide);
    expect(next.page).toEqual({ width: 1760, height: 990 });
    expect(shapeOf(next.page)).toBe('wide');
  });

  it('a Square comic starts a Square episode', () => {
    const square = createComic('Square one', 'square');
    const next = nextEpisodeComic(square);
    expect(next.page).toEqual({ width: 1240, height: 1240 });
    expect(shapeOf(next.page)).toBe('square');
  });

  it('a Tall comic starts a Tall episode', () => {
    const tall = createComic('Tall one', 'tall');
    const next = nextEpisodeComic(tall);
    expect(next.page).toEqual({ width: 1240, height: 1754 });
    expect(shapeOf(next.page)).toBe('tall');
  });

  it('copies the page size rather than sharing it', () => {
    const wide = createComic('Wide one', 'wide');
    const next = nextEpisodeComic(wide);
    next.page.width = 1;
    expect(wide.page).toEqual(PAGE_SIZES.wide);
  });

  it('still numbers the title and keeps the cast', () => {
    const wide = createComic('Wide one', 'wide');
    wide.characters = [{ id: 'char_mia', name: 'Mia', style: 'blocky', parts: {}, colors: {} }];
    const next = nextEpisodeComic(wide);
    expect(next.title).toBe(nextEpisodeTitle('Wide one'));
    expect(next.title).toBe('Wide one 2');
    expect(next.characters).toHaveLength(1);
    expect(next.characters[0].name).toBe('Mia');
    expect(next.pages).toHaveLength(1);
    expect(next.pages[0].kind).toBe('cover');
  });
});
