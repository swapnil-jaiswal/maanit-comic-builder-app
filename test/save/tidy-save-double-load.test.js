// @vitest-environment jsdom
/**
 * The Save button when its module is evaluated twice (src/save/ui.js).
 *
 * The page loads this module once, but a browser can hold a stale cached chunk
 * beside a fresh one and run both. The guard kept the FIRST copy's listener on
 * the button, and that copy never had setupSaving run: its `savers` is null, so
 * a press announced "Getting your comic ready…" and waited its 20 s before being
 * dropped, while the copy that really had the store never saw the press. Save
 * looked broken for the whole session.
 *
 * The listener is now kept on the element and the newest copy replaces it, so a
 * press reaches the copy that can answer it - still one listener, still one file.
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

beforeEach(() => {
  offered.length = 0;
  vi.resetModules();
  document.body.innerHTML = '<button id="save-file">💾 Save a copy</button><span id="saved"></span>';
});

describe('the Save module loaded twice', () => {
  it('the newest copy answers the press, at once, and makes one file', async () => {
    // The stale copy: its module runs, but setupSaving is never called on it.
    await import('../../src/save/ui.js');

    vi.resetModules();
    const second = await import('../../src/save/ui.js');
    const editor = fakeEditor({ id: 'comic-l1', title: 'Loaded twice', assets: {}, pages: [] });
    await second.setupSaving(editor, fakeStore(), { say: () => {} });

    document.getElementById('save-file').click();
    // A live listener answers in milliseconds; the stale one would sit on this
    // press for its 20 s and then say the app is still starting.
    await vi.waitFor(() => expect(offered).toHaveLength(1));
    expect(offered[0].title).toBe('Loaded twice');

    // ...and the button has not been given two listeners: one press, one file.
    await new Promise((r) => { setTimeout(r, 50); });
    expect(offered).toHaveLength(1);
  });
});
