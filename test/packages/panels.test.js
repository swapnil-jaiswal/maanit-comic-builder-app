import { describe, expect, it } from 'vitest';
import {
  GUTTER,
  MARGIN,
  STORY_TEXT_HEIGHT,
  TITLE_BAR_HEIGHT,
  contentArea,
  panelsForLayout,
  previewFrames,
  reservesStoryText,
  storyTextBox,
} from '../../src/packages/panels/layouts.js';
import { applyLayout, defaultTitleText, normaliseTitleBar } from '../../src/packages/panels/apply.js';
import { createComic, createObject, createPage, validateComic } from '../../src/format/comic.js';
import { addObject, addPage } from '../../src/core/edits.js';
import { Editor } from '../../src/core/editor.js';

const PAGE = { width: 1240, height: 1754 };
const EPS = 1e-6;
const LAYOUTS = ['splash', '1', '2', '3', '4'];

/** @returns {Editor} an editor whose current page is a story page laid out as "1" */
function makeEditor() {
  const comic = createComic();
  const editor = new Editor({ comic });
  const page = createPage('story', '1');
  editor.stack.execute(addPage(comic, page));
  editor.setCurrentPage(page.id);
  return editor;
}

function overlap(a, b) {
  return a.x < b.x + b.w - EPS && b.x < a.x + a.w - EPS && a.y < b.y + b.h - EPS && b.y < a.y + a.h - EPS;
}

function gapBetween(a, b) {
  const gapX = Math.max(b.x - (a.x + a.w), a.x - (b.x + b.w));
  const gapY = Math.max(b.y - (a.y + a.h), a.y - (b.y + b.h));
  return Math.max(gapX, gapY);
}

function inside(page, r) {
  return r.x >= MARGIN - EPS && r.y >= MARGIN - EPS &&
    r.x + r.w <= page.width - MARGIN + EPS && r.y + r.h <= page.height - MARGIN + EPS;
}

describe('panel layout constants', () => {
  it('matches the plan', () => {
    expect(MARGIN).toBe(40);
    expect(GUTTER).toBe(30);
    expect(TITLE_BAR_HEIGHT).toBe(110);
    expect(STORY_TEXT_HEIGHT).toBe(420);
  });
});

describe('panelsForLayout', () => {
  it('gives the counted number of panels for every layout', () => {
    const counts = { splash: 1, 1: 1, 2: 2, 3: 3, 4: 4 };
    for (const layout of LAYOUTS) {
      expect(panelsForLayout(layout, PAGE, { titleBar: false, storyText: false })).toHaveLength(counts[layout]);
      expect(panelsForLayout(layout, PAGE, { titleBar: true, storyText: true })).toHaveLength(counts[layout]);
    }
  });

  it('keeps every panel inside the page margins, with and without the reserved blocks', () => {
    for (const layout of LAYOUTS) {
      for (const titleBar of [false, true]) {
        for (const storyText of [false, true]) {
          const rects = panelsForLayout(layout, PAGE, { titleBar, storyText });
          for (const r of rects) {
            expect(r.w).toBeGreaterThan(0);
            expect(r.h).toBeGreaterThan(0);
            expect(inside(PAGE, r)).toBe(true);
          }
        }
      }
    }
  });

  it('never overlaps two panels and always leaves a full gutter between them', () => {
    for (const layout of LAYOUTS) {
      for (const titleBar of [false, true]) {
        for (const storyText of [false, true]) {
          const rects = panelsForLayout(layout, PAGE, { titleBar, storyText });
          for (let i = 0; i < rects.length; i++) {
            for (let j = i + 1; j < rects.length; j++) {
              expect(overlap(rects[i], rects[j])).toBe(false);
              expect(gapBetween(rects[i], rects[j])).toBeGreaterThanOrEqual(GUTTER - EPS);
            }
          }
        }
      }
    }
  });

  it('fills the content area exactly: one row or one column adds up to the area', () => {
    for (const layout of LAYOUTS) {
      const area = contentArea(PAGE, { titleBar: false, storyText: false });
      const rects = panelsForLayout(layout, PAGE, { titleBar: false, storyText: false });
      const width = Math.max(...rects.map((r) => r.x + r.w));
      expect(width).toBeCloseTo(area.x + area.w, 6);
      expect(Math.min(...rects.map((r) => r.x))).toBeCloseTo(area.x, 6);
    }
  });

  it('starts below the title bar plus one gutter when there is a title bar', () => {
    const rects = panelsForLayout('4', PAGE, { titleBar: true, storyText: false });
    for (const r of rects) expect(r.y).toBeGreaterThanOrEqual(MARGIN + TITLE_BAR_HEIGHT + GUTTER - EPS);
  });

  it('stops one gutter above the story-text box when room is kept for text', () => {
    const box = storyTextBox(PAGE, '2');
    expect(box).not.toBeNull();
    const rects = panelsForLayout('2', PAGE, { titleBar: false, storyText: true });
    for (const r of rects) expect(r.y + r.h).toBeLessThanOrEqual(box.y - GUTTER + EPS);
  });

  it('gives a splash page the whole area and ignores storyText', () => {
    const withText = panelsForLayout('splash', PAGE, { titleBar: false, storyText: true });
    const withoutText = panelsForLayout('splash', PAGE, { titleBar: false, storyText: false });
    expect(withText).toEqual(withoutText);
    expect(withText[0]).toEqual({ x: MARGIN, y: MARGIN, w: PAGE.width - MARGIN * 2, h: PAGE.height - MARGIN * 2 });
  });

  it('still leaves the title bar out of a splash page', () => {
    const [panel] = panelsForLayout('splash', PAGE, { titleBar: true, storyText: false });
    expect(panel.y).toBe(MARGIN + TITLE_BAR_HEIGHT + GUTTER);
  });

  it('refuses an unknown layout', () => {
    expect(() => panelsForLayout('5', PAGE)).toThrow(/Unknown layout/);
  });
});

describe('storyTextBox', () => {
  it('is null for splash pages', () => {
    expect(storyTextBox(PAGE, 'splash')).toBeNull();
    expect(reservesStoryText('splash')).toBe(false);
    expect(reservesStoryText('3')).toBe(true);
  });

  it('sits above the bottom margin across the page width', () => {
    const box = storyTextBox(PAGE, '4');
    expect(box).toEqual({
      x: MARGIN,
      y: PAGE.height - MARGIN - STORY_TEXT_HEIGHT,
      w: PAGE.width - MARGIN * 2,
      h: STORY_TEXT_HEIGHT,
    });
  });
});

describe('contentArea', () => {
  it('removes the title bar and the story text blocks with one gutter each', () => {
    const area = contentArea(PAGE, { titleBar: true, storyText: true });
    expect(area.y).toBe(MARGIN + TITLE_BAR_HEIGHT + GUTTER);
    expect(area.y + area.h).toBe(PAGE.height - MARGIN - STORY_TEXT_HEIGHT - GUTTER);
  });
});

describe('previewFrames', () => {
  it('draws small versions of the same layouts, inside the button', () => {
    for (const layout of LAYOUTS) {
      const rects = previewFrames(layout);
      for (const r of rects) {
        expect(r.x).toBeGreaterThanOrEqual(0);
        expect(r.y).toBeGreaterThanOrEqual(0);
        expect(r.x + r.w).toBeLessThanOrEqual(100 + EPS);
        expect(r.y + r.h).toBeLessThanOrEqual(100 + EPS);
      }
    }
    expect(previewFrames('3')).toHaveLength(3);
  });
});

describe('normaliseTitleBar', () => {
  it('copies the title bar and fills in a default colour', () => {
    const source = { text: 'My page' };
    const out = normaliseTitleBar(source);
    expect(out).toEqual({ text: 'My page', color: '#ffcc00' });
    expect(out).not.toBe(source);
    expect(normaliseTitleBar(null)).toBeNull();
  });

  it('refuses a colour that is not #rrggbb', () => {
    expect(() => normaliseTitleBar({ text: 'x', color: 'red' })).toThrow(/not a colour/);
  });
});

describe('applyLayout', () => {
  it('saves real panels, keeps the comic valid and is undone by one undo', () => {
    const editor = makeEditor();
    const page = editor.currentPage;
    expect(page.panels).toEqual([]);

    const ids = applyLayout(editor, page.id, '3');
    expect(ids).toHaveLength(3);
    expect(page.layout).toBe('3');
    expect(page.panels).toHaveLength(3);
    expect(validateComic(editor.comic).ok).toBe(true);
    expect(editor.stack.canUndo).toBe(true);

    editor.stack.undo();
    expect(page.layout).toBe('1');
    expect(page.panels).toEqual([]);
    expect(validateComic(editor.comic).ok).toBe(true);
    // Only the page's own "add page" step is left, so the layout was one step.
    expect(editor.stack.undoLabel).toBe('add page');
  });

  it('lets go of objects whose panel no longer exists, and undo pins them back', () => {
    const editor = makeEditor();
    const page = editor.currentPage;
    const two = applyLayout(editor, page.id, '2');
    const caption = createObject('caption', { text: 'Hi', panelId: two[0] });
    editor.stack.execute(addObject(editor.comic, page.id, caption));
    const stepsAfterAdd = editor.stack.undoLabel;

    const four = applyLayout(editor, page.id, '4');
    const saved = page.objects.find((o) => o.id === caption.id);
    expect(saved.panelId).toBeNull();
    expect(validateComic(editor.comic).ok).toBe(true);

    editor.stack.undo();
    const back = page.objects.find((o) => o.id === caption.id);
    expect(back.panelId).toBe(two[0]);
    expect(page.panels.map((p) => p.id)).toEqual(two);
    expect(editor.stack.undoLabel).toBe(stepsAfterAdd);
    expect(four).toHaveLength(4);
  });

  it('adds the title bar and shrinks the panels to make room for it', () => {
    const editor = makeEditor();
    const page = editor.currentPage;
    applyLayout(editor, page.id, '1');
    const before = { ...page.panels[0] };

    applyLayout(editor, page.id, '1', { text: 'Space cats', color: '#7fd3ff' });
    expect(page.titleBar).toEqual({ text: 'Space cats', color: '#7fd3ff' });
    expect(page.panels[0].y).toBe(MARGIN + TITLE_BAR_HEIGHT + GUTTER);
    expect(page.panels[0].h).toBeLessThan(before.h);
    expect(validateComic(editor.comic).ok).toBe(true);
  });

  it('keeps the title bar when only the layout changes, and can turn it off', () => {
    const editor = makeEditor();
    const page = editor.currentPage;
    applyLayout(editor, page.id, '2', { text: 'Chapter one', color: '#ff8a80' });
    applyLayout(editor, page.id, '4');
    expect(page.titleBar).toEqual({ text: 'Chapter one', color: '#ff8a80' });

    applyLayout(editor, page.id, '4', null);
    expect(page.titleBar).toBeNull();
    expect(validateComic(editor.comic).ok).toBe(true);
  });

  it('gives every panel a fresh id each time', () => {
    const editor = makeEditor();
    const page = editor.currentPage;
    const first = applyLayout(editor, page.id, '2');
    const second = applyLayout(editor, page.id, '2');
    expect(second).not.toEqual(first);
    expect(new Set([...first, ...second]).size).toBe(4);
  });

  it('refuses an unknown layout and leaves the comic alone', () => {
    const editor = makeEditor();
    const page = editor.currentPage;
    expect(() => applyLayout(editor, page.id, '9')).toThrow(/Unknown layout/);
    expect(page.layout).toBe('1');
    expect(page.panels).toEqual([]);
  });

  it('names a new title bar after the page', () => {
    const editor = makeEditor();
    expect(defaultTitleText(editor.comic, editor.currentPageId)).toBe('Page 2');
    expect(defaultTitleText(editor.comic, editor.comic.pages[0].id)).toBe('Page 1');
  });
});
