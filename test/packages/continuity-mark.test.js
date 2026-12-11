import { describe, it, expect } from 'vitest';
import { createComic, createObject } from '../../src/format/comic.js';
import { MARK_TEXT, MARK_INSET, MARK_SIZE, continuedPanelIds, markPlace } from '../../src/packages/aipicture/continuity/mark.js';

const H1 = '0000000000000000000000000000000000000000000000000000000000000001';
const H2 = '0000000000000000000000000000000000000000000000000000000000000002';
function comic() {
  const c = createComic('t');
  const page = c.pages.find((p) => Array.isArray(p.panels) && p.panels.length) || c.pages[0];
  if (!page.panels || page.panels.length < 2) page.panels = [{ id: 'p1', x: 0, y: 0, w: 100, h: 100 }, { id: 'p2', x: 0, y: 100, w: 100, h: 100 }];
  const [a, b] = page.panels;
  for (const h of [H1, H2]) c.assets[h] = { hash: h, mime: 'image/png', width: 10, height: 10 };
  page.objects.push(createObject('image', { assetHash: H1, panelId: a.id }), createObject('image', { assetHash: H2, panelId: b.id }));
  return { c, page, a, b };
}

describe('the 🔗 mark', () => {
  it('only panels whose background was continued', () => {
    const { c, page, a } = comic();
    expect(continuedPanelIds(c, page).size).toBe(0);
    c.assets[H1].scene = { at: '2026-12-11T10:00:00.000Z', continued: true };
    c.assets[H2].scene = { at: '2026-12-11T10:00:00.000Z', continued: false };
    expect([...continuedPanelIds(c, page)]).toEqual([a.id]);
  });
  it('sits top-right inside the panel', () => {
    expect(markPlace({ x: 10, y: 20, w: 300, h: 200 })).toEqual({
      x: 10 + 300 - MARK_INSET - MARK_SIZE, y: 20 + MARK_INSET, size: MARK_SIZE, text: MARK_TEXT });
    expect(MARK_TEXT).toBe('🔗');
  });
  it('never in an export: export/pages.js does not import the mark', async () => {
    const fs = await import('node:fs');
    const src = fs.readFileSync(new URL('../../src/packages/export/pages.js', import.meta.url), 'utf8');
    expect(src).not.toMatch(/continuity\/mark/);
    const view = fs.readFileSync(new URL('../../src/canvas/view.js', import.meta.url), 'utf8');
    expect(view).toMatch(/continuity\/mark\.js/);
  });
});
