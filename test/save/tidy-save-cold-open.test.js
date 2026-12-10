// @vitest-environment jsdom
/**
 * A `.comic` file picked before the app has started (src/save/ui.js, Open).
 *
 * The Open button and its hidden file input work from the first second of the
 * page; the store and the saver only exist once setupSaving has run. A file
 * picked in that gap used to wait with nothing said, and after 20 s it was
 * dropped: the child had to find the file again and pick it a second time.
 *
 * It now gets the same "Getting your comic ready…" note as a press of Save, a
 * plain "your comic will open in a moment" at 20 s, and the picked file is kept: when the app finally
 * starts, the file is opened. The last test is the ordinary case - a file picked
 * after the app is ready opens at once - so the waiting path cannot pass by
 * breaking the one that was always fine.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

/** What the picked file reads as (a real `.comic` is a zip; the bytes do not matter here). */
const READ = { id: 'from-file', title: 'From file', assets: {}, pages: [] };

vi.mock('../../src/core/shareFile.js', () => ({
  PHONE_QUERY: '(max-width: 700px), (max-height: 500px)',
  isPhoneView: () => false,
  offerFile: () => null,
}));

vi.mock('../../src/save/comicFile.js', async (importOriginal) => ({
  ...(await importOriginal()),
  writeComicFile: vi.fn(async (comic) => new Blob([JSON.stringify({ id: comic.id })], { type: 'application/zip' })),
  readComicFile: vi.fn(async () => READ),
}));

/** The smallest editor setupSaving will take, remembering what it was asked to show. */
function fakeEditor(comic, opened) {
  return {
    comic,
    assets: {},
    stack: { canUndo: false },
    on: () => {},
    loadComic: (next) => { opened.push(next); },
  };
}

/** A comic store with nothing saved in it. */
function fakeStore() {
  const rows = new Map();
  return {
    rows,
    list: async () => [],
    save: async (comic) => { rows.set(comic.id, comic); return 'saved'; },
    load: async (id) => rows.get(id) || null,
    delete: async (id) => { rows.delete(id); },
  };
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

/** Pick a file with the input the Open button really uses. */
function pickAFile(name = 'mine.comic') {
  const input = /** @type {HTMLInputElement} */ (document.querySelector('input[type="file"]'));
  expect(input).not.toBeNull();
  const file = new File(['zip bytes'], name, { type: 'application/zip' });
  Object.defineProperty(input, 'files', { configurable: true, value: [file] });
  input.dispatchEvent(new Event('change'));
  return file;
}

beforeEach(() => {
  vi.resetModules();
  document.body.innerHTML = '<button id="open-file">📂 Open file</button><button id="save-file">💾 Save a copy</button>';
});

describe('a file picked before the app has started', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-01T10:00:00Z'));
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('is opened when the app is ready, and says so while it waits', async () => {
    const ui = await import('../../src/save/ui.js');
    const seen = watchMessages();
    const opened = [];
    const editor = fakeEditor({ id: 'comic-o1', title: 'Mine', assets: {}, pages: [] }, opened);
    const store = fakeStore();

    pickAFile();
    await vi.advanceTimersByTimeAsync(0);

    // Not silent: the same words a press of Save gets.
    expect(seen).toEqual(['Getting your comic ready…']);
    expect(opened).toHaveLength(0);

    // The app finishes starting: the file the child picked is still in hand.
    await ui.setupSaving(editor, store, { say: () => {} });
    await vi.advanceTimersByTimeAsync(0);

    expect(opened).toHaveLength(1);
    expect(opened[0].id).toBe('from-file');
    expect(store.rows.has('from-file')).toBe(true);
  });

  it('keeps the picked file past the 20 s, and still opens it when the app arrives', async () => {
    const ui = await import('../../src/save/ui.js');
    const seen = watchMessages();
    const opened = [];
    const editor = fakeEditor({ id: 'comic-o2', title: 'Mine', assets: {}, pages: [] }, opened);

    pickAFile();
    await vi.advanceTimersByTimeAsync(20 * 1000);

    // Told plainly that the start is slow - but the pick is not thrown away.
    expect(seen).toEqual(['Getting your comic ready…', 'Still starting — your comic will open in a moment.']);
    expect(opened).toHaveLength(0);

    await ui.setupSaving(editor, fakeStore(), { say: () => {} });
    await vi.advanceTimersByTimeAsync(0);

    expect(opened).toHaveLength(1);
    expect(opened[0].id).toBe('from-file');
  });
});

describe('a file picked after the app is ready', () => {
  it('opens at once, with no note about starting', async () => {
    const ui = await import('../../src/save/ui.js');
    const seen = watchMessages();
    const opened = [];
    const editor = fakeEditor({ id: 'comic-o3', title: 'Mine', assets: {}, pages: [] }, opened);
    await ui.setupSaving(editor, fakeStore(), { say: () => {} });

    pickAFile();
    await vi.waitFor(() => expect(opened).toHaveLength(1));

    expect(opened[0].id).toBe('from-file');
    expect(seen).toEqual([]);
  });
});
