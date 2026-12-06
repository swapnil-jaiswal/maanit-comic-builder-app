import { describe, it, expect, vi } from 'vitest';
import { ToolRegistry } from '../src/core/registry.js';

describe('ToolRegistry', () => {
  it('registers and lists tools by group and order', () => {
    const r = new ToolRegistry();
    r.register({ id: 'pencil', label: 'Pencil', group: 'draw' });
    r.register({ id: 'caption', label: 'Caption', group: 'add', order: 20 });
    r.register({ id: 'bubble', label: 'Bubble', group: 'add', order: 10, shortcut: 'b' });
    expect(r.list().map((t) => t.id)).toEqual(['bubble', 'caption', 'pencil']);
    expect(r.get('bubble').label).toBe('Bubble');
    expect(r.byShortcut('B').id).toBe('bubble');
    expect(r.get('nope')).toBeNull();
  });

  it('rejects bad tools', () => {
    const r = new ToolRegistry();
    r.register({ id: 'bubble', label: 'Bubble', group: 'add', shortcut: 'b' });
    expect(() => r.register({ id: 'bubble', label: 'Again', group: 'add' })).toThrow(/already/);
    expect(() => r.register({ id: 'Bad Id', label: 'x', group: 'add' })).toThrow(/id/);
    expect(() => r.register({ id: 'x', label: ' ', group: 'add' })).toThrow(/label/);
    expect(() => r.register({ id: 'x', label: 'X', group: 'magic' })).toThrow(/group/);
    expect(() => r.register({ id: 'x', label: 'X', group: 'add', shortcut: 'z' })).toThrow(/shortcut/);
    expect(() => r.register({ id: 'x', label: 'X', group: 'add', shortcut: 'B' })).toThrow(/already used/);
  });

  it('treats an undefined order as the default', () => {
    const r = new ToolRegistry();
    r.register({ id: 'a', label: 'A', group: 'add', order: 50 });
    r.register({ id: 'b', label: 'B', group: 'add', order: undefined });
    r.register({ id: 'c', label: 'C', group: 'add', order: 10 });
    expect(r.list().map((t) => t.id)).toEqual(['c', 'a', 'b']);
    expect(() => r.register({ id: 'd', label: 'D', group: 'add', order: NaN })).toThrow(/order/);
  });

  it('tells listeners about new tools', () => {
    const r = new ToolRegistry();
    const fn = vi.fn();
    r.onRegister(fn);
    r.register({ id: 'x', label: 'X', group: 'page' });
    expect(fn).toHaveBeenCalledWith(expect.objectContaining({ id: 'x' }));
  });
});
