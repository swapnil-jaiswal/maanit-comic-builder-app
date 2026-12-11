/**
 * Piece C1-core: many pictures at once, the pure rules.
 *
 * Covers the fix round's rules: a refusal for every file (C1-2), the limit
 * being the tray's, not one call's (C1-3), and a background never wrapping
 * onto a panel that already got one (C1-7).
 */
import { describe, it, expect } from 'vitest';
import {
  MAX_BATCH,
  batchFiles,
  batchPlan,
  noEmptyPanelMessage,
  overflowMessage,
  refusalLines,
} from '../../src/packages/images/batch.js';

const png = (name, size = 1000) => ({ name, type: 'image/png', size });

describe('batchFiles', () => {
  it('keeps good pictures in the order given', () => {
    const files = [png('a.png'), { name: 'b.jpg', type: 'image/jpeg', size: 500 }, png('c.png')];
    const { ok, refused } = batchFiles(files);
    expect(ok).toEqual(files);
    expect(ok[0]).toBe(files[0]);
    expect(refused).toEqual([]);
  });

  it('refuses a gif, an empty file and an oversize one, each with its reason', () => {
    const gif = { name: 'dance.gif', type: 'image/gif', size: 900 };
    const empty = png('empty.png', 0);
    const huge = png('huge.png', 30 * 1024 * 1024);
    const good = png('good.png');
    const { ok, refused } = batchFiles([gif, empty, good, huge]);
    expect(ok).toEqual([good]);
    expect(refused.map((r) => r.name)).toEqual(['dance.gif', 'empty.png', 'huge.png']);
    expect(refused[0].reason).toBe('Please choose a PNG or JPEG picture.');
    expect(refused[1].reason).toBe('That file is empty. Please choose another picture.');
    expect(refused[2].reason).toMatch(/MB/);
  });

  it('names a note and a gif that came with the pictures (C1-2)', () => {
    // The raw list a drop carries: pictures and other files alike.
    const files = [png('a.png'), { name: 'notes.txt', type: 'text/plain', size: 12 },
      { name: 'b.gif', type: 'image/gif', size: 800 }, png('c.png')];
    const { ok, refused } = batchFiles(files);
    expect(ok.map((one) => one.name)).toEqual(['a.png', 'c.png']);
    expect(refusalLines(refused)).toEqual([
      'notes.txt: Please choose a PNG or JPEG picture.',
      'b.gif: Please choose a PNG or JPEG picture.',
    ]);
  });

  it('takes at most 12 pictures, and names the overflow in one line (C1-3)', () => {
    const files = Array.from({ length: 14 }, (_, i) => png(`p${i}.png`));
    const { ok, refused } = batchFiles(files);
    expect(ok).toHaveLength(MAX_BATCH);
    expect(ok[0].name).toBe('p0.png');
    expect(ok[11].name).toBe('p11.png');
    expect(refused.map((r) => r.name)).toEqual(['p12.png', 'p13.png']);
    expect(refused.every((r) => r.tooMany === true)).toBe(true);
    expect(refusalLines(refused)).toEqual(['Only 12 pictures at once — 2 left out.']);
  });

  it('counts the rows the tray already holds against its 12 (C1-3)', () => {
    const held = Array.from({ length: 10 }, (_, i) => png(`held${i}.png`));
    const fresh = [png('new1.png'), png('new2.png'), png('new3.png')];
    const { ok, refused } = batchFiles(fresh, { room: MAX_BATCH - held.length, taken: held });
    expect(ok.map((one) => one.name)).toEqual(['new1.png', 'new2.png']);
    expect(refusalLines(refused)).toEqual(['Only 12 pictures at once — 1 left out.']);
  });

  it('gives a full tray no room at all, whatever the file', () => {
    const held = Array.from({ length: 12 }, (_, i) => png(`held${i}.png`));
    const { ok, refused } = batchFiles([png('one-more.png')], { room: 0, taken: held });
    expect(ok).toEqual([]);
    expect(refusalLines(refused)).toEqual(['Only 12 pictures at once — 1 left out.']);
  });

  it('keeps one row of a file twice dropped (C1-3)', () => {
    const one = { name: 'red.png', type: 'image/png', size: 900, lastModified: 7 };
    const { ok, refused } = batchFiles([one, { ...one }]);
    expect(ok).toEqual([one]);
    expect(refusalLines(refused)).toEqual(['red.png: Already in the list.']);
  });

  it('knows a file already in the tray, so a second drop of it adds no row', () => {
    const one = { name: 'red.png', type: 'image/png', size: 900, lastModified: 7 };
    const { ok, refused } = batchFiles([{ ...one }], { room: 11, taken: [one] });
    expect(ok).toEqual([]);
    expect(refusalLines(refused)).toEqual(['red.png: Already in the list.']);
  });

  it('is an empty answer for nothing at all', () => {
    expect(batchFiles([])).toEqual({ ok: [], refused: [] });
    expect(batchFiles(null)).toEqual({ ok: [], refused: [] });
  });

  it('says the same words for the message line', () => {
    expect(overflowMessage(3)).toBe('Only 12 pictures at once — 3 left out.');
    expect(noEmptyPanelMessage(1)).toBe('No empty panel for 1 background.');
    expect(noEmptyPanelMessage(4)).toBe('No empty panel for 4 backgrounds.');
  });
});

describe('batchPlan', () => {
  // Frames listed out of reading order on purpose: top row left, right; then the bottom one.
  const bottom = { id: 'p3', x: 0, y: 700, w: 1000, h: 600 };
  const topLeft = { id: 'p1', x: 0, y: 0, w: 500, h: 600 };
  const topRight = { id: 'p2', x: 500, y: 0, w: 500, h: 600 };
  const frames = [bottom, topRight, topLeft];
  const item = (name, kind) => ({ name, kind });

  it('puts characters in the panels in reading order, one each', () => {
    const items = [item('a', 'character'), item('b', 'character'), item('c', 'character')];
    const plan = batchPlan(items, frames);
    expect(plan).toHaveLength(3);
    expect(plan.map((p) => p.item)).toEqual(items);
    expect(plan.every((p, i) => p.item === items[i])).toBe(true);
    expect(plan.map((p) => p.kind)).toEqual(['character', 'character', 'character']);
    expect(plan.map((p) => p.frame.id)).toEqual(['p1', 'p2', 'p3']);
  });

  it('gives each background its own panel, in reading order', () => {
    const items = [item('x', 'background'), item('y', 'background')];
    const plan = batchPlan(items, frames);
    expect(plan.map((p) => p.frame.id)).toEqual(['p1', 'p2']);
  });

  it('never wraps a background onto a panel that already got one (C1-7)', () => {
    const one = [{ id: 'only', x: 0, y: 0, w: 500, h: 600 }];
    const two = batchPlan([item('a', 'background'), item('b', 'background')], one);
    expect(two.map((p) => p.frame && p.frame.id)).toEqual(['only', null]);
    expect(two.map((p) => p.leftOut)).toEqual([null, 'background']);

    const threeAgain = batchPlan([
      item('a', 'background'), item('b', 'background'), item('c', 'background'), item('d', 'background'),
    ], frames);
    expect(threeAgain.map((p) => p.frame && p.frame.id)).toEqual(['p1', 'p2', 'p3', null]);
    expect(threeAgain.map((p) => p.leftOut)).toEqual([null, null, null, 'background']);
    expect(noEmptyPanelMessage(threeAgain.filter((p) => p.leftOut).length)).toBe('No empty panel for 1 background.');
  });

  it('still fills the whole page when it has no panels at all', () => {
    const plan = batchPlan([item('a', 'background')], []);
    expect(plan[0].frame).toBe(null);
    expect(plan[0].leftOut).toBe(null);
  });

  it('3 characters and 2 backgrounds on a 3-panel page: characters fill panels 1-3, backgrounds panels 1-2', () => {
    const items = [
      item('h1', 'character'), item('bg1', 'background'), item('h2', 'character'),
      item('bg2', 'background'), item('h3', 'character'),
    ];
    const plan = batchPlan(items, frames);
    const byName = Object.fromEntries(plan.map((p) => [p.item.name, p.frame.id]));
    expect(byName).toEqual({ h1: 'p1', h2: 'p2', h3: 'p3', bg1: 'p1', bg2: 'p2' });
  });

  it('puts objects in the one working frame the caller picked (C1-8)', () => {
    const items = [item('o1', 'object'), item('o2', 'object')];
    // A layout-only frame: its id is null, so only the frame itself names it.
    const working = { id: null, x: 500, y: 0, w: 500, h: 600 };
    const chosen = batchPlan(items, frames, { objectFrame: working });
    expect(chosen.map((p) => p.frame)).toEqual([working, working]);
    const plain = batchPlan(items, frames);
    for (const p of plain) expect(frames.map((f) => f.id)).toContain(p.frame.id);
  });

  it('is an empty plan for no pictures', () => {
    expect(batchPlan([], frames)).toEqual([]);
  });
});
