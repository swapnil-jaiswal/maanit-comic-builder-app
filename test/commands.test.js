import { describe, it, expect, vi } from 'vitest';
import { CommandStack } from '../src/core/commands.js';
import {
  addObject, removeObject, updateObject, reorderObject, addPage, removePage, movePage, updatePage, putCharacter,
} from '../src/core/edits.js';
import { createComic, createPage, createObject, validateComic, LIMITS } from '../src/format/comic.js';
import { clipboardNeeds, pasteObjects, pastedCharacterIds, pastedUses } from '../src/packages/objects/ops.js';

function counter() {
  const state = { n: 0 };
  const inc = (by = 1) => ({ label: 'inc', do() { state.n += by; }, undo() { state.n -= by; } });
  return { state, inc };
}

function caption(id, x = 0) {
  return createObject('caption', { id, text: id, x });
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

describe('CommandStack merging and failures', () => {
  function mergeable(state, key) {
    return {
      label: 'set', key,
      do() { state.n += 1; },
      undo() { state.n -= 1; },
      merge(next) { return next.key === key; },
    };
  }

  it('does not merge commands further apart than the merge window', () => {
    let t = 0;
    const s = new CommandStack({ now: () => t, mergeWindowMs: 1000 });
    const state = { n: 0 };
    s.execute(mergeable(state, 'a'));
    t = 500;
    s.execute(mergeable(state, 'a'));
    t = 5000;
    s.execute(mergeable(state, 'a'));
    expect(s.done.length).toBe(2);
  });

  it('keeps a command as its own step when merge throws', () => {
    const s = new CommandStack();
    const state = { n: 0 };
    s.execute({ label: 'x', do() {}, undo() {}, merge() { throw new Error('bad'); } });
    s.execute({ label: 'y', do() { state.n = 1; }, undo() { state.n = 0; } });
    expect(s.done.length).toBe(2);
    s.undo();
    expect(state.n).toBe(0);
  });

  it('keeps history when an undo throws', () => {
    const s = new CommandStack();
    s.execute({ label: 'ok', do() {}, undo() {} });
    s.execute({ label: 'broken', do() {}, undo() { throw new Error('nope'); } });
    expect(() => s.undo()).toThrow('nope');
    expect(s.done.length).toBe(2);
    expect(s.undoLabel).toBe('broken');
  });

  it('rolls back only the failed part of a nested transaction', () => {
    const s = new CommandStack();
    const state = { n: 0 };
    const inc = { label: 'inc', do() { state.n += 1; }, undo() { state.n -= 1; } };
    s.transaction('outer', () => {
      s.execute({ ...inc });
      try {
        s.transaction('inner', () => { s.execute({ ...inc }); throw new Error('inner'); });
      } catch { /* the outer edit carries on */ }
    });
    expect(state.n).toBe(1);
    s.undo();
    expect(state.n).toBe(0);
  });

  it('tells subscribers what changed', () => {
    const s = new CommandStack();
    const changes = [];
    s.subscribe((_stack, change) => changes.push(change.type));
    s.execute({ label: 'x', do() {}, undo() {} });
    s.undo();
    s.redo();
    s.clear();
    expect(changes).toEqual(['execute', 'undo', 'redo', 'clear']);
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

  it('drops a join that deleting a bubble would leave alone, and undo puts it back', () => {
    const { comic, pageId, page, s } = setup();
    const one = createObject('bubble', { id: 'j1', joinId: 'pair-1' });
    const two = createObject('bubble', { id: 'j2', joinId: 'pair-1' });
    s.execute(addObject(comic, pageId, one));
    s.execute(addObject(comic, pageId, two));
    s.execute(removeObject(comic, pageId, 'j1'));
    expect(page.objects.map((o) => o.id)).toEqual(['j2']);
    expect(page.objects[0].joinId).toBeUndefined();
    expect(validateComic(comic).ok).toBe(true);

    s.undo();
    expect(page.objects.map((o) => o.id)).toEqual(['j1', 'j2']);
    expect(page.objects[1].joinId).toBe('pair-1');
    expect(validateComic(comic).ok).toBe(true);

    s.undo();
    expect(page.objects.map((o) => o.id)).toEqual(['j1']);
    expect(page.objects[0].joinId).toBe('pair-1');
    expect(validateComic(comic).ok).toBe(true);
  });

  it('keeps a join that still has two bubbles when one is deleted', () => {
    const { comic, pageId, page, s } = setup();
    for (const id of ['j1', 'j2', 'j3']) {
      s.execute(addObject(comic, pageId, createObject('bubble', { id, joinId: 'trio' })));
    }
    s.execute(removeObject(comic, pageId, 'j2'));
    expect(page.objects.map((o) => o.joinId)).toEqual(['trio', 'trio']);
    s.undo();
    expect(page.objects.map((o) => o.joinId)).toEqual(['trio', 'trio', 'trio']);
  });

  it('leaves deleting the last two bubbles of a join clean at every step', () => {
    const { comic, pageId, page, s } = setup();
    s.execute(addObject(comic, pageId, createObject('bubble', { id: 'j1', joinId: 'pair-1' })));
    s.execute(addObject(comic, pageId, createObject('bubble', { id: 'j2', joinId: 'pair-1' })));
    s.execute(removeObject(comic, pageId, 'j1'));
    s.execute(removeObject(comic, pageId, 'j2'));
    expect(page.objects).toEqual([]);
    expect(validateComic(comic).ok).toBe(true);
    s.undo();
    s.undo();
    expect(page.objects.map((o) => o.joinId)).toEqual(['pair-1', 'pair-1']);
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
    s.execute(addObject(comic, pageId, createObject('bubble', { id: 'a', tail: { x: 1, y: 1 } })));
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

  it('undo removes a field the patch added', () => {
    const { comic, pageId, page, s } = setup();
    s.execute(addObject(comic, pageId, caption('a')));
    delete page.objects[0].fontSize;
    s.execute(updateObject(comic, pageId, 'a', { fontSize: 30 }));
    s.undo();
    expect('fontSize' in page.objects[0]).toBe(false);
    s.redo();
    expect(page.objects[0].fontSize).toBe(30);
  });

  it('a patch value of undefined removes the field, and undo restores it', () => {
    const { comic, pageId, page, s } = setup();
    s.execute(addObject(comic, pageId, caption('a')));
    s.execute(updateObject(comic, pageId, 'a', { align: undefined }));
    expect('align' in page.objects[0]).toBe(false);
    s.undo();
    expect(page.objects[0].align).toBe('left');
  });

  it('is not affected by later changes to the caller\'s patch or object', () => {
    const { comic, pageId, page, s } = setup();
    const obj = createObject('bubble', { id: 'a' });
    s.execute(addObject(comic, pageId, obj));
    obj.text = 'changed outside';
    expect(page.objects[0].text).toBe('');
    const patch = { tail: { x: 2, y: 2 } };
    s.execute(updateObject(comic, pageId, 'a', patch));
    patch.tail.x = 99;
    s.undo();
    s.redo();
    expect(page.objects[0].tail).toEqual({ x: 2, y: 2 });
  });

  it('refuses a patch that changes an id', () => {
    const { comic, pageId } = setup();
    expect(() => updateObject(comic, pageId, 'a', { id: 'b' })).toThrow(/id/);
    expect(() => updatePage(comic, pageId, { id: 'b' })).toThrow(/id/);
  });

  it('refuses to go past the object and page limits without changing anything', () => {
    const { comic, pageId, page, s } = setup();
    for (let i = 0; i < LIMITS.maxObjectsPerPage; i++) page.objects.push(caption(`o${i}`));
    expect(() => s.execute(addObject(comic, pageId, caption('extra')))).toThrow(/up to/);
    expect(page.objects).toHaveLength(LIMITS.maxObjectsPerPage);
    while (comic.pages.length < LIMITS.maxPages) comic.pages.push(createPage());
    expect(() => s.execute(addPage(comic, createPage()))).toThrow(/up to/);
    expect(s.canUndo).toBe(false);
  });

  it('refuses a duplicate object id', () => {
    const { comic, pageId, s } = setup();
    s.execute(addObject(comic, pageId, caption('a')));
    expect(() => s.execute(addObject(comic, pageId, caption('a')))).toThrow(/already/);
  });

  it('merges typing in the narration into one undo step', () => {
    const { comic, pageId, page, s } = setup();
    for (const text of ['O', 'On', 'Onc', 'Once']) s.execute(updatePage(comic, pageId, { narration: text }));
    expect(s.done.length).toBe(1);
    s.undo();
    expect(page.narration).toBe('');
  });

  it('throws instead of removing the wrong page when a page is missing', () => {
    const { comic, s } = setup();
    const p2 = createPage();
    s.execute(addPage(comic, p2));
    comic.pages.splice(1, 1); // something else removed it
    expect(() => s.undo()).toThrow(/No page/);
    expect(comic.pages).toHaveLength(1);
  });
});


describe('putCharacter', () => {
  it('adds a character, changes its look and undoes both', () => {
    const comic = createComic();
    const stack = new CommandStack();
    const zed = { id: 'char_zed', name: 'Zed', style: 'blocky', parts: {}, colors: { skin: '#ffe0c4' } };
    stack.execute(putCharacter(comic, zed, 'new character'));
    expect(comic.characters).toHaveLength(1);
    zed.name = 'changed later'; // the command keeps its own copy
    stack.execute(putCharacter(comic, { ...zed, name: 'Zed 2' }));
    expect(comic.characters[0].name).toBe('Zed 2');
    stack.undo();
    expect(comic.characters[0].name).toBe('Zed');
    stack.undo();
    expect(comic.characters).toHaveLength(0);
  });
});

describe('transactions and references', () => {
  it('a transaction carries the page its commands share', () => {
    const comic = createComic();
    const stack = new CommandStack();
    const pageId = comic.pages[0].id;
    let last = null;
    stack.subscribe((s, change) => { last = change.command; });
    stack.transaction('two captions', () => {
      stack.execute(addObject(comic, pageId, createObject('caption')));
      stack.execute(addObject(comic, pageId, createObject('caption')));
    });
    expect(last.pageId).toBe(pageId);
    expect(last.affectsAllPages).toBe(false);
    stack.transaction('new hero', () => {
      stack.execute(putCharacter(comic, { id: 'char_z', name: 'Z', style: 'blocky', parts: {}, colors: {} }));
      stack.execute(addObject(comic, pageId, createObject('character', { characterId: 'char_z' })));
    });
    expect(last.pageId).toBe(undefined);
    expect(last.affectsAllPages).toBe(true);
  });

  it('refuses pictures and characters the comic does not have', () => {
    const comic = createComic();
    const pageId = comic.pages[0].id;
    expect(() => addObject(comic, pageId, createObject('image', { assetHash: 'a'.repeat(64) })).do()).toThrow(/picture/);
    expect(() => addObject(comic, pageId, createObject('character', { characterId: 'nobody' })).do()).toThrow(/character/);
    expect(validateComic(comic).ok).toBe(true);
  });

  it('undoing a new character keeps it while a page still shows it', () => {
    const comic = createComic();
    const add = putCharacter(comic, { id: 'char_y', name: 'Y', style: 'blocky', parts: {}, colors: {} });
    add.do();
    comic.pages[0].objects.push(createObject('character', { characterId: 'char_y' }));
    add.undo();
    expect(comic.characters.map((c) => c.id)).toEqual(['char_y']);
    expect(validateComic(comic).ok).toBe(true);
  });

  it('undoing a new character keeps it while a flipbook actor moves it', () => {
    const comic = createComic();
    const add = putCharacter(comic, { id: 'char_y', name: 'Y', style: 'blocky', parts: {}, colors: {} });
    add.do();
    // The character is on no page: only an actor uses it (format v5).
    comic.pages[0].objects.push(flipbookWithActors('char_y'));
    add.undo();
    expect(comic.characters.map((c) => c.id)).toEqual(['char_y']);
    expect(validateComic(comic).ok).toBe(true);
  });

  it('still undoes a new character nothing uses, actor or page', () => {
    const comic = createComic();
    const add = putCharacter(comic, { id: 'char_y', name: 'Y', style: 'blocky', parts: {}, colors: {} });
    add.do();
    // A flipbook whose actor uses a different character keeps nothing alive.
    comic.pages[0].objects.push(flipbookWithActors('char_somebody_else'));
    add.undo();
    expect(comic.characters).toHaveLength(0);
  });

  it('copying a flipbook brings the characters its actors move', () => {
    const comic = createComic();
    comic.characters.push({ id: 'char_mia', name: 'Mia', style: 'blocky', parts: {}, colors: {} });
    const fb = flipbookWithActors('char_mia');
    comic.pages[0].objects.push(fb);
    const extras = clipboardNeeds([fb], comic);
    expect(extras.characters.map((c) => c.id)).toEqual(['char_mia']);
    // The sticker actor uses no character, so a sticker-only book brings none.
    expect(clipboardNeeds([flipbookWithSticker()], comic).characters).toEqual([]);
  });

  it('pasting a flipbook into another comic brings its actor\'s character back', () => {
    // The clipboard holds the book; the character it needs is copied with it.
    const source = createComic('Source');
    source.characters.push({ id: 'char_mia', name: 'Mia', style: 'blocky', parts: {}, colors: {} });
    const fb = flipbookWithActors('char_mia');
    source.pages[0].objects.push(fb);
    const clipboard = JSON.parse(JSON.stringify([fb]));
    const extras = clipboardNeeds(clipboard, source);

    // The comic being pasted into has never had that character.
    const comic = createComic('Target');
    const pageId = comic.pages[0].id;
    const pasted = pasteObjects(clipboard, pageId);
    const needed = pastedCharacterIds(pasted);
    expect(needed.has('char_mia')).toBe(true);
    const stack = new CommandStack();
    stack.transaction('paste', () => {
      for (const character of extras.characters) {
        if (!comic.characters.some((c) => c.id === character.id) && needed.has(character.id)) {
          stack.execute(putCharacter(comic, character, 'add character'));
        }
      }
      for (const object of pasted) stack.execute(addObject(comic, pageId, object));
    });
    expect(comic.characters.map((c) => c.id)).toEqual(['char_mia']);
    expect(comic.pages[0].objects.filter((o) => o.type === 'flipbook')).toHaveLength(1);
    expect(validateComic(comic).ok).toBe(true);
    // One Undo takes the whole paste back, character included.
    stack.undo();
    expect(comic.pages[0].objects.filter((o) => o.type === 'flipbook')).toHaveLength(0);
    expect(comic.characters).toHaveLength(0);
    expect(validateComic(comic).ok).toBe(true);
  });

  it('a picture character\'s poses come along when only an actor uses it', () => {
    const comic = createComic();
    const hash = 'a'.repeat(63).concat('b');
    comic.assets[hash] = { hash, type: 'image/png', bytes: 10 };
    comic.characters.push({
      id: 'char_pic', name: 'Photo', style: 'picture', poses: [{ expression: 'happy', hash }],
    });
    const fb = flipbookWithActors('char_pic');
    const extras = clipboardNeeds([fb], comic);
    expect(extras.characters.map((c) => c.id)).toEqual(['char_pic']);
    expect(extras.assets.map((a) => a.hash)).toEqual([hash]);
    expect(pastedUses([fb], extras.characters, hash)).toBe(true);
  });
});

/** A flipbook whose one actor is a character, drawn on f1 and f2. */
function flipbookWithActors(characterId) {
  const fb = createObject('flipbook', {
    w: 400,
    h: 300,
    frames: ['f1', 'f2'].map((id) => ({ id, hold: 1, strokes: [] })),
  });
  fb.actors = [{
    id: 'actor_mia',
    ease: 'even',
    obj: createObject('character', { characterId, w: 200, h: 400 }),
    keys: [
      { frame: 'f1', x: 100, y: 600, scale: 1, rot: 0, flipX: false },
      { frame: 'f2', x: 800, y: 600, scale: 1, rot: 0, flipX: false },
    ],
  }];
  return fb;
}

/** A flipbook whose one actor is a sticker, so it needs no character. */
function flipbookWithSticker() {
  const fb = createObject('flipbook', {
    w: 400,
    h: 300,
    frames: [{ id: 'f1', hold: 1, strokes: [] }],
  });
  fb.actors = [{
    id: 'actor_star',
    ease: 'even',
    obj: createObject('sticker', { assetRef: 'blocky-basic/star', w: 160, h: 160 }),
    keys: [{ frame: 'f1', x: 100, y: 600, scale: 1, rot: 0, flipX: false }],
  }];
  return fb;
}
