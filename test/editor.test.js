import 'fake-indexeddb/auto';
import { describe, it, expect, vi } from 'vitest';
import { Editor } from '../src/core/editor.js';
import { AssetStore, hashBlob } from '../src/core/assets.js';
import { RendererRegistry } from '../src/core/renderers.js';
import { loadPackages } from '../src/core/packages.js';
import { addObject, addPage, removeObject } from '../src/core/edits.js';
import { createComic, createPage, createObject } from '../src/format/comic.js';

describe('Editor', () => {
  it('tracks the current page and clears the selection when it changes', () => {
    const comic = createComic();
    const editor = new Editor({ comic });
    const p2 = createPage();
    editor.stack.execute(addPage(comic, p2));
    const obj = createObject('caption');
    editor.stack.execute(addObject(comic, comic.pages[0].id, obj));
    editor.select([obj.id]);
    const pages = vi.fn();
    editor.on('page', pages);
    editor.setCurrentPage(p2.id);
    expect(editor.currentPage.id).toBe(p2.id);
    expect(editor.selection).toEqual([]);
    expect(pages).toHaveBeenCalledWith(p2.id);
    expect(() => editor.setCurrentPage('nope')).toThrow();
  });

  it('only selects objects on the current page and drops deleted ones', () => {
    const comic = createComic();
    const editor = new Editor({ comic });
    const pageId = comic.pages[0].id;
    const obj = createObject('caption');
    editor.stack.execute(addObject(comic, pageId, obj));
    editor.select([obj.id, 'ghost']);
    expect(editor.selection).toEqual([obj.id]);
    editor.stack.execute(removeObject(comic, pageId, obj.id));
    expect(editor.selection).toEqual([]);
  });

  it('moves to a valid page when undo removes the current one', () => {
    const comic = createComic();
    const editor = new Editor({ comic });
    const p2 = createPage();
    editor.stack.execute(addPage(comic, p2));
    editor.setCurrentPage(p2.id);
    editor.stack.undo();
    expect(editor.currentPageId).toBe(comic.pages[0].id);
  });

  it('loads a new comic, clears history and tells packages', () => {
    const editor = new Editor({ comic: createComic() });
    editor.stack.execute(addPage(editor.comic, createPage()));
    const loaded = vi.fn();
    editor.on('comic', loaded);
    const next = createComic('Second');
    editor.loadComic(next);
    expect(editor.comic).toBe(next);
    expect(editor.stack.canUndo).toBe(false);
    expect(loaded).toHaveBeenCalledWith(next);
  });

  it('refuses to load a damaged comic and keeps the old one', () => {
    const first = createComic();
    const editor = new Editor({ comic: first });
    const bad = createComic();
    bad.pages = [];
    expect(() => editor.loadComic(bad)).toThrow(/damaged/);
    expect(editor.comic).toBe(first);
  });

  it('keeps going when a listener throws', () => {
    const editor = new Editor({ comic: createComic() });
    const good = vi.fn();
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    editor.on('change', () => { throw new Error('bad listener'); });
    editor.on('change', good);
    editor.stack.execute(addPage(editor.comic, createPage()));
    expect(good).toHaveBeenCalled();
    spy.mockRestore();
  });
});

describe('AssetStore', () => {
  const png = (bytes) => new Blob([new Uint8Array(bytes)], { type: 'image/png' });

  it('hashes content with SHA-256', async () => {
    expect(await hashBlob(new Blob(['abc']))).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  });

  it('stores, finds, lists and deletes images by hash', async () => {
    const store = await AssetStore.open();
    const entry = await store.put(png([1, 2, 3]), { width: 10, height: 20 });
    expect(entry).toMatchObject({ mime: 'image/png', width: 10, height: 20 });
    expect(entry.hash).toMatch(/^[0-9a-f]{64}$/);
    expect(await store.has(entry.hash)).toBe(true);
    const again = await store.put(png([1, 2, 3]), { width: 10, height: 20 });
    expect(again.hash).toBe(entry.hash);
    expect((await store.keys()).filter((k) => k === entry.hash)).toHaveLength(1);
    const blob = await store.get(entry.hash);
    expect(new Uint8Array(await blob.arrayBuffer())).toEqual(new Uint8Array([1, 2, 3]));
    await store.delete(entry.hash);
    expect(await store.has(entry.hash)).toBe(false);
    expect(await store.get(entry.hash)).toBeNull();
  });

  it('refuses files that are not PNG or JPEG', async () => {
    const store = await AssetStore.open();
    await expect(store.put(new Blob(['<svg/>'], { type: 'image/svg+xml' }), { width: 1, height: 1 })).rejects.toThrow(/PNG/);
  });

  it('caches object URLs until released', async () => {
    const store = await AssetStore.open();
    const { hash } = await store.put(png([9]), { width: 1, height: 1 });
    const revoke = vi.spyOn(URL, 'revokeObjectURL');
    const a = await store.url(hash);
    expect(await store.url(hash)).toBe(a);
    store.releaseAll();
    expect(revoke).toHaveBeenCalledWith(a);
    expect(await store.url('0'.repeat(64))).toBeNull();
    revoke.mockRestore();
  });
});

describe('RendererRegistry', () => {
  it('registers one renderer per known type', () => {
    const r = new RendererRegistry();
    const renderer = { type: 'bubble', create: () => ({}), update: () => {} };
    r.register(renderer);
    expect(r.get('bubble').type).toBe('bubble');
    expect(r.get('caption')).toBeNull();
    expect(() => r.register(renderer)).toThrow(/already/);
    expect(() => r.register({ type: 'laser', create() {}, update() {} })).toThrow(/known/);
    expect(() => r.register({ type: 'sfx', update() {} })).toThrow(/create/);
    expect(() => r.register({ type: 'sfx', create() {}, update: 5 })).toThrow(/update/);
  });
});

describe('loadPackages', () => {
  it('loads good packages, runs setup and reports broken ones without stopping', async () => {
    const editor = new Editor({ comic: createComic() });
    const setup = vi.fn();
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const result = await loadPackages({
      './packages/good/index.js': async () => ({ setup }),
      './packages/broken/index.js': async () => { throw new Error('shortcut clash'); },
      './packages/plain/index.js': async () => ({}),
    }, editor);
    spy.mockRestore();
    expect(result.loaded).toEqual(['good', 'plain']);
    expect(result.failed.map((f) => f.name)).toEqual(['broken']);
    expect(setup).toHaveBeenCalledWith(editor);
  });

  it('starts every import before the first setup, then sets up in sorted order', async () => {
    const editor = new Editor({ comic: createComic() });
    const started = [];
    const events = [];
    /** @type {Record<string, { resolve: (m: any) => void, reject: (e: Error) => void }>} */
    const waits = {};
    const loader = (name) => () => {
      started.push(name);
      return new Promise((resolve, reject) => { waits[name] = { resolve, reject }; });
    };
    const pending = loadPackages({
      './packages/c/index.js': loader('c'),
      './packages/a/index.js': loader('a'),
      './packages/b/index.js': loader('b'),
    }, editor);
    // Every package is asked for straight away, not one per finished setup.
    expect(started.sort()).toEqual(['a', 'b', 'c']);
    // Resolve out of order: setup must still run a, b, c.
    waits.c.resolve({ setup: () => events.push('setup c') });
    await Promise.resolve();
    waits.a.resolve({ setup: () => events.push('setup a') });
    waits.b.resolve({ setup: () => events.push('setup b') });
    const result = await pending;
    expect(events).toEqual(['setup a', 'setup b', 'setup c']);
    expect(result.loaded).toEqual(['a', 'b', 'c']);
    expect(result.failed).toEqual([]);
  });

  it('keeps the same error message and stops nothing when an import fails', async () => {
    const editor = new Editor({ comic: createComic() });
    const events = [];
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const result = await loadPackages({
      './packages/one/index.js': async () => ({ setup: () => events.push('one') }),
      './packages/gone/index.js': async () => { throw new Error('chunk 404'); },
      './packages/three/index.js': async () => ({ setup: () => { throw new Error('setup broke'); } }),
      './packages/four/index.js': async () => ({ setup: () => events.push('four') }),
    }, editor);
    expect(spy.mock.calls.map((c) => c[0])).toEqual([
      'Package "gone" failed to load:',
      'Package "three" failed to load:',
    ]);
    spy.mockRestore();
    expect(events).toEqual(['four', 'one']);
    expect(result.failed.map((f) => f.name)).toEqual(['gone', 'three']);
  });
});
