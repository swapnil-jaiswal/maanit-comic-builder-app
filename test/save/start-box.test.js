// @vitest-environment jsdom
/**
 * The start box: "Keep working on <comic>?" (src/save/ui.js).
 *
 * It is the box a child answers most often — every morning, on the way back to
 * the comic they were drawing — and it used to ask a second question they had
 * already answered: "What shape is your comic?", three cards, above the two
 * buttons they came for. A parent on an Android phone had to scroll past the
 * cards to say "Yes, open it" on a comic that was already Tall.
 *
 * The shape cards belong to "📚 My comics", where a child goes on purpose to
 * start one. The start box now starts a Tall comic and says once, in passing,
 * where the other shapes are.
 *
 * The last test here is about a line with nothing under it: "Or open another
 * one:" was on screen with one comic saved. The list it introduces is hidden
 * with the `hidden` attribute, and the app's own `.recent-list { display: flex }`
 * beat the browser's `[hidden] { display: none }`, so `list.hidden = true` did
 * nothing at all.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { SHAPE_TIP_KEY, SHAPE_TIP_TEXT, SHAPE_TIP_TEXT_PHONE } from '../../src/save/ui.js';
import { CHANGE_SHAPE_ICON, CHANGE_SHAPE_LABEL, CHANGE_SHAPE_WORDS } from '../../src/packages/shapes/labels.js';
import { LAYOUT_ICON, LAYOUT_LABEL, LAYOUT_WORDS } from '../../src/packages/panels/labels.js';
// Registers the 📐 tool, so the test can read the words a child really sees.
import '../../src/packages/shapes/index.js';
// Registers the 🔲 Layout tile, which the phone's tip names instead.
import '../../src/packages/panels/index.js';
import { registry } from '../../src/core/registry.js';

const RECOVER_MARKUP = `
  <p>Keep working on <strong data-title></strong>?</p>
  <div class="recent-list" data-list hidden>
    <p>Or open another one:</p>
  </div>
  <div class="dialog-buttons">
    <button value="new">Start a new comic</button>
    <button value="open" class="primary" autofocus>Yes, open it</button>
  </div>
`;

/** The "📚 My comics" box, as much of it as starting a comic needs. */
const MY_COMICS_MARKUP = `
  <button type="button" id="my-comics">📚 My comics</button>
  <dialog id="comics-dialog" class="words-dialog">
    <form method="dialog">
      <h2 class="comics-title">📚 My comics</h2>
      <label for="new-comic-name">New comic name</label>
      <input id="new-comic-name" class="comics-name" />
      <div class="dialog-buttons comics-start">
        <button type="button" data-new class="primary">✨ Start a new comic</button>
        <button type="button" data-episode>📺 Next episode (same characters)</button>
      </div>
      <div class="recent-list" data-list>
        <p>Open a comic saved in this browser:</p>
      </div>
      <div class="dialog-buttons"><button value="close">Close</button></div>
    </form>
  </dialog>
`;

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

/** The page as index.html has it, without the parts this test does not touch. */
function buildPage({ comicsBox = false } = {}) {
  document.body.innerHTML = `
    <button type="button" id="save-file">💾 Save a copy</button>
    <span class="saved" id="saved"></span>
    <div class="status" id="status" role="status" hidden>
      <span class="status-text" data-status-text></span>
      <button type="button" class="status-close" data-status-close hidden></button>
    </div>
    <dialog id="recover-dialog" class="words-dialog"><form method="dialog">${RECOVER_MARKUP}</form></dialog>
    ${comicsBox ? MY_COMICS_MARKUP : ''}
  `;
  return /** @type {HTMLDialogElement} */ (document.getElementById('recover-dialog'));
}

/** An editor that remembers the comic it was given. */
function fakeEditor(comic) {
  const editor = {
    comic,
    assets: {},
    stack: { canUndo: false },
    on: () => {},
    /** @type {object | null} */
    loaded: null,
    /** @param {object} next */
    loadComic(next) { editor.comic = next; editor.loaded = next; },
  };
  return editor;
}

/** A store holding these comics, newest first, as `store.list()` returns them. */
function fakeStore(rows) {
  const byId = new Map(rows.map((row) => [row.id, row]));
  return {
    list: async () => rows.map((row) => ({ ...row })),
    save: async () => 'saved',
    load: async (id) => byId.get(id) || null,
    delete: async (id) => { byId.delete(id); },
  };
}

/** Answer the start box the way a child's press on one of its buttons does. */
function answer(value) {
  const dialog = /** @type {HTMLDialogElement} */ (document.getElementById('recover-dialog'));
  dialog.returnValue = value;
  dialog.dispatchEvent(new Event('close'));
}

beforeEach(() => {
  stubDialogs();
  document.body.textContent = '';
  localStorage.clear();
  // A laptop unless a test says otherwise: the tip reads this at the moment it
  // is said (review fix 1).
  delete document.documentElement.dataset.phone;
});

describe('the start box does not ask about the page shape', () => {
  it('has no shape cards, and no "What shape is your comic?"', async () => {
    const { setupSaving } = await import('../../src/save/ui.js');
    const dialog = buildPage();
    const editor = fakeEditor({ id: 'comic-1', title: 'My comic', page: { width: 1240, height: 1754 } });
    const store = fakeStore([{ id: 'comic-1', title: 'My comic' }]);

    const starting = setupSaving(editor, store, { say: () => {} });
    await vi.waitFor(() => expect(dialog.open).toBe(true));

    expect(dialog.querySelector('.choose-shape')).toBeNull();
    expect(dialog.querySelector('.choose-card')).toBeNull();
    expect(dialog.textContent).not.toContain('What shape is your comic?');
    // The two answers the box is for are still there.
    expect(dialog.querySelector('button[value="new"]')).not.toBeNull();
    expect(dialog.querySelector('button[value="open"]')).not.toBeNull();
    // Only the two buttons: nothing was put in front of them.
    expect(dialog.querySelectorAll('button')).toHaveLength(2);

    answer('open');
    await starting;
  });

  it('"Start a new comic" makes a Tall comic', async () => {
    const { setupSaving } = await import('../../src/save/ui.js');
    const dialog = buildPage();
    const editor = fakeEditor({ id: 'comic-1', title: 'My comic', page: { width: 1240, height: 1754 } });

    const starting = setupSaving(editor, fakeStore([{ id: 'comic-1', title: 'My comic' }]), { say: () => {} });
    await vi.waitFor(() => expect(dialog.open).toBe(true));
    answer('new');
    await starting;

    // Tall is A4 at 150 dpi, the first of SHAPES and what createComic defaults to.
    expect(editor.loaded).not.toBeNull();
    expect(editor.loaded.page.width).toBe(1240);
    expect(editor.loaded.page.height).toBe(1754);
    expect(editor.loaded.title).toBe('My comic');
  });

  it('says where the other shapes live, once, in the tool\'s own words', async () => {
    const { setupSaving } = await import('../../src/save/ui.js');
    const dialog = buildPage();
    const say = vi.fn();
    const editor = fakeEditor({ id: 'comic-1', title: 'My comic', page: { width: 1240, height: 1754 } });

    const starting = setupSaving(editor, fakeStore([{ id: 'comic-1', title: 'My comic' }]), { say });
    await vi.waitFor(() => expect(dialog.open).toBe(true));
    answer('new');
    await starting;

    // The words the rail shows, so the tip names the button that is there.
    const tool = registry.get('change-shape');
    expect(tool.label).toBe(CHANGE_SHAPE_LABEL);
    expect(tool.icon).toBe(CHANGE_SHAPE_ICON);
    expect(SHAPE_TIP_TEXT).toBe(`Want a wide or square page? Tap ${CHANGE_SHAPE_WORDS}.`);
    expect(say).toHaveBeenCalledWith(SHAPE_TIP_TEXT);
    // A normal line: it fades by itself, it does not wait for ✖.
    expect(say.mock.calls[0][1]).toBeUndefined();
    expect(localStorage.getItem(SHAPE_TIP_KEY)).toBeTruthy();
  });

  it('does not say it again on a second new comic in the same browser', async () => {
    const { setupSaving } = await import('../../src/save/ui.js');
    const first = vi.fn();
    const firstDialog = buildPage();
    const startingFirst = setupSaving(
      fakeEditor({ id: 'comic-1', title: 'My comic', page: { width: 1240, height: 1754 } }),
      fakeStore([{ id: 'comic-1', title: 'My comic' }]),
      { say: first },
    );
    await vi.waitFor(() => expect(firstDialog.open).toBe(true));
    answer('new');
    await startingFirst;
    expect(first).toHaveBeenCalledWith(SHAPE_TIP_TEXT);

    // The next morning: the same browser, the same box, a new comic again.
    const second = vi.fn();
    const secondDialog = buildPage();
    const startingSecond = setupSaving(
      fakeEditor({ id: 'comic-2', title: 'Another comic', page: { width: 1240, height: 1754 } }),
      fakeStore([{ id: 'comic-2', title: 'Another comic' }]),
      { say: second },
    );
    await vi.waitFor(() => expect(secondDialog.open).toBe(true));
    answer('new');
    await startingSecond;

    expect(second).not.toHaveBeenCalledWith(SHAPE_TIP_TEXT);
  });

  it('says the phone\'s own way to the shape when the page is drawn as a phone', async () => {
    const { setupSaving } = await import('../../src/save/ui.js');
    const dialog = buildPage();
    const say = vi.fn();
    const editor = fakeEditor({ id: 'comic-1', title: 'My comic', page: { width: 1240, height: 1754 } });
    // The shell has marked this window a phone: no rail, so no 📐 tile.
    document.documentElement.dataset.phone = 'portrait';

    const starting = setupSaving(editor, fakeStore([{ id: 'comic-1', title: 'My comic' }]), { say });
    await vi.waitFor(() => expect(dialog.open).toBe(true));
    answer('new');
    await starting;

    // A phone reaches the shape behind ➕ Add and then the 🔲 Layout tile, and
    // the tip quotes that tile's own words rather than a second copy of them
    // (review round 2, fix 6): the same constants the rail is registered with.
    expect(SHAPE_TIP_TEXT_PHONE).toBe('Want a wide or square page? Tap ➕ Add, then 🔲 Layout.');
    expect(SHAPE_TIP_TEXT_PHONE).toBe(`Want a wide or square page? Tap ➕ Add, then ${LAYOUT_WORDS}.`);
    expect(LAYOUT_WORDS).toBe(`${LAYOUT_ICON} ${LAYOUT_LABEL}`);
    const layout = registry.get('layout');
    expect(layout).not.toBeNull();
    expect(SHAPE_TIP_TEXT_PHONE).toContain(`${layout.icon} ${layout.label}.`);
    expect(say).toHaveBeenCalledWith(SHAPE_TIP_TEXT_PHONE);
  });

  it('goes back to the laptop\'s words when the phone mark is gone by the time it speaks', async () => {
    const { setupSaving } = await import('../../src/save/ui.js');
    const dialog = buildPage();
    const say = vi.fn();
    const editor = fakeEditor({ id: 'comic-1', title: 'My comic', page: { width: 1240, height: 1754 } });
    // A phone when the box opens; a laptop again (split view widened, a tablet
    // turned) by the time the child answers it.
    document.documentElement.dataset.phone = 'landscape';

    const starting = setupSaving(editor, fakeStore([{ id: 'comic-1', title: 'My comic' }]), { say });
    await vi.waitFor(() => expect(dialog.open).toBe(true));
    delete document.documentElement.dataset.phone;
    answer('new');
    await starting;

    // The tip reads the page as it is at the moment it is said, not as it was
    // when the box went up.
    expect(say).toHaveBeenCalledWith(SHAPE_TIP_TEXT);
    expect(say).not.toHaveBeenCalledWith(SHAPE_TIP_TEXT_PHONE);
  });
});

describe('"Or open another one:" only shows with a comic under it', () => {
  it('is hidden when the only comic saved is the one the box asks about', async () => {
    const { setupSaving } = await import('../../src/save/ui.js');
    const dialog = buildPage();
    const list = /** @type {HTMLElement} */ (dialog.querySelector('[data-list]'));

    const starting = setupSaving(
      fakeEditor({ id: 'comic-1', title: 'My comic', page: { width: 1240, height: 1754 } }),
      fakeStore([{ id: 'comic-1', title: 'My comic' }]),
      { say: () => {} },
    );
    await vi.waitFor(() => expect(dialog.open).toBe(true));

    // Nothing to open: the line is hidden, and there is no button under it.
    expect(list.querySelectorAll('button')).toHaveLength(0);
    expect(list.hidden).toBe(true);

    answer('open');
    await starting;
  });

  it('is shown with every other recent comic under it', async () => {
    const { setupSaving } = await import('../../src/save/ui.js');
    const dialog = buildPage();
    const list = /** @type {HTMLElement} */ (dialog.querySelector('[data-list]'));

    const starting = setupSaving(
      fakeEditor({ id: 'comic-3', title: 'Third', page: { width: 1240, height: 1754 } }),
      fakeStore([
        { id: 'comic-3', title: 'Third' },
        { id: 'comic-2', title: 'Second' },
        { id: 'comic-1', title: '' },
      ]),
      { say: () => {} },
    );
    await vi.waitFor(() => expect(dialog.open).toBe(true));

    const buttons = list.querySelectorAll('button');
    expect(list.hidden).toBe(false);
    // The newest is the one asked about; the other two are offered.
    expect(buttons).toHaveLength(2);
    expect(buttons[0].textContent).toBe('📖 Second');
    expect(buttons[0].value).toBe('open:comic-2');
    // A comic saved without a title is still a comic to open.
    expect(buttons[1].textContent).toBe('📖 Untitled comic');

    answer('open');
    await starting;
  });
});

describe('the shape cards are still in "📚 My comics"', () => {
  it('has all three, above the name field', async () => {
    const { setupSaving } = await import('../../src/save/ui.js');
    buildPage({ comicsBox: true });
    const comics = /** @type {HTMLElement} */ (document.getElementById('comics-dialog'));

    // No comics saved: the start box is not asked at all.
    await setupSaving(
      fakeEditor({ id: 'comic-1', title: 'My comic', page: { width: 1240, height: 1754 } }),
      fakeStore([]),
      { say: () => {} },
    );

    const chooser = comics.querySelector('.choose-shape');
    expect(chooser).not.toBeNull();
    expect(chooser.textContent).toContain('What shape is your comic?');
    const cards = comics.querySelectorAll('.choose-card');
    expect([...cards].map((card) => card.getAttribute('data-shape'))).toEqual(['tall', 'wide', 'square']);
    // Tall is picked to begin with, as the start box's new comic now is.
    expect(cards[0].getAttribute('aria-pressed')).toBe('true');
    // The cards sit in front of the name field, not after Close.
    const nameLabel = comics.querySelector('label[for="new-comic-name"]');
    expect(chooser.nextElementSibling).toBe(nameLabel);
  });
});
