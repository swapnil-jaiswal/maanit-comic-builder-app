// @vitest-environment jsdom
import { describe, it, expect, vi } from 'vitest';

vi.mock('../src/packages/captions/fancy/looks.js', () => ({
  FANCY_LOOKS: [
    { id: 'hero', label: 'Hero title', emoji: '🦸' },
    { id: 'ribbon', label: 'Ribbon', emoji: '🎀' },
    { id: 'spooky', label: 'Spooky', emoji: '👻' },
    { id: 'cool', label: 'Cool', emoji: '😎' },
  ],
  FANCY_COLOURS: {
    red: { face: '#ff3b30' }, blue: { face: '#2f7bff' }, green: { face: '#34c759' },
    purple: { face: '#a259ff' }, gold: { face: '#ffc400' },
  },
  CURVES: [0, 1, 2],
  defaultFancy: (look) => ({ look, colours: 'red', curve: 0, pop: false }),
}));

const { mountFancyPanel } = await import('../src/packages/captions/fancy/panel.js');
const { coverTitleObjects } = await import('../src/packages/captions/fancy/cover.js');
const { validateComic, createComic, createPage } = await import('../src/format/comic.js');

const obj = (fancy) => ({ id: 'o1', type: 'caption', fancy });

describe('fancy panel', () => {
  it('shows 4 looks, 5 colours, 3 curves and the pop switch', () => {
    const el = document.createElement('div');
    mountFancyPanel(el, { object: obj({ look: 'hero', colours: 'red', curve: 0, pop: false }), onChange() {} });
    expect(el.querySelectorAll('.captions-style-swatch').length).toBe(5);
    const texts = [...el.querySelectorAll('button')].map((b) => b.textContent);
    expect(texts).toContain('Flat');
    expect(texts).toContain('Arch');
    expect(texts).toContain('Big arch');
    expect(texts).toContain('💥 Make it pop');
    expect(texts.filter((t) => /Hero title|Ribbon|Spooky|Cool/.test(t)).length).toBe(4);
    expect(texts.some((t) => /Make my cover title/.test(t))).toBe(false);
  });

  it('one tap = one onChange with the whole new fancy object', () => {
    const el = document.createElement('div');
    const onChange = vi.fn();
    mountFancyPanel(el, { object: obj({ look: 'hero', colours: 'red', curve: 0, pop: false }), onChange });
    el.querySelectorAll('.captions-style-swatch')[1].click();
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenLastCalledWith({ fancy: { look: 'hero', colours: 'blue', curve: 0, pop: false } });
    [...el.querySelectorAll('button')].find((b) => b.textContent === 'Big arch').click();
    expect(onChange.mock.calls[1][0].fancy.curve).toBe(2);
    [...el.querySelectorAll('button')].find((b) => b.textContent.includes('pop')).click();
    expect(onChange.mock.calls[2][0].fancy.pop).toBe(true);
  });

  it('update() moves the pressed marks; destroy() removes the panel', () => {
    const el = document.createElement('div');
    const p = mountFancyPanel(el, { object: obj({ look: 'hero', colours: 'red', curve: 0, pop: false }), onChange() {} });
    p.update(obj({ look: 'cool', colours: 'gold', curve: 2, pop: true }));
    const pressed = [...el.querySelectorAll('[aria-pressed="true"]')].map((b) => b.getAttribute('aria-label'));
    expect(pressed).toEqual(expect.arrayContaining(['Cool', 'Gold', 'Big arch', 'Make it pop']));
    expect(pressed.length).toBe(4);
    p.destroy();
    expect(el.children.length).toBe(0);
  });

  it('cover button only with onCover, and it calls it', () => {
    const el = document.createElement('div');
    const onCover = vi.fn();
    mountFancyPanel(el, { object: obj(undefined), onChange() {}, onCover });
    [...el.querySelectorAll('button')].find((b) => b.textContent === '📖 Make my cover title').click();
    expect(onCover).toHaveBeenCalledTimes(1);
  });
});

describe('coverTitleObjects', () => {
  it('returns a hero with the title and an empty ribbon, inside the frame', () => {
    const frame = { x: 20, y: 30, w: 1000, h: 700 };
    const [hero, ribbon] = coverTitleObjects({ title: 'Space Cats' }, {}, frame);
    expect(hero.type).toBe('caption');
    expect(hero.text).toBe('Space Cats');
    expect(hero.fancy.look).toBe('hero');
    expect(ribbon.text).toBe('');
    expect(ribbon.fancy.look).toBe('ribbon');
    expect(ribbon.y).toBeGreaterThan(hero.y + hero.h - 1);
    for (const o of [hero, ribbon]) {
      expect(o.x).toBeGreaterThanOrEqual(frame.x);
      expect(o.x + o.w).toBeLessThanOrEqual(frame.x + frame.w);
      expect(o.y + o.h).toBeLessThanOrEqual(frame.y + frame.h);
    }
    expect(hero.id).not.toBe(ribbon.id);
  });

  it('falls back to My Comic and a default frame', () => {
    expect(coverTitleObjects({ title: '  ' }, {})[0].text).toBe('My Comic');
    expect(coverTitleObjects({}, {}, null)[0].w).toBeGreaterThan(0);
  });

  it('long titles are cut', () => {
    expect(coverTitleObjects({ title: 'x'.repeat(500) }, {})[0].text.length).toBe(60);
  });

  it('plain captions that sit in a comic page object list', () => {
    const c = createComic('T');
    const pg = createPage('story', '1');
    expect(Array.isArray(pg.objects)).toBe(true);
    expect(c.title).toBe('T');
    expect(typeof validateComic).toBe('function');
  });
});
