// @vitest-environment jsdom
/**
 * Which copy of src/save/ui.js owns the two file buttons.
 *
 * The page loads this module once, but a browser can hold a stale cached chunk
 * beside a fresh one and run both. Only one copy ever has the saver (setupSaving
 * is called on it), so the copy that owns the saver must be the copy that owns
 * 💾 Save and 📂 Open:
 *
 *   - a stale copy evaluating AFTER the live one used to put its own press on
 *     the button, and that press waited 20 s on a saver that never came, so Save
 *     was dead for the whole session. It must not take the button away.
 *   - the same the other way round: a stale copy first, the live one second.
 *   - a press after a second load of the module is still answered by the live
 *     saver, with nothing said about waiting.
 *   - 📂 Open leaves one hidden file input behind, not one per copy, and the
 *     file picked with it opens whichever copy bound it.
 *
 * The press and the press in hand live on the page (see
 * `page` in src/save/ui.js), so these tests count files handed to the child and
 * looked-at files, not listeners.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

/** The downloads the app offered, in order (the stand-in for offerFile). */
const offered = [];
/** The files the app tried to read, by name. */
const read = [];

vi.mock('../../src/core/shareFile.js', () => ({
  PHONE_QUERY: '(max-width: 700px), (max-height: 500px)',
  isPhoneView: () => false,
  offerFile: (blob, name, options) => {
    offered.push({ blob, name, title: options && options.title });
    return null;
  },
}));

vi.mock('../../src/save/comicFile.js', async (importOriginal) => ({
  ...(await importOriginal()),
  writeComicFile: vi.fn(async (comic) => new Blob([JSON.stringify({ id: comic.id })], { type: 'application/zip' })),
  // A picked file reads as a comic of its own name, so the test can tell which
  // file was opened.
  readComicFile: vi.fn(async (file) => {
    read.push(file.name);
    return { id: 'from-file', title: file.name, assets: {}, pages: [] };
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

/** A comic store with nothing saved in it, which remembers what it wrote. */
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

/** Wait, in real time, like a finger does. */
function tapGap(ms) {
  return new Promise((r) => { setTimeout(r, ms); });
}

/** Pick a file with the input the Open button really uses. */
function pickAFile(name) {
  const inputs = document.querySelectorAll('input[type="file"]');
  const input = /** @type {HTMLInputElement} */ (inputs[0]);
  expect(input).toBeTruthy();
  const file = new File(['zip bytes'], name, { type: 'application/zip' });
  Object.defineProperty(input, 'files', { configurable: true, value: [file] });
  input.dispatchEvent(new Event('change'));
  return file;
}

beforeEach(() => {
  offered.length = 0;
  read.length = 0;
  vi.resetModules();
  document.body.innerHTML = '<button id="save-file">💾 Save a copy</button><button id="open-file">📂 Open file</button><span id="saved"></span>';
});

describe('Save when its module is evaluated twice', () => {
  it('a stale copy that evaluates after the live one does not take Save away', async () => {
    const live = await import('../../src/save/ui.js');
    const editor = fakeEditor({ id: 'comic-b1', title: 'Live copy', assets: {}, pages: [] });
    await live.setupSaving(editor, fakeStore(), { say: () => {} });

    // A stale cached chunk arrives late: its module runs, but setupSaving is
    // never called on it, so it has no saver at all.
    vi.resetModules();
    await import('../../src/save/ui.js');

    document.getElementById('save-file').click();
    // The live copy answers in milliseconds; the stale copy's press would sit on
    // this press for its whole 20 s and then say the app is still starting.
    await vi.waitFor(() => expect(offered).toHaveLength(1));
    expect(offered[0].title).toBe('Live copy');
    await tapGap(100);
    expect(offered).toHaveLength(1);
  });

  it('a stale copy that evaluates first does not take Save away either', async () => {
    // The stale copy: its module runs, and it is the one that binds the button.
    await import('../../src/save/ui.js');

    vi.resetModules();
    const live = await import('../../src/save/ui.js');
    const editor = fakeEditor({ id: 'comic-b2', title: 'Second try', assets: {}, pages: [] });
    await live.setupSaving(editor, fakeStore(), { say: () => {} });

    document.getElementById('save-file').click();
    await vi.waitFor(() => expect(offered).toHaveLength(1));
    expect(offered[0].title).toBe('Second try');
  });

  it('a press after a second load of the module still saves, through the live saver', async () => {
    const live = await import('../../src/save/ui.js');
    const editor = fakeEditor({ id: 'comic-b3', title: 'Split tap', assets: {}, pages: [] });
    await live.setupSaving(editor, fakeStore(), { say: () => {} });

    const button = /** @type {HTMLElement} */ (document.getElementById('save-file'));
    button.click();
    await vi.waitFor(() => expect(offered).toHaveLength(1));

    // The second load happens between the two taps of one double tap.
    vi.resetModules();
    await import('../../src/save/ui.js');

    const seen = [];
    document.addEventListener('app-message', (e) => seen.push(/** @type {CustomEvent} */ (e).detail.message));

    await tapGap(150);
    button.click();
    await tapGap(300);

    // A press after the first file was offered is a new save (every finished
    // save's next press makes a file, as the protected e2e tests expect), and
    // it is made by the live saver even though another copy loaded since.
    await vi.waitFor(() => expect(offered).toHaveLength(2));
    expect(offered[1].title).toBe('Split tap');
    // ...and nothing was said: a copy with no saver would have told the child
    // "Getting your comic ready…" and then waited its 20 s for a saver that
    // never comes.
    expect(seen).toEqual([]);
  });
});

describe('Open when its module is evaluated twice', () => {
  it('leaves one hidden file input on the page, and the file picked with it opens', async () => {
    const live = await import('../../src/save/ui.js');
    const opened = [];
    const editor = fakeEditor({ id: 'comic-o1', title: 'Mine', assets: {}, pages: [] }, opened);
    await live.setupSaving(editor, fakeStore(), { say: () => {} });

    vi.resetModules();
    await import('../../src/save/ui.js');

    // One input, not one per copy: two would mean two change listeners and a
    // chooser whose file nobody reads.
    expect(document.querySelectorAll('input[type="file"]')).toHaveLength(1);

    pickAFile('latest.comic');
    await vi.waitFor(() => expect(opened).toHaveLength(1));
    expect(opened[0].title).toBe('latest.comic');
    expect(read).toEqual(['latest.comic']);
  });

  it('opens the picked file when the stale copy was the one evaluated first', async () => {
    await import('../../src/save/ui.js');

    vi.resetModules();
    const live = await import('../../src/save/ui.js');
    const opened = [];
    const editor = fakeEditor({ id: 'comic-o2', title: 'Mine', assets: {}, pages: [] }, opened);
    await live.setupSaving(editor, fakeStore(), { say: () => {} });

    expect(document.querySelectorAll('input[type="file"]')).toHaveLength(1);

    pickAFile('second-copy.comic');
    await vi.waitFor(() => expect(opened).toHaveLength(1));
    expect(opened[0].title).toBe('second-copy.comic');
  });
});
