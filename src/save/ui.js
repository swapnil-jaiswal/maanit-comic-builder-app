/**
 * Save and open buttons, the "keep working?" prompt and save reminders.
 */
import { createComic } from '../format/comic.js';
import { nextEpisodeComic } from '../packages/export/episode.js';
import { createShapeChooser } from '../packages/shapes/chooser.js';
import { writeComicFile, readComicFile, comicFileName, discardPicturesWrittenBy } from './comicFile.js';
import {
  autoSave, prepareImport, renameComic, binCheckStep, BIN_DAYS, MAX_TITLE_CHARS, ComicStore,
} from './projects.js';
import { keepCopy, saveNewComic } from './backup.js';
import { setupDrive } from './drive/ui.js';
import { createOpenComics } from './openComics.js';
import { afterFirstPaint, binCheckAtStart } from './binStartup.js';
import { CastStore } from '../core/castStore.js';
import { purgeCastBin, markBinCheck as markCastBinCheck } from '../packages/mychars/castBin.js';
import { readDriveState } from './drive/syncState.js';
import { offerFile, isPhoneView, PHONE_QUERY } from '../core/shareFile.js';
// The button's own words, in one place for the Drive line and the tests too
// (src/save/labels.js); they are re-exported below, where they have always
// been imported from.
import { SAVE_COPY_LABEL, SAVE_SHORT_LABEL } from './labels.js';
// The Change shape tool's own words, so the one-time tip quotes the button
// that is really on the rail (src/packages/shapes/labels.js).
import { CHANGE_SHAPE_WORDS } from '../packages/shapes/labels.js';
// The Layout tool's own words, for the same reason on a phone: the tip names
// the 🔲 Layout tile that the phone finds behind ➕ Add (src/packages/panels/labels.js).
import { LAYOUT_WORDS } from '../packages/panels/labels.js';

export { SAVE_COPY_LABEL, SAVE_SHORT_LABEL };

const REMINDER_MS = 20 * 60 * 1000;

/**
 * Has this page already scheduled its bin check at start-up?
 *
 * The check runs once for the life of the page, however often the save code is
 * set up: src/save/binStartup.js keeps one run per check function, and the
 * check it is handed here is a new closure every time, so the promise it keeps
 * answered nothing about a second set-up (PR 60 review). A page that is set up
 * twice still checks the bin once.
 */
let startupCheckScheduled = false;

/**
 * The start-up bin check's own promise (resolved when it has finished, and
 * already resolved before it is scheduled): a page test can await this rather
 * than race a check that paints nothing.
 * @type {Promise<unknown>}
 */
let startupCheckDone = Promise.resolve();

/**
 * The start-up bin check, to await in a test. Never rejects: a check that
 * throws is warned about and resolves.
 * @returns {Promise<unknown>}
 */
export function startupBinCheckDone() {
  return startupCheckDone;
}

/**
 * Put the right words on the backup button for the shape of the screen now.
 * @param {Window | object} [win]
 */
export function applySaveLabel(win = globalThis) {
  const doc = (win && win.document) || globalThis.document;
  const button = /** @type {HTMLButtonElement | null} */ (doc.getElementById('save-file'));
  if (!button) return;
  const label = isPhoneView(win) ? SAVE_COPY_LABEL : SAVE_SHORT_LABEL;
  if (button.textContent !== label) button.textContent = label;
}

/**
 * The words on the backup button as a child sees them right now.
 *
 * The reminder and the "could not be saved" line name the button, and the name
 * they were given ("Save an editable copy") is only half of what the button
 * says now: a laptop reads "💾 Save a copy". So both lines read the button
 * itself and quote its words, which are always the words on screen. With no
 * button to read — a window without the top bar — the phone rule picks the
 * words instead.
 * @param {Window | object} [win]
 * @returns {string}
 */
export function saveLabelNow(win = globalThis) {
  const doc = (win && win.document) || globalThis.document;
  const button = doc ? doc.getElementById('save-file') : null;
  const words = button && button.textContent ? button.textContent.trim() : '';
  if (words) return words;
  return isPhoneView(win) ? SAVE_COPY_LABEL : SAVE_SHORT_LABEL;
}

/**
 * Follow the phone rule, so the words are right again after the screen changes
 * shape with the app open (a turned tablet, a phone put into a split view).
 * The same listener shape the page strip uses: a browser too old to return a
 * list, or to answer the query at all, keeps the words it has.
 * @param {Window | object} [win]
 */
export function watchSaveLabel(win = globalThis) {
  if (!win || typeof win.matchMedia !== 'function') return;
  /** @type {MediaQueryList | null} */
  let list;
  try {
    list = win.matchMedia(PHONE_QUERY);
  } catch {
    return;
  }
  if (!list) return;
  const onChange = () => applySaveLabel(win);
  if (list.addEventListener) list.addEventListener('change', onChange);
  else if (list.addListener) list.addListener(onChange);
}

/**
 * The question asked when a file holds a different version of a comic that is
 * already saved here (finding 3). It is a question, not a refusal: both answers
 * keep the child's work, and opening as a copy is the default.
 */
export const IMPORT_CONFLICT_TEXT = 'You already have this comic. Open this file as a copy, or replace yours?';

/**
 * The "copy or replace" question, in the same dialog style as the Drive
 * conflict question (`.words-dialog`, `.dialog-buttons`). "Open as a copy" is
 * the default: it is the primary button and it has the focus, so Enter and a
 * stray click both take the choice that cannot lose anything. Closing the
 * dialog any other way is "not now", and nothing is opened or replaced.
 * @param {Document} doc
 * @returns {{ ask: () => Promise<'copy' | 'replace' | 'cancel'> }}
 */
export function createImportQuestion(doc = globalThis.document) {
  /** @type {HTMLDialogElement | null} */
  let dialog = null;

  function build() {
    if (dialog || !doc || !doc.body) return dialog;
    const made = /** @type {HTMLDialogElement} */ (doc.createElement('dialog'));
    made.className = 'words-dialog';
    made.id = 'import-conflict-dialog';
    const form = doc.createElement('form');
    form.method = 'dialog';
    const heading = doc.createElement('h2');
    heading.textContent = '📂 You already have this comic';
    const text = doc.createElement('p');
    text.dataset.text = '';
    text.textContent = IMPORT_CONFLICT_TEXT;
    const buttons = doc.createElement('div');
    buttons.className = 'dialog-buttons';
    /** @type {[string, string, boolean][]} */
    const choices = [
      ['copy', '📄 Open as a copy', true],
      ['replace', '🔁 Replace mine', false],
      ['cancel', '✖️ Not now', false],
    ];
    for (const [value, label, primary] of choices) {
      const button = doc.createElement('button');
      button.type = 'submit';
      button.value = value;
      button.textContent = label;
      if (primary) {
        button.className = 'primary';
        button.autofocus = true;
      }
      buttons.append(button);
    }
    form.append(heading, text, buttons);
    made.append(form);
    doc.body.append(made);
    dialog = made;
    return dialog;
  }

  return {
    /**
     * @returns {Promise<'copy' | 'replace' | 'cancel'>} the answer. Only a real
     *   click on "Replace mine" replaces: a dialog closed with Escape has no
     *   return value at all, and anything else unexpected, means "Not now"
     */
    ask() {
      const box = build();
      // A browser with no dialog support (or no page yet) still opens the file,
      // as a copy: nothing is lost and the question could not be asked.
      if (!box || typeof box.showModal !== 'function') return Promise.resolve('copy');
      box.returnValue = '';
      try {
        box.showModal();
      } catch {
        return Promise.resolve('copy');
      }
      return new Promise((resolve) => {
        box.addEventListener('close', () => {
          // Escape closes a dialog with returnValue '': nothing was chosen, so
          // nothing changes (finding 3). Only the two buttons that say what
          // they do count; a value nobody recognises is "Not now" too.
          const answer = box.returnValue;
          resolve(answer === 'replace' || answer === 'copy' ? answer : 'cancel');
        }, { once: true });
      });
    },
  };
}

/** The one question this page asks when a file meets a comic saved here. */
const importQuestion = createImportQuestion();

/**
 * The editor, the store and the saver at once: what a press of Save or a file
 * picked with Open needs, and what `page.saversReady` hands over once
 * setupSaving has made them.
 * @typedef {{ editor: import('../core/editor.js').Editor, store: import('./projects.js').ComicStore, saver: { flush: () => Promise<void> }, say: (text: string, opts?: { sticky?: boolean, soft?: boolean }) => boolean | void }} Savers
 */

/**
 * The state a press of Save, or a file picked with Open, works on — kept on the
 * page rather than in this module's own variables.
 *
 * The page loads this module once, but a browser can hold a stale cached chunk
 * beside a fresh one and run both. Each copy would then have its own `savers`
 * (only the copy that ran setupSaving has one), its own press in hand and its
 * own double-tap window. That is what killed Save: a copy that evaluated after
 * the live one took the button over with a press that waited 20 s on a saver
 * that was never coming. Everything below is shared by every copy, and the two
 * file buttons carry a marker naming the handler that is live on them
 * (`__comicSavePress`, `__comicOpenChange`), so whichever copy takes the press —
 * or is handed the buttons by the last setupSaving — answers it with the saver
 * the page really has, and a double tap split across two copies still makes one
 * file.
 *
 * The buttons are the anchor: a rebuilt page (a test's fresh body) is a new set
 * of buttons, and the state starts over with them.
 */
const page = (() => {
  const holder = /** @type {any} */ (document);
  const saved = holder.__comicSavePage;
  const button = document.getElementById('save-file');
  if (!saved || (button && saved.button !== button)) {
    /** @type {(value: Savers) => void} */
    let announceSavers = () => {};
    const saversReady = new Promise((resolve) => { announceSavers = resolve; });
    holder.__comicSavePage = {
      button,
      /** @type {Savers | null} */ savers: null,
      saversReady,
      announceSavers,
      /** @type {Promise<void> | null} */ pendingSave: null,
      readyNoticeSaid: false,
      /** @type {HTMLInputElement | null} */ openInput: null,
      /** @type {File | null} */ pickedFile: null,
      /** @type {Promise<void> | null} */ openInHand: null,
    };
  }
  return holder.__comicSavePage;
})();

/**
 * The one hidden file input on the page.
 *
 * It is made when this module loads, not when setupSaving finishes, so a child
 * who presses "📂 Open file" on the first second the page is up still gets the
 * file chooser (fix 8); the chosen file is held until setupSaving has the store
 * and the saver. It is made once per page, so a second copy of this module does
 * not leave a second input behind.
 * @returns {HTMLInputElement}
 */
function pageOpenInput() {
  if (!page.openInput) {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.comic,application/zip';
    input.hidden = true;
    document.body.append(input);
    page.openInput = input;
  }
  return page.openInput;
}

/** "📂 Open file": ask the page's one hidden input for a file. */
function openChooser() {
  pageOpenInput().click();
}

/**
 * Put this copy's press on the Save button, replacing whatever was there.
 *
 * The button is plain HTML, on screen and enabled from the first moment the page
 * is parsed, so it is bound when this module loads (a press in the first second
 * is answered rather than lost) and bound again by setupSaving — the copy that
 * has the saver is then the copy that owns the button. The marker on the element
 * is what lets one copy take the button from another: the element outlives both.
 * The press itself reads the page's saver (see `page`), so a copy that never got
 * one can neither steal a press nor lose one.
 * @param {HTMLButtonElement | null} button
 */
function bindSavePress(button) {
  if (!button) return;
  const bound = /** @type {{ __comicSavePress?: () => unknown }} */ (button);
  if (bound.__comicSavePress) button.removeEventListener('click', bound.__comicSavePress);
  bound.__comicSavePress = pressSave;
  button.dataset.saveBound = '1';
  button.addEventListener('click', pressSave);
}

/**
 * Put this copy's Open handler on the button and on the page's hidden input,
 * replacing whatever was there (the same mark-and-replace as `bindSavePress`).
 */
function bindOpenHandler() {
  const input = pageOpenInput();
  const bound = /** @type {{ __comicOpenChange?: (event: Event) => unknown }} */ (input);
  if (bound.__comicOpenChange) input.removeEventListener('change', bound.__comicOpenChange);
  bound.__comicOpenChange = onPickedFile;
  input.addEventListener('change', onPickedFile);

  const openButton = /** @type {HTMLButtonElement | null} */ (document.getElementById('open-file'));
  if (!openButton) return;
  const press = /** @type {{ __comicOpenPress?: () => unknown }} */ (openButton);
  if (press.__comicOpenPress) openButton.removeEventListener('click', press.__comicOpenPress);
  press.__comicOpenPress = openChooser;
  openButton.addEventListener('click', openChooser);
}


// The last time a `.comic` file was handed to the browser, for the backup
// reminder. It lives here, beside the button, because the button works from the
// first moment the page is up (see below) and the reminder is set up later.
let lastDownload = Date.now();

// The backup button is renamed as the page loads, before any comic is open, and
// before the child can press it: the words are part of the page, not of a
// saved comic. Which words depends on the shape of the screen: the long
// sentence on a phone, the short plain one on a laptop.
applySaveLabel();
watchSaveLabel();

/**
 * "💾 Save a copy", the backup file — or, on a phone that can share files, the
 * fresh "Share or save" tap (src/core/shareFile.js).
 *
 * The press is taken when the module loads, and again once setupSaving has
 * the saver, for the same reason as the Open button above (fix 8): the button is
 * plain HTML, on screen and enabled from the first moment the page is parsed,
 * while the code that makes a file needs the packages loaded, the comic store
 * opened and the recovery question answered. A press in that gap used to do
 * nothing at all — the child pressed Save and no file came. On a busy CI runner
 * that gap is wide enough for a real press to land in it: e2e/bw-stickers.spec.js
 * presses Save the instant the page loads and timed out waiting for the
 * download (30 s, twice in four runs on #30, never on a warm laptop).
 *
 * So a press is never dropped: it waits for the saver and is answered once it
 * is there. A press is also never queued: while one press is waiting, or is
 * making its file, the next press joins the press already in hand. Three taps
 * on a cold page used to make three files, which is three copies of the same
 * comic.
 */

/** How long a press waits for the app to be ready before it is dropped. */
const SAVE_READY_MS = 20 * 1000;
const READY_NOTICE = 'Getting your comic ready…';
const NOT_READY_NOTICE = 'Still starting — try again in a moment.';
/**
 * What an early Open is told at 20 s. Its picked file is kept, so the child must
 * not be asked to pick it again: picking again while the first pick is still in
 * hand is what used to make two opens race for one comic.
 */
const FILE_NOT_READY_NOTICE = 'Still starting — your comic will open in a moment.';

/**
 * Say something on the app's own message line. Before setupSaving has run
 * there is no `say` to call yet; `app-message` is the channel every package
 * without one uses, and src/main.js turns it into the very same status line.
 * @param {string} message
 */
function announce(message) {
  document.dispatchEvent(new CustomEvent('app-message', { detail: { message } }));
}

/**
 * Tell the child the press is being worked on, if the app is still starting and
 * nothing has been said yet. Both file buttons use it: a press of Save and a
 * file picked with Open land in the same gap, and both look ignored without it.
 */
function noteStarting() {
  if (!page.savers && !page.readyNoticeSaid) {
    page.readyNoticeSaid = true;
    announce(READY_NOTICE);
  }
}

/**
 * The saver, once the app has finished starting — or a rejection after
 * SAVE_READY_MS, because a press that waits on a start-up which never finishes
 * would wait in silence forever.
 * @returns {Promise<Savers>}
 */
function waitForSavers() {
  return new Promise((resolve, reject) => {
    let timer = /** @type {ReturnType<typeof setTimeout> | 0} */ (setTimeout(() => {
      timer = 0;
      reject(new Error(NOT_READY_NOTICE));
    }, SAVE_READY_MS));
    page.saversReady.then(
      (ready) => {
        if (!timer) return;
        clearTimeout(timer);
        timer = 0;
        resolve(ready);
      },
      (e) => {
        if (!timer) return;
        clearTimeout(timer);
        timer = 0;
        reject(e);
      },
    );
  });
}

/**
 * The wait an early Open makes: the file the child picked is kept, not dropped.
 *
 * The 20 s limit above exists so a start-up that never finishes does not leave a
 * press of Save hanging in silence. A chosen file is different: the child has
 * already spent a press and a file chooser on it, and dropping it meant they had
 * to find the file again. So the file waits for the app, and after the same 20 s
 * the child is told plainly that it is still coming - but the pick stays in hand,
 * and a start-up that arrives late still opens it.
 *
 * The notice hands the "already said" flag back, exactly as saveOnce does when
 * its own wait runs out: a child who gives up on the file and presses Save must
 * get "Getting your comic ready…", not silence.
 * @returns {Promise<Savers>}
 */
function waitForSaverForFile() {
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      page.readyNoticeSaid = false;
      announce(FILE_NOT_READY_NOTICE);
    }, SAVE_READY_MS);
    page.saversReady.then((ready) => {
      clearTimeout(timer);
      resolve(ready);
    });
  });
}

/** One press of Save: wait for the saver, flush, make the file, offer it. */
async function saveOnce() {
  try {
    // Still starting, and the child has had no answer yet: say it is coming, so
    // the press does not look ignored.
    noteStarting();
    const ready = await waitForSavers();
    await ready.saver.flush();
    const comic = ready.editor.comic;
    const blob = await writeComicFile(comic, ready.editor.assets);
    const offer = offerFile(blob, comicFileName(comic), {
      title: comic.title,
      say: ready.say,
    });
    lastDownload = Date.now();
    ready.say(offer ? 'Your comic is ready. Tap “Share or save”.' : '');
  } catch (e) {
    // A press the app never got to: there is no `say` to call, so the child
    // hears it on the message line. A real saving problem stays on screen,
    // exactly as before.
    //
    // A press that gave up waiting for the start-up has had its answer: the
    // next press starts over, so it says "Getting your comic ready…" again
    // rather than waiting a second time in silence.
    if (e && e.message === NOT_READY_NOTICE) page.readyNoticeSaid = false;
    // A storage error can arrive with no message at all (WebKit rejects some
    // transactions with a null error), and the child still needs an answer.
    const message = (e && e.message) || 'The comic could not be saved. Please try again.';
    if (page.savers) page.savers.say(message, { sticky: true });
    else announce(message);
  }
}

/**
 * One press of Save: the press already in hand, or a new one.
 *
 * A press while a save is still being made joins it (one file for a double
 * tap that lands while the first file is being made). A press after the file
 * was offered is a new save: every press of Save that is not already in hand
 * makes a file, which the protected e2e tests rely on.
 *
 * The press in hand lives on the page, so a
 * copy of this module that takes the button over takes the press in hand with
 * it: a double tap that straddles that hand-over is still one file.
 */
function pressSave() {
  if (!page.pendingSave) {
    page.pendingSave = saveOnce().finally(() => { page.pendingSave = null; });
  }
  return page.pendingSave;
}

/**
 * The file the child picked with Open, one open at a time, newest pick wins.
 *
 * A pick that lands while an earlier one is still waiting for the app to start
 * (or is being read) replaces it, so only the newest file the child chose is
 * opened; the older pick is dropped before anything is read from it. Opened one
 * after another rather than at the same time, the second file meets what the
 * first one wrote, so the "you already have this comic" question is asked
 * instead of one open quietly winning over the other.
 * @param {File} file
 * @returns {Promise<void>}
 */
function pickFile(file) {
  page.pickedFile = file;
  if (page.openInHand) return page.openInHand;
  page.openInHand = (async () => {
    try {
      while (page.pickedFile) {
        const next = page.pickedFile;
        page.pickedFile = null;
        await openPickedFile(next);
      }
    } finally {
      page.openInHand = null;
    }
  })();
  return page.openInHand;
}

/** The `change` handler of the page's file input: take the picked file. */
function onPickedFile() {
  const input = pageOpenInput();
  const file = input.files && input.files[0];
  input.value = '';
  if (!file) return;
  pickFile(file);
}

/**
 * Open one picked file — unless a newer pick replaced it while the app was still
 * starting, in which case the newest pick is opened instead (see `pickFile`).
 * @param {File} file
 */
async function openPickedFile(file) {
  try {
    // The same note as a press of Save: a file picked in the first second of the
    // page is worked on, not ignored. Then the same wait, but the picked file is
    // kept until the store and the saver are there (no 20 s drop): a start-up
    // that never finishes is answered instead of leaving the chooser hanging
    // with nothing said, and a late one still opens the file.
    noteStarting();
    const ready = await waitForSaverForFile();
    // A newer pick is waiting: that one is the child's choice, so this file is
    // not read at all.
    if (page.pickedFile) return;
    await ready.saver.flush();
    // A file with the same id and the same contents simply opens. A different
    // version of a comic saved here is a question (finding 3), never a silent
    // replacement: opening as a copy is the default, and "not now" changes
    // nothing at all.
    const { comic, copied, cancelled, kept } = await prepareImport(
      await readComicFile(file, ready.editor.assets),
      ready.store,
      { ask: () => importQuestion.ask() },
    );
    if (cancelled) {
      // Nothing is opened, so the picture bytes this file put in the browser
      // are taken away again — but only the ones this read wrote, and only
      // those no other comic shows (finding 6).
      await discardPicturesWrittenBy(ready.editor.assets, ready.store, comic);
      ready.say('Nothing changed.');
      return;
    }
    // Opening a file is the child choosing this comic to work on, so it comes
    // out of the bin on the way in, before it is the open comic (finding 1): a
    // comic that is open while still queued for deletion loses its new edits
    // when the bin is emptied, or when its 30 days run out.
    await ready.store.save(comic, { takeOutOfBin: true });
    ready.editor.loadComic(comic);
    if (kept) {
      ready.say(`Opened this file. The comic that was here is kept as “${kept}”. Nothing was lost.`);
    } else {
      ready.say(copied ? 'Opened this file as a copy, so the comic already here is kept. Nothing was lost.' : '');
    }
  } catch (e) {
    // Nothing to say it on yet (the 20 s wait above gave up before the app
    // started): the message line hears it, the same way a press of Save says it.
    const message = (e && e.message) || 'That file could not be opened. Please try again.';
    if (page.savers) page.savers.say(message, { sticky: true });
    else announce(message);
  }
}

export { createOpenComics };

// The two file buttons work from the first moment the page is up, before
// setupSaving has the store and the saver: a press or a pick then waits for
// them rather than doing nothing. setupSaving binds them again, so the copy that
// owns the saver also owns the buttons.
bindSavePress(/** @type {HTMLButtonElement | null} */ (document.getElementById('save-file')));
bindOpenHandler();


/**
 * @param {import('../core/editor.js').Editor} editor
 * @param {import('./projects.js').ComicStore} store
 * @param {{ say: (text: string, opts?: { sticky?: boolean, soft?: boolean }) => boolean | void, onSavers?: () => void }} ui
 */
export async function setupSaving(editor, store, { say, onSavers }) {
  if (navigator.storage && navigator.storage.persist) {
    navigator.storage.persist().catch(() => false);
  }

  // The Change shape dialog asks for a kept copy through this slot before it
  // touches a page (plan C10). This is the only place that has the store and
  // the editor at once, so the service is handed in here; the shapes package
  // never imports this file (piece 13 makes the copy).
  //
  // discardBackup takes back a kept copy whose conversion did not happen, and
  // saveNow writes the converted comic straight away instead of a second from
  // now, so neither a stray copy nor a stale one is left behind (review fixes
  // 2 and 3).
  //
  // The copy dialog (Change shape F2) uses the last two. saveNewComic keeps the
  // comic the copy dialog made, under its own id and title, and only answers
  // once it is really in My comics. openComic then shows that comic: the one on
  // screen is saved first so nothing is lost, and the new one comes out of the
  // bin on the way in, the same as opening a comic from My comics.
  /** @type {{ flush: () => Promise<void> } | null} */
  let saver = null;
  editor.services = Object.assign(/** @type {object} */ (editor.services || {}), {
    backup: (comic = editor.comic) => keepCopy(store, comic),
    discardBackup: (id) => store.delete(id),
    saveNow: () => (saver ? saver.flush() : Promise.resolve()),
    saveNewComic: (comic) => saveNewComic(store, comic),
    openComic: async (id) => {
      if (saver) await saver.flush();
      await store.save(editor.comic);
      const comic = await store.load(id);
      if (!comic) throw new Error('That comic is gone.');
      await store.save(comic, { takeOutOfBin: true });
      editor.loadComic(comic);
    },
  });

  const startAnswer = await offerRecovery(editor, store, say);

  // From here on, this window says which comic it has open, so the bin in
  // another window can refuse it (finding 3).
  const openComics = createOpenComics(() => (editor.comic ? editor.comic.id : null));
  openComics.start();
  editor.on('comic', () => openComics.announce());
  window.addEventListener('pagehide', (/** @type {PageTransitionEvent} */ event) => {
    // A page put away for the back/forward cache is not a window that closed:
    // it comes back exactly as it was, with the same comic open, and it has to
    // be able to answer "who has this comic" again then. Closing the channel
    // here took that away for good - stop() also removes the pageshow listener
    // that would have announced the comic again - so a restored window answered
    // nothing, and another window's bin deleted the comic it had open (PR 60
    // review).
    //
    // It says nothing at all on the way in, either: "I have nothing open" would
    // be a lie the other windows act on, and the frozen page could then lose the
    // comic it comes back to. What it said last stands, so the bin of another
    // window keeps the comic (a window that cannot answer counts as "maybe
    // open"), and openComics' own pageshow handler announces it again when the
    // page is restored.
    if (event && event.persisted) return;
    openComics.stop();
  });

  const savedLabel = /** @type {HTMLElement} */ (document.getElementById('saved'));
  saver = autoSave(editor, store, {
    onSaved: () => { savedLabel.textContent = 'Saved ✓'; },
    onError: (e) => {
      console.error(e);
      say(`Your comic could not be saved in this browser. Please use "${saveLabelNow()}" now.`, { sticky: true });
    },
  });
  editor.on('change', () => { savedLabel.textContent = 'Saving…'; });
  window.addEventListener('pagehide', () => { saver.flush(); });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') saver.flush();
  });
  // An early Open click is waiting on this: now the store and saver are here.
  page.savers = { editor, store, saver, say };
  page.announceSavers(page.savers);
  // The copy that has the saver is now the copy that owns the two file buttons
  // (see `bindSavePress`): whatever copy bound them when the module loaded, a
  // press and a picked file are answered by the code that can make or open a
  // file.
  bindSavePress(/** @type {HTMLButtonElement | null} */ (document.getElementById('save-file')));
  bindOpenHandler();
  // Said once the saver is really there, and before anything below can throw:
  // whoever is watching (src/main.js's "saving is set up" flag) must not be told
  // Save and Open are dead when they are not.
  if (typeof onSavers === 'function') onSavers();

  const drive = setupMyComics(editor, store, saver, say, openComics);

  // "🗑️ Tidy up my comics…" is "Yes, open it" and then the list: the child
  // said they came to tidy, so My comics opens in front of them, with every
  // comic's bin button in it. Through the button, so the list is made the
  // same way a press makes it (the bin is swept of the comics whose 30 days
  // are up, and the Drive block is refreshed).
  if (startAnswer === 'tidy') {
    const myComics = /** @type {HTMLButtonElement | null} */ (document.getElementById('my-comics'));
    if (myComics) myComics.click();
  }

  // Remind about a backup file before switching laptops (plan B3).
  setInterval(() => {
    if (editor.stack.canUndo && Date.now() - lastDownload > REMINDER_MS) {
      say(drive.connected()
        ? 'Tip: open "📚 My comics" and press "☁️ Save to Drive" to keep a copy.'
        : `Tip: press "${saveLabelNow()}" to keep a copy, for example before you switch laptops.`);
      lastDownload = Date.now();
    }
  }, 60 * 1000);

  return saver;
}

const RECENT_SHOWN = 5;

/**
 * The shape chooser inside a dialog, made the first time it is asked for and
 * put in front of `before`. One chooser per dialog: opening My comics again
 * reuses it (reset to Tall), so the cards never pile up.
 * @type {WeakMap<HTMLElement, ReturnType<typeof createShapeChooser>>}
 */
const choosers = new WeakMap();

/**
 * @param {HTMLElement} dialog
 * @param {Element | null} before  the node the chooser goes in front of
 * @param {{ onCancel?: () => void }} [options]
 * @returns {ReturnType<typeof createShapeChooser>}
 */
function chooserIn(dialog, before, options = {}) {
  const found = choosers.get(dialog);
  if (found) return found;
  const chooser = createShapeChooser(options);
  if (before && before.parentNode) before.parentNode.insertBefore(chooser.element, before);
  else dialog.append(chooser.element);
  choosers.set(dialog, chooser);
  return chooser;
}

/**
 * The little bit of layout the saved-comic rows need: the comic's own button
 * takes the width it can, and ✏️ Rename sits at the right of its row. It is
 * added once, the same way the shape chooser adds its own look.
 */
const ROW_STYLE_ID = 'comic-row-style';
function addRowStyle() {
  if (document.getElementById(ROW_STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = ROW_STYLE_ID;
  style.textContent = `
/* A row holds a name and up to two buttons (✏️ Rename and 🗑️). When they do not
   fit side by side — a phone, a long comic name — the row wraps instead of
   squeezing the name into one letter a line: every button keeps its words and
   its 44 px, and the name gets a line of its own. */
.comic-row { display: flex; flex-wrap: wrap; align-items: stretch; gap: 0.4rem; }
.comic-row > .comic-open, .comic-row > .comic-now { flex: 1 1 auto; min-width: 0; overflow-wrap: anywhere; }
.comic-row > .comic-now { align-self: center; font-weight: bold; text-align: left; }
.comic-row > .comic-rename, .comic-row > .comic-bin { flex: 0 0 auto; min-height: 44px; }

/* My comics on a phone is one long page that scrolls, in the order a child
   reads it: the shape cards, the name, the list, the Drive block. Squeezed into
   a flex column, a small phone's screen left the list no room at all (an
   iPhone's visible page is 390x664, and the cards above it take most of that):
   the rows fell outside the dialog's box and could not be pressed. With the
   dialog in its ordinary block form the whole of it scrolls, which is exactly
   what a laptop does, and every row is where scrolling says it is. */
@media (max-width: 700px), (max-height: 500px), (pointer: coarse) {
  #comics-dialog[open] { display: block; }
  #comics-dialog[open] .dialog-buttons { position: static; }
}

/* 🗑️ Bin: folded away until the child wants it, so a comic that is gone
   does not sit in the middle of the ones that are still there. */
.bin-block { margin: 0.6rem 0; }
.bin-toggle { width: 100%; text-align: left; min-height: 44px; }
.bin-hint { margin: 0.2rem 0 0.4rem; }
.bin-list { display: flex; flex-direction: column; gap: 0.4rem; }
.bin-row { display: flex; flex-wrap: wrap; align-items: center; gap: 0.4rem 0.6rem; }
.bin-row > .bin-name { flex: 1 1 auto; min-width: 0; overflow-wrap: anywhere; }
.bin-row > .bin-return { flex: 0 0 auto; min-height: 44px; }
.bin-row > .bin-days, .bin-row > .bin-drive { flex: 1 0 100%; }
.bin-empty { min-height: 44px; margin-top: 0.6rem; }
`;
  document.head.append(style);
}

/** How a number of comics reads out loud: "1 comic", "3 comics". @param {number} n */
function comicCount(n) {
  return `${n} ${n === 1 ? 'comic' : 'comics'}`;
}

/** "1 day left", "12 days left". @param {number} days */
function daysLeftText(days) {
  return days === 1 ? '1 day left' : `${days} days left`;
}

/**
 * How much room a few comics take, in words a child reads at a glance:
 * "less than 1 KB", "about 12 KB", "about 1.4 MB" (review fix 7: the bin said
 * how many comics it held but never how much room they were taking).
 * @param {number} bytes
 */
function sizeText(bytes) {
  if (!Number.isFinite(bytes) || bytes < 1024) return 'less than 1 KB';
  if (bytes < 1024 * 1024) return `about ${Math.round(bytes / 1024)} KB`;
  return `about ${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/**
 * Where the time My comics was last opened is kept, for the bin's clock check.
 *
 * ONE key holding JSON, not a pair of keys: a storage that took the first write
 * of a pair and not the second left a baseline with no protection behind it (or
 * the other way round), and a bin judged against half a record can wait for
 * ever. One `setItem` of one value either happened or it did not.
 */
export const BIN_CHECK_KEY = 'comic-studio:bin-check';

/**
 * The two keys this file kept before it kept one, read once so a device that
 * has just upgraded — or the protected e2e, which writes the old key by hand —
 * still says when My comics was last opened.
 */
const BIN_SEEN_KEY = 'comic-studio:bin-seen';
const BIN_HOLD_KEY = 'comic-studio:bin-hold';

/** This device's own storage, or null when the browser blocks it. */
function binStorage() {
  try {
    return globalThis.localStorage || null;
  } catch {
    // Touching localStorage throws when the browser blocks it.
    return null;
  }
}

/**
 * One moment this device wrote down, in milliseconds, or null for anything that
 * is not one (a key never written, storage that cannot be read, junk).
 * @param {unknown} raw
 * @returns {number | null}
 */
function storedTime(raw) {
  const at = Number(raw);
  return raw !== null && raw !== '' && Number.isFinite(at) && at > 0 ? at : null;
}

/** One JSON object from this device's storage, or null. */
function storedJson(storage, key) {
  try {
    const raw = storage.getItem(key);
    const value = raw ? JSON.parse(raw) : null;
    return value && typeof value === 'object' ? value : null;
  } catch {
    return null;
  }
}

/**
 * Every stamp this device keeps about the bin: when My comics was last opened.
 *
 * This is only for the message about a clock that looks wrong; the time in the
 * bin is counted on each row itself (projects.js `binCountFor`), so a blocked,
 * full or half-written storage costs the child a message and nothing else.
 *
 * The one key is read with the key written before it existed; the earlier wins
 * (the old key is removed at every write, so it is only there when an older copy
 * of the app wrote it since).
 * @returns {{ at: number | null }}
 */
export function readBinCheck() {
  const storage = binStorage();
  if (!storage) return { at: null };
  const value = storedJson(storage, BIN_CHECK_KEY);
  const stored = storedTime(value && value.at);
  let legacy = null;
  try {
    legacy = storedTime(storage.getItem(BIN_SEEN_KEY));
  } catch {
    // A key it cannot read is no baseline.
  }
  // Every write removes the old key, so one found here was written since the
  // last check (by an older copy of the app): the earlier of the two is the
  // honest "last opened". This only moves the clock message, never the count.
  if (stored === null) return { at: legacy };
  if (legacy === null) return { at: stored };
  return { at: Math.min(stored, legacy) };
}

/**
 * The time to keep as the "last opened" baseline after My comics opens
 * (finding 1): this open's own time. A jump still moves the baseline on, because
 * one left at the old time would look like a jump at every later open — what
 * keeps the bin safe across a jump is each row's own count of time in the bin
 * (`binSeenMs`), not this stamp. There is nothing to compare it with, so this
 * open's time is the whole answer.
 * @param {number} now
 * @returns {number} the baseline after this open
 */
export function nextBinCheck(now) {
  return now;
}

/**
 * Record what this open taught: when it was taken. One key of JSON, written in
 * one go, and the pair this file used to keep is removed — a stale `bin-seen`
 * left beside it would look like the clock had leapt at every check. A blocked
 * or full storage only costs the clock check its history: the bin then counts
 * from the newest comic it holds.
 * @param {number} [now]
 */
export function markBinCheck(now = Date.now()) {
  const at = nextBinCheck(now);
  const storage = binStorage();
  if (!storage || typeof at !== 'number') return;
  try {
    storage.setItem(BIN_CHECK_KEY, JSON.stringify({ at }));
    storage.removeItem(BIN_SEEN_KEY);
    storage.removeItem(BIN_HOLD_KEY);
  } catch {
    // No storage: no history to keep.
  }
}

/** @type {HTMLDialogElement | null} */
let renameDialogEl = null;

/**
 * The "✏️ Rename" question, made the first time it is asked for. It is a small
 * dialog of the app's own, never the browser's window.prompt, and it opens on
 * top of My comics so the child never loses the list.
 * @returns {HTMLDialogElement}
 */
function renameDialog() {
  if (renameDialogEl) return renameDialogEl;
  const dialog = document.createElement('dialog');
  dialog.id = 'rename-dialog';
  dialog.className = 'words-dialog';
  dialog.setAttribute('aria-labelledby', 'rename-title');

  const form = document.createElement('form');
  form.method = 'dialog';

  const heading = document.createElement('h2');
  heading.id = 'rename-title';
  heading.className = 'comics-title';
  heading.textContent = '✏️ Rename your comic';

  const label = document.createElement('label');
  label.htmlFor = 'rename-name';
  label.textContent = 'What should it be called?';

  const input = document.createElement('input');
  input.id = 'rename-name';
  input.className = 'comics-name';
  input.maxLength = MAX_TITLE_CHARS;

  const buttons = document.createElement('div');
  buttons.className = 'dialog-buttons';

  const cancel = document.createElement('button');
  cancel.type = 'button';
  cancel.value = 'cancel';
  cancel.textContent = 'Cancel';
  cancel.addEventListener('click', () => dialog.close('cancel'));

  // The only submit button, so Enter saves the name.
  const save = document.createElement('button');
  save.type = 'submit';
  save.value = 'save';
  save.className = 'primary';
  save.textContent = 'Save the new name';

  // An empty name is not a name: it cannot be saved.
  input.addEventListener('input', () => {
    save.disabled = input.value.trim() === '';
  });

  buttons.append(cancel, save);
  form.append(heading, label, input, buttons);
  dialog.append(form);
  document.body.append(dialog);
  renameDialogEl = dialog;
  return dialog;
}

/**
 * Ask for a comic's new name.
 * @param {string} current the name it has now
 * @returns {Promise<string | null>} what the child typed, or null for Cancel
 */
function askNewName(current) {
  const dialog = renameDialog();
  const input = /** @type {HTMLInputElement} */ (dialog.querySelector('#rename-name'));
  const save = /** @type {HTMLButtonElement} */ (dialog.querySelector('button[value="save"]'));
  input.value = String(current || '');
  save.disabled = input.value.trim() === '';
  dialog.returnValue = '';
  dialog.showModal();
  input.focus();
  input.select();
  return new Promise((resolve) => {
    dialog.addEventListener('close', () => {
      const typed = String(input.value || '').trim();
      resolve(dialog.returnValue === 'save' && typed ? typed : null);
    }, { once: true });
  });
}

/**
 * The "🗑️ Bin" section that goes under the saved-comic list: folded away with
 * a count of what is in it, and when opened, one row per binned comic with
 * "↩️ Take it back" and how many days it has left. Made once (opening My comics
 * again only refills it), like the shape chooser.
 * @param {HTMLElement} list the saved-comic list it follows
 */
function makeBinSection(list) {
  const section = document.createElement('section');
  section.className = 'bin-block';
  section.hidden = true;
  section.setAttribute('aria-label', 'Bin');

  const toggle = document.createElement('button');
  toggle.type = 'button';
  toggle.className = 'bin-toggle';
  toggle.setAttribute('aria-expanded', 'false');

  const body = document.createElement('div');
  body.className = 'bin-body';
  body.hidden = true;

  const hint = document.createElement('p');
  hint.className = 'bin-hint';
  hint.textContent = `Comics here are deleted for good after ${BIN_DAYS} days.`;

  /** The binned comics, one row each. */
  const rows = document.createElement('div');
  rows.className = 'bin-list';

  const empty = document.createElement('button');
  empty.type = 'button';
  empty.className = 'bin-empty';
  empty.textContent = '🗑️ Empty the bin';

  body.append(hint, rows, empty);
  section.append(toggle, body);
  if (list.parentNode) list.parentNode.insertBefore(section, list.nextSibling);

  const bin = { section, toggle, body, rows, empty, open: false, onEmpty: () => {} };
  toggle.addEventListener('click', () => {
    bin.open = !bin.open;
    renderBinOpen(bin);
  });
  empty.addEventListener('click', () => bin.onEmpty());
  return bin;
}

/** Show or hide the bin's own rows, keeping the count on the folded button. */
function renderBinOpen(bin) {
  bin.body.hidden = !bin.open;
  bin.toggle.setAttribute('aria-expanded', String(bin.open));
}

/**
 * Fill the bin section from the store. Nothing binned means no section at all,
 * so a child who never uses the bin never sees it.
 * @param {ReturnType<typeof makeBinSection>} bin
 * @param {{ id: string, title: string, daysLeft: number, waiting?: boolean }[]} entries
 * @param {{ count: number, bytes: number }} usage what the binned comics take
 * @param {(id: string) => void} onTakeBack
 * @param {() => void} onEmpty
 */
function fillBin(bin, entries, usage, onTakeBack, onEmpty) {
  const count = entries.length;
  bin.section.hidden = count === 0;
  // "🗑️ Bin (2 comics · about 12 KB)", so the folded line says how many are
  // waiting AND how much room they are taking, without opening the bin.
  bin.toggle.textContent = count === 0
    ? '🗑️ Bin'
    : `🗑️ Bin (${comicCount(count)} · ${sizeText(usage.bytes)})`;
  bin.rows.textContent = '';
  if (count === 0) {
    bin.open = false;
    renderBinOpen(bin);
    return;
  }
  // A comic already on Drive says so: nothing is ever deleted there, so the
  // child knows their work is still safe even after the 30 days are up.
  const driveState = readDriveState();
  for (const entry of entries) {
    const row = document.createElement('div');
    row.className = 'bin-row';

    const name = document.createElement('span');
    name.className = 'bin-name';
    name.textContent = `📖 ${entry.title || 'Untitled comic'}`;

    const takeBack = document.createElement('button');
    takeBack.type = 'button';
    takeBack.className = 'bin-return';
    takeBack.textContent = '↩️ Take it back';
    takeBack.addEventListener('click', () => onTakeBack(entry.id));

    const days = document.createElement('span');
    days.className = 'bin-days';
    // Three things this row can say, and only the one that is true:
    // - the clock this laptop showed looked wrong at the check (a gap of days
    //   that a laptop cannot account for), so the count is not one to promise a
    //   child a date with;
    // - a comic whose 30 days are up but which could not be deleted — a window
    //   has it open — is still here, shown as waiting rather than hidden, since
    //   a comic that is stored but shown nowhere is worse than one the child can
    //   see and take back;
    // - otherwise the days it has left.
    if (entry.clockWrong) {
      days.textContent = '⏳ waiting — the time on this laptop looks wrong';
    } else {
      days.textContent = entry.waiting
        ? '⏳ waiting — open in another window'
        : daysLeftText(entry.daysLeft);
    }

    row.append(name, takeBack, days);
    if (driveState.records[entry.id]) {
      const onDrive = document.createElement('span');
      onDrive.className = 'bin-drive';
      onDrive.textContent = 'Still saved on Google Drive';
      row.append(onDrive);
    }
    bin.rows.append(row);
  }
  bin.empty.textContent = `🗑️ Empty the bin (${comicCount(count)})`;
  bin.onEmpty = onEmpty;
  renderBinOpen(bin);
}

/** @type {HTMLDialogElement | null} */
let emptyBinDialogEl = null;

/**
 * "Are you sure?" for emptying the bin, in the app's own words: how many
 * comics go, and that this one cannot be undone. The browser's window.confirm
 * is never used (My comics uses no pop-ups at all).
 * @returns {HTMLDialogElement}
 */
function emptyBinDialog() {
  if (emptyBinDialogEl) return emptyBinDialogEl;
  const dialog = document.createElement('dialog');
  dialog.id = 'empty-bin-dialog';
  dialog.className = 'words-dialog';
  dialog.setAttribute('aria-labelledby', 'empty-bin-title');

  const form = document.createElement('form');
  form.method = 'dialog';

  const heading = document.createElement('h2');
  heading.id = 'empty-bin-title';
  heading.className = 'comics-title';
  heading.textContent = '🗑️ Empty the bin?';

  const text = document.createElement('p');
  text.setAttribute('data-bin-text', '');

  const buttons = document.createElement('div');
  buttons.className = 'dialog-buttons';

  const keep = document.createElement('button');
  keep.type = 'button';
  keep.value = 'keep';
  keep.textContent = 'Keep them';
  keep.addEventListener('click', () => dialog.close('keep'));

  const throwAway = document.createElement('button');
  throwAway.type = 'submit';
  throwAway.value = 'empty';
  throwAway.className = 'primary';
  throwAway.textContent = 'Yes, throw them away';

  buttons.append(keep, throwAway);
  form.append(heading, text, buttons);
  dialog.append(form);
  document.body.append(dialog);
  emptyBinDialogEl = dialog;
  return dialog;
}

/**
 * Ask before the bin is emptied.
 * @param {number} count how many comics are in it
 * @returns {Promise<boolean>} true when the child said yes
 */
function askEmptyBin(count) {
  const dialog = emptyBinDialog();
  const text = /** @type {HTMLElement} */ (dialog.querySelector('[data-bin-text]'));
  text.textContent = `${comicCount(count)} will be thrown away for good. This cannot be undone.`;
  dialog.returnValue = '';
  dialog.showModal();
  return new Promise((resolve) => {
    dialog.addEventListener('close', () => resolve(dialog.returnValue === 'empty'), { once: true });
  });
}

/** @type {HTMLDialogElement | null} */
let deleteDialogEl = null;

/**
 * The question asked before any comic goes in the bin, in the app's own words
 * and its own small box (never the browser's window.confirm): the comic's name,
 * and that it can be got back from the bin for a while yet. "🗑️ Delete" is the
 * answer that changes something; Cancel and Escape mean no, so a stray press
 * can never lose a comic.
 *
 * It is made once and used again for the next comic. If something took it out
 * of the page it is put back: a question that cannot be asked would otherwise
 * stop the bin for good.
 * @returns {HTMLDialogElement}
 */
function deleteDialog() {
  if (!deleteDialogEl) {
    const dialog = document.createElement('dialog');
    dialog.id = 'delete-dialog';
    dialog.className = 'words-dialog';

    const form = document.createElement('form');
    form.method = 'dialog';

    const text = document.createElement('p');
    text.id = 'delete-text';
    text.setAttribute('data-delete-text', '');

    // The question itself names the box, so a screen reader reads the comic's
    // name and the promise about the bin, not "dialog".
    dialog.setAttribute('aria-labelledby', 'delete-text');

    // The Drive copy's tick box goes in here, a moment after the question opens
    // (the Drive block answers asynchronously), and never anywhere else: the
    // question itself is the same with or without Drive.
    const slot = document.createElement('div');
    slot.setAttribute('data-drive-slot', '');

    const buttons = document.createElement('div');
    buttons.className = 'dialog-buttons';

    const cancel = document.createElement('button');
    cancel.type = 'button';
    cancel.value = 'cancel';
    cancel.textContent = 'Cancel';
    cancel.addEventListener('click', () => dialog.close('cancel'));

    const remove = document.createElement('button');
    remove.type = 'submit';
    remove.value = 'delete';
    remove.className = 'primary';
    remove.textContent = '🗑️ Delete';

    buttons.append(cancel, remove);
    form.append(text, slot, buttons);
    dialog.append(form);
    deleteDialogEl = dialog;
  }
  if (!deleteDialogEl.isConnected) document.body.append(deleteDialogEl);
  return deleteDialogEl;
}

/**
 * Close the phone's menu sheet, by pressing the ✖ it already has
 * (src/ui/mobileShell.js). A child who has just been moved to another comic
 * must see that comic, not the menu the list was opened from: the sheet covers
 * the whole screen (its own dark panel, above the message line), so left open
 * it would hide both the page they were moved to and the line that offers the
 * bin's Undo. A laptop has no sheet on screen, so nothing is pressed there.
 */
function closePhoneSheets() {
  document.querySelectorAll('.mobile-sheet:not([hidden])').forEach((sheet) => {
    const close = /** @type {HTMLButtonElement | null} */ (sheet.querySelector('.sheet-close'));
    if (close) close.click();
  });
}

/**
 * Put the focus on the first of these that can take it: one that is on the page,
 * not inside something folded away (a closed sheet, a hidden block), and not
 * disabled. Answers true when one of them has the focus, so a caller can fall
 * back to another set of controls.
 *
 * A row that goes takes the button that was pressed with it, and the browser
 * then leaves the focus on the page itself: a keyboard or screen-reader child
 * is put back at the top of a page they never left, and the next Tab starts
 * again from the beginning. Every way out of My comics ends here, on the
 * nearest control that is still there (review fix 5).
 * @param {...(HTMLElement | null | undefined)} candidates
 * @returns {boolean}
 */
function focusFirst(...candidates) {
  const doc = globalThis.document;
  for (const candidate of candidates) {
    if (!candidate || !candidate.isConnected || candidate.disabled) continue;
    if (candidate.closest && candidate.closest('[hidden]')) continue;
    if (typeof candidate.focus !== 'function') continue;
    try {
      candidate.focus({ preventScroll: true });
    } catch {
      try {
        candidate.focus();
      } catch {
        continue;
      }
    }
    // Only a control that really took the focus answers true: a button inside
    // something a browser will not focus, or one it refuses, leaves the focus
    // where it was, and a caller that was told "done" would never try the next
    // control — the focus would fall to the page all the same (review round 2,
    // fix 4).
    if (!doc || doc.activeElement === candidate) return true;
  }
  return false;
}

/**
 * A control that is really on the page, not folded away: a phone bar that a
 * laptop window does not show (`hidden`), one inside a closed sheet, or one an
 * ancestor folds away with a rule of its own, has no focus to give.
 *
 * Exported so the review's own tests can ask it directly (finding 4): it is the
 * question every focus move in this file asks, and a window with no
 * `checkVisibility` answers it with boxes and computed styles.
 * @param {HTMLElement | null | undefined} el
 * @returns {boolean}
 */
export function isShown(el) {
  if (!el || !el.isConnected) return false;
  if (el.hidden) return false;
  if (el.closest && el.closest('[hidden]')) return false;
  // A control the page hides with CSS has no focus to give either, and the
  // phone shell hides ONE of its two ⋯ More buttons that way rather than with
  // the `hidden` attribute (src/ui/mobile-shell.css), so the attribute is not
  // the whole story (review round 3, fix 1). A stand-in that cannot be measured
  // keeps the answer above.
  try {
    if (typeof el.checkVisibility === 'function') {
      // The window's own answer: it sees the CSS on this control AND on every
      // ancestor that folds it away, which a rule on the control itself never
      // shows. It is not there in every window (jsdom has none), and a stand-in
      // that cannot answer stays silent rather than counting as hidden.
      if (el.checkVisibility({ checkOpacity: false, checkVisibilityCSS: true }) === false) return false;
    } else {
      // An older browser, or a window with no layout at all: a control with no
      // box has no focus to give, and for a window that cannot measure anything
      // (every list empty, as in the unit tests) the ancestors' own rules are
      // the answer — the landscape phone's folded header, a closed sheet
      // (review round 4, fix 4).
      const body = el.ownerDocument && el.ownerDocument.body;
      const measurable = Boolean(body && typeof body.getClientRects === 'function' && body.getClientRects().length);
      if (measurable && el.getClientRects().length === 0) return false;
      if (globalThis.getComputedStyle) {
        // A box is not the whole story here: `visibility: hidden` keeps the
        // control's box (so the length above says it is there) and still takes
        // the focus away, so the control's own visibility is asked as well,
        // whichever way the page could be measured (finding 4).
        const own = globalThis.getComputedStyle(el);
        if (own && own.visibility === 'hidden') return false;
        if (!measurable) {
          for (let node = el; node && node.nodeType === 1; node = node.parentElement) {
            const style = globalThis.getComputedStyle(node);
            if (style && (style.display === 'none' || style.visibility === 'hidden')) return false;
          }
        }
      }
    }
  } catch {
    // Not something the window can measure: the checks above stand.
  }
  return true;
}

/**
 * The controls that stay on the page when a comic's own row, and the editor
 * with it, has moved: 📚 My comics on a laptop, and on a phone the ⋯ More and
 * ➕ Add buttons, whose sheets hold that button (one inside a closed sheet
 * cannot take the focus). Read when it is needed, because the page has no phone
 * bars at all until src/ui/mobileShell.js has run, and a phone can change its
 * mind about being one when it is turned on its side.
 *
 * The phone shell has two ⋯ More buttons, one for each bar, and shows one of
 * them: the other is folded away, and a folded-away button takes no focus.
 * BOTH are offered, the one that looks shown first, because focusFirst moves on
 * from a candidate that did not really take the focus — so a shell that hides
 * one with CSS rather than the `hidden` attribute still lands on the one the
 * child can press (review rounds 2 and 3, fix 4 and fix 1).
 * @returns {(HTMLElement | null)[]}
 */
function stableControls() {
  const doc = globalThis.document;
  if (!doc || typeof doc.getElementById !== 'function') return [];
  const mores = [doc.getElementById('mob-more'), doc.getElementById('top-more')];
  const order = mores.filter(isShown).concat(mores.filter((m) => m && !isShown(m)));
  const add = doc.getElementById('mob-add');
  const myComics = doc.getElementById('my-comics');
  const root = doc.documentElement;
  const phone = Boolean(root && root.dataset && root.dataset.phone);
  return phone ? [...order, add, myComics] : [myComics, ...order, add];
}

/**
 * The line's own button — the bin's ↩️ Undo — while it is up: the words say a
 * comic can be had back, and the button that does it must be where the next
 * press lands, or a keyboard child has to hunt for it along the page. A line
 * said through a stand-in (a test, or a page with no status line) has no button
 * to find, and answers false.
 * @returns {boolean}
 */
function focusStatusAction() {
  const doc = globalThis.document;
  if (!doc || typeof doc.querySelector !== 'function') return false;
  return focusFirst(doc.querySelector('#status .status-action'));
}

/**
 * The tip a child sees once, after the start box has started a new comic: the
 * start box no longer asks about the page shape, so this says where that
 * question lives now.
 *
 * On a laptop the shape has its own 📐 tile on the rail. A phone has no rail
 * (the tiles live in the ➕ Add sheet) and no 📐 tile at all, so there the way
 * in is the 🔲 Layout pop-up, whose top row is the same question.
 */
export const SHAPE_TIP_TEXT = `Want a wide or square page? Tap ${CHANGE_SHAPE_WORDS}.`;

/**
 * The same tip for a window drawn as a phone: ➕ Add holds the rail's tiles, so
 * the words are the ➕ Add button's and then the Layout tile's own (built from
 * the constants above, exactly as src/packages/shapes/labels.js does it for
 * 📐 Change shape, so the tip cannot name a button differently from the tile).
 */
export const SHAPE_TIP_TEXT_PHONE = `Want a wide or square page? Tap ➕ Add, then ${LAYOUT_WORDS}.`;

/** Where the one-time shape tip remembers that it has been said. */
export const SHAPE_TIP_KEY = 'comic-studio:shape-tip-shown';

/**
 * The tip's words for the page as it is at this moment: a window marked a phone
 * by src/ui/mobileShell.js is told the phone's way in, every other window the
 * laptop's. Read here, not when the module loaded, because the shell marks the
 * page after the app has started - and a phone turned on its side, or a split
 * view widened, can change its mind while the start box is open (review fix 1).
 * @returns {string}
 */
function shapeTipText() {
  const root = globalThis.document && globalThis.document.documentElement;
  return root && root.dataset.phone ? SHAPE_TIP_TEXT_PHONE : SHAPE_TIP_TEXT;
}

/**
 * Say the shape tip, once in this browser, and never again: the answer is
 * remembered in localStorage, beside the app's other flags. A browser that
 * refuses storage cannot remember, so it is treated as having said it already:
 * a tip that repeats on every new comic is a nag, and one that never appears
 * costs a child nothing.
 *
 * The flag is written only when the words reached the screen. A sticky error
 * that is still up holds every routine line off the line, so the tip would be
 * remembered as shown though the child never saw a word of it — and a tip that
 * was never seen is never said again (review 35). `say` answers false when it
 * could not show the words; anything else (undefined from a caller that does
 * not answer) counts as shown.
 * @param {(text: string, opts?: { sticky?: boolean, soft?: boolean }) => boolean | void} say
 */
function sayShapeTipOnce(say) {
  let storage;
  try {
    storage = globalThis.localStorage;
  } catch {
    return;
  }
  if (!storage) return;
  try {
    if (storage.getItem(SHAPE_TIP_KEY)) return;
  } catch {
    return;
  }
  // Blocked: this browser is asked again on the next new comic.
  if (say(shapeTipText()) === false) return;
  try {
    storage.setItem(SHAPE_TIP_KEY, '1');
  } catch {
    // A full or blocked storage only costs the tip its memory.
  }
}

/**
 * Ask whether to keep working on the last comic, or another recent one.
 *
 * This box starts a comic and opens comics, and that is all: the shape cards
 * ("What shape is your comic?") belong to "📚 My comics", where a child goes on
 * purpose to start one. Asking here too put three cards between the child and
 * the two buttons they came for, on the very question they answer most often
 * (a parent's phone, on the fourth morning of the same comic). A new comic
 * from here is Tall, the first shape, and the tip below says where to change it.
 */
async function offerRecovery(editor, store, say) {
  let saved;
  try {
    saved = await store.list();
  } catch (e) {
    console.error(e);
    return null;
  }
  if (!saved.length) return null;
  const last = saved[0];
  const dialog = /** @type {HTMLDialogElement} */ (document.getElementById('recover-dialog'));
  /** @type {HTMLElement} */
  (dialog.querySelector('[data-title]')).textContent = last.title || 'your comic';
  const list = /** @type {HTMLElement} */ (dialog.querySelector('[data-list]'));
  list.querySelectorAll('button').forEach((b) => b.remove());
  for (const other of saved.slice(1, RECENT_SHOWN)) {
    const button = document.createElement('button');
    button.value = `open:${other.id}`;
    button.textContent = `📖 ${other.title || 'Untitled comic'}`;
    list.append(button);
  }
  // "Or open another one:" leads into that list, so it is shown only with a
  // comic under it: with one comic saved there is nothing to open, and the
  // heading used to sit on its own (a parent's phone showed it with an empty
  // space below, which reads as a list that failed to load).
  list.hidden = !list.querySelector('button');
  // A value left from the last time this box was answered must not answer for
  // the child (the same dialog is used every morning).
  dialog.returnValue = '';
  dialog.showModal();
  const answer = await new Promise((resolve) => dialog.addEventListener('close', () => resolve(dialog.returnValue), { once: true }));
  // Answered: the box goes, whichever button answered it (a browser closes it
  // itself on a press; this is what puts it away when the answer came from
  // somewhere else).
  if (dialog.open) dialog.close();
  if (answer === 'new') {
    // Tall, the default the format starts a comic with (the first of SHAPES).
    editor.loadComic(createComic('My comic'));
    sayShapeTipOnce(say);
    return answer;
  }
  // "Yes, open it" and "🗑️ Tidy up my comics…" open the same comic; the tidy
  // one then opens My comics too (setupSaving), which is where the tidying is.
  const id = answer.startsWith('open:') ? answer.slice(5) : last.id;
  try {
    const comic = await store.load(id);
    if (comic) editor.loadComic(comic);
  } catch (e) {
    console.error(e);
    say('That comic could not be opened. Starting a new one.', { sticky: true });
  }
  return answer;
}

/**
 * "📚 My comics": start a new comic (blank, or the next episode with the same
 * characters) or open another comic saved in this browser. The comic being
 * worked on is saved first, so nothing is lost.
 * @param {import('../core/editor.js').Editor} editor
 * @param {import('./projects.js').ComicStore} store
 * @param {{ flush: () => Promise<void> }} saver
 * @param {(text: string, opts?: { sticky?: boolean, soft?: boolean }) => boolean | void} say
 * @param {ReturnType<typeof createOpenComics>} openComics which comic the other windows have open
 */
function setupMyComics(editor, store, saver, say, openComics) {
  const button = document.getElementById('my-comics');
  const dialog = /** @type {HTMLDialogElement | null} */ (document.getElementById('comics-dialog'));
  if (!button || !dialog) {
    // Nothing to press and no list to fill: the shape the rest of the app
    // expects is still answered, with the comic that is never on Drive.
    return {
      refresh() {},
      connected: () => false,
      copyOf: async () => null,
      trashCopy: async () => ({ ok: false, message: '' }),
    };
  }
  const nameInput = /** @type {HTMLInputElement} */ (dialog.querySelector('#new-comic-name'));
  const list = /** @type {HTMLElement} */ (dialog.querySelector('[data-list]'));

  // The shape cards sit right above the name field: the child answers both
  // questions in one place, and "✨ Start a new comic" reads both answers.
  // The label is the input's sibling, not its parent, so it is found by the
  // `for` it names. Anchoring on the input itself put the cards after Close at
  // the bottom of the dialog (piece 8).
  const nameLabel = dialog.querySelector('label[for="new-comic-name"]');
  const shapeChooser = chooserIn(dialog, nameLabel, {
    onCancel: () => dialog.close(),
  });
  addRowStyle();
  const bin = makeBinSection(list);

  /**
   * True from the moment a bin button is pressed until its comic is really in
   * the bin (or the child cancels). A second press in that time does nothing:
   * a double tap must not ask the question twice, and must never bin twice
   * (review fix 4). The question and the bin are both asynchronous, so without
   * this the second press would run its own copy of the whole way through.
   */
  let binning = false;

  /**
   * Save the current comic, then show another one.
   *
   * `quiet` is for a caller with words of its own to say next (backToOwnComic):
   * the switch says nothing at all, neither the line for the comic now open nor
   * the one for a switch that failed, so the child is told ONE thing, not two
   * announced over each other (review round 4, fix 3). Every other door into a
   * comic leaves it off, and the line is the switch's own.
   * @param {object} comic the comic to open
   * @param {string} message the line to say once it is open ('' for none)
   * @param {{ quiet?: boolean }} [options]
   * @returns {Promise<boolean>} whether the editor really moved
   */
  async function switchTo(comic, message, { quiet = false } = {}) {
    try {
      await saver.flush();
      // Keep the comic being left, even one never changed (like the sample).
      await store.save(editor.comic);
      // The comic being opened is a comic the child chose to work on, so it
      // comes out of the bin on the way in (finding 1), before it is the open
      // comic: one left binned would lose its new edits to "Empty the bin".
      await store.save(comic, { takeOutOfBin: true });
      editor.loadComic(comic);
      dialog.close();
      if (!quiet) say(message);
      return true;
    } catch (e) {
      console.error(e);
      if (!quiet) say('That did not work. Please try again.', { sticky: true });
      // The editor is still on the comic it was on, so a caller that bins a
      // comic only once the editor has moved on must not bin anything.
      return false;
    }
  }

  const drive = setupDrive({ editor, store, saver, say, dialog, switchTo, saveWords: () => saveLabelNow() });

  /**
   * Ask before a comic goes in the bin: "Delete “<name>”? You can get it back
   * from the bin for 30 days.", with Cancel beside Delete. It is the same small
   * box for every way into the bin (this list's rows, and the comic that is
   * open now), so a child is asked once, in one place, in the same words.
   *
   * When Drive is connected and knows a copy of this comic, the question also
   * offers, unticked, to move that copy to the Drive Trash. The copy's name is
   * asked for a moment after the box opens (the Drive block answers
   * asynchronously), so the tick box appears then, and only then: with no
   * Drive, or no copy, there is no box and nothing is asked of Drive at all.
   * @param {{ id: string, title: string }} entry
   * @returns {Promise<{ yes: boolean, driveToo: boolean }>}
   */
  async function askToDelete(entry) {
    const dialogBox = deleteDialog();
    const text = /** @type {HTMLElement} */ (dialogBox.querySelector('[data-delete-text]'));
    const slot = /** @type {HTMLElement} */ (dialogBox.querySelector('[data-drive-slot]'));
    text.textContent = `Delete “${entry.title || 'Untitled comic'}”? You can get it back from the bin for ${BIN_DAYS} days.`;
    // Every question starts with no tick box: one left over from the last
    // comic would move the wrong file.
    slot.textContent = '';
    let live = true;
    dialogBox.returnValue = '';
    if (!dialogBox.open) dialogBox.showModal();
    const connected = typeof drive.connected === 'function' && drive.connected();
    if (connected && typeof drive.copyOf === 'function') {
      Promise.resolve(drive.copyOf(entry.id)).then((copy) => {
        // The child may have answered before Drive did: then the box is gone
        // and nothing is added to it.
        if (!live || !copy || !dialogBox.open) return;
        const label = document.createElement('label');
        const box = document.createElement('input');
        box.type = 'checkbox';
        box.setAttribute('data-drive-too', '');
        label.append(box, "Also move the Drive copy to Drive's Trash");
        slot.append(label);
      }, () => {
        // Drive could not answer: the comic can still go in the bin here.
      });
    }
    return new Promise((resolve) => {
      /** @type {MutationObserver | null} */
      let watcher = null;
      let settled = false;
      /** Answer once, and only once: the box is done, whatever asked. */
      const finish = (yes) => {
        if (settled) return;
        settled = true;
        if (watcher) watcher.disconnect();
        const box = /** @type {HTMLInputElement | null} */ (slot.querySelector('input[data-drive-too]'));
        slot.textContent = '';
        resolve({ yes, driveToo: Boolean(yes && box && box.checked) });
      };
      // The answer is the dialog's own: 'delete' for Delete, and anything else
      // (Cancel, Escape) changes nothing.
      dialogBox.addEventListener('close', () => {
        live = false;
        finish(dialogBox.returnValue === 'delete');
      }, { once: true });
      // A question box that leaves the page without ever being closed — the
      // page was rebuilt under it, or something took the box away — never says
      // "close", and a promise that never answers leaves the list's `binning`
      // flag up for the rest of the session: every bin button would be dead.
      // Taking the box off the page is no answer, so it is answered "no" here
      // (review round 2, fix 5).
      const doc = dialogBox.ownerDocument;
      if (typeof MutationObserver === 'function' && doc && doc.documentElement) {
        watcher = new MutationObserver(() => {
          if (dialogBox.isConnected) return;
          live = false;
          finish(false);
        });
        watcher.observe(doc.documentElement, { childList: true, subtree: true });
      }
    });
  }

  /**
   * Move the comic's Drive copy to the Drive Trash too, when the child ticked
   * the box, and answer how it went. Nothing is said here: the answer belongs in
   * the same line as the bin's own news, because a sticky line said first would
   * take the comic's news down with it — and, for the comic that was open, the
   * Undo that was the whole point of the line (review fix 2).
   *
   * Drive is never asked anything it cannot answer: the call is made only when
   * the Drive block has this one.
   * @param {string} id
   * @returns {Promise<'moved' | 'failed' | ''>} '' when there was nothing to ask
   */
  async function moveDriveCopy(id) {
    if (typeof drive.trashCopy !== 'function') return '';
    let answer;
    try {
      answer = await drive.trashCopy(id);
    } catch {
      answer = null;
    }
    return answer && answer.ok ? 'moved' : 'failed';
  }

  /**
   * Where the focus goes once a row has left My comics: the next row's own 🗑️
   * bin button (or its 📖 open button), then the folded bin's line, and only
   * then 📚 My comics itself. The rows are built again from the store, so the
   * row that was pressed is gone by now and the browser would leave the focus
   * on the page (review fix 5).
   *
   * The two buttons are asked for one after the other, not as one selector
   * list: the rows put 📖 before 🗑️, and a selector list answers with whichever
   * comes first in the page, so the words above would have named 🗑️ while the
   * 📖 button took the focus (review round 2, fix 5).
   * @param {number} index the place the row held in the list before it went
   */
  function focusAfterBin(index) {
    const rows = [...list.querySelectorAll('.comic-row')];
    const next = rows[Math.min(Math.max(index, 0), rows.length - 1)];
    const inNext = next ? next.querySelector('.comic-bin') || next.querySelector('.comic-open') : null;
    focusFirst(
      inNext,
      bin.section.hidden ? null : bin.toggle,
      ...stableControls(),
    );
  }

  /**
   * Take away the blank "My comic" that was made only to hold the editor while
   * the child's own comic went in the bin, once Undo has brought that comic
   * back. It is not the child's work: it was never drawn on, renamed or put in
   * the bin. Anything of the sort changes what is stored, and then it is left
   * alone — a row the child has touched is theirs (review fix 8).
   *
   * `asStored` is the blank's own words from the moment it was made, NOT read
   * back later: the child can draw on it while the list and Drive are still at
   * work, and a blank read after that would be their drawing, so Undo would
   * bin the work they had just done (review round 2, fix 1).
   *
   * It goes in the BIN rather than out of the browser, so a guess that was
   * wrong costs the child 30 days to notice, not their comic. And it is left
   * where it is when another window has it open, exactly like any other comic.
   * @param {string} id
   * @param {string} asStored the blank's own words, exactly as they were stored
   */
  async function removeBlank(id, asStored) {
    try {
      if (id === editor.comic.id) return;
      if (await openComics.ask(id)) return;
      const now = await store.load(id);
      if (!now || JSON.stringify(now) !== asStored) return;
      await store.bin(id, { openId: editor.comic.id });
    } catch (e) {
      // A blank left behind is one empty row in My comics, nothing more.
      console.error(e);
    }
  }

  /**
   * Put the child back on the comic they came for, after the bin refused to
   * take it once the editor had already moved away: the comic is read again and
   * shown, and the blank made only to hold the editor is taken away again if it
   * is still the blank. The editor ending on a "My comic" the child never asked
   * for — while their own comic sits in My comics — is the wrong place to leave
   * them (review round 2, fix 3).
   *
   * The lists are built again whatever happens, and the focus lands on a
   * control that is still there, never on the page.
   *
   * It answers whether the child really is back on their comic, and says WHY
   * not when they are not: a caller that went on to say its own line ("that
   * comic could not be put in the bin") would leave the child reading a story
   * about the bin while their comic could not be read at all (review round 3,
   * fix 2).
   * @param {string} id the child's own comic
   * @param {{ id: string, json: string } | null} blank the blank made for the move, if any
   * @returns {Promise<boolean>} whether the child is really on their comic again
   */
  async function backToOwnComic(id, blank) {
    try {
      const comic = await store.load(id);
      // Not here any more: there is nothing to go back to, and the blank is all
      // the child has to work on.
      if (!comic) {
        say('That comic is not here any more.', { sticky: true });
        return false;
      }
      // A switch the store refused leaves the editor where it was, so the blank
      // is still theirs, and is not taken away. Quiet: the line below is the
      // one this path is owed, and switchTo's own would be announced over it
      // (review round 4, fix 3).
      if (!(await switchTo(comic, '', { quiet: true }))) {
        say('That comic could not be opened. It is still in My comics.', { sticky: true });
        return false;
      }
      if (blank) await removeBlank(blank.id, blank.json);
      return true;
    } catch (e) {
      console.error(e);
      say('That comic could not be opened. It is still in My comics.', { sticky: true });
      return false;
    } finally {
      await refreshLists();
      focusFirst(...stableControls());
    }
  }

  /** @type {HTMLButtonElement} */ (dialog.querySelector('[data-new]')).addEventListener('click', () => {
    const name = nameInput.value.trim().slice(0, 80) || 'My comic';
    const shape = shapeChooser.shape();
    switchTo(
      createComic(name, shape),
      `New comic "${name}" started. It has a cover page; add more pages at the bottom.`,
    );
    shapeChooser.reset();
  });

  /** @type {HTMLButtonElement} */ (dialog.querySelector('[data-episode]')).addEventListener('click', () => {
    const next = nextEpisodeComic(editor.comic);
    switchTo(next, `"${next.title}" started with the same characters.`);
  });

  /**
   * Give one saved comic a new name. The comic is read from the store, so this
   * works for one that is not open; the comic being worked on is renamed where
   * it lives, so its own auto-save cannot put the old name back. Either way the
   * comic is saved again under the new name — the ordinary save path, which is
   * also what carries the new name to Google Drive the next time it is saved
   * there.
   * @param {{ id: string, title: string }} entry the row's comic
   * @param {HTMLElement} label the row's own text, renamed with it
   *
   * A rename that goes wrong is said out loud and stays on screen until it is
   * closed (review fix 3): the name is the child's own words, so a message
   * that fades in six seconds would leave them thinking it had worked.
   */
  async function renameSaved(entry, label) {
    const typed = await askNewName(entry.title || 'Untitled comic');
    if (typed === null) return;
    const isOpen = entry.id === editor.comic.id;
    try {
      // The comic may have been changed since the list was built: read it now,
      // unless it is the one on screen, which is already here.
      const comic = isOpen ? editor.comic : await store.load(entry.id);
      if (!comic) {
        say('That comic is not in this browser any more.', { sticky: true });
        return;
      }
      const name = await renameComic(store, comic, typed);
      if (!name) return;
      entry.title = name;
      label.textContent = isOpen ? `📖 ${name} · open now` : `📖 ${name}`;
      say(`Now called "${name}".`);
    } catch (e) {
      console.error(e);
      say('That new name could not be saved. Please try again.', { sticky: true });
    }
  }

  /**
   * Put one saved comic in the bin: after asking, in the app's own small box.
   * The comic on screen is never offered this button (its own auto-save would
   * write it straight back); that one has its own button and its own way in
   * (binOpenSaved below). A comic another window has open is refused BEFORE the
   * child is asked (review fix 1): being asked and then refused spends a press
   * on a question whose answer could not have changed anything. It is refused
   * again right before the bin, because that window may have opened the comic
   * while the question was up. The rows are built again from the store, so the
   * list and the bin's count can never drift apart.
   * @param {{ id: string, title: string }} entry
   * @param {HTMLElement | null} [row] the row the button belongs to, for the focus
   */
  async function binSaved(entry, row) {
    // A second press while the first is still on its way does nothing at all.
    if (binning) return;
    binning = true;
    try {
      const title = entry.title || 'Untitled comic';
      if (await openComics.ask(entry.id)) {
        // Not sticky: the comic is exactly where it was, the list still shows
        // it, and a sticky line would hide every message after it (main.js).
        say('That comic is open in another window.');
        return;
      }
      const answer = await askToDelete(entry);
      // Cancel changes nothing at all.
      if (!answer.yes) return;
      // Where the row was, so the focus can go to the row that takes its place.
      const before = [...list.querySelectorAll('.comic-row')];
      const index = row ? before.indexOf(row) : 0;
      if (await openComics.ask(entry.id)) {
        say('That comic is open in another window.');
        return;
      }
      const binnedAt = await store.bin(entry.id, { openId: editor.comic.id });
      // Nothing was binned: the comic is open here, or it is not in this
      // browser any more (deleted in another window since the list was built).
      // Say so and show the list as it really is, instead of doing nothing.
      if (!binnedAt) {
        await refreshLists();
        focusAfterBin(index);
        say(entry.id === editor.comic.id
          ? 'That comic is open now, so it cannot go in the bin.'
          : 'That comic is not here any more.', { sticky: true });
        return;
      }
      await refreshLists();
      // The Drive copy is moved only after the comic is in the bin, and only
      // when the child ticked the box (their work here is gone either way).
      const moved = answer.driveToo ? await moveDriveCopy(entry.id) : '';
      const again = `You can take it back for ${BIN_DAYS} days.`;
      if (moved === 'moved') {
        say(`"${title}" is in the bin, and its Drive copy is in the Drive Trash too. ${again}`);
      } else if (moved === 'failed') {
        // ONE line, and a sticky one: the bin's news and the problem together.
        // Said as two lines, the second (sticky) would replace the first before
        // it was ever painted, and the child would be told only that Drive
        // failed — never that the comic is safely in the bin, or where to take
        // it back from (review round 2, fix 2).
        say(`"${title}" is in the bin, so you can take it back for ${BIN_DAYS} days. The Drive copy could not be moved.`, { sticky: true });
      } else {
        say(`"${title}" is in the bin. ${again}`);
      }
      focusAfterBin(index);
    } catch (e) {
      console.error(e);
      // Sticky: the comic is still there, and a message that faded would leave
      // the child thinking it had gone.
      say('That comic could not be put in the bin. Please try again.', { sticky: true });
    } finally {
      binning = false;
    }
  }

  /**
   * 🗑️ for the comic that is OPEN. It cannot simply go: the editor would still
   * be showing it, and its own auto-save would write it straight back into My
   * comics, so the child would see it reappear. So, after asking: the editor
   * moves to the newest other saved comic (or a new blank one) first, and only
   * once it really is showing that other comic does the old one go in the bin.
   * If the move failed, nothing is binned. A comic another window has open is
   * refused BEFORE the child is asked, as a row that is not open is, and asked
   * again right before the bin (review fixes 1 and round 2, fix 3). The line
   * then offers Undo, which takes the comic back out of the bin and opens it
   * again.
   * @param {{ id: string, title: string }} entry
   */
  async function binOpenSaved(entry) {
    const id = entry.id;
    // A second press while the first is still on its way does nothing at all.
    if (binning) return;
    binning = true;
    /** The blank "My comic" made for the move, if one was made, and its own words at that moment. */
    let blank = null;
    // Both kept outside the try, because the catch has to tell a throw that
    // happened after the editor moved away (the child is on a blank that was
    // only made to hold the editor) from one that happened before (nothing has
    // moved, and there is nothing to undo) — review round 3, fix 3.
    /** Whether the editor has left the child's comic. */
    let movedAway = false;
    /** Whether the comic is in the bin: set the moment the store says so. */
    let binnedAt = null;
    try {
      // Refused BEFORE the child is asked, exactly as a row that is not open is
      // (binSaved): being asked and then refused spends a press on a question
      // whose answer could not have changed anything (review round 2, fix 3).
      if (await openComics.ask(id)) {
        say('That comic is open in another window.');
        return;
      }
      const answer = await askToDelete(entry);
      if (!answer.yes) return;
      // The newest other comic in the list, as the child sees them; a blank
      // "My comic" when this was the only one, so there is always something to
      // work on and the editor never shows a binned comic.
      const saved = await store.list();
      const other = saved.find((row) => row.id !== id);
      let next = other ? await store.load(other.id) : null;
      if (!next) {
        next = createComic('My comic');
        // Recorded HERE, the moment the blank is made and before the editor
        // shows it: the list, the bin and Drive are all still at work below,
        // and a stroke the child draws in that time has to be their work, not
        // "the blank" — otherwise Undo bins the drawing they just made
        // (review round 2, fix 1).
        blank = { id: next.id, json: JSON.stringify(next) };
      }
      const moved = await switchTo(next, '');
      if (!moved) return;
      movedAway = true;
      // The menu the list was opened from goes with the comic: the child is in
      // the editor now, and the line below is the one to read.
      closePhoneSheets();
      // Asked again, right before the bin: the other window may have opened
      // this comic while the question was up. A refusal HERE comes after the
      // editor has moved, so the child is put back on their own comic, and the
      // blank made for the move goes with it (review round 2, fix 3). When they
      // could NOT be put back, backToOwnComic has said why, and saying the other
      // window's line over it would hide the reason (review round 3, fix 2).
      if (await openComics.ask(id)) {
        if (await backToOwnComic(id, blank)) say('That comic is open in another window.', { sticky: true });
        return;
      }
      binnedAt = await store.bin(id, { openId: editor.comic.id });
      if (!binnedAt) {
        if (await backToOwnComic(id, blank)) say('That comic could not be put in the bin. Please try again.', { sticky: true });
        return;
      }
      await refreshLists();
      // Drive is asked after the comic is in the bin, and its answer goes in the
      // SAME line as the Undo offer: a sticky problem said over the line would
      // take the Undo button off the screen with it (review fix 2).
      const driveMoved = answer.driveToo ? await moveDriveCopy(id) : '';
      const line = driveMoved === 'moved'
        ? "Moved to the bin, and the Drive copy to Drive's Trash. Undo?"
        : driveMoved === 'failed'
          ? 'Moved to the bin. The Drive copy could not be moved. Undo?'
          : 'Moved to the bin. Undo?';
      say(line, {
        action: {
          label: '↩️ Undo',
          run: async () => {
            try {
              const back = await store.restore(id);
              if (!back) {
                say('That comic is not in the bin any more.', { sticky: true });
                return;
              }
              // Out of the bin, and open again: the id, the title and every
              // page are the ones it had, so this is the same comic, not a copy.
              const comic = await store.load(id);
              // Said, not done in silence: Undo was pressed to get the comic
              // back, and a press that changed nothing is the one thing the
              // child must not be left with (review fix 3).
              if (!comic) {
                say('That comic could not be opened.', { sticky: true });
                return;
              }
              // Only a switch that really worked can take the blank away: a
              // refused one leaves the editor where it was, and a blank binned
              // under a child who is still drawing on it is their work gone
              // (review round 4, fix 2). Undo speaks for itself here: a switch
              // that went wrong has its own words below, said once, after this
              // one — never "That did not work" first (finding 3).
              if (await switchTo(comic, '', { quiet: true })) {
                if (blank) await removeBlank(blank.id, blank.json);
              } else {
                // The comic is out of the bin — it is in My comics either way —
                // so the child is told where it is, not left with a switch's
                // own words about trying again.
                say('That comic could not be opened. It is in 📚 My comics.', { sticky: true });
              }
            } catch (e) {
              console.error(e);
              say('That comic could not come back. Please try again.', { sticky: true });
            } finally {
              // Every way out — the comic gone from the bin, a store that
              // refused to read it, a throw — builds the lists again and puts
              // the focus on a control that is still there, never on the page
              // (review round 2, fix 4).
              await refreshLists();
              focusFirst(...stableControls());
            }
          },
        },
      });
      // The line is the only way back to the comic, so the next press lands on
      // it — on a phone too, where the sheet that held the list is gone.
      if (!focusStatusAction()) focusFirst(...stableControls());
    } catch (e) {
      console.error(e);
      // The comic IS in the bin, and something after it — the line itself, a
      // Drive answer — threw. Telling the child it "could not be put in the bin"
      // would be a lie about a comic that is already there, and the line they
      // need is where to take it back from (review round 4, fix 1).
      if (binnedAt) {
        say('It is in the bin. You can take it back from the bin in 📚 My comics.', { sticky: true });
        // The lists could not be built again, and that is the throw that got
        // here: asking for them once more may throw once more, and a rejection
        // escaping from this catch would take the focus move with it and leave
        // the child on the page itself (finding 2). The line above is already
        // said, so a second failure costs only the rebuilt list.
        try {
          await refreshLists();
        } catch (again) {
          console.error(again);
        } finally {
          focusFirst(...stableControls());
        }
        return;
      }
      // A store that throws instead of answering, after the editor has already
      // moved, leaves the child on a blank "My comic" while their own comic is
      // still in My comics and not in the bin: put them back before saying what
      // went wrong, and let the return's own words stand when it could not
      // (review round 3, fix 3).
      const home = movedAway ? await backToOwnComic(id, blank) : true;
      if (home) say('That comic could not be put in the bin. Please try again.', { sticky: true });
    } finally {
      binning = false;
    }
  }

  /**
   * Take a comic back out of the bin. It comes back exactly as it was: the
   * same comic, not a copy, so the next Save to Drive updates the same file.
   * @param {string} id
   */
  async function takeBackSaved(id) {
    try {
      const back = await store.restore(id);
      if (!back) {
        await refreshLists();
        say('That comic is not in the bin any more.', { sticky: true });
        return;
      }
      await refreshLists();
      say(`"${back.title || 'Untitled comic'}" is back in My comics.`);
    } catch (e) {
      console.error(e);
      say('That comic could not come back. Please try again.', { sticky: true });
    }
  }

  /** Throw away everything in the bin, after asking with the number. */
  async function emptyTheBin() {
    try {
      const entries = await store.binList();
      if (!entries.length) return;
      if (!(await askEmptyBin(entries.length))) return;
      // Only the comics the child was just asked about, with the stamps they
      // had then: one taken back in another window, or one binned after the
      // question was asked, is not thrown away (review fixes 1 and 2). A comic
      // that is open is never thrown away either (finding 1): not the one on
      // screen here, and not one another window says it has open.
      const gone = await store.emptyBin(
        entries.map(({ id, binnedAt }) => ({ id, binnedAt })),
        { openId: editor.comic.id, isOpenElsewhere: (id) => openComics.ask(id) },
      );
      await refreshLists();
      if (gone.length === entries.length) {
        say(`The bin is empty. ${comicCount(gone.length)} thrown away for good.`);
      } else if (gone.length === 0) {
        say('Nothing was thrown away: the bin had changed. It is still there to look at.', { sticky: true });
      } else {
        // Plain words, and no claim that the bin is empty: it may have grown.
        say(`Thrown away ${comicCount(gone.length)} for good. The bin had changed, so the others were kept.`);
      }
    } catch (e) {
      console.error(e);
      say('The bin could not be emptied. Please try again.', { sticky: true });
    }
  }

  /**
   * One saved comic's row: its name (or "open now"), then ✏️ Rename and 🗑️ Bin.
   * Built and handed back, not put on the page: the list swaps its rows in one
   * go (refreshLists), so it is never empty while the store is read.
   * @param {{ id: string, title?: string }} entry
   * @returns {HTMLDivElement}
   */
  function savedRow(entry) {
    // The comic being worked on is listed too — otherwise it could never be
    // renamed — but it has no "open" button, because it is already open.
    const isOpen = entry.id === editor.comic.id;
    const row = document.createElement('div');
    row.className = 'comic-row';

    /** The row's own text: the open comic's name, or its "open" button. */
    /** @type {HTMLElement} */
    let label;
    if (isOpen) {
      const now = document.createElement('span');
      now.className = 'comic-now';
      now.textContent = `📖 ${entry.title || 'Untitled comic'} · open now`;
      row.append(now);
      label = now;
    } else {
      const open = document.createElement('button');
      open.type = 'button';
      open.className = 'comic-open';
      open.textContent = `📖 ${entry.title || 'Untitled comic'}`;
      open.addEventListener('click', async () => {
        try {
          const comic = await store.load(entry.id);
          if (comic) await switchTo(comic, '');
        } catch (e) {
          console.error(e);
          say('That comic could not be opened.', { sticky: true });
        }
      });
      row.append(open);
      label = open;
    }

    // ✏️ Rename asks for the new name in the app's own small dialog, then
    // saves the comic under it (projects.js renameComic). The row shows the
    // new name at once, and the list keeps its place.
    const rename = document.createElement('button');
    rename.type = 'button';
    rename.className = 'comic-rename';
    rename.textContent = '✏️ Rename';
    rename.addEventListener('click', () => renameSaved(entry, label));
    row.append(rename);

    // 🗑️ Put in the bin: gone from this list, but kept whole in the bin below
    // for 30 days, and it asks first in the app's own small box. The comic that
    // is open now gets "Put this comic in the bin" instead: it goes the long
    // way round (the editor moves to another comic first, binOpenSaved), because
    // a binned comic left on screen would be saved straight back.
    const binButton = document.createElement('button');
    binButton.type = 'button';
    binButton.className = 'comic-bin';
    if (isOpen) {
      binButton.textContent = '🗑️ Put this comic in the bin';
      binButton.addEventListener('click', () => binOpenSaved(entry));
    } else {
      binButton.textContent = '🗑️ Put in the bin';
      binButton.addEventListener('click', () => binSaved(entry, row));
    }
    row.append(binButton);

    return row;
  }

  /**
   * Build the saved-comic list and the bin from the store. Called when My
   * comics opens and after every change to either, so the two always agree.
   * @param {boolean} [clockWrong] what this open made of the laptop's clock; it
   *   rides on the bin's entries rather than in a module variable, so the rows
   *   this list draws and the check that counted them can never disagree
   * @returns {Promise<import('./projects.js').BinEntry[]>} what the bin is holding, as shown
   */
  async function refreshLists(clockWrong = false) {
    let saved = [];
    let binned = [];
    let usage = { count: 0, bytes: 0 };
    try {
      saved = await store.list();
      binned = await store.binList({ clockWrong });
      usage = await store.binUsage();
    } catch (e) {
      console.error(e);
    }
    // The rows are built off the page and swapped in afterwards, in the same
    // turn: the list is never empty while the store is read. Clearing it first
    // (and only then awaiting IndexedDB) left a window in which a child - or a
    // test - pressed a row that was no longer on the page (PR 60 review, the
    // one flake).
    const rows = saved.map((entry) => savedRow(entry));
    const old = [...list.querySelectorAll('.comic-row')];
    for (const row of rows) list.append(row);
    for (const row of old) row.remove();
    list.hidden = list.querySelectorAll('button').length === 0;
    fillBin(bin, binned, usage, (id) => takeBackSaved(id), () => emptyTheBin());
    return binned;
  }

  /**
   * The 🧺 My cast bin's own check, run at the SAME moments as this one — app
   * start-up and My comics opening — not only when the My cast bin is drawn: an
   * item whose time in the bin is up has to leave a page that never opens My
   * cast too, or its record and its pictures sit there for ever.
   *
   * It counts and purges (castBin's purgeCastBin), then lets go of the pictures
   * nothing wants any more, and records the cast bin's own stamp once the check
   * has resolved — the same rule the comics bin keeps below, so opening the My
   * cast bin later is not told the clock looks wrong for a gap this check
   * already counted.
   * A store that will not open is not a reason to stop opening My comics, so a
   * failure is only complained about.
   * @param {number} now
   * @returns {Promise<string[]>} the castIds that were let go
   */
  async function checkCastBin(now) {
    try {
      const castStore = await CastStore.open(undefined, { assets: editor.assets });
      const gone = await purgeCastBin({
        castStore,
        assets: editor.assets,
        // The saved comics keep the pictures they show, and the bin lets go of
        // an item only when none of them (and My cast) wants its pictures.
        comicStore: new ComicStore(castStore.db),
        getOpenComic: () => editor.comic,
        now,
      });
      markCastBinCheck(now);
      return gone;
    } catch (e) {
      console.warn('Could not check the bin of My cast:', e);
      return [];
    }
  }

  /**
   * The bin check that is running now, whoever started it: 📚 My comics and the
   * start-up check take turns behind this one promise, so neither purges nor
   * redraws the list beside the other. Watching the start-up check from the
   * press was one-way: a press that ran before the start-up callback fired was
   * never waited for, and the two purged together (PR 60 review).
   * @type {Promise<unknown>}
   */
  let checkTurn = Promise.resolve();
  /**
   * Has a press drawn the list since My comics was opened? Then the start-up
   * check has nothing to redraw, and leaving it alone keeps the rows a press
   * just made (its own purge already happened, in its own turn).
   */
  let pressDrew = false;

  /**
   * Run `step` once the check in front of it has finished - the press's or the
   * start-up one's - and let the next one wait for this.
   * @template T
   * @param {() => Promise<T>} step
   * @returns {Promise<T>}
   */
  function oneCheckAtATime(step) {
    const mine = checkTurn.then(step, step);
    // The queue behind it must not be handed this step's failure.
    checkTurn = mine.then(() => {}, () => {});
    return mine;
  }

  button.addEventListener('click', async () => {
    nameInput.value = '';
    shapeChooser.reset();
    try {
      await saver.flush();
    } catch (e) {
      console.error(e);
    }
    // This press's check runs after any check already going - the start-up one
    // included - and the start-up check waits for this one in its turn, so the
    // two never purge or redraw the list at the same moment.
    await oneCheckAtATime(() => pressCheck());
  });

  /**
   * The bin check a 📚 My comics press makes, with the clock judged and a jump
   * said out loud (see the press above).
   * @returns {Promise<void>}
   */
  async function pressCheck() {
    // Comics are counted against the bin the moment My comics opens, whether or
    // not the bin itself is opened: each row adds the time past its OWN mark of
    // where it was counted up to, cut to two days (projects.js binCountFor), and
    // a row whose count is a whole 30 days — and whose stamp is too — leaves for
    // good (purgeBin). Nothing here depends on what this device wrote down
    // separately, so a blocked storage, a stamp that failed to write, or a clock
    // bouncing forward and back cannot count the same time twice.
    //
    // A clock that leapt can therefore only ever miss time, never take it: the
    // most one gap adds is two days. A child who opens the app weekly waits
    // about fifteen weeks; one who opens it daily, about thirty days.
    //
    // The clock is still judged, and a jump is still said out loud: a child who
    // is told nothing happened needs to know why (binCheckStep).
    //
    // Nothing that is open is ever deleted (finding 1): not the comic on screen
    // here, and not one another window says it has open.
    const now = Date.now();
    const seen = readBinCheck();
    const step = binCheckStep(seen.at, now);
    let expired = 0;
    // The stamp below only vouches for a check that really happened, so it is
    // written after the purge has resolved: one written for a check that threw
    // would hide the next gap behind a time nothing was counted at.
    let counted = false;
    try {
      expired = (await store.purgeBin(now, {
        openId: editor.comic.id,
        isOpenElsewhere: (id) => openComics.ask(id),
      })).length;
      counted = true;
    } catch (e) {
      console.error(e);
    }
    if (counted) markBinCheck(now);
    // The My cast bin is counted at the same moments as this one.
    await checkCastBin(now);
    const binned = await refreshLists(step.jumped);
    pressDrew = true;
    drive.refresh();
    dialog.showModal();
    nameInput.focus();
    if (expired) {
      say(`${comicCount(expired)} ${expired === 1 ? 'was' : 'were'} in the bin for ${BIN_DAYS} days, so ${expired === 1 ? 'it is' : 'they are'} gone now.`);
    } else if (binned.length && step.jumped) {
      // Said out loud, because nothing visible moved: the bin still holds the
      // comics. Only when there is something in it — with an empty bin there is
      // nothing the clock could have got wrong.
      say('The time on this laptop looks wrong, so the bin counted only a little of the time since it was last opened. Everything in it is still there to take back.');
    }
  }

  // The bin is also checked once the first paint is done and the page is idle,
  // so a comic whose 30 days are up leaves without My comics being opened.
  // Quiet: no message, no dialog; the list is redrawn only if My comics is
  // already open, and only when no press has drawn it since. A jump in the
  // clock is left for the press above to report.
  if (!startupCheckScheduled) {
    startupCheckScheduled = true;
    startupCheckDone = afterFirstPaint(async () => {
      const result = await oneCheckAtATime(() => binCheckAtStart({
        now: Date.now(),
        readSeen: () => readBinCheck().at,
        markSeen: markBinCheck,
        purge: (now) => store.purgeBin(now, {
          openId: editor.comic ? editor.comic.id : null,
          isOpenElsewhere: (id) => openComics.ask(id),
        }),
        checkCast: checkCastBin,
      }));
      // The list is redrawn here only when no press has drawn it since: a press
      // runs its own check and its own refresh, and a second refresh landing on
      // top is the list moving under a child who is looking at it.
      if (dialog.open && !pressDrew) await oneCheckAtATime(() => refreshLists());
      return result;
    });
  }

  return drive;
}
