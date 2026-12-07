// @vitest-environment jsdom
/**
 * The Drive block (src/save/drive/ui.js) when a comic is opened or switched to.
 * The sign-in object, Drive client, sync rules and PIN box are injected, so this
 * exercises only the wiring: a live token means the open comic is checked for a
 * newer Drive copy, and a result for a comic that is no longer open is ignored.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { setupDrive } from '../../src/save/drive/ui.js';

function markup() {
  document.body.innerHTML = `
    <section data-drive hidden>
      <p data-drive-status></p>
      <button data-drive-connect></button>
      <button data-drive-save></button>
      <button data-drive-open></button>
      <button data-drive-newer hidden></button>
      <div data-drive-list hidden></div>
      <p data-drive-where hidden></p>
      <p data-drive-hint hidden></p>
      <button data-drive-disconnect></button>
      <button data-drive-pin></button>
    </section>
    <dialog id="drive-conflict-dialog"><p data-text></p></dialog>`;
}

function stubEditor(comic) {
  const listeners = new Map();
  return {
    comic,
    assets: {},
    on(name, fn) {
      listeners.set(name, fn);
      return () => listeners.delete(name);
    },
    emit(name, value) {
      const fn = listeners.get(name);
      if (fn) fn(value);
    },
  };
}

function stubAuth() {
  return {
    available: () => true,
    ready: () => true,
    connected: () => true,
    token: () => 'tok',
    beforeAction: async () => true,
    loadGis: async () => {},
    forget: () => {},
    connect: async () => ({ ok: true, message: '' }),
    disconnect: async () => ({ ok: true, message: '' }),
  };
}

function setupFor(editor, sync) {
  const pin = { askPin: async () => true, changePin: async () => true, hasPin: () => true };
  return setupDrive({
    editor,
    store: {},
    saver: { flush: async () => {} },
    say: () => {},
    dialog: null,
    switchTo: async () => {},
    pin,
    auth: stubAuth(),
    drive: {},
    sync,
  });
}

/** A sync stub whose checkOnOpen waits for the test to answer. */
function gatedSync() {
  let answer;
  const sync = {
    checkOnOpen: vi.fn(() => new Promise((resolve) => { answer = resolve; })),
    answer: (value) => answer(value),
    saveComic: vi.fn(),
    resolve: vi.fn(),
    listRemote: vi.fn(),
    openRemote: vi.fn(),
    forget: vi.fn(),
  };
  return sync;
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

beforeEach(() => {
  markup();
  localStorage.clear();
});

describe('a newer Drive copy when a comic is opened', () => {
  it('runs the check on the editor "comic" event while a token is live', async () => {
    const comic = { id: 'c1', updatedAt: '2026-12-06T10:00:00.000Z', title: 'Space Cats' };
    const editor = stubEditor(comic);
    const sync = gatedSync();
    const setup = setupFor(editor, sync);
    const newerBtn = document.querySelector('[data-drive-newer]');
    expect(newerBtn.hidden).toBe(true);

    editor.emit('comic', comic);
    expect(sync.checkOnOpen).toHaveBeenCalledTimes(1);
    expect(sync.checkOnOpen).toHaveBeenCalledWith(comic);

    sync.answer('newer');
    await flush();
    expect(newerBtn.hidden).toBe(false);
    expect(setup.connected()).toBe(true);
  });

  it('ignores a result for a comic that is no longer open', async () => {
    const first = { id: 'c1', updatedAt: '2026-12-06T10:00:00.000Z', title: 'One' };
    const editor = stubEditor(first);
    const sync = gatedSync();
    setupFor(editor, sync);
    const newerBtn = document.querySelector('[data-drive-newer]');

    editor.emit('comic', first);
    // The child switches to another comic before Drive answers.
    editor.comic = { id: 'c2', updatedAt: '2026-12-06T10:05:00.000Z', title: 'Two' };
    sync.answer('newer');
    await flush();
    expect(newerBtn.hidden).toBe(true);
  });

  it('does nothing without a live token', async () => {
    const comic = { id: 'c1', updatedAt: '2026-12-06T10:00:00.000Z', title: 'Space Cats' };
    const editor = stubEditor(comic);
    const sync = gatedSync();
    const auth = stubAuth();
    // No token: checkOnOpen must not be asked at all.
    auth.connected = () => false;
    const pin = { askPin: async () => true, changePin: async () => true, hasPin: () => true };
    setupDrive({
      editor,
      store: {},
      saver: { flush: async () => {} },
      say: () => {},
      dialog: null,
      switchTo: async () => {},
      pin,
      auth,
      drive: {},
      sync,
    });
    editor.emit('comic', comic);
    expect(sync.checkOnOpen).not.toHaveBeenCalled();
  });
});

describe('the where-are-my-comics line', () => {
  const state = { folderId: 'f1', folderName: 'Comic Studio', deviceId: 'dev-a', records: {} };

  /**
   * A block wired to a Drive that answers an empty list, on top of whatever
   * this browser already stored (`seed` null: a fresh browser, nothing stored).
   */
  function wired(comic, auth = stubAuth(), seed = state) {
    if (seed) localStorage.setItem('comic-studio:drive', JSON.stringify(seed));
    const editor = stubEditor(comic);
    const sync = gatedSync();
    sync.listRemote = vi.fn(async () => []);
    const setup = setupDrive({
      editor,
      store: {},
      saver: { flush: async () => {} },
      say: () => {},
      dialog: null,
      switchTo: async () => {},
      pin: { askPin: async () => true, changePin: async () => true, hasPin: () => true },
      auth,
      drive: {},
      sync,
    });
    return { editor, auth, setup, sync };
  }

  /** What sync.js's readyState() does before it uploads: store the folder it used. */
  function remembers(folderId, folderName = 'Comic Studio') {
    const stored = JSON.parse(localStorage.getItem('comic-studio:drive') || '{"deviceId":"dev-a","records":{}}');
    localStorage.setItem('comic-studio:drive', JSON.stringify({ ...stored, folderId, folderName }));
  }

  const whereEl = () => document.querySelector('[data-drive-where]');

  it('keeps the line when the token lapses: the link needs no token', async () => {
    const comic = { id: 'c1', updatedAt: '2026-12-06T10:00:00.000Z', title: 'Space Cats' };
    const { auth, setup } = wired(comic);
    expect(whereEl().hidden).toBe(true);

    document.querySelector('[data-drive-open]').click();
    await flush();
    await flush();
    expect(whereEl().hidden).toBe(false);
    expect(whereEl().textContent).toContain('Comics are in: My Drive > Comic Studio');

    // An hour later the token is gone, but the stored folder is not.
    auth.connected = () => false;
    setup.refresh();
    expect(whereEl().hidden).toBe(false);
    expect(whereEl().textContent).toContain('Comics are in: My Drive > Comic Studio');
  });

  it('goes away when the open comic changes, so it never speaks for a new one', async () => {
    const comic = { id: 'c1', updatedAt: '2026-12-06T10:00:00.000Z', title: 'Space Cats' };
    const { editor } = wired(comic);
    document.querySelector('[data-drive-open]').click();
    await flush();
    await flush();
    expect(whereEl().hidden).toBe(false);

    editor.comic = { id: 'c2', updatedAt: '2026-12-06T10:05:00.000Z', title: 'Space Dogs' };
    editor.emit('comic', editor.comic);
    expect(whereEl().hidden).toBe(true);
    expect(whereEl().textContent).toBe('');
  });

  // A line outlives the action that made it unless the action takes it away
  // first: it must never sit under an error, saying where a comic that was not
  // saved is.

  it('a save that fails takes the line away, even when it made a new folder first', async () => {
    const comic = { id: 'c1', updatedAt: '2026-12-06T10:00:00.000Z', title: 'Space Cats' };
    const { sync } = wired(comic);
    document.querySelector('[data-drive-open]').click();
    await flush();
    await flush();
    expect(whereEl().textContent).toContain('Comics are in: My Drive > Comic Studio');

    // The folder this laptop had was binned, so the save makes a new one, stores
    // it, and then the upload fails.
    sync.saveComic = vi.fn(async () => {
      remembers('f2', 'New folder');
      throw Object.assign(new Error('server'), { code: 'server' });
    });
    document.querySelector('[data-drive-save]').click();
    await flush();
    await flush();
    expect(whereEl().hidden).toBe(true);
    expect(whereEl().textContent).toBe('');
  });

  it('a list that fails takes the line away', async () => {
    const comic = { id: 'c1', updatedAt: '2026-12-06T10:00:00.000Z', title: 'Space Cats' };
    const { sync } = wired(comic);
    sync.saveComic = vi.fn(async () => {
      remembers('f1');
      return { status: 'saved' };
    });
    document.querySelector('[data-drive-save]').click();
    await flush();
    await flush();
    expect(whereEl().textContent).toContain('Saved to: My Drive > Comic Studio');

    sync.listRemote = vi.fn(async () => {
      throw Object.assign(new Error('server'), { code: 'server' });
    });
    document.querySelector('[data-drive-open]').click();
    await flush();
    await flush();
    expect(whereEl().hidden).toBe(true);
    expect(whereEl().textContent).toBe('');
  });

  it('a reload that comes back online with no save or list shows no line', async () => {
    const comic = { id: 'c1', updatedAt: '2026-12-06T10:00:00.000Z', title: 'Space Cats' };
    // A folder is remembered from an earlier visit, but nothing has been saved
    // or listed in this page: the line describes an action, not the storage.
    const { setup } = wired(comic);
    expect(whereEl().hidden).toBe(true);

    window.dispatchEvent(new Event('offline'));
    window.dispatchEvent(new Event('online'));
    setup.refresh();
    await flush();
    expect(whereEl().hidden).toBe(true);
    expect(whereEl().textContent).toBe('');
  });

  it('the line goes when the stored folder is no longer the one it describes', async () => {
    const comic = { id: 'c1', updatedAt: '2026-12-06T10:00:00.000Z', title: 'Space Cats' };
    const { setup, sync } = wired(comic);
    document.querySelector('[data-drive-open]').click();
    await flush();
    await flush();
    expect(whereEl().textContent).toContain('Comics are in: My Drive > Comic Studio');

    // Something else put a different folder in this browser's storage: another
    // tab whose save made a new folder, or a binned folder replaced. The line
    // still names the folder it was built from, so it goes until the next
    // success says where the comics are now.
    remembers('f2', 'Second folder');
    setup.refresh();
    expect(whereEl().hidden).toBe(true);
    expect(whereEl().textContent).toBe('');

    // The next save is about the new folder, so the line comes back for it.
    sync.saveComic = vi.fn(async () => ({ status: 'saved' }));
    document.querySelector('[data-drive-save]').click();
    await flush();
    await flush();
    expect(whereEl().hidden).toBe(false);
    expect(whereEl().textContent).toContain('Saved to: My Drive > Second folder');
    expect(whereEl().querySelector('a').getAttribute('href')).toBe('https://drive.google.com/drive/folders/f2');
  });

  it('a save names the folder Drive really has, even one renamed and found afresh', async () => {
    const comic = { id: 'c1', updatedAt: '2026-12-06T10:00:00.000Z', title: 'Space Cats' };
    // A fresh browser: nothing stored about a folder.
    const { sync } = wired(comic, stubAuth(), null);
    expect(whereEl().hidden).toBe(true);

    // sync.saveComic() found the folder a grown-up renamed, and stored its name
    // as Drive has it.
    sync.saveComic = vi.fn(async () => {
      remembers('maya', 'Comics by Maya');
      return { status: 'saved' };
    });
    document.querySelector('[data-drive-save]').click();
    await flush();
    await flush();
    expect(whereEl().hidden).toBe(false);
    expect(whereEl().textContent).toContain('Saved to: My Drive > Comics by Maya');
    expect(whereEl().querySelector('a').getAttribute('href')).toBe('https://drive.google.com/drive/folders/maya');
  });

  it('a Disconnect takes the line away', async () => {
    const comic = { id: 'c1', updatedAt: '2026-12-06T10:00:00.000Z', title: 'Space Cats' };
    const { sync } = wired(comic);
    document.querySelector('[data-drive-open]').click();
    await flush();
    await flush();
    expect(whereEl().hidden).toBe(false);

    // sync.forget() is what clears the folder id on a real disconnect.
    sync.forget = vi.fn(() => localStorage.removeItem('comic-studio:drive'));
    document.querySelector('[data-drive-disconnect]').click();
    await flush();
    await flush();
    expect(localStorage.getItem('comic-studio:drive')).toBe(null);
    expect(whereEl().hidden).toBe(true);
    expect(whereEl().textContent).toBe('');
  });
});

describe('Google is asked for its sign-in script only when Connect is pressed', () => {
  function wired(overrides = {}) {
    const loads = [];
    const auth = {
      ...stubAuth(),
      ready: () => false,
      connected: () => false,
      loadGis: () => {
        loads.push('gis');
        return Promise.resolve();
      },
      connect: vi.fn(async () => {
        loads.push('connect');
        return { ok: false, message: 'One moment… press Connect again in a second.' };
      }),
      ...overrides,
    };
    const editor = stubEditor({ id: 'c1', updatedAt: '2026-12-06T10:00:00.000Z', title: 'Space Cats' });
    const setup = setupDrive({
      editor,
      store: {},
      saver: { flush: async () => {} },
      say: () => {},
      dialog: null,
      switchTo: async () => {},
      pin: { askPin: async () => true, changePin: async () => true, hasPin: () => true },
      auth,
      drive: {},
      sync: gatedSync(),
    });
    return { auth, loads, setup };
  }

  it('opening My comics, or the network coming back, fetches nothing from Google', () => {
    const { loads, setup } = wired();
    setup.refresh();
    window.dispatchEvent(new Event('online'));
    window.dispatchEvent(new Event('offline'));
    expect(loads).toEqual([]);
  });

  it('leaves Connect pressable before the script has arrived', () => {
    wired();
    const connectBtn = document.querySelector('[data-drive-connect]');
    expect(connectBtn.hidden).toBe(false);
    expect(connectBtn.disabled).toBe(false);
    expect(document.querySelector('[data-drive-status]').textContent).toBe('');
  });

  it('presses Connect the moment the button is clicked, with no wait before it', () => {
    const { auth, loads } = wired();
    document.querySelector('[data-drive-connect]').click();
    expect(loads).toEqual(['connect']);
    expect(auth.connect).toHaveBeenCalledTimes(1);
  });
});

describe('the list of comics on Drive', () => {
  /** The block showing that list, over a Drive folder that is already known. */
  function listed(entries) {
    localStorage.setItem('comic-studio:drive', JSON.stringify({
      folderId: 'f1', folderName: 'Comic Studio', deviceId: 'dev-a', records: {},
    }));
    const editor = stubEditor({ id: 'c1', updatedAt: '2026-12-06T10:00:00.000Z', title: 'Space Cats' });
    const sync = gatedSync();
    sync.checkOnOpen = vi.fn(async () => 'none');
    sync.listRemote = vi.fn(async () => entries);
    setupDrive({
      editor,
      store: {},
      saver: { flush: async () => {} },
      say: () => {},
      dialog: null,
      switchTo: async () => {},
      pin: { askPin: async () => true, changePin: async () => true, hasPin: () => true },
      auth: stubAuth(),
      drive: {},
      sync,
    });
    return sync;
  }

  it('says a binned comic is in the bin, not on this laptop too', async () => {
    const sync = listed([
      { fileId: 'a', title: 'Space Cats', modifiedTime: '2026-12-06T09:00:00.000Z', onThisLaptop: true, binned: false },
      { fileId: 'b', title: 'Moon Bugs', modifiedTime: '2026-12-06T09:00:00.000Z', onThisLaptop: false, binned: true },
    ]);
    document.querySelector('[data-drive-open]').click();
    await flush();
    await flush();
    await flush();

    const words = [...document.querySelectorAll('[data-drive-list] .drive-open')].map((b) => b.textContent);
    expect(sync.listRemote).toHaveBeenCalled();
    expect(words[0]).toContain('on this laptop too');
    expect(words[1]).toContain('in the bin');
    expect(words[1]).not.toContain('on this laptop too');
  });
});
