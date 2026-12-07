import { describe, expect, it } from 'vitest';
import {
  COLOUR_INSET,
  COLOUR_STROKE_WIDTH,
  isPanelColour,
  panelBox,
  panelColourStrokes,
  readPanelColour,
  applyPanelColour,
} from '../../src/packages/panels/colour.js';
import { applyLayout } from '../../src/packages/panels/apply.js';
import { createComic, createObject, createPage, validateComic } from '../../src/format/comic.js';
import { addObject, addPage } from '../../src/core/edits.js';
import { Editor } from '../../src/core/editor.js';
import { effectivePanels } from '../../src/packages/panels/effective.js';

/** @returns {Editor} an editor whose current page is a story page laid out as "2" */
function makeEditor() {
  const comic = createComic();
  const editor = new Editor({ comic });
  const page = createPage('story', '2');
  editor.stack.execute(addPage(comic, page));
  editor.setCurrentPage(page.id);
  return editor;
}

/**
 * An editor whose current page already has saved panels (so the frames are
 * exactly the boxes given here, however small).
 * @param {Array<{ id: string, x: number, y: number, w: number, h: number }>} panels
 * @returns {Editor}
 */
function makeEditorWithPanels(panels) {
  const comic = createComic();
  const editor = new Editor({ comic });
  const page = createPage('story', '2');
  page.panels = panels.map((panel) => ({ ...panel }));
  editor.stack.execute(addPage(comic, page));
  editor.setCurrentPage(page.id);
  return editor;
}

/** A panel colour object as the feature stores it, built by hand. */
function colourObject(panel, stroke) {
  return createObject('drawing', {
    x: panel.x + COLOUR_INSET,
    y: panel.y + COLOUR_INSET,
    w: panel.w - COLOUR_INSET * 2,
    h: panel.h - COLOUR_INSET * 2,
    locked: true,
    panelId: panel.id,
    strokes: stroke,
  });
}

describe('panelColourStrokes', () => {
  it('makes one closed filled rectangle for a plain colour', () => {
    const strokes = panelColourStrokes('#e53935');
    expect(strokes).toHaveLength(1);
    const [stroke] = strokes;
    expect(stroke.fill).toBe('#e53935');
    expect(stroke.color).toBe('#e53935');
    expect(stroke.width).toBe(COLOUR_STROKE_WIDTH);
    expect(stroke.points.slice(0, 2)).toEqual(stroke.points.slice(-2));
    // Four corners, closed back on the first: a rectangle, not a scribble.
    expect(stroke.points).toHaveLength(10);
  });

  it('makes a sky rectangle and a ground rectangle for sky and ground', () => {
    const strokes = panelColourStrokes('sky-ground');
    expect(strokes).toHaveLength(2);
    expect(strokes[0].fill).toBe('#81d4fa');
    expect(strokes[1].fill).toBe('#43a047');
    // The ground meets the sky exactly, so no page white shows between them.
    expect(strokes[0].points[5]).toBe(strokes[1].points[1]);
    for (const stroke of strokes) expect(stroke.points.slice(0, 2)).toEqual(stroke.points.slice(-2));
  });

  it('refuses a colour that is not #rrggbb', () => {
    expect(() => panelColourStrokes('red')).toThrow();
    expect(() => panelColourStrokes(null)).toThrow();
  });
});

describe('panelBox', () => {
  it('insets the fill just inside the frame line, so the line stays visible', () => {
    const box = panelBox({ id: 'p1', x: 40, y: 40, w: 500, h: 700 });
    expect(box).toEqual({ x: 40 + COLOUR_INSET, y: 40 + COLOUR_INSET, w: 500 - 2 * COLOUR_INSET, h: 700 - 2 * COLOUR_INSET });
    expect(COLOUR_INSET).toBeGreaterThan(4); // the frame's own line is 8 wide, centred
  });

  it('keeps a box of at least one unit on a small panel, instead of a broken one', () => {
    // The blocker: a panel 12 units or smaller made w or h zero, and a saved
    // comic with a zero-size object will not open ("This comic file is damaged").
    for (const side of [12, 8, 4, 2]) {
      const box = panelBox({ id: 'p1', x: 100, y: 100, w: side, h: side });
      expect(box.w, `w of a ${side}-unit panel`).toBeGreaterThanOrEqual(1);
      expect(box.h, `h of a ${side}-unit panel`).toBeGreaterThanOrEqual(1);
    }
    // A thin panel shrinks the inset only as much as it must.
    const thin = panelBox({ id: 'p1', x: 0, y: 0, w: 12, h: 700 });
    expect(thin.w).toBeGreaterThanOrEqual(1);
    expect(thin.h).toBeGreaterThan(688); // it still loses no more than the 6-unit inset
    // Whatever happens, the fill sits inside the frame, not over its line.
    const box = panelBox({ id: 'p1', x: 100, y: 100, w: 12, h: 12 });
    expect(box.x).toBeGreaterThanOrEqual(100);
    expect(box.y).toBeGreaterThanOrEqual(100);
    expect(box.x + box.w).toBeLessThanOrEqual(112);
    expect(box.y + box.h).toBeLessThanOrEqual(112);
  });
});

describe('isPanelColour', () => {
  it('recognises the object the feature stores, and nothing a child drew', () => {
    const panel = { id: 'panel_1', x: 40, y: 40, w: 500, h: 700 };
    const made = colourObject(panel, panelColourStrokes('#1e88e5'));
    expect(isPanelColour(made)).toBe(true);
    expect(isPanelColour(colourObject(panel, panelColourStrokes('sky-ground')))).toBe(true);
    // An ordinary drawing, even a locked one snapped to a panel, is not ours.
    const drawn = createObject('drawing', {
      locked: true,
      panelId: 'panel_1',
      strokes: [{ color: '#000000', width: 8, points: [0, 0, 900, 0, 900, 900, 0, 0] }],
    });
    expect(isPanelColour(drawn)).toBe(false);
    // Ours must stay tied to a panel and stay locked.
    expect(isPanelColour({ ...made, locked: false })).toBe(false);
    expect(isPanelColour({ ...made, panelId: null })).toBe(false);
    expect(isPanelColour({ ...made, type: 'image' })).toBe(false);
    expect(isPanelColour(null)).toBe(false);
  });
});

describe('readPanelColour', () => {
  it('says which colour a panel colour holds, for the popover to show', () => {
    const panel = { id: 'panel_1', x: 0, y: 0, w: 400, h: 400 };
    expect(readPanelColour(colourObject(panel, panelColourStrokes('#8e24aa')))).toEqual({ kind: 'single', colour: '#8e24aa' });
    expect(readPanelColour(colourObject(panel, panelColourStrokes('sky-ground')))).toEqual({ kind: 'sky-ground' });
    expect(readPanelColour(null)).toBeNull();
  });
});

describe('applyPanelColour', () => {
  it('adds one locked drawing at the back, tied to the chosen panel, in one undo step', () => {
    const editor = makeEditor();
    const page = editor.currentPage;
    const before = editor.stack.undoLabel;
    applyPanelColour(editor, page.id, 1, '#e53935');

    const objects = editor.currentPage.objects;
    expect(objects).toHaveLength(1);
    const added = objects[0];
    expect(added.type).toBe('drawing');
    expect(added.locked).toBe(true);
    const frames = effectivePanels(editor.comic, editor.currentPage);
    expect(added.panelId).toBe(frames[1].id);
    expect(isPanelColour(added)).toBe(true);
    // Undo is one step back to where the child was.
    editor.stack.undo();
    expect(editor.currentPage.objects).toHaveLength(0);
    expect(editor.stack.undoLabel).toBe(before);
  });

  it('saves the page panels when the page only had a layout, in the same undo step', () => {
    const editor = makeEditor();
    const page = editor.currentPage;
    expect(page.panels).toHaveLength(0);
    applyPanelColour(editor, page.id, 0, '#43a047');
    expect(editor.currentPage.panels).toHaveLength(2);
    expect(editor.currentPage.titleBar).toBeNull();
    editor.stack.undo();
    expect(editor.currentPage.panels).toHaveLength(0);
    expect(editor.currentPage.objects).toHaveLength(0);
  });

  it('goes to the back, under everything already on the page', () => {
    const editor = makeEditor();
    const page = editor.currentPage;
    const bubble = createObject('bubble', { x: 100, y: 100 });
    editor.stack.execute(addObject(editor.comic, page.id, bubble));
    applyPanelColour(editor, page.id, 0, '#fdd835');
    const objects = editor.currentPage.objects;
    expect(objects[0].type).toBe('drawing');
    expect(objects[1].id).toBe(bubble.id);
  });

  it('replaces the colour on a panel instead of adding a second one', () => {
    const editor = makeEditor();
    const page = editor.currentPage;
    applyPanelColour(editor, page.id, 0, '#e53935');
    const first = editor.currentPage.objects[0].id;
    applyPanelColour(editor, page.id, 1, '#1e88e5');
    applyPanelColour(editor, page.id, 0, 'sky-ground');
    const objects = editor.currentPage.objects;
    expect(objects).toHaveLength(2);
    expect(objects.find((o) => o.id === first).strokes).toHaveLength(2);
    expect(readPanelColour(objects.find((o) => o.id === first))).toEqual({ kind: 'sky-ground' });
    // Two colours on two panels, two undo steps back to nothing.
    editor.stack.undo();
    editor.stack.undo();
    expect(editor.currentPage.objects).toHaveLength(1);
    expect(readPanelColour(editor.currentPage.objects[0])).toEqual({ kind: 'single', colour: '#e53935' });
  });

  it('takes the colour away with "No colour" and leaves the panel alone', () => {
    const editor = makeEditor();
    const page = editor.currentPage;
    applyPanelColour(editor, page.id, 0, '#e53935');
    const panels = editor.currentPage.panels.length;
    applyPanelColour(editor, page.id, 0, null);
    expect(editor.currentPage.objects).toHaveLength(0);
    expect(editor.currentPage.panels).toHaveLength(panels);
    // Doing it again is harmless: nothing to remove, and still no undo step
    // that changes the comic's look.
    applyPanelColour(editor, page.id, 0, null);
    expect(editor.currentPage.objects).toHaveLength(0);
    editor.stack.undo();
    expect(editor.currentPage.objects).toHaveLength(1);
  });

  it('refuses a panel the page does not have', () => {
    const editor = makeEditor();
    expect(() => applyPanelColour(editor, editor.currentPageId, 9, '#e53935')).toThrow();
  });

  it('writes a comic the format still accepts, and that survives a save and open', () => {
    const editor = makeEditor();
    const pageId = editor.currentPageId;
    applyPanelColour(editor, pageId, 0, 'sky-ground');
    const saved = JSON.parse(JSON.stringify(editor.comic));
    const check = validateComic(saved);
    expect(check.errors).toEqual([]);
    expect(check.ok).toBe(true);
    const reopened = new Editor({ comic: saved });
    reopened.setCurrentPage(pageId);
    expect(reopened.currentPage.objects).toHaveLength(1);
    expect(isPanelColour(reopened.currentPage.objects[0])).toBe(true);
  });
});

describe('a panel too small to colour (blocker)', () => {
  it('refuses a panel too small to hold a fill, in plain words, before changing anything', () => {
    const editor = makeEditorWithPanels([{ id: 'panel_dot', x: 100, y: 100, w: 3, h: 3 }]);
    const before = editor.stack.undoLabel;
    expect(() => applyPanelColour(editor, editor.currentPageId, 0, '#e53935')).toThrow(/too small to colour/i);
    // No object, no saved panels, no undo step: nothing happened at all.
    expect(editor.currentPage.objects).toHaveLength(0);
    expect(editor.currentPage.panels).toEqual([{ id: 'panel_dot', x: 100, y: 100, w: 3, h: 3 }]);
    expect(editor.stack.undoLabel).toBe(before);
  });

  it('colours a 12-unit panel, and the saved file still opens (the real round trip)', () => {
    const editor = makeEditorWithPanels([
      { id: 'panel_tiny', x: 100, y: 100, w: 12, h: 12 },
      { id: 'panel_big', x: 40, y: 300, w: 900, h: 600 },
    ]);
    const pageId = editor.currentPageId;
    // The blocker: this used to write a colour box of 0 x 0, which saved fine
    // and then made the whole file "damaged" on the next open.
    applyPanelColour(editor, pageId, 0, '#1e88e5');
    const tiny = editor.currentPage.objects[0];
    expect(tiny.panelId).toBe('panel_tiny');
    expect(tiny.w).toBeGreaterThanOrEqual(1);
    expect(tiny.h).toBeGreaterThanOrEqual(1);
    expect(tiny.x).toBeGreaterThanOrEqual(100);
    expect(tiny.y).toBeGreaterThanOrEqual(100);
    expect(tiny.x + tiny.w).toBeLessThanOrEqual(112);
    expect(tiny.y + tiny.h).toBeLessThanOrEqual(112);

    const saved = JSON.parse(JSON.stringify(editor.comic));
    expect(validateComic(saved).errors).toEqual([]);
    expect(saved.pages.find((p) => p.id === pageId).panels[0])
      .toEqual({ id: 'panel_tiny', x: 100, y: 100, w: 12, h: 12 });
    const reopened = new Editor({ comic: saved });
    reopened.setCurrentPage(pageId);
    expect(reopened.currentPage.objects).toHaveLength(1);
    expect(isPanelColour(reopened.currentPage.objects[0])).toBe(true);
  });
});

describe('applyLayout keeps panel colours fitted', () => {
  it('moves the colour with its panel when the layout changes', () => {
    const editor = makeEditor();
    const page = editor.currentPage;
    applyPanelColour(editor, page.id, 0, '#e53935');
    const colourId = editor.currentPage.objects[0].id;
    applyLayout(editor, page.id, '4');

    const objects = editor.currentPage.objects;
    expect(objects).toHaveLength(1);
    const colour = objects.find((o) => o.id === colourId);
    const frames = effectivePanels(editor.comic, editor.currentPage);
    // Still tied to a real panel of the page, and its box is that panel's box.
    expect(frames.map((f) => f.id)).toContain(colour.panelId);
    const frame = frames.find((f) => f.id === colour.panelId);
    expect(colour.x).toBe(frame.x + COLOUR_INSET);
    expect(colour.w).toBe(frame.w - COLOUR_INSET * 2);
    expect(readPanelColour(colour)).toEqual({ kind: 'single', colour: '#e53935' });
  });

  it('removes a colour whose panel is gone, in the same undo step', () => {
    const editor = makeEditor();
    const page = editor.currentPage;
    applyPanelColour(editor, page.id, 1, '#1e88e5');
    applyLayout(editor, page.id, '1');
    expect(editor.currentPage.objects).toHaveLength(0);
    // One undo brings the colour and its two-panel layout back together.
    editor.stack.undo();
    expect(editor.currentPage.layout).toBe('2');
    expect(editor.currentPage.objects).toHaveLength(1);
    expect(isPanelColour(editor.currentPage.objects[0])).toBe(true);
  });

  it('leaves a colour that is not ours on its old panel id path alone', () => {
    const editor = makeEditor();
    const page = editor.currentPage;
    const drawing = createObject('drawing', {
      locked: true,
      strokes: [{ color: '#000000', width: 8, points: [0, 0, 300, 0, 300, 300, 0, 0] }],
    });
    editor.stack.execute(addObject(editor.comic, page.id, drawing));
    applyLayout(editor, page.id, '3');
    const kept = editor.currentPage.objects.find((o) => o.id === drawing.id);
    expect(kept.panelId).toBeNull();
  });
});
