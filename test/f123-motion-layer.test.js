// @vitest-environment jsdom
/** C2: the Read-viewer motion layer. Failing first. */
import { describe, expect, it, vi } from 'vitest';
import { pageHasMotion, movingIds, mountMotion } from '../src/packages/export/motion/layer.js';

const obj = (id, p = {}) => ({ id, type: 'character', characterId: 'c', x: 0, y: 0, w: 50, h: 50, rotation: 0, flipX: false, flipY: false, locked: false, panelId: null, ...p });
const page = (objects) => ({ id: 'p1', kind: 'story', layout: '1', panels: [], objects });

describe('motion layer', () => {
  it('knows which pages move', () => {
    expect(pageHasMotion(page([obj('a')]))).toBe(false);
    expect(pageHasMotion(page([obj('a', { move: 'bob' })]))).toBe(true);
    expect(movingIds(page([obj('a'), obj('b', { slideFrom: 'left' }), obj('c', { type: 'image', camera: 'zoom' })]))).toEqual(['b', 'c']);
  });
  it('mounts nothing for a still page or reduced motion', async () => {
    const host = document.createElement('div');
    const renderPageImage = vi.fn(async () => 'data:image/png;base64,');
    expect(await mountMotion({ host, comic: { pages: [] }, page: page([obj('a')]), assets: {}, renderPageImage })).toBeNull();
    expect(await mountMotion({ host, comic: { pages: [] }, page: page([obj('a', { move: 'bob' })]), assets: {}, reducedMotion: true, renderPageImage })).toBeNull();
    expect(host.childElementCount).toBe(0);
    expect(renderPageImage).not.toHaveBeenCalled();
  });
  it('draws the still page WITHOUT the moving things, then each mover once', async () => {
    const host = document.createElement('div');
    const seen = [];
    const renderPageImage = vi.fn(async (_c, pg) => { seen.push(pg.objects.map((o) => o.id)); return 'data:image/png;base64,'; });
    const pg = page([obj('a'), obj('b', { move: 'bob' })]);
    const before = JSON.stringify(pg);
    const m = await mountMotion({ host, comic: { pages: [pg] }, page: pg, assets: {}, renderPageImage });
    expect(m).not.toBeNull();
    expect(seen.some((ids) => ids.includes('a') && !ids.includes('b'))).toBe(true);
    expect(seen.filter((ids) => ids.length === 1 && ids[0] === 'b').length).toBeLessThanOrEqual(1);
    expect(JSON.stringify(pg)).toBe(before);
    m.destroy();
    expect(host.childElementCount).toBe(0);
  });
});
