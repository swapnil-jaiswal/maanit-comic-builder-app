import { describe, expect, it } from 'vitest';
import {
  DUPLICATE_OFFSET, SNAP_MARGIN, duplicateObject, duplicateObjects, pasteObjects, snapToPanel, flipPatch,
  clipboardNeeds, pasteable, pastedUses,
} from '../../src/packages/objects/ops.js';
import { createComic, createObject, createPage, validateComic } from '../../src/format/comic.js';
import { addObject, putCharacter } from '../../src/core/edits.js';
import { addAssetCommand } from '../../src/core/assetEdits.js';

const PAGE = { width: 1240, height: 1754 };

/** A plain object of the comic format, as ops.js receives it. */
function bubble(props = {}) {
  return createObject('bubble', { x: 100, y: 200, w: 300, h: 160, text: 'Hi!', ...props });
}

describe('duplicateObject', () => {
  it('keeps every field but gives a new id', () => {
    const original = bubble({ panelId: 'pnl_1', tail: { x: 40, y: 200 } });
    const copy = duplicateObject(original);
    expect(copy.id).not.toBe(original.id);
    expect(copy.type).toBe('bubble');
    expect(copy.text).toBe('Hi!');
    expect(copy.w).toBe(300);
    expect(copy.panelId).toBe('pnl_1');
  });

  it('moves the copy by the offset', () => {
    const copy = duplicateObject(bubble(), 30);
    expect(copy.x).toBe(130);
    expect(copy.y).toBe(230);
  });

  it('uses 30 page units by default', () => {
    const copy = duplicateObject(bubble());
    expect(DUPLICATE_OFFSET).toBe(30);
    expect(copy.x).toBe(130);
    expect(copy.y).toBe(230);
  });

  it('deep copies: changing the copy never changes the original', () => {
    const original = bubble({ tail: { x: 10, y: 20 }, strokes: [] });
    const copy = duplicateObject(original);
    copy.tail.x = 999;
    copy.text = 'changed';
    expect(original.tail.x).toBe(10);
    expect(original.text).toBe('Hi!');
  });

  it('stays on the page when the original sits near the bottom-right corner', () => {
    const original = bubble({ x: 1100, y: 1660, w: 200, h: 100 });
    const copy = duplicateObject(original, 30, PAGE);
    expect(copy.x).toBe(PAGE.width - 200);
    expect(copy.y).toBe(PAGE.height - 100);
    expect(copy.x + copy.w).toBeLessThanOrEqual(PAGE.width);
    expect(copy.y + copy.h).toBeLessThanOrEqual(PAGE.height);
  });

  it('never moves a copy off the top or left edge', () => {
    const copy = duplicateObject(bubble({ x: 0, y: 0 }), -30);
    expect(copy.x).toBe(0);
    expect(copy.y).toBe(0);
  });

  it('refuses to be given nothing', () => {
    expect(() => duplicateObject(null)).toThrow(TypeError);
  });
});

describe('snapToPanel', () => {
  const left = { id: 'pnl_left', x: 40, y: 40, w: 560, h: 700 };
  const right = { id: 'pnl_right', x: 640, y: 40, w: 560, h: 700 };

  it('picks the panel the object overlaps most', () => {
    const object = bubble({ x: 500, y: 100, w: 300, h: 200 });
    const patch = snapToPanel(object, [left, right]);
    expect(patch.panelId).toBe('pnl_right');
  });

  it('returns a patch that sits fully inside the panel, with the margin', () => {
    const object = bubble({ x: 700, y: 300, w: 300, h: 200 });
    const panel = right;
    const patch = snapToPanel(object, [left, panel]);
    expect(patch.panelId).toBe(panel.id);
    expect(patch.x).toBeGreaterThanOrEqual(panel.x + SNAP_MARGIN);
    expect(patch.y).toBeGreaterThanOrEqual(panel.y + SNAP_MARGIN);
    expect(patch.x + patch.w).toBeLessThanOrEqual(panel.x + panel.w - SNAP_MARGIN);
    expect(patch.y + patch.h).toBeLessThanOrEqual(panel.y + panel.h - SNAP_MARGIN);
  });

  it('keeps the size of an object that already fits', () => {
    const object = bubble({ x: 700, y: 300, w: 300, h: 200 });
    expect(snapToPanel(object, [right]).w).toBe(300);
    expect(snapToPanel(object, [right]).h).toBe(200);
  });

  it('centres an object that already fits', () => {
    const object = bubble({ x: 700, y: 300, w: 300, h: 200 });
    const patch = snapToPanel(object, [right]);
    const middleX = patch.x + patch.w / 2;
    const middleY = patch.y + patch.h / 2;
    expect(Math.abs(middleX - (right.x + right.w / 2))).toBeLessThanOrEqual(1);
    expect(Math.abs(middleY - (right.y + right.h / 2))).toBeLessThanOrEqual(1);
  });

  it('shrinks an object bigger than the panel and keeps its shape', () => {
    const small = { id: 'pnl_small', x: 100, y: 100, w: 300, h: 200 };
    const object = bubble({ x: 120, y: 120, w: 900, h: 300 });
    const patch = snapToPanel(object, [small]);
    expect(patch.w).toBeLessThanOrEqual(small.w - SNAP_MARGIN * 2);
    expect(patch.h).toBeLessThanOrEqual(small.h - SNAP_MARGIN * 2);
    expect(patch.w / patch.h).toBeCloseTo(900 / 300, 1);
  });

  it('returns null when the object overlaps no panel', () => {
    const object = bubble({ x: 40, y: 900, w: 300, h: 200 });
    expect(snapToPanel(object, [left, right])).toBeNull();
  });

  it('returns null when the page has no panels', () => {
    expect(snapToPanel(bubble(), [])).toBeNull();
    expect(snapToPanel(bubble(), undefined)).toBeNull();
  });

  it('treats a touching edge as no overlap', () => {
    const object = bubble({ x: 600, y: 100, w: 40, h: 40 });
    // The object's left edge is exactly the left panel's right edge.
    expect(snapToPanel(object, [left])).toBeNull();
  });

  it('counts only the overlapping part when an object straddles two panels', () => {
    const object = bubble({ x: 200, y: 100, w: 600, h: 100 });
    // 400 units over the left panel, 200 over the right.
    expect(snapToPanel(object, [left, right]).panelId).toBe('pnl_left');
  });

  it('does not change the object it is given', () => {
    const object = bubble({ x: 700, y: 300 });
    const before = JSON.stringify(object);
    snapToPanel(object, [right]);
    expect(JSON.stringify(object)).toBe(before);
  });
});

describe('pasteObjects', () => {
  it('gives every pasted object a new id and moves it by 30', () => {
    const copied = [bubble({ x: 100, y: 200 }), bubble({ x: 10, y: 20 })];
    const pasted = pasteObjects(copied, 'page_1');
    expect(pasted).toHaveLength(2);
    expect(pasted[0].id).not.toBe(copied[0].id);
    expect(pasted[1].id).not.toBe(copied[1].id);
    expect(pasted[0].x).toBe(130);
    expect(pasted[0].y).toBe(230);
    expect(pasted[1].x).toBe(40);
    expect(pasted[1].y).toBe(50);
  });

  it('forgets the panel the copy was snapped to', () => {
    const pasted = pasteObjects([bubble({ panelId: 'pnl_left' })], 'page_2');
    expect(pasted[0].panelId).toBeNull();
  });

  it('leaves the clipboard alone', () => {
    const copied = [bubble()];
    const before = JSON.stringify(copied);
    pasteObjects(copied, 'page_1');
    expect(JSON.stringify(copied)).toBe(before);
  });

  it('pastes nothing when the clipboard is empty', () => {
    expect(pasteObjects([], 'page_1')).toEqual([]);
  });

  it('needs the page it is pasting onto', () => {
    expect(() => pasteObjects([bubble()], '')).toThrow(TypeError);
    expect(() => pasteObjects(null, 'page_1')).toThrow(TypeError);
  });
});

describe('joined bubbles in a copy', () => {
  const pair = () => [bubble({ joinId: 'pair-1' }), bubble({ joinId: 'pair-1' })];

  it('gives a duplicated pair one fresh join of its own', () => {
    const copies = duplicateObjects(pair());
    expect(copies[0].joinId).toBeTruthy();
    expect(copies[0].joinId).not.toBe('pair-1');
    expect(copies[1].joinId).toBe(copies[0].joinId);
    expect(copies[0].id).not.toBe(copies[1].id);
  });

  it('drops the join from a single duplicated bubble: one bubble is no join', () => {
    expect(duplicateObject(bubble({ joinId: 'pair-1' })).joinId).toBeUndefined();
    expect(duplicateObjects([bubble({ joinId: 'pair-1' })])[0].joinId).toBeUndefined();
  });

  it('pastes one bubble of a pair without its join', () => {
    const pasted = pasteObjects([bubble({ joinId: 'pair-1' })], 'page_2');
    expect(pasted[0].joinId).toBeUndefined();
  });

  it('pastes both bubbles of a pair as a fresh join, not the old one', () => {
    const pasted = pasteObjects(pair(), 'page_2');
    expect(pasted[0].joinId).toBeTruthy();
    expect(pasted[0].joinId).not.toBe('pair-1');
    expect(pasted[1].joinId).toBe(pasted[0].joinId);
  });

  it('pastes two pairs as two joins', () => {
    const three = [...pair(), ...pair().map((o) => ({ ...o, joinId: 'pair-2' }))];
    const pasted = pasteObjects(three, 'page_2');
    expect(pasted[0].joinId).toBe(pasted[1].joinId);
    expect(pasted[2].joinId).toBe(pasted[3].joinId);
    expect(pasted[0].joinId).not.toBe(pasted[2].joinId);
  });

  it('never copies a join id from the original', () => {
    const original = pair();
    duplicateObjects(original);
    pasteObjects(original, 'page_2');
    expect(original.map((o) => o.joinId)).toEqual(['pair-1', 'pair-1']);
  });
});

describe('copies keep the comic valid', () => {
  const panel = { id: 'pnl_1', x: 40, y: 40, w: 560, h: 700 };

  /** A comic whose first page has one panel and one snapped bubble. */
  function comicWithObject() {
    const comic = createComic();
    const page = createPage('story', '1');
    page.panels = [panel];
    comic.pages.push(page);
    const object = bubble({ panelId: panel.id });
    addObject(comic, page.id, object).do();
    return { comic, page, object };
  }

  it('a duplicate passes the format check', () => {
    const { comic, page, object } = comicWithObject();
    addObject(comic, page.id, duplicateObject(object)).do();
    expect(validateComic(comic).errors).toEqual([]);
  });

  it('a paste onto another page passes, because no panel id comes with it', () => {
    const { comic, page, object } = comicWithObject();
    const other = createPage('story', '1');
    comic.pages.push(other);
    for (const copy of pasteObjects([object], other.id)) addObject(comic, other.id, copy).do();
    expect(other.objects[0].panelId).toBeNull();
    expect(validateComic(comic).errors).toEqual([]);
    expect(page.objects).toHaveLength(1);
  });

  it('duplicating a whole joined pair makes a second pair, not a group of four', () => {
    const comic = createComic();
    const page = createPage('story', '1');
    comic.pages.push(page);
    const pair = [bubble({ joinId: 'pair-1' }), bubble({ joinId: 'pair-1' })];
    for (const object of pair) addObject(comic, page.id, object).do();
    expect(validateComic(comic).errors).toEqual([]);
    for (const copy of duplicateObjects(pair)) addObject(comic, page.id, copy).do();
    expect(validateComic(comic).errors).toEqual([]);
    expect(page.objects.filter((o) => o.joinId === 'pair-1')).toHaveLength(2);
  });

  it('duplicating a full group of four stays valid', () => {
    const comic = createComic();
    const page = createPage('story', '1');
    comic.pages.push(page);
    const four = [];
    for (let i = 0; i < 4; i++) four.push(bubble({ joinId: 'group-1' }));
    for (const object of four) addObject(comic, page.id, object).do();
    for (const copy of duplicateObjects(four)) addObject(comic, page.id, copy).do();
    expect(validateComic(comic).errors).toEqual([]);
    expect(new Set(page.objects.map((o) => o.joinId)).size).toBe(2);
  });

  it('pasting one bubble of a pair onto its own page keeps the comic valid', () => {
    const comic = createComic();
    const page = createPage('story', '1');
    comic.pages.push(page);
    const pair = [bubble({ joinId: 'pair-1' }), bubble({ joinId: 'pair-1' })];
    for (const object of pair) addObject(comic, page.id, object).do();
    for (const copy of pasteObjects([pair[0]], page.id)) addObject(comic, page.id, copy).do();
    expect(validateComic(comic).errors).toEqual([]);
  });
});

describe('flipPatch', () => {
  it('mirrors pictures, swaps a bubble tail and never mirrors words', () => {
    expect(flipPatch({ type: 'sticker', flipX: false })).toEqual({ flipX: true });
    expect(flipPatch({ type: 'character', flipX: true })).toEqual({ flipX: false });
    expect(flipPatch({ type: 'bubble', w: 400, h: 200, tail: { x: 80, y: 300 } })).toEqual({ tail: { x: 320, y: 300 } });
    expect(flipPatch({ type: 'caption' })).toBe(null);
    expect(flipPatch({ type: 'sfx' })).toBe(null);
  });
});

describe('clipboard needs', () => {
  it('keeps the characters and pictures copied objects need', async () => {
    const { clipboardNeeds, pasteable } = await import('../../src/packages/objects/ops.js');
    const comic = createComic();
    comic.characters.push({ id: 'char_a', name: 'A', style: 'blocky', parts: {}, colors: {} });
    const hash = 'b'.repeat(64);
    comic.assets[hash] = { hash, mime: 'image/png', width: 4, height: 4 };
    const objects = [
      createObject('character', { characterId: 'char_a' }),
      createObject('image', { assetHash: hash }),
      createObject('caption'),
    ];
    const needs = clipboardNeeds(objects, comic);
    expect(needs.characters.map((c) => c.id)).toEqual(['char_a']);
    expect(needs.assets.map((a) => a.hash)).toEqual([hash]);
    expect(pasteable(objects[0], new Set(), new Set())).toBe(false);
    expect(pasteable(objects[1], new Set(), new Set([hash]))).toBe(true);
    expect(pasteable(objects[2], new Set(), new Set())).toBe(true);
  });
});

describe('pasting a picture character', () => {
  const POSE_HASH = 'c'.repeat(64);

  /** A comic with one picture character standing on its first page. */
  function comicWithPicture() {
    const comic = createComic();
    comic.assets[POSE_HASH] = { hash: POSE_HASH, mime: 'image/png', width: 40, height: 60 };
    comic.characters.push({
      id: 'char_pic', name: 'Mia', style: 'picture', parts: {}, colors: {},
      poses: [{ name: 'standing', hash: POSE_HASH }],
    });
    const object = createObject('character', { characterId: 'char_pic', expression: 'standing' });
    addObject(comic, comic.pages[0].id, object).do();
    return { comic, object };
  }

  it('brings the pose pictures with the copied character', () => {
    const { comic, object } = comicWithPicture();
    const needs = clipboardNeeds([object], comic);
    expect(needs.characters.map((c) => c.id)).toEqual(['char_pic']);
    expect(needs.assets.map((a) => a.hash)).toEqual([POSE_HASH]);
  });

  it('pastes into a fresh comic that then passes the format check', () => {
    const { comic, object } = comicWithPicture();
    const needs = clipboardNeeds([object], comic);
    // A fresh comic: no characters, no pictures.
    const fresh = createComic();
    const pageId = fresh.pages[0].id;
    const pasted = pasteObjects([object], pageId, fresh.page);
    expect(pastedUses(pasted, needs.characters, POSE_HASH)).toBe(true);
    // The order the paste uses: pictures, then characters, then objects.
    for (const entry of needs.assets) {
      if (pastedUses(pasted, needs.characters, entry.hash)) addAssetCommand(fresh, entry).do();
    }
    for (const character of needs.characters) {
      if (!fresh.characters.some((c) => c.id === character.id)) putCharacter(fresh, character, 'add character').do();
    }
    for (const copy of pasted) addObject(fresh, pageId, copy).do();
    expect(fresh.assets[POSE_HASH]).toBeTruthy();
    expect(fresh.characters.map((c) => c.id)).toEqual(['char_pic']);
    expect(validateComic(fresh).errors).toEqual([]);
  });

  it('does not add a picture nothing pasted shows', () => {
    const pasted = [createObject('caption')];
    expect(pastedUses(pasted, [], POSE_HASH)).toBe(false);
    expect(pasteable(createObject('character', { characterId: 'char_pic' }), new Set(['char_pic']), new Set([POSE_HASH]))).toBe(true);
  });
});
