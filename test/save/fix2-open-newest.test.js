// @vitest-environment jsdom
/**
 * Picking a file for 📂 Open before, and while, an open is already in flight
 * (src/save/ui.js).
 *
 * A child who picks a file on the first second of the page is told the app is
 * still starting - and it used to be told "try again in a moment", so a child
 * picked the file again. Two opens then ran at the same time: the older one could
 * finish last and win (no question asked, the newer file's work lost), and the
 * child saw whichever happened to land. Now:
 *
 *   - the wait is told "your comic will open in a moment" - the pick is kept, so
 *     there is no reason to pick again;
 *   - a second pick replaces a first one that is still waiting, so only the
 *     newest pick is read and opened;
 *   - opens run one at a time, so a second file meets what the first one wrote
 *     and the "you already have this comic" question is asked;
 *   - the 20 s notice hands the "already said" flag back, so a child who gives up
 *     on the file and presses 💾 Save gets an answer rather than silence.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

/** The files the app tried to read, by name, in order. */
const read = [];
/** Holds the first read open, so a second pick lands while it is in flight. */
let readGate = null;

vi.mock('../../src/core/shareFile.js', () => ({
  PHONE_QUERY: '(max-width: 700px), (max-height: 500px)',
  isPhoneView: () => false,
  offerFile: () => null,
}));

vi.mock('../../src/save/comicFile.js', async (importOriginal) => ({
  ...(await importOriginal()),
  writeComicFile: vi.fn(async (comic) => new Blob([JSON.stringify({ id: comic.id })], { type: 'application/zip' })),
  // Each file is a version of the same comic, named after the file, so the test
  // can tell which version was read and which one ended up on screen.
  readComicFile: vi.fn(async (file) => {
    read.push(file.name);
    if (readGate) await readGate.promise;
    return { id: 'c1', title: file.name, updatedAt: '2026-01-01T00:00:00Z', assets: {}, pages: [] };
  }),
}));

/** The smallest editor setupSaving will take, remembering what it was asked to show. */
function fakeEditor(comic, opened = []) {
  return {
    comic,
    assets: {},
    stack: { canUndo: false },
    on: () => {},
    loadComic: (next) => { opened.push(next); },
  };
}

/** A comic store, optionally with a comic already saved in it. */
function fakeStore(seed = null) {
  const rows = new Map();
  if (seed) rows.set(seed.id, seed);
  return {
    rows,
    saved: [],
    list: async () => [...rows.values()],
    save: async (comic) => { rows.set(comic.id, comic); return 'saved'; },
    load: async (id) => rows.get(id) || null,
    delete: async (id) => { rows.delete(id); },
  };
}

/** Pick a file with the input the Open button really uses. */
function pickAFile(name) {
  const input = /** @type {HTMLInputElement} */ (document.querySelector('input[type="file"]'));
  expect(input).not.toBeNull();
  const file = new File(['zip bytes'], name, { type: 'application/zip' });
  Object.defineProperty(input, 'files', { configurable: true, value: [file] });
  input.dispatchEvent(new Event('change'));
  return file;
}

/** Watch the messages the app would show, the way src/main.js does. */
function watchMessages() {
  const seen = [];
  document.addEventListener('app-message', (e) => {
    const detail = /** @type {CustomEvent} */ (e).detail;
    seen.push(typeof detail === 'string' ? detail : detail && detail.message);
  });
  return seen;
}

/** The "you already have this comic" dialog, once it is up. */
function conflictDialog() {
  return /** @type {HTMLDialogElement | null} */ (document.getElementById('import-conflict-dialog'));
}

/** Answer the question the way the child would: "📄 Open as a copy". */
function answerCopy() {
  const dialog = conflictDialog();
  expect(dialog).not.toBeNull();
  dialog.returnValue = 'copy';
  dialog.dispatchEvent(new Event('close'));
}

beforeEach(() => {
  read.length = 0;
  readGate = null;
  vi.resetModules();
  document.body.innerHTML = '<button id="open-file">📂 Open file</button><button id="save-file">💾 Save a copy</button><span id="saved"></span>';
  // jsdom has no <dialog> methods; the question needs showModal and a close
  // event, which is exactly how the app's own dialog answers.
  const proto = /** @type {any} */ (window.HTMLDialogElement.prototype);
  if (!proto.showModal) {
    proto.showModal = function showModal() { this.setAttribute('open', ''); };
    proto.close = function close() { this.removeAttribute('open'); };
  }
});

describe('a second pick while the first is still waiting', () => {
  it('opens only the newest pick, and never reads the older one', async () => {
    const ui = await import('../../src/save/ui.js');
    const opened = [];
    const editor = fakeEditor({ id: 'comic-n1', title: 'Mine', assets: {}, pages: [] }, opened);
    const store = fakeStore();

    // Both picks land while the app is still starting, so both are waiting.
    pickAFile('older.comic');
    await new Promise((r) => setTimeout(r, 0));
    pickAFile('newer.comic');

    await ui.setupSaving(editor, store, { say: () => {} });
    await vi.waitFor(() => expect(opened).toHaveLength(1));
    await new Promise((r) => setTimeout(r, 50));

    // One open, of the child's latest choice; the file they replaced is not read.
    expect(opened).toHaveLength(1);
    expect(opened[0].title).toBe('newer.comic');
    expect(read).toEqual(['newer.comic']);
    expect([...store.rows.values()].map((row) => row.title)).toEqual(['newer.comic']);
  });

  it('says its comic will open, so the child is not asked to pick again', async () => {
    vi.useFakeTimers();
    try {
      await import('../../src/save/ui.js');
      const seen = watchMessages();

      pickAFile('slow.comic');
      await vi.advanceTimersByTimeAsync(0);
      expect(seen).toEqual(['Getting your comic ready…']);

      await vi.advanceTimersByTimeAsync(20 * 1000);
      expect(seen).toEqual([
        'Getting your comic ready…',
        'Still starting — your comic will open in a moment.',
      ]);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('two picks that are both read', () => {
  it('opens them one at a time, each through the "you already have this comic" question', async () => {
    const ui = await import('../../src/save/ui.js');
    const opened = [];
    const store = fakeStore();
    const editor = fakeEditor({ id: 'comic-n2', title: 'Mine', assets: {}, pages: [] }, opened);
    await ui.setupSaving(editor, store, { say: () => {} });
    // A comic of this id is already saved here, with newer work than either file
    // (seeded after start-up, so the "keep working on it?" box is not part of
    // this test).
    store.rows.set('c1', {
      id: 'c1',
      title: 'Family',
      updatedAt: '2026-01-09T00:00:00Z',
      assets: {},
      pages: [],
    });

    // The first file is slow to read: the second pick lands while it is in hand.
    readGate = (() => {
      let release = () => {};
      const promise = new Promise((resolve) => { release = resolve; });
      return { promise, release: () => { release(); readGate = null; } };
    })();
    pickAFile('first.comic');
    await vi.waitFor(() => expect(read).toEqual(['first.comic']));
    pickAFile('second.comic');
    await new Promise((r) => setTimeout(r, 0));

    // The second file is not read while the first one's question is up.
    readGate.release();
    await vi.waitFor(() => expect(conflictDialog()).not.toBeNull());
    expect(read).toEqual(['first.comic']);

    answerCopy();
    // ...and the second pick follows the first one, not beside it.
    await vi.waitFor(() => expect(read).toEqual(['first.comic', 'second.comic']));
    await vi.waitFor(() => expect(conflictDialog()).not.toBeNull());
    answerCopy();

    await vi.waitFor(() => expect(opened).toHaveLength(2));
    // The comic the child is left with is the newest pick, and both files are in
    // the browser: nothing the child chose was thrown away.
    expect(opened[1].title).toMatch(/^second\.comic/);
    const titles = [...store.rows.values()].map((row) => row.title);
    expect(titles.some((title) => title.startsWith('first.comic'))).toBe(true);
    expect(titles.some((title) => title.startsWith('second.comic'))).toBe(true);
  });
});

describe('the 20 s notice for a picked file', () => {
  it('leaves a later press of Save an answer of its own', async () => {
    vi.useFakeTimers();
    try {
      const ui = await import('../../src/save/ui.js');
      const seen = watchMessages();
      const opened = [];
      const editor = fakeEditor({ id: 'comic-n3', title: 'Mine', assets: {}, pages: [] }, opened);

      pickAFile('waiting.comic');
      await vi.advanceTimersByTimeAsync(20 * 1000);
      expect(seen).toEqual([
        'Getting your comic ready…',
        'Still starting — your comic will open in a moment.',
      ]);

      // The child gives up on the file and presses Save. The app is still
      // starting, so the press must be told so - not wait in silence because a
      // note was already said for the file.
      document.getElementById('save-file').click();
      await vi.advanceTimersByTimeAsync(0);
      expect(seen).toEqual([
        'Getting your comic ready…',
        'Still starting — your comic will open in a moment.',
        'Getting your comic ready…',
      ]);

      // And the picked file is still in hand: it opens when the app is ready.
      await ui.setupSaving(editor, fakeStore(), { say: (m) => seen.push(m) });
      await vi.advanceTimersByTimeAsync(1000);
      expect(opened).toHaveLength(1);
      expect(opened[0].title).toBe('waiting.comic');
    } finally {
      vi.useRealTimers();
    }
  });
});

afterEach(() => {
  vi.useRealTimers();
});
