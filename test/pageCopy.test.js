import { describe, it, expect } from 'vitest';
import { duplicatePage } from '../src/core/pageCopy.js';
import { createComic, createPage, createObject, validateComic } from '../src/format/comic.js';

describe('duplicatePage', () => {
  it('copies everything with new ids and keeps panel links', () => {
    const page = createPage('story', '2');
    page.panels = [{ id: 'panel_a', x: 0, y: 0, w: 100, h: 100 }];
    page.objects = [createObject('caption', { text: 'Hi', panelId: 'panel_a' }), createObject('caption', { text: 'Yo' })];
    page.narration = 'Once';
    const copy = duplicatePage(page);
    expect(copy.id).not.toBe(page.id);
    expect(copy.panels[0].id).not.toBe('panel_a');
    expect(copy.objects[0].panelId).toBe(copy.panels[0].id);
    expect(copy.objects[1].panelId).toBe(null);
    expect(copy.objects.map((o) => o.text)).toEqual(['Hi', 'Yo']);
    expect(new Set([...page.objects, ...copy.objects].map((o) => o.id)).size).toBe(4);
    expect(copy.narration).toBe('Once');
    expect(page.panels[0].id).toBe('panel_a'); // the original is untouched
    const comic = createComic();
    comic.pages.push(page, copy);
    expect(validateComic(comic).ok).toBe(true);
  });
});
