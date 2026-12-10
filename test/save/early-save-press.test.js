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
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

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
  // A real `.comic` is a zip; a test file's bytes are not worth unpacking here,
  // so a picked file reads as a comic and the Open path can be followed past it.
  readComicFile: vi.fn(async () => ({ id: 'from-file', title: 'From file', assets: {}, pages: [] })),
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

/**
 * A press is a press, not a queue: while one press is waiting for the app to be
 * ready (or is making its file), the next press joins it instead of starting a
 * second file. Three taps on the first second of a cold page used to make three
 * files, and the child got three copies of the same comic.
 */
describe('one press of Save at a time', () => {
  it('three presses before the app is ready make one file', async () => {
    const ui = await import('../../src/save/ui.js');
    const editor = fakeEditor({ id: 'comic-3', title: 'Three taps', assets: {}, pages: [] });
    const store = fakeStore();
    const button = /** @type {HTMLElement} */ (document.getElementById('save-file'));

    button.click();
    button.click();
    button.click();
    await new Promise((r) => setTimeout(r, 20));
    expect(offered).toHaveLength(0);

    await ui.setupSaving(editor, store, { say: () => {} });
    await vi.waitFor(() => expect(offered).toHaveLength(1));
    // ...and it stays one: no press left over runs a second time.
    await new Promise((r) => setTimeout(r, 50));
    expect(offered).toHaveLength(1);
  });

  it('a double tap after the app is ready makes one file', async () => {
    const ui = await import('../../src/save/ui.js');
    const editor = fakeEditor({ id: 'comic-4', title: 'Double tap', assets: {}, pages: [] });
    await ui.setupSaving(editor, fakeStore(), { say: () => {} });

    const button = /** @type {HTMLElement} */ (document.getElementById('save-file'));
    button.click();
    button.click();
    await vi.waitFor(() => expect(offered).toHaveLength(1));
    await new Promise((r) => setTimeout(r, 50));
    expect(offered).toHaveLength(1);
  });

  it('a tap while the file is being made joins it, and a tap a moment later is new', async () => {
    const ui = await import('../../src/save/ui.js');
    const editor = fakeEditor({ id: 'comic-5', title: 'Queued once', assets: {}, pages: [] });
    await ui.setupSaving(editor, fakeStore(), { say: () => {} });
    const button = /** @type {HTMLElement} */ (document.getElementById('save-file'));

    button.click();
    button.click();
    await vi.waitFor(() => expect(offered).toHaveLength(1));
    // The pending press is cleared once the file has been offered, so a press a
    // moment later is answered with a new file rather than silence. "A moment"
    // is after the double-tap window: a press inside it is the first tap's twin
    // and makes no second copy (see the tidy-save double-tap test).
    await new Promise((r) => setTimeout(r, 700));
    button.click();
    await vi.waitFor(() => expect(offered).toHaveLength(2));
  });
});

/**
 * A press must never wait in silence and never wait forever: the page can fail
 * before the saving part exists, and then nothing would ever answer the press.
 * The child is told it is coming, and told to try again if it is not. The words
 * go out on the app's own message channel (the one src/main.js turns into
 * `say`), because there is no `say` yet where this code lives.
 */
describe('a press that waits too long', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-01T10:00:00Z'));
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  /** The 20 s the saver is given before the press is dropped. */
  const READY_MS = 20 * 1000;

  /** Watch the messages the app would show, the way src/main.js does. */
  function watchMessages() {
    const seen = [];
    const onMessage = (e) => {
      const detail = /** @type {CustomEvent} */ (e).detail;
      seen.push(typeof detail === 'string' ? detail : detail && detail.message);
    };
    document.addEventListener('app-message', onMessage);
    return seen;
  }

  it('says it is getting the comic ready, once, then gives up after 20 s', async () => {
    const ui = await import('../../src/save/ui.js');
    const seen = watchMessages();
    const editor = fakeEditor({ id: 'comic-6', title: 'Slow start', assets: {}, pages: [] });

    const button = /** @type {HTMLElement} */ (document.getElementById('save-file'));
    button.click();
    button.click();
    button.click();
    await vi.advanceTimersByTimeAsync(0);
    // Said once for three taps, and the child can see something is happening.
    expect(seen).toEqual(['Getting your comic ready…']);

    await vi.advanceTimersByTimeAsync(READY_MS);
    expect(seen).toEqual(['Getting your comic ready…', 'Still starting — try again in a moment.']);
    expect(offered).toHaveLength(0);

    // The app finishes starting long after the press was dropped: the press is
    // gone, so no file appears out of nowhere a minute later.
    await ui.setupSaving(editor, fakeStore(), { say: (m) => seen.push(m) });
    await vi.advanceTimersByTimeAsync(1000);
    expect(offered).toHaveLength(0);
  });

  it('a press after the drop is a new press, and is answered', async () => {
    const ui = await import('../../src/save/ui.js');
    const seen = watchMessages();
    const editor = fakeEditor({ id: 'comic-9', title: 'Tried again', assets: {}, pages: [] });

    document.getElementById('save-file').click();
    await vi.advanceTimersByTimeAsync(READY_MS);
    expect(seen).toContain('Still starting — try again in a moment.');

    // Nothing is left stuck in the way of the next press.
    document.getElementById('save-file').click();
    await vi.advanceTimersByTimeAsync(0);
    await ui.setupSaving(editor, fakeStore(), { say: (m) => seen.push(m) });
    await vi.advanceTimersByTimeAsync(1000);
    expect(offered).toHaveLength(1);
  });

  it('a press made while still starting says it is getting ready again', async () => {
    await import('../../src/save/ui.js');
    const seen = watchMessages();

    document.getElementById('save-file').click();
    await vi.advanceTimersByTimeAsync(READY_MS);
    expect(seen).toEqual(['Getting your comic ready…', 'Still starting — try again in a moment.']);

    // The child presses again and the app is still starting: the second press
    // waits in silence unless it is told what is happening, so it is told.
    document.getElementById('save-file').click();
    await vi.advanceTimersByTimeAsync(0);
    expect(seen).toEqual([
      'Getting your comic ready…',
      'Still starting — try again in a moment.',
      'Getting your comic ready…',
    ]);

    // ...and it is given its own 20 s, then dropped the same way.
    await vi.advanceTimersByTimeAsync(READY_MS);
    expect(seen).toHaveLength(4);
    expect(seen[3]).toBe('Still starting — try again in a moment.');
    expect(offered).toHaveLength(0);
  });
});

/**
 * A file chosen before the app has started (src/save/ui.js, the Open button).
 *
 * The file chooser works from the first moment the page is up, so a file can be
 * picked while the store and the saver are still being made. That wait has the
 * same 20 s limit as a press of Save: a start-up that never finishes is said out
 * loud instead of leaving the pick with nothing happening and nothing said.
 */
describe('a file chosen before the app has started', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-01T10:00:00Z'));
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  /** The 20 s the saver is given before the wait is dropped. */
  const READY_MS = 20 * 1000;

  /** Watch the messages the app would show, the way src/main.js does. */
  function watchMessages() {
    const seen = [];
    document.addEventListener('app-message', (e) => {
      const detail = /** @type {CustomEvent} */ (e).detail;
      seen.push(typeof detail === 'string' ? detail : detail && detail.message);
    });
    return seen;
  }

  it('is told it is coming, told plainly at 20 s, and still opened when the app is ready', async () => {
    const ui = await import('../../src/save/ui.js');
    const seen = watchMessages();
    const opened = [];
    const editor = fakeEditor({ id: 'comic-11', title: 'Mine', assets: {}, pages: [] });
    editor.loadComic = (comic) => { opened.push(comic); };
    const store = fakeStore();
    let saves = 0;
    store.save = async () => { saves += 1; return 'saved'; };

    // The file input the Open button uses is on the page from the first second.
    const input = /** @type {HTMLInputElement} */ (document.querySelector('input[type="file"]'));
    expect(input).not.toBeNull();
    const file = new File(['zip bytes'], 'mine.comic', { type: 'application/zip' });
    Object.defineProperty(input, 'files', { configurable: true, value: [file] });
    input.dispatchEvent(new Event('change'));

    // Still starting: nothing is opened yet, but the pick is answered with the
    // same words a press of Save gets, so it does not look ignored.
    await vi.advanceTimersByTimeAsync(0);
    expect(seen).toEqual(['Getting your comic ready…']);
    expect(opened).toHaveLength(0);
    expect(saves).toBe(0);

    // 20 s in and the app is still starting: told plainly to try again - but the
    // picked file is kept, so a late start still opens it.
    await vi.advanceTimersByTimeAsync(READY_MS);
    expect(seen).toEqual(['Getting your comic ready…', 'Still starting — your comic will open in a moment.']);
    expect(opened).toHaveLength(0);

    await ui.setupSaving(editor, store, { say: (m) => seen.push(m) });
    await vi.advanceTimersByTimeAsync(1000);
    expect(opened).toHaveLength(1);
    expect(opened[0].id).toBe('from-file');
    expect(saves).toBe(1);
  });
});

/**
 * The reminder that asks for a backup file is measured from the last file the
 * child saved, so pressing Save has to move that moment: otherwise a child who
 * saves on purpose is still nagged about it seventeen minutes later.
 */
describe('a press moves the backup reminder', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-01T10:00:00Z'));
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('a press at t+5 min keeps the Tip away at t+22 min', async () => {
    const ui = await import('../../src/save/ui.js');
    const says = [];
    const editor = fakeEditor({ id: 'comic-7', title: 'Saved on time', assets: {}, pages: [] });
    editor.stack.canUndo = true;
    await ui.setupSaving(editor, fakeStore(), { say: (m) => says.push(m) });

    await vi.advanceTimersByTimeAsync(5 * 60 * 1000);
    document.getElementById('save-file').click();
    await vi.advanceTimersByTimeAsync(1000);
    expect(offered).toHaveLength(1);

    // 22 minutes after the page started, but 17 after the child saved.
    await vi.advanceTimersByTimeAsync(17 * 60 * 1000);
    expect(says.filter((m) => /^Tip:/.test(m))).toEqual([]);

    // And the reminder is not lost: 20 minutes after the press it does come.
    await vi.advanceTimersByTimeAsync(5 * 60 * 1000);
    expect(says.filter((m) => /^Tip:/.test(m)).length).toBeGreaterThan(0);
  });
});

/**
 * The page loads this module once, but a second load (a re-evaluated module in
 * a test, a stale cached chunk in a browser) must not put a second listener on
 * the button: two listeners would answer one press with two files.
 */
describe('the Save listener is installed once', () => {
  it('a second load of the module does not add a second listener', async () => {
    const first = await import('../../src/save/ui.js');
    const editor = fakeEditor({ id: 'comic-8', title: 'One listener', assets: {}, pages: [] });
    await first.setupSaving(editor, fakeStore(), { say: () => {} });

    vi.resetModules();
    const second = await import('../../src/save/ui.js');
    await second.setupSaving(editor, fakeStore(), { say: () => {} });

    document.getElementById('save-file').click();
    await vi.waitFor(() => expect(offered).toHaveLength(1));
    await new Promise((r) => setTimeout(r, 50));
    expect(offered).toHaveLength(1);
  });
});
