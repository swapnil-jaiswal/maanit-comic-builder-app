// @vitest-environment jsdom
/**
 * The Save button before the app has finished starting (src/save/ui.js).
 *
 * The button is on screen from the first moment the page is parsed: `<button
 * id="save-file">` is plain HTML, and it is never disabled. The code that turns
 * a press into a file needs the packages loaded, the comic store opened and the
 * "you have comics here" question answered, so it only exists a few hundred
 * milliseconds later. A press in between used to do nothing at all.
 *
 * That is not a theory: e2e/bw-stickers.spec.js presses Save the instant the
 * page loads to count the stickers in the file the app really saves, and it
 * timed out waiting for the download twice in four CI runs on #30 (the first
 * test of a run, on a cold runner). The fix is the one the Open button already
 * has (fix 8): the listener is added when the module loads and waits for the
 * saver instead of being added after it.
 *
 * This test presses the button before setupSaving has run and expects the press
 * to be answered, exactly once, once it has.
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

beforeEach(() => {
  offered.length = 0;
  vi.resetModules();
  document.body.innerHTML = '<button id="save-file">💾 Save a copy</button><span id="saved"></span>';
});

describe('the Save button before the app has started', () => {
  it('answers a press made before setupSaving ran, once, when it is ready', async () => {
    const ui = await import('../../src/save/ui.js');
    const says = [];
    const editor = fakeEditor({ id: 'comic-1', title: 'My comic', assets: {}, pages: [] });
    const store = fakeStore();

    // The child presses Save while the app is still loading: the button is on
    // screen and enabled, so this is a real press, not an impossible one.
    document.getElementById('save-file').click();
    await new Promise((r) => setTimeout(r, 20));
    expect(offered).toHaveLength(0);

    // Now the app finishes starting up.
    const saver = await ui.setupSaving(editor, store, { say: (m) => says.push(m) });
    await vi.waitFor(() => expect(offered).toHaveLength(1));

    // One press, one file: the press was not lost and not answered twice.
    expect(offered[0].name).toMatch(/\.comic$/);
    expect(offered[0].title).toBe('My comic');
    expect(saver).toBeTruthy();
  });

  it('a press after the app has started is answered at once', async () => {
    const ui = await import('../../src/save/ui.js');
    const editor = fakeEditor({ id: 'comic-2', title: 'Later comic', assets: {}, pages: [] });
    await ui.setupSaving(editor, fakeStore(), { say: () => {} });

    document.getElementById('save-file').click();
    await vi.waitFor(() => expect(offered).toHaveLength(1));
    expect(offered[0].title).toBe('Later comic');
  });
});
