// @vitest-environment jsdom
/* global document -- this test runs in the jsdom environment */
/**
 * ☁️ Sync My cast, the moment Drive connects, and the words it says when Drive
 * does not answer.
 *
 * The sign-in object and the Drive client are injected (as they are everywhere
 * in these tests), and the cast module is replaced with spies: what is being
 * asked here is only that the connect flow of src/save/drive/ui.js starts ONE
 * cast sync — never a timer, never a second one — and that the My cast tab can
 * see the one client the page has.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const castDrive = vi.hoisted(() => ({
  shareCastDrive: vi.fn(),
  syncCastOnConnect: vi.fn(async () => null),
  castDriveApi: vi.fn(() => null),
  renderCastSyncButton: vi.fn(() => ({ refresh: async () => {}, running: () => false })),
}));
vi.mock('../../src/save/drive/castSyncUi.js', () => castDrive);

const { setupDrive } = await import('../../src/save/drive/ui.js');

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

function stubEditor() {
  return {
    comic: { id: 'c1', title: 'Space Cats' },
    assets: { name: 'the pictures' },
    on: () => () => {},
  };
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

beforeEach(() => {
  castDrive.shareCastDrive.mockClear();
  castDrive.syncCastOnConnect.mockClear();
  markup();
});

describe('a connect starts one My cast sync', () => {
  it('runs it once, with the page\'s picture store and comics', async () => {
    const editor = stubEditor();
    const store = { list: async () => [] };
    const auth = {
      available: () => true,
      connected: () => false,
      token: () => 'tok',
      beforeAction: async () => true,
      loadGis: async () => {},
      forget: () => {},
      connect: async () => ({ ok: true, message: '' }),
      disconnect: async () => ({ ok: true, message: '' }),
    };
    setupDrive({
      editor,
      store,
      saver: { flush: async () => {} },
      say: () => {},
      dialog: null,
      switchTo: async () => {},
      pin: { askPin: async () => true, changePin: async () => true, hasPin: () => true },
      auth,
      drive: { listByApp: async () => [] },
      sync: { checkOnOpen: async () => 'same', forget: () => {}, saveComic: vi.fn(), resolve: vi.fn() },
    });

    // The client is offered to My cast, once, as a getter (not a snapshot).
    expect(castDrive.shareCastDrive).toHaveBeenCalledTimes(1);
    expect(typeof castDrive.shareCastDrive.mock.calls[0][0]).toBe('function');
    expect(castDrive.syncCastOnConnect).not.toHaveBeenCalled();

    document.querySelector('[data-drive-connect]').click();
    await flush();
    await flush();

    expect(castDrive.syncCastOnConnect).toHaveBeenCalledTimes(1);
    expect(castDrive.syncCastOnConnect.mock.calls[0][0]).toMatchObject({
      assets: editor.assets,
      comicsStore: store,
      comic: editor.comic,
    });

    // Nothing else asks again: no timer, no second sync.
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(castDrive.syncCastOnConnect).toHaveBeenCalledTimes(1);
  });

  it('does not run a sync when the grown-up cancels', async () => {
    const editor = stubEditor();
    setupDrive({
      editor,
      store: {},
      saver: { flush: async () => {} },
      say: () => {},
      dialog: null,
      switchTo: async () => {},
      pin: { askPin: async () => true, changePin: async () => true, hasPin: () => true },
      auth: {
        available: () => true,
        connected: () => false,
        token: () => null,
        beforeAction: async () => true,
        loadGis: async () => {},
        forget: () => {},
        connect: async () => ({ ok: false, message: '' }),
        disconnect: async () => ({ ok: true, message: '' }),
      },
      drive: {},
      sync: { checkOnOpen: async () => 'same', forget: () => {} },
    });
    document.querySelector('[data-drive-connect]').click();
    await flush();
    await flush();
    expect(castDrive.syncCastOnConnect).not.toHaveBeenCalled();
  });
});
