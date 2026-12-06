import { describe, it, expect, beforeEach } from 'vitest';
import {
  APP_MARKER_PREFIX, clipboardPicture, hasAppMarker, fitInBox, pastePlace, panelForPaste, rememberPanel, rememberedPanel,
  forgetPanels, noteObjectsFallbackPasted, objectsFallbackPasted,
} from '../../src/packages/images/paste.js';
import { placeOnPage } from '../../src/packages/images/resize.js';

const file = (type) => ({ type, name: `x.${type.split('/')[1]}` });
const item = (f, kind = 'file') => ({ kind, type: f.type, getAsFile: () => (kind === 'file' ? f : null) });

describe('clipboardPicture', () => {
  it('takes the first png or jpeg', () => {
    const png = file('image/png');
    expect(clipboardPicture({ items: [item({ type: 'text/plain' }, 'string'), item(file('image/gif')), item(png)] })).toBe(png);
    const jpeg = file('image/jpeg');
    expect(clipboardPicture({ items: [], files: [file('image/webp'), jpeg] })).toBe(jpeg);
  });
  it('refuses anything else', () => {
    expect(clipboardPicture({ items: [item(file('image/svg+xml'))], files: [] })).toBeNull();
    expect(clipboardPicture(null)).toBeNull();
    expect(clipboardPicture(undefined)).toBeNull();
  });
});

describe('hasAppMarker', () => {
  it('spots the app\'s own copy', () => {
    expect(APP_MARKER_PREFIX).toBe('comic-studio:objects:');
    expect(hasAppMarker({ getData: (t) => (t === 'text/plain' ? 'comic-studio:objects:3' : '') })).toBe(true);
    expect(hasAppMarker({ getData: () => 'hello' })).toBe(false);
    expect(hasAppMarker({ getData: () => { throw new Error('no'); } })).toBe(false);
    expect(hasAppMarker(null)).toBe(false);
  });
});

describe('fitInBox and pastePlace', () => {
  it('fits inside the box, centred, keeping the shape', () => {
    expect(fitInBox(400, 300, { x: 100, y: 200, w: 800, h: 300 })).toEqual({ x: 300, y: 200, w: 400, h: 300 });
    expect(fitInBox(1600, 900, { x: 0, y: 0, w: 800, h: 600 })).toEqual({ x: 0, y: 75, w: 800, h: 450 });
    expect(fitInBox(100, 100, { x: 10, y: 10, w: 400, h: 200 })).toEqual({ x: 110, y: 10, w: 200, h: 200 });
  });
  it('goes in the panel, or on the page like the image tool', () => {
    const panel = { id: 'p1', x: 0, y: 0, w: 800, h: 600 };
    expect(pastePlace(1600, 900, { width: 1240, height: 1754 }, panel)).toEqual({ x: 0, y: 75, w: 800, h: 450, panelId: 'p1' });
    expect(pastePlace(1600, 900, { width: 1240, height: 1754 }, null)).toEqual({ ...placeOnPage(1600, 900, 1240, 1754), panelId: null });
  });
});

describe('panelForPaste and the remembered panel', () => {
  const p1 = { id: 'p1', x: 0, y: 0, w: 600, h: 400 };
  const p2 = { id: 'p2', x: 600, y: 0, w: 600, h: 400 };
  const page = { id: 'pg', panels: [p1, p2], objects: [] };
  beforeEach(() => forgetPanels());

  it('follows the one selected object', () => {
    expect(panelForPaste(page, [{ panelId: 'p2', x: 0, y: 0, w: 10, h: 10 }], null)).toBe(p2);
    expect(panelForPaste(page, [{ panelId: null, x: 650, y: 100, w: 100, h: 100 }], null)).toBe(p2);
  });
  it('falls back to the remembered panel, then the page', () => {
    const two = [{ panelId: 'p1', x: 0, y: 0, w: 1, h: 1 }, { panelId: 'p2', x: 0, y: 0, w: 1, h: 1 }];
    expect(panelForPaste(page, two, 'p1')).toBe(p1);
    expect(panelForPaste(page, [{ panelId: 'gone', x: 5000, y: 5000, w: 1, h: 1 }], 'p2')).toBe(p2);
    expect(panelForPaste(page, [], 'zz')).toBeNull();
    expect(panelForPaste({ id: 'x', objects: [] }, [], 'p1')).toBeNull();
  });
  it('remembers one panel per page, in memory only', () => {
    expect(rememberedPanel('pg')).toBeNull();
    rememberPanel('pg', 'p1');
    expect(rememberedPanel('pg')).toBe('p1');
    rememberPanel('pg', null);
    expect(rememberedPanel('pg')).toBeNull();
    rememberPanel('pg', 'p2');
    forgetPanels();
    expect(rememberedPanel('pg')).toBeNull();
  });
});

describe('the objects fallback flag (QA fix for ai-3)', () => {
  // The objects package pastes after 100 ms when no 'paste' event arrives, and
  // a real paste for that same keypress may still turn up late. The flag is
  // what stops both packages pasting for one Ctrl+V, so both sides must see
  // the same value and a new keypress must clear it.
  beforeEach(() => noteObjectsFallbackPasted(false));

  it('is off until the fallback pasted, and off again for the next keypress', () => {
    expect(objectsFallbackPasted()).toBe(false);
    noteObjectsFallbackPasted(true);
    expect(objectsFallbackPasted()).toBe(true);
    noteObjectsFallbackPasted(false); // what the next Ctrl+V keydown does first
    expect(objectsFallbackPasted()).toBe(false);
  });

  it('takes only a real true as "pasted"', () => {
    noteObjectsFallbackPasted(true);
    noteObjectsFallbackPasted(undefined);
    expect(objectsFallbackPasted()).toBe(false);
  });
});
