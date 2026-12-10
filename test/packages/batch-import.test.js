/**
 * Piece C1-core: many pictures at once, the pure rules.
 * Fails today: src/packages/images/batch.js does not exist yet.
 */
import { describe, it, expect } from 'vitest';
import { batchFiles, batchPlan } from '../../src/packages/images/batch.js';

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

  it('takes at most 12 pictures, and says why for the rest', () => {
    const files = Array.from({ length: 14 }, (_, i) => png(`p${i}.png`));
    const { ok, refused } = batchFiles(files);
    expect(ok).toHaveLength(12);
    expect(ok[0].name).toBe('p0.png');
    expect(ok[11].name).toBe('p11.png');
    expect(refused.map((r) => r.name)).toEqual(['p12.png', 'p13.png']);
    for (const r of refused) expect(r.reason.length).toBeGreaterThan(0);
  });

  it('is an empty answer for nothing at all', () => {
    expect(batchFiles([])).toEqual({ ok: [], refused: [] });
    expect(batchFiles(null)).toEqual({ ok: [], refused: [] });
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

  it('3 characters and 2 backgrounds on a 3-panel page: characters fill panels 1-3, backgrounds panels 1-2', () => {
    const items = [
      item('h1', 'character'), item('bg1', 'background'), item('h2', 'character'),
      item('bg2', 'background'), item('h3', 'character'),
    ];
    const plan = batchPlan(items, frames);
    const byName = Object.fromEntries(plan.map((p) => [p.item.name, p.frame.id]));
    expect(byName).toEqual({ h1: 'p1', h2: 'p2', h3: 'p3', bg1: 'p1', bg2: 'p2' });
  });

  it('puts objects in the selected panel (third argument { selectedId }), else in some panel of the page', () => {
    const items = [item('o1', 'object'), item('o2', 'object')];
    const chosen = batchPlan(items, frames, { selectedId: 'p2' });
    expect(chosen.map((p) => p.frame.id)).toEqual(['p2', 'p2']);
    const plain = batchPlan(items, frames);
    for (const p of plain) expect(frames.map((f) => f.id)).toContain(p.frame.id);
  });

  it('is an empty plan for no pictures', () => {
    expect(batchPlan([], frames)).toEqual([]);
  });
});
