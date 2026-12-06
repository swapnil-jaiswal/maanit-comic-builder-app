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

  /** A block wired to a Drive that answers an empty list, after one save. */
  function wired(comic, auth = stubAuth()) {
    localStorage.setItem('comic-studio:drive', JSON.stringify(state));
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
    return { editor, auth, setup };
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
});
