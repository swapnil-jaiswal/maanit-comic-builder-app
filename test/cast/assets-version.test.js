// @vitest-environment jsdom
/**
 * Two ways a page can lose the database under it, and what the child is told.
 *
 * A newer tab upgrade the shared database: this page's connection would keep
 * that upgrade blocked, so it lets go at once (`onversionchange`) and says the
 * app was updated. And an open that was refused through `onblocked` may still
 * finish later, once the other tab closes — that late connection is closed at
 * once, because nothing this call asked for can use it and holding it would
 * block the next upgrade.
 *
 * fake-indexeddb answers both: it fires `versionchange` on every open
 * connection and waits for them to close before an upgrade.
 */
import { describe, it, expect, afterEach, vi } from 'vitest';
import { IDBFactory } from 'fake-indexeddb';
import { openDatabase, OPEN_BLOCKED_MESSAGE, OPEN_UPDATED_MESSAGE } from '../../src/core/assets.js';

/** @type {Array<() => void>} */
const cleanups = [];

afterEach(() => {
  while (cleanups.length) cleanups.pop()();
});

describe('the database connection and other tabs', () => {
  it('lets go and says the app was updated when another tab upgrades it', async () => {
    const idb = new IDBFactory();
    const db = await openDatabase(idb);
    expect(typeof db.onversionchange).toBe('function');

    /** @type {any[]} */
    const messages = [];
    const listen = (e) => messages.push(e.detail);
    document.addEventListener('app-message', listen);
    cleanups.push(() => document.removeEventListener('app-message', listen));

    // Another tab, on a newer version of the app, needs to upgrade.
    const next = await new Promise((resolve, reject) => {
      const req = idb.open('comic-studio', 99);
      req.onupgradeneeded = () => { req.result.createObjectStore('extra', { keyPath: 'id' }); };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    cleanups.push(() => next.close());

    expect(messages).toHaveLength(1);
    expect(messages[0].message).toBe(OPEN_UPDATED_MESSAGE);
    expect(messages[0].sticky).toBe(true);
    // The old connection is really closed: it cannot be used for a transaction.
    expect(() => db.transaction('assets', 'readonly')).toThrow();
    // The other tab got its upgrade, which is what closing this page's
    // connection was for.
    expect([...next.objectStoreNames]).toContain('extra');
    expect(db.onversionchange).toBeTypeOf('function');
  });

  it('closes a connection that turns up after the open was refused', async () => {
    /** @type {any} */
    let request = null;
    const closed = [];
    const stubFactory = {
      open() {
        const db = { close: () => closed.push(db), onversionchange: null };
        request = { result: db };
        return request;
      },
    };

    const opening = openDatabase(stubFactory);
    request.onblocked();
    await expect(opening).rejects.toThrow(OPEN_BLOCKED_MESSAGE);

    // The other tab closed at last, and this open finished after all.
    request.onsuccess();
    expect(closed).toHaveLength(1);
    // Nothing watches a connection that was thrown away.
    expect(request.result.onversionchange).toBeNull();
  });

  it('watches the connection of an open that worked', async () => {
    const db = await openDatabase(new IDBFactory());
    cleanups.push(() => db.close());
    expect(typeof db.onversionchange).toBe('function');
    expect(typeof db.transaction).toBe('function');
  });

  it('says nothing about versions in a page with no document', async () => {
    const idb = new IDBFactory();
    const db = await openDatabase(idb);
    cleanups.push(() => db.close());
    const doc = globalThis.document;
    // A worker, or node: there is no page to tell.
    vi.stubGlobal('document', undefined);
    try {
      expect(() => db.onversionchange(new Event('versionchange'))).not.toThrow();
    } finally {
      vi.stubGlobal('document', doc);
    }
    expect(() => db.transaction('assets', 'readonly')).toThrow();
  });
});
