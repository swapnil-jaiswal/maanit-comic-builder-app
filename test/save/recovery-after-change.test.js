// @vitest-environment jsdom
/**
 * Which comic recovery offers after a Change shape (review fix 3).
 *
 * "Keep a copy" writes a new comic first, and the autosave writes the changed
 * one about a second later. If the tab closes in that gap, the newest comic in
 * the store is the copy: a child who comes back is put on "My comic (Tall)",
 * the comic that did not change. The dialog now saves the converted comic
 * straight away, and the store tells two saves in one millisecond apart, so the
 * comic that was really changed is always the newest.
 */
import 'fake-indexeddb/auto';
import { describe, it, expect } from 'vitest';
import { AssetStore } from '../../src/core/assets.js';
import { Editor } from '../../src/core/editor.js';
import { ComicStore, autoSave } from '../../src/save/projects.js';
import { keepCopy } from '../../src/save/backup.js';
import { createComic } from '../../src/format/comic.js';
import { planConversion } from '../../src/packages/shapes/convert.js';
import { changeShapeCommand } from '../../src/packages/shapes/command.js';

describe('ComicStore: newest first', () => {
  it('tells apart two comics saved in the same millisecond', async () => {
    const assets = await AssetStore.open();
    const store = new ComicStore(assets.db);
    const first = createComic('First');
    const second = createComic('Second');

    // No sleep between the two: an old laptop, or a fast disk, saves in the
    // same millisecond, and "newest first" must still mean something.
    await store.save(first);
    await store.save(second);

    const list = await store.list();
    expect(list[0].title).toBe('Second');
    expect(list[1].title).toBe('First');
    expect(list[0].savedAt > list[1].savedAt).toBe(true);
  });
});

describe('recovery after Change shape', () => {
  /** A store, an editor on a Tall comic already saved, and its autosave. */
  async function scene() {
    const assets = await AssetStore.open();
    const store = new ComicStore(assets.db);
    const editor = new Editor({ comic: createComic('Change shape') });
    await store.save(editor.comic);
    const saver = autoSave(editor, store, { delayMs: 10000 });
    return { store, editor, saver };
  }

  it('offers the kept copy as the newest comic while the autosave has not run', async () => {
    const { store, editor } = await scene();
    const copyId = await keepCopy(store, editor.comic);
    editor.stack.execute(changeShapeCommand(editor.comic, planConversion(editor.comic, 'wide')));

    // The gap the review found: the copy was saved after the comic.
    const list = await store.list();
    expect(list[0].id).toBe(copyId);
    expect(list[0].title).toBe('Change shape (Tall)');
  });

  it('offers the converted comic as the newest comic once it is saved', async () => {
    const { store, editor, saver } = await scene();
    const copyId = await keepCopy(store, editor.comic);
    editor.stack.execute(changeShapeCommand(editor.comic, planConversion(editor.comic, 'wide')));

    // What the Change shape dialog does straight after the change.
    await saver.flush();

    const newest = (await store.list())[0];
    expect(newest.id).toBe(editor.comic.id);
    expect(newest.id).not.toBe(copyId);
    expect((await store.load(editor.comic.id)).page.width).toBe(1760);
  });
});
