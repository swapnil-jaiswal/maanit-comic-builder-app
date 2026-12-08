// @vitest-environment jsdom
/**
 * "🗑️ Remove from Drive" (piece del-drive): a Drive comic goes to Google
 * Drive's own Trash, never further.
 *
 * - api.js `trash(fileId)` PATCHes the file with `{ trashed: true }`. It never
 *   sends DELETE and never empties the Trash, so a grown-up can always get the
 *   comic back from drive.google.com → Trash for 30 days.
 * - Every row of the Drive list in My comics gets "🗑️ Remove from Drive". It
 *   asks first, in the app's own small <dialog> (#drive-trash-dialog, closed
 *   with returnValue 'trash' for yes), and the comic in this browser is never
 *   touched. The list is asked for again afterwards; a failure is said plainly.
 * - setupDrive() also hands src/save/ui.js two functions for the bin question
 *   (piece del-local): `copyOf(comicId)` and `trashCopy(comicId)`. Neither ever
 *   opens a sign-in pop-up: with no live token they answer null / not ok.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { setupDrive } from '../../src/save/drive/ui.js';
import { createDriveApi, DRIVE_API, DriveError } from '../../src/save/drive/api.js';

const ASK = 'Move “Space Cats” to Google Drive\'s Trash? You can get it back from drive.google.com → Trash for 30 days.';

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

/** jsdom has no <dialog> methods: stand in for the browser's own. */
function stubDialogs() {
  const proto = document.createElement('dialog').constructor.prototype;
  if (!proto.showModal) {
    /** @this {HTMLElement} */
    proto.showModal = function showModal() { this.open = true; };
    /** @this {HTMLElement} */
    proto.close = function close(value) {
      if (value !== undefined) this.returnValue = value;
      this.open = false;
      this.dispatchEvent(new Event('close'));
    };
  }
}

function stubEditor(comic) {
  return { comic, assets: {}, on: () => () => {} };
}

function stubAuth({ connected = true } = {}) {
  return {
    available: () => true,
    ready: () => true,
    connected: vi.fn(() => connected),
    token: () => (connected ? 'tok' : null),
    beforeAction: vi.fn(async () => connected),
    loadGis: async () => {},
    forget: vi.fn(),
    connect: vi.fn(async () => ({ ok: true, message: '' })),
    disconnect: async () => ({ ok: true, message: '' }),
  };
}

/** A store whose every write is a spy: removing from Drive must call none. */
function spyStore() {
  return {
    save: vi.fn(async () => 'saved'),
    delete: vi.fn(async () => {}),
    bin: vi.fn(async () => null),
    restore: vi.fn(async () => null),
    info: vi.fn(async () => null),
    load: vi.fn(async () => null),
    list: vi.fn(async () => []),
  };
}

const ENTRY = { fileId: 'f1', comicId: 'c1', title: 'Space Cats', modifiedTime: '2026-12-06T10:00:00.000Z', size: 10, onThisLaptop: true, binned: false };

function wire({ auth = stubAuth(), drive = {}, sync = null, store = spyStore() } = {}) {
  const say = vi.fn();
  const editor = stubEditor({ id: 'c9', updatedAt: '2026-12-06T10:00:00.000Z', title: 'Open one' });
  const setup = setupDrive({
    editor,
    store,
    saver: { flush: async () => {} },
    say,
    dialog: null,
    switchTo: vi.fn(async () => {}),
    pin: { askPin: async () => true, changePin: async () => true, hasPin: () => true },
    auth,
    drive,
    ...(sync ? { sync } : {}),
  });
  return { setup, say, store, auth, drive, sync };
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
const settle = async () => { for (let i = 0; i < 6; i += 1) await flush(); };
const listEl = () => /** @type {HTMLElement} */ (document.querySelector('[data-drive-list]'));
const statusEl = () => /** @type {HTMLElement} */ (document.querySelector('[data-drive-status]'));
const trashDialog = () => /** @type {HTMLDialogElement | null} */ (document.getElementById('drive-trash-dialog'));
const removeButtons = () => [...listEl().querySelectorAll('button')].filter((b) => b.textContent.trim() === '🗑️ Remove from Drive');

/** A sync stub that lists one comic, and then whatever `after` says. */
function listingSync(after = [ENTRY]) {
  let calls = 0;
  return {
    checkOnOpen: vi.fn(async () => 'none'),
    saveComic: vi.fn(),
    resolve: vi.fn(),
    listRemote: vi.fn(async () => { calls += 1; return calls === 1 ? [ENTRY] : after; }),
    openRemote: vi.fn(),
    forget: vi.fn(),
    pending: () => null,
  };
}

async function openList(sync, drive, store) {
  const wired = wire({ sync, drive, store });
  document.querySelector('[data-drive-open]').click();
  await settle();
  return wired;
}

beforeEach(() => {
  stubDialogs();
  markup();
  localStorage.clear();
  document.getElementById('drive-trash-dialog')?.remove();
});

describe('api.js trash(fileId)', () => {
  function fakeFetch(status, body = { id: 'f1', trashed: true }) {
    return vi.fn(async () => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } }));
  }

  it('PATCHes the file with trashed=true, and nothing else', async () => {
    const fetchImpl = fakeFetch(200);
    const api = createDriveApi({ getToken: () => 'tok', fetchImpl });
    expect(typeof api.trash).toBe('function');
    await expect(api.trash('f1')).resolves.toBe(true);

    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const [url, init] = fetchImpl.mock.calls[0];
    expect(String(url).startsWith(`${DRIVE_API}/files/f1`)).toBe(true);
    expect(init.method).toBe('PATCH');
    expect(JSON.parse(init.body)).toEqual({ trashed: true });
    expect(new Headers(init.headers).get('Authorization')).toBe('Bearer tok');
  });

  it('never sends DELETE and never empties the Trash', async () => {
    const fetchImpl = fakeFetch(200);
    const api = createDriveApi({ getToken: () => 'tok', fetchImpl });
    await api.trash('f1');
    for (const [url, init] of fetchImpl.mock.calls) {
      expect(String((init && init.method) || 'GET').toUpperCase()).not.toBe('DELETE');
      expect(String(url)).not.toContain('emptyTrash');
    }
    expect(api.emptyTrash).toBeUndefined();
    expect(api.delete).toBeUndefined();
  });

  it('answers false for a file that is not there any more', async () => {
    const api = createDriveApi({ getToken: () => 'tok', fetchImpl: fakeFetch(404, { error: {} }) });
    await expect(api.trash('gone')).resolves.toBe(false);
  });

  it('fails like every other call: 401 is auth, 500 is a DriveError', async () => {
    const auth = createDriveApi({ getToken: () => 'tok', fetchImpl: fakeFetch(401, {}) });
    await expect(auth.trash('f1')).rejects.toMatchObject({ code: 'auth' });
    const server = createDriveApi({ getToken: () => 'tok', fetchImpl: fakeFetch(500, {}) });
    await expect(server.trash('f1')).rejects.toBeInstanceOf(DriveError);
  });
});

describe('"🗑️ Remove from Drive" on each Drive row', () => {
  it('is on every row of the list', async () => {
    await openList(listingSync(), { trash: vi.fn(async () => true) });
    expect(listEl().hidden).toBe(false);
    expect(listEl().querySelector('.drive-open')).not.toBeNull();
    expect(removeButtons()).toHaveLength(1);
  });

  it('asks first, and Cancel sends nothing to Drive', async () => {
    const drive = { trash: vi.fn(async () => true) };
    await openList(listingSync(), drive);
    removeButtons()[0].click();
    await settle();

    const dialog = trashDialog();
    expect(dialog).not.toBeNull();
    expect(dialog.open).toBe(true);
    expect(dialog.classList.contains('words-dialog')).toBe(true);
    expect(dialog.textContent.replace(/\s+/g, ' ')).toContain(ASK);
    const words = [...dialog.querySelectorAll('button')].map((b) => b.textContent.trim());
    expect(words.some((w) => /Cancel/.test(w))).toBe(true);

    dialog.close('cancel');
    await settle();
    expect(drive.trash).not.toHaveBeenCalled();
    expect(removeButtons()).toHaveLength(1);
  });

  it('yes: trashes that file, leaves this browser alone, and lists again', async () => {
    const drive = { trash: vi.fn(async () => true) };
    const sync = listingSync([]);
    const { store } = await openList(sync, drive);
    removeButtons()[0].click();
    await settle();
    trashDialog().close('trash');
    await settle();

    expect(drive.trash).toHaveBeenCalledTimes(1);
    expect(drive.trash).toHaveBeenCalledWith('f1');
    // The copy in this browser is untouched.
    expect(store.save).not.toHaveBeenCalled();
    expect(store.delete).not.toHaveBeenCalled();
    expect(store.bin).not.toHaveBeenCalled();
    // The list is asked for again and shows what Drive has now.
    expect(sync.listRemote).toHaveBeenCalledTimes(2);
    expect(removeButtons()).toHaveLength(0);
    expect(listEl().textContent).toContain('No comics on Drive yet.');
  });

  it('a failure is said plainly and the row stays', async () => {
    const drive = { trash: vi.fn(async () => { throw new DriveError('server', 500); }) };
    const sync = listingSync();
    await openList(sync, drive);
    removeButtons()[0].click();
    await settle();
    trashDialog().close('trash');
    await settle();

    expect(drive.trash).toHaveBeenCalledTimes(1);
    expect(statusEl().textContent.trim()).not.toBe('');
    expect(statusEl().textContent).not.toMatch(/✓/);
    expect(listEl().textContent).toContain('Space Cats');
  });
});

describe('copyOf / trashCopy, for the bin question in My comics', () => {
  const STATE = {
    folderId: 'fold',
    deviceId: 'dev-a',
    records: { c1: { fileId: 'f1', version: 3, updatedAt: '2026-12-06T10:00:00.000Z', syncedAt: '2026-12-06T10:00:01.000Z' } },
  };
  const META = { id: 'f1', name: 'Space Cats.comic', size: 10, version: 3, modifiedTime: '2026-12-06T10:00:00.000Z', appProperties: { app: 'comic-studio', comicId: 'c1' }, trashed: false };

  /** A Drive client with the api.js interface, the real sync rules on top. */
  function apiStub() {
    return {
      getMeta: vi.fn(async (id) => (id === 'f1' ? { ...META } : null)),
      findByComicId: vi.fn(async () => null),
      findFolder: vi.fn(async () => ({ id: 'fold', name: 'Comic Studio', trashed: false })),
      ensureFolder: vi.fn(async () => ({ id: 'fold', name: 'Comic Studio' })),
      list: vi.fn(async () => [{ ...META }]),
      trash: vi.fn(async () => true),
      download: vi.fn(),
      upload: vi.fn(),
    };
  }

  it('are returned by setupDrive', () => {
    const { setup } = wire({ drive: apiStub() });
    expect(typeof setup.copyOf).toBe('function');
    expect(typeof setup.trashCopy).toBe('function');
  });

  it('copyOf finds the Drive copy this browser saved', async () => {
    localStorage.setItem('comic-studio:drive', JSON.stringify(STATE));
    const drive = apiStub();
    const { setup } = wire({ drive });
    await expect(setup.copyOf('c1')).resolves.toEqual({ fileId: 'f1', title: 'Space Cats' });
  });

  it('copyOf finds one another laptop saved, by its comic id', async () => {
    localStorage.setItem('comic-studio:drive', JSON.stringify({ ...STATE, records: {} }));
    const drive = apiStub();
    drive.findByComicId = vi.fn(async (folderId, comicId) => (comicId === 'c1' ? { ...META } : null));
    const { setup } = wire({ drive });
    await expect(setup.copyOf('c1')).resolves.toEqual({ fileId: 'f1', title: 'Space Cats' });
    await expect(setup.copyOf('other')).resolves.toBeNull();
  });

  it('copyOf is null when Drive is not connected, with no sign-in and no request', async () => {
    localStorage.setItem('comic-studio:drive', JSON.stringify(STATE));
    const drive = apiStub();
    const auth = stubAuth({ connected: false });
    const { setup } = wire({ drive, auth });
    await expect(setup.copyOf('c1')).resolves.toBeNull();
    expect(auth.connect).not.toHaveBeenCalled();
    expect(drive.getMeta).not.toHaveBeenCalled();
    expect(drive.findByComicId).not.toHaveBeenCalled();
  });

  it('copyOf never throws: a Drive error is "no copy known"', async () => {
    localStorage.setItem('comic-studio:drive', JSON.stringify(STATE));
    const drive = apiStub();
    drive.getMeta = vi.fn(async () => { throw new DriveError('offline', 0); });
    drive.findByComicId = vi.fn(async () => { throw new DriveError('offline', 0); });
    const { setup } = wire({ drive });
    await expect(setup.copyOf('c1')).resolves.toBeNull();
  });

  it('trashCopy moves that copy to the Trash (PATCH via trash), never DELETE', async () => {
    localStorage.setItem('comic-studio:drive', JSON.stringify(STATE));
    const drive = apiStub();
    const { setup, store } = wire({ drive });
    const answer = await setup.trashCopy('c1');
    expect(answer.ok).toBe(true);
    expect(drive.trash).toHaveBeenCalledWith('f1');
    expect(store.delete).not.toHaveBeenCalled();
    expect(store.bin).not.toHaveBeenCalled();
  });

  it('trashCopy says plainly when it did not work, and never throws', async () => {
    localStorage.setItem('comic-studio:drive', JSON.stringify(STATE));
    const drive = apiStub();
    drive.trash = vi.fn(async () => { throw new DriveError('server', 500); });
    const { setup } = wire({ drive });
    const answer = await setup.trashCopy('c1');
    expect(answer.ok).toBe(false);
    expect(typeof answer.message).toBe('string');
    expect(answer.message.trim()).not.toBe('');
  });

  it('trashCopy does nothing without a live token: no sign-in pop-up', async () => {
    localStorage.setItem('comic-studio:drive', JSON.stringify(STATE));
    const drive = apiStub();
    const auth = stubAuth({ connected: false });
    const { setup } = wire({ drive, auth });
    const answer = await setup.trashCopy('c1');
    expect(answer.ok).toBe(false);
    expect(auth.connect).not.toHaveBeenCalled();
    expect(drive.trash).not.toHaveBeenCalled();
  });

  it('the hidden block (no client ID) still hands over safe stand-ins', async () => {
    const auth = stubAuth();
    auth.available = () => false;
    const { setup } = wire({ auth, drive: apiStub() });
    await expect(setup.copyOf('c1')).resolves.toBeNull();
    await expect(setup.trashCopy('c1')).resolves.toMatchObject({ ok: false });
  });
});
