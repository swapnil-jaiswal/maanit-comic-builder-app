// @vitest-environment jsdom
/**
 * A real double tap on 💾 Save makes one file (src/save/ui.js).
 *
 * The button answers a press that lands while a save is still in hand by joining
 * that save. But a small comic is made and offered in a few milliseconds, well
 * inside the ~150 ms between the two taps of a real double tap: the first press
 * could have already finished. A press while the first file is still being
 * made joins it; a press after the file was offered is a new save, because the
 * protected e2e tests press Save twice in a row and expect two files.
 *
 * The gap here is real time (150 ms), not a fake clock, because that is what a
 * finger does; the file is made by a stand-in, so the first save is fast enough
 * for the second tap to land after it, which is the arrangement that broke.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

/** The downloads the app offered, in order (the stand-in for offerFile). */
const offered = [];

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
}));

/** The smallest editor setupSaving will take: nothing fires, nothing changes. */
function fakeEditor(comic) {
  return {
    comic,
    assets: {},
    stack: { canUndo: false },
    on: () => {},
    loadComic: () => {},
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

/** Wait, in real time, like a finger does. */
function tapGap(ms) {
  return new Promise((r) => { setTimeout(r, ms); });
}

beforeEach(() => {
  offered.length = 0;
  vi.resetModules();
  document.body.innerHTML = '<button id="save-file">💾 Save a copy</button><span id="saved"></span>';
});

describe('a double tap on Save', () => {
  it('two taps 150 ms apart while the first file is still being made make one file', async () => {
    const files = await import('../../src/save/comicFile.js');
    let release = () => {};
    vi.mocked(files.writeComicFile).mockImplementationOnce((comic) => new Promise((resolve) => {
      release = () => resolve(new Blob([JSON.stringify({ id: comic.id })], { type: 'application/zip' }));
    }));
    const ui = await import('../../src/save/ui.js');
    const editor = fakeEditor({ id: 'comic-d1', title: 'Double tap', assets: {}, pages: [] });
    await ui.setupSaving(editor, fakeStore(), { say: () => {} });

    const button = /** @type {HTMLElement} */ (document.getElementById('save-file'));
    button.click();
    await tapGap(150);
    // The first file is still being made: the second tap joins it.
    button.click();
    release();
    await vi.waitFor(() => expect(offered).toHaveLength(1));
    await tapGap(150);
    expect(offered).toHaveLength(1);
    expect(offered[0].title).toBe('Double tap');
  });

  it('a press after the file was offered is a new save, even with nothing changed', async () => {
    const ui = await import('../../src/save/ui.js');
    const editor = fakeEditor({ id: 'comic-d4', title: 'Again', assets: {}, pages: [] });
    await ui.setupSaving(editor, fakeStore(), { say: () => {} });

    const button = /** @type {HTMLElement} */ (document.getElementById('save-file'));
    button.click();
    await vi.waitFor(() => expect(offered).toHaveLength(1));
    // The protected e2e tests save twice in a row and expect two files.
    button.click();
    await vi.waitFor(() => expect(offered).toHaveLength(2));
  });

  it('a change between the taps makes a second file at once', async () => {
    const ui = await import('../../src/save/ui.js');
    const editor = fakeEditor({ id: 'comic-d3', title: 'Changed', assets: {}, pages: [] });
    await ui.setupSaving(editor, fakeStore(), { say: () => {} });

    const button = /** @type {HTMLElement} */ (document.getElementById('save-file'));
    button.click();
    await vi.waitFor(() => expect(offered).toHaveLength(1));
    // Something changed, then Save again inside the window: that is a new file.
    editor.comic = { ...editor.comic, title: 'Changed again' };
    button.click();
    await vi.waitFor(() => expect(offered).toHaveLength(2));
    expect(offered[1].title).toBe('Changed again');
  });

  it('a press after the double-tap window is a new press, and makes a file', async () => {
    const ui = await import('../../src/save/ui.js');
    const editor = fakeEditor({ id: 'comic-d2', title: 'Saved twice', assets: {}, pages: [] });
    await ui.setupSaving(editor, fakeStore(), { say: () => {} });

    const button = /** @type {HTMLElement} */ (document.getElementById('save-file'));
    button.click();
    await vi.waitFor(() => expect(offered).toHaveLength(1));

    // Deliberately saved again, a moment later: the second file is wanted, and
    // the guard above must not have turned Save into a dead button.
    await tapGap(700);
    button.click();
    await vi.waitFor(() => expect(offered).toHaveLength(2));
  });
});
