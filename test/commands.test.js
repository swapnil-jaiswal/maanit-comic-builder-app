import { describe, it, expect, vi } from 'vitest';
import { CommandStack } from '../src/core/commands.js';
import {
  addObject, removeObject, updateObject, reorderObject, addPage, removePage, movePage, updatePage,
} from '../src/core/edits.js';
import { createComic, createPage, validateComic } from '../src/format/comic.js';

function counter() {
  const state = { n: 0 };
  const inc = (by = 1) => ({ label: 'inc', do() { state.n += by; }, undo() { state.n -= by; } });
  return { state, inc };
}

function caption(id, x = 0) {
  return { id, type: 'caption', text: id, x, y: 0, w: 10, h: 10, rotation: 0, flipX: false, locked: false, panelId: null };
}

describe('CommandStack', () => {
  it('undoes and redoes', () => {
    const { state, inc } = counter();
    const s = new CommandStack();
    s.execute(inc());
    s.execute(inc(2));
    expect(state.n).toBe(3);
    expect(s.undo()).toBe(true);
    expect(state.n).toBe(1);
    expect(s.redo()).toBe(true);
    expect(state.n).toBe(3);
  });

  it('clears redo after a new command', () => {
    const { inc } = counter();
    const s = new CommandStack();
    s.execute(inc());
    s.undo();
    s.execute(inc());
    expect(s.canRedo).toBe(false);
  });

  it('returns false when there is nothing to undo or redo', () => {
    const s = new CommandStack();
    expect(s.undo()).toBe(false);
    expect(s.redo()).toBe(false);
  });

  it('keeps at most `limit` steps', () => {
    const { state, inc } = counter();
    const s = new CommandStack({ limit: 3 });
    for (let i = 0; i < 5; i++) s.execute(inc());
    while (s.undo());
    expect(state.n).toBe(2);
  });

  it('rejects a command without undo', () => {
    expect(() => new CommandStack().execute({ label: 'x', do() {} })).toThrow(TypeError);
  });

  it('groups a transaction into one step and runs each command once', () => {
    const { state, inc } = counter();
    const s = new CommandStack();
    s.transaction('two', () => { s.execute(inc()); s.execute(inc()); });
    expect(state.n).toBe(2);
    expect(s.done.length).toBe(1);
    expect(s.undoLabel).toBe('two');
    s.undo();
    expect(state.n).toBe(0);
    s.redo();
    expect(state.n).toBe(2);
  });

  it('rolls back a failed transaction', () => {
    const { state, inc } = counter();
    const s = new CommandStack();
    expect(() => s.transaction('bad', () => { s.execute(inc()); throw new Error('boom'); })).toThrow('boom');
    expect(state.n).toBe(0);
    expect(s.canUndo).toBe(false);
  });

  it('notifies subscribers and lets them unsubscribe', () => {
    const { inc } = counter();
    const s = new CommandStack();
    const fn = vi.fn();
    const off = s.subscribe(fn);
    s.execute(inc());
    s.undo();
    off();
    s.redo();
    expect(fn).toHaveBeenCalledTimes(2);
  });
});

describe('comic edits', () => {
  function setup() {
    const comic = createComic();
    const pageId = comic.pages[0].id;
    return { comic, pageId, page: comic.pages[0], s: new CommandStack() };
  }

  it('adds and removes objects with undo', () => {
    const { comic, pageId, page, s } = setup();
    s.execute(addObject(comic, pageId, caption('a')));
    s.execute(addObject(comic, pageId, caption('b')));
    s.execute(removeObject(comic, pageId, 'a'));
    expect(page.objects.map((o) => o.id)).toEqual(['b']);
    s.undo();
    expect(page.objects.map((o) => o.id)).toEqual(['a', 'b']);
    expect(validateComic(comic).ok).toBe(true);
  });

  it('merges a drag into one undo step until sealed', () => {
    const { comic, pageId, page, s } = setup();
    s.execute(addObject(comic, pageId, caption('a', 0)));
    for (let x = 1; x <= 10; x++) s.execute(updateObject(comic, pageId, 'a', { x }));
    s.sealLast();
    s.execute(updateObject(comic, pageId, 'a', { x: 50 }));
    expect(page.objects[0].x).toBe(50);
    s.undo();
    expect(page.objects[0].x).toBe(10);
    s.undo();
    expect(page.objects[0].x).toBe(0);
    s.redo();
    expect(page.objects[0].x).toBe(10);
  });

  it('does not merge changes to different keys', () => {
    const { comic, pageId, page, s } = setup();
    s.execute(addObject(comic, pageId, caption('a')));
    s.execute(updateObject(comic, pageId, 'a', { x: 5 }));
    s.execute(updateObject(comic, pageId, 'a', { text: 'hi' }));
    s.undo();
    expect(page.objects[0]).toMatchObject({ x: 5, text: 'a' });
  });

  it('keeps undo snapshots safe from later changes', () => {
    const { comic, pageId, page, s } = setup();
    s.execute(addObject(comic, pageId, { ...caption('a'), type: 'bubble', style: 'speech', tail: { x: 1, y: 1 } }));
    s.execute(updateObject(comic, pageId, 'a', { tail: { x: 9, y: 9 } }));
    page.objects[0].tail.x = 99;
    s.undo();
    expect(page.objects[0].tail).toEqual({ x: 1, y: 1 });
  });

  it('reorders objects', () => {
    const { comic, pageId, page, s } = setup();
    for (const id of ['a', 'b', 'c']) s.execute(addObject(comic, pageId, caption(id)));
    s.execute(reorderObject(comic, pageId, 'a', 2));
    expect(page.objects.map((o) => o.id)).toEqual(['b', 'c', 'a']);
    s.undo();
    expect(page.objects.map((o) => o.id)).toEqual(['a', 'b', 'c']);
  });

  it('adds, moves, changes and removes pages', () => {
    const { comic, s } = setup();
    const p2 = createPage('story', '3');
    const p3 = createPage('recap', '1');
    s.execute(addPage(comic, p2));
    s.execute(addPage(comic, p3));
    s.execute(movePage(comic, p3.id, 0));
    expect(comic.pages[0].id).toBe(p3.id);
    s.execute(updatePage(comic, p2.id, { narration: 'Once upon a time' }));
    s.execute(removePage(comic, p2.id));
    expect(comic.pages).toHaveLength(2);
    s.undo();
    expect(comic.pages.find((p) => p.id === p2.id).narration).toBe('Once upon a time');
    s.undo();
    expect(comic.pages.find((p) => p.id === p2.id).narration).toBe('');
    s.undo();
    expect(comic.pages[0].id).not.toBe(p3.id);
    expect(validateComic(comic).ok).toBe(true);
  });

  it('will not remove the last page', () => {
    const { comic, pageId, s } = setup();
    expect(() => s.execute(removePage(comic, pageId))).toThrow(/at least one page/);
    expect(comic.pages).toHaveLength(1);
  });

  it('groups a multi-step edit with transaction', () => {
    const { comic, pageId, page, s } = setup();
    s.transaction('add two', () => {
      s.execute(addObject(comic, pageId, caption('a')));
      s.execute(addObject(comic, pageId, caption('b')));
    });
    s.undo();
    expect(page.objects).toHaveLength(0);
    s.redo();
    expect(page.objects).toHaveLength(2);
  });
});
