import { describe, it, expect } from 'vitest';
import { Editor } from '../../src/core/editor.js';
import { addObject } from '../../src/core/edits.js';
import { LIMITS, createComic, createObject, createPage } from '../../src/format/comic.js';
import { panelsForLayout } from '../../src/packages/panels/layouts.js';
import { carryBox, copyToNewPage, copyToNextPanel, nextFrameOf } from '../../src/packages/mychars/nextPanel.js';

/** Three saved panels: one on top, two under it, read 1 -> 2 -> 3. */
const PANELS = [
  { id: 'p1', x: 100, y: 100, w: 1000, h: 600 },
  { id: 'p2', x: 100, y: 760, w: 490, h: 600 },
  { id: 'p3', x: 610, y: 760, w: 490, h: 600 },
];

const heroCharacter = (comic, id = 'char_hero') => {
  comic.characters.push({ id, name: 'Hero', poses: [] });
  return id;
};

/** A comic whose single story page has the three saved panels above. */
function threePanelPage() {
  const comic = createComic('t');
  const page = createPage('story', '3');
  page.panels = PANELS.map((p) => ({ ...p }));
  comic.pages.push(page);
  return { comic, page };
}

/** A character object standing in panel 1: 300 wide, 400 tall, 100 above the floor. */
function heroIn(comic, props = {}) {
  const characterId = heroCharacter(comic);
  return createObject('character', {
    characterId,
    expression: 'standing',
    x: 200,
    y: 200,
    w: 300,
    h: 400,
    panelId: 'p1',
    ...props,
  });
}

/** An editor showing the story page, with the object already on it. */
function editorWith(comic, page, object) {
  const editor = new Editor({ comic });
  editor.setCurrentPage(page.id);
  editor.stack.execute(addObject(comic, page.id, object));
  return editor;
}

describe('nextFrameOf', () => {
  it('moves through the panels in reading order', () => {
    const { comic, page } = threePanelPage();
    const object = heroIn(comic);
    expect(nextFrameOf(comic, page, object)).toEqual({ frame: { ...PANELS[1] }, index: 1 });
    expect(nextFrameOf(comic, page, { ...object, x: 200, y: 800, panelId: 'p2' }))
      .toEqual({ frame: { ...PANELS[2] }, index: 2 });
  });

  it('follows the page, not the order the panels are listed in', () => {
    const { comic, page } = threePanelPage();
    // The same three panels, saved bottom-right first: the next one after the
    // top panel is still the bottom-left one.
    page.panels = [PANELS[2], PANELS[1], PANELS[0]].map((p) => ({ ...p }));
    const object = heroIn(comic);
    expect(nextFrameOf(comic, page, object)).toEqual({ frame: { ...PANELS[1] }, index: 1 });
  });

  it('follows the box, not a panelId left behind when the hero was dragged', () => {
    const { comic, page } = threePanelPage();
    // Placed in panel 1, then dragged down into panel 2 by hand: the object was
    // never re-paneled, so its panelId still says p1.
    const object = heroIn(comic, { x: 200, y: 800, panelId: 'p1' });
    expect(nextFrameOf(comic, page, object)).toEqual({ frame: { ...PANELS[2] }, index: 2 });
  });

  it('still trusts the panelId when the box fits no panel at all', () => {
    const { comic, page } = threePanelPage();
    // Hung over the line between two panels: frameOf wants 80% of the area, so
    // it finds none and the remembered panel is the only answer left.
    const object = heroIn(comic, { x: 100, y: 500, w: 1000, h: 400, panelId: 'p2' });
    expect(nextFrameOf(comic, page, object)).toEqual({ frame: { ...PANELS[2] }, index: 2 });
  });

  it('has nothing after the last panel', () => {
    const { comic, page } = threePanelPage();
    const object = heroIn(comic, { x: 700, y: 800, panelId: 'p3' });
    expect(nextFrameOf(comic, page, object)).toBeNull();
  });

  it('has nothing after a picture that is in no panel at all', () => {
    const { comic, page } = threePanelPage();
    const background = createObject('image', { assetHash: '0'.repeat(64), x: 0, y: 0, w: 1240, h: 1754 });
    expect(nextFrameOf(comic, page, background)).toBeNull();
  });

  it('finds the frames of a page that only has a layout', () => {
    const comic = createComic('t');
    const page = createPage('story', '3');
    comic.pages.push(page);
    const frames = panelsForLayout('3', comic.page, { titleBar: false, storyText: true });
    const object = heroIn(comic, {
      x: frames[0].x + 10,
      y: frames[0].y + 10,
      w: 300,
      h: 400,
      panelId: null,
    });
    const next = nextFrameOf(comic, page, object);
    expect(next).toEqual({ frame: { id: null, ...frames[1] }, index: 1 });
  });

  it('uses the box a turned object really covers', () => {
    const { comic, page } = threePanelPage();
    // Turned right round, x/y is the far corner: only the turned box is
    // inside panel 1, so the raw x/y would find no panel.
    const object = heroIn(comic, { x: 900, y: 500, w: 300, h: 400, rotation: 180 });
    expect(nextFrameOf(comic, page, object)).toEqual({ frame: { ...PANELS[1] }, index: 1 });
  });
});

describe('carryBox', () => {
  it('keeps the size, the left offset and the feet gap', () => {
    const { comic } = threePanelPage();
    const object = heroIn(comic);
    expect(carryBox(object, PANELS[0], PANELS[1])).toEqual({
      x: 200,
      y: 860,
      w: 300,
      h: 400,
      panelId: 'p2',
    });
  });

  it('shrinks a copy that would not fit, shape kept', () => {
    const { comic } = threePanelPage();
    // 200 from the left plus 300 wide is 500 in a panel that is 490 wide.
    const object = heroIn(comic, { x: 300 });
    const box = carryBox(object, PANELS[0], PANELS[1]);
    expect(box.w).toBe(294);
    expect(box.h).toBe(392);
    expect(box.x).toBe(296);
    // The feet stay the same gap above the floor, shrunk with the copy.
    expect(box.y + box.h).toBe(1262);
    expect(box.w / box.h).toBeCloseTo(300 / 400, 3);
  });

  it('keeps a turned hero its own size', () => {
    const { comic } = threePanelPage();
    // 80 x 80 turned right round in panel 1: x/y is the far corner, so the box
    // it covers is (0, 0) - (80, 80) in a 100 x 100 panel. Turned about that
    // far corner, a naive left offset of 80 would halve it; the copy stays 80.
    const object = heroIn(comic, { x: 80, y: 80, w: 80, h: 80, rotation: 180 });
    const box = carryBox(object, { id: 'p1', x: 0, y: 0, w: 100, h: 100 },
      { id: 'p2', x: 100, y: 0, w: 100, h: 100 });
    expect(box.w).toBe(80);
    expect(box.h).toBe(80);
    // Its turned box lands exactly where it stood in the first panel.
    expect(box.x).toBe(180);
    expect(box.y).toBe(80);
  });

  it('never leaves a copy hanging outside the panel', () => {
    const { comic } = threePanelPage();
    const object = heroIn(comic, { w: 1200, h: 1200, x: 950, y: 40 });
    const box = carryBox(object, PANELS[0], { id: null, x: 100, y: 760, w: 200, h: 150 });
    expect(box.w).toBeLessThanOrEqual(200);
    expect(box.h).toBeLessThanOrEqual(150);
    expect(box.x).toBeGreaterThanOrEqual(100);
    expect(box.y).toBeGreaterThanOrEqual(760);
    expect(box.x + box.w).toBeLessThanOrEqual(300);
    expect(box.y + box.h).toBeLessThanOrEqual(910);
    // A layout frame has no id, so the copy has no panelId either.
    expect(box.panelId).toBeNull();
  });
});

describe('copyToNextPanel', () => {
  it('puts a copy in the next panel in one undo step', () => {
    const { comic, page } = threePanelPage();
    const object = heroIn(comic);
    const editor = editorWith(comic, page, object);
    const steps = editor.stack.done.length;

    const result = copyToNextPanel(editor, object.id);

    expect(result.atEnd).toBeUndefined();
    const copy = result.object;
    expect(copy.id).not.toBe(object.id);
    expect(copy.characterId).toBe(object.characterId);
    expect(copy.expression).toBe(object.expression);
    expect(copy.flipX).toBe(object.flipX);
    expect(copy).toMatchObject({ x: 200, y: 860, w: 300, h: 400, panelId: 'p2' });
    expect(page.objects).toHaveLength(2);
    expect(editor.selection).toEqual([copy.id]);
    expect(editor.stack.done).toHaveLength(steps + 1);
    expect(editor.stack.done[editor.stack.done.length - 1].label).toBe('next panel');
  });

  it('takes the copy away again with one undo', () => {
    const { comic, page } = threePanelPage();
    const object = heroIn(comic);
    const editor = editorWith(comic, page, object);
    const copy = copyToNextPanel(editor, object.id).object;

    editor.stack.undo();

    expect(page.objects).toHaveLength(1);
    expect(page.objects.some((o) => o.id === copy.id)).toBe(false);
    expect(editor.selection).not.toContain(copy.id);
  });

  it('adds nothing at the last panel', () => {
    const { comic, page } = threePanelPage();
    const object = heroIn(comic, { x: 700, y: 800, panelId: 'p3' });
    const editor = editorWith(comic, page, object);
    const steps = editor.stack.done.length;

    expect(copyToNextPanel(editor, object.id)).toEqual({ atEnd: true });
    expect(page.objects).toHaveLength(1);
    expect(editor.stack.done).toHaveLength(steps);
  });

  it('works on a page whose panels are only its layout', () => {
    const comic = createComic('t');
    const page = createPage('story', '3');
    comic.pages.push(page);
    const frames = panelsForLayout('3', comic.page, { titleBar: false, storyText: true });
    const object = heroIn(comic, {
      x: frames[0].x + 20,
      y: frames[0].y + 20,
      w: 200,
      h: 300,
      panelId: null,
    });
    const editor = editorWith(comic, page, object);

    const copy = copyToNextPanel(editor, object.id).object;

    expect(copy.panelId).toBeNull();
    expect(copy.x).toBe(frames[1].x + 20);
    expect(copy.x + copy.w).toBeLessThanOrEqual(frames[1].x + frames[1].w);
    expect(copy.y + copy.h).toBeLessThanOrEqual(frames[1].y + frames[1].h);
    expect(copy.w).toBe(200);
    expect(copy.h).toBe(300);
    expect(page.objects).toHaveLength(2);
  });

  it('says so when the object is not on the page', () => {
    const { comic, page } = threePanelPage();
    const editor = editorWith(comic, page, heroIn(comic));
    expect(() => copyToNextPanel(editor, 'obj_ghost')).toThrow();
  });

  it('leaves the joined group behind with the object it came from', () => {
    const { comic, page } = threePanelPage();
    // A bubble that shares a joinId with the bubbles beside it: the copy is its
    // own thing, or a group of two would become a group of three and be drawn
    // with a connector of its own.
    const object = createObject('caption', { x: 200, y: 200, w: 300, h: 400, panelId: 'p1', joinId: 'join-1' });
    const editor = editorWith(comic, page, object);

    const copy = copyToNextPanel(editor, object.id).object;

    expect(object.joinId).toBe('join-1');
    expect(copy.joinId).toBeUndefined();
  });
});

describe('copyToNewPage', () => {
  it('adds the page and the copy in its first panel, in ONE undo step', () => {
    const { comic, page } = threePanelPage();
    const object = heroIn(comic, { x: 700, y: 800, panelId: 'p3' });
    const editor = editorWith(comic, page, object);
    const steps = editor.stack.done.length;
    const pages = comic.pages.length;

    const made = copyToNewPage(editor, object.id);

    expect(comic.pages).toHaveLength(pages + 1);
    // Right after the page the hero came from.
    expect(comic.pages[comic.pages.findIndex((p) => p.id === page.id) + 1].id).toBe(made.page.id);
    const copy = made.object;
    expect(copy.characterId).toBe(object.characterId);
    expect(made.page.objects).toHaveLength(1);
    expect(made.page.objects[0].id).toBe(copy.id);
    // The first panel of a fresh page is one layout frame, with no id.
    expect(copy.panelId).toBeNull();
    expect(copy.w).toBe(object.w);
    expect(copy.h).toBe(object.h);
    // It is the selected thing, and the editor is showing its page.
    expect(editor.currentPageId).toBe(made.page.id);
    expect(editor.selection).toEqual([copy.id]);
    // One step, labelled as the one the child asked for.
    expect(editor.stack.done).toHaveLength(steps + 1);
    expect(editor.stack.done[editor.stack.done.length - 1].label).toBe('next panel');

    editor.stack.undo();
    expect(comic.pages).toHaveLength(pages);
    expect(page.objects.some((o) => o.id === copy.id)).toBe(false);
  });

  it('adds nothing at all when the comic is full of pages', () => {
    const { comic, page } = threePanelPage();
    const object = heroIn(comic, { x: 700, y: 800, panelId: 'p3' });
    // The comic is already at its page limit.
    while (comic.pages.length < LIMITS.maxPages) {
      const extra = createPage('story', '1');
      comic.pages.push(extra);
    }
    const editor = editorWith(comic, page, object);
    const steps = editor.stack.done.length;
    const before = comic.pages.length;

    expect(() => copyToNewPage(editor, object.id)).toThrow(/up to \d+ pages/);

    expect(comic.pages).toHaveLength(before);
    expect(editor.stack.done).toHaveLength(steps);
    expect(page.objects).toHaveLength(1);
  });
});
