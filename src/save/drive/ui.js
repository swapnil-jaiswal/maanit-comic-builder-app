/**
 * The Google Drive block inside "📚 My comics" (plan sections 2, 3, 4 and 5;
 * piece D). It joins pieces A (api.js), B (auth.js), C (sync.js) and E
 * (src/ui/grownUpPin.js) to the page.
 *
 * Rules this file keeps:
 * - the token is never written anywhere; only auth.js holds it, in memory;
 * - user text (comic titles) only ever reaches `textContent`;
 * - one Drive transfer at a time (`busy` disables every button);
 * - the GIS popup is opened straight from the click, with no await first;
 * - Google's sign-in script is fetched when a grown-up presses Connect (and
 *   nowhere else), so showing My comics never contacts Google.
 */
import './drive.css';
import { createAuth } from './auth.js';
import { createDriveApi } from './api.js';
import { createSync } from './sync.js';
import { shareCastDrive, syncCastOnConnect } from './castSyncUi.js';
import { readDriveState } from './syncState.js';
import { OPEN_IN_DRIVE, whereLine } from './location.js';
import { CONSENT_MODE } from './config.js';
import { createGrownUpPin } from '../../ui/grownUpPin.js';
import {
  OFFLINE_TEXT,
  UNVERIFIED_HINT,
  agoText,
  conflictText,
  driveMessage,
  lastSyncedText,
  progressText,
} from './words.js';

/** Said when the token has gone (about an hour after a grown-up connected). */
const ASK_AGAIN = 'Ask a grown-up to connect Drive again.';

/** How long a "done" line stays before the last-synced line returns. */
const NOTICE_MS = 1500;

/**
 * Wire the Drive block. Nothing here contacts Google unless the block is
 * actually shown and My comics is opened.
 *
 * @param {object} options
 * @param {object} options.editor the editor (comic, assets)
 * @param {object} options.store the ComicStore
 * @param {{ flush: () => Promise<void> }} options.saver the auto-saver
 * @param {(message: string) => void} options.say the top-bar message
 * @param {HTMLDialogElement} options.dialog the "My comics" dialog
 * @param {(comic: object, message: string) => Promise<void>} options.switchTo
 *   the opener in src/save/ui.js (it saves the comic being left first)
 * @param {object} [options.pin] a grown-up PIN box (tests)
 * @param {object} [options.auth] the sign-in object (tests)
 * @param {object} [options.drive] the Drive client (tests)
 * @param {object} [options.sync] the sync rules (tests)
 * @param {() => string} [options.saveWords] the words on the Save button now
 *   (`saveLabelNow` from src/save/ui.js); this file never imports the page's
 *   own module, so the words are handed in
 * @returns {{ refresh: () => void, connected: () => boolean }}
 */
export function setupDrive({ editor, store, saver, say, dialog, switchTo, pin: pinGiven, auth: authGiven, drive: driveGiven, sync: syncGiven, saveWords }) {
  const pin = pinGiven || createGrownUpPin();
  const auth = authGiven || createAuth({ askPin: pin.askPin });

  /** @type {HTMLElement | null} */
  const block = document.querySelector('[data-drive]');
  // No client ID (or too old a browser): the block stays hidden and nothing
  // ever leaves the machine.
  if (!block || !auth.available()) return { refresh() {}, connected: () => false };

  const drive = driveGiven || createDriveApi({ getToken: () => auth.token() });
  const sync = syncGiven || createSync({ drive, store, assets: editor.assets });
  // 🎭 My cast syncs with the very same client, and only while a grown-up is
  // connected: it is offered as a getter, so a token that has gone hides the
  // tab's ☁️ button instead of leaving a button that cannot send.
  shareCastDrive(() => (auth.connected() ? drive : null));

  const statusEl = /** @type {HTMLElement} */ (block.querySelector('[data-drive-status]'));
  const connectBtn = /** @type {HTMLButtonElement} */ (block.querySelector('[data-drive-connect]'));
  const saveBtn = /** @type {HTMLButtonElement} */ (block.querySelector('[data-drive-save]'));
  const openBtn = /** @type {HTMLButtonElement} */ (block.querySelector('[data-drive-open]'));
  const newerBtn = /** @type {HTMLButtonElement} */ (block.querySelector('[data-drive-newer]'));
  const listEl = /** @type {HTMLElement} */ (block.querySelector('[data-drive-list]'));
  const whereEl = /** @type {HTMLElement | null} */ (block.querySelector('[data-drive-where]'));
  const hintEl = /** @type {HTMLElement} */ (block.querySelector('[data-drive-hint]'));
  const disconnectBtn = /** @type {HTMLButtonElement} */ (block.querySelector('[data-drive-disconnect]'));
  const pinBtn = /** @type {HTMLButtonElement} */ (block.querySelector('[data-drive-pin]'));
  const conflictDialog = /** @type {HTMLDialogElement | null} */ (document.getElementById('drive-conflict-dialog'));

  /** A transfer, or a question, is running: every Drive button waits. */
  let busy = false;
  /** A line that replaces the last-synced line for a while ('' = the normal line). */
  let notice = '';
  /** @type {number} */
  let noticeTimer = 0;
  /** Drive says there is a later copy of the open comic. */
  let newer = false;
  /** What the "where are my comics" line is about: '' (nothing), 'saved' or 'list'. */
  let whereKind = '';
  /** The folder id the line was built from: the folder that action left stored. */
  let whereFolderId = '';

  /** @param {string} text */
  function setNotice(text) {
    notice = text;
    render();
  }

  /** Progress: write the line without touching the buttons. @param {string} text */
  function setProgress(text) {
    notice = text;
    statusEl.textContent = text;
  }

  function clearNotice() {
    notice = '';
    if (noticeTimer) {
      clearTimeout(noticeTimer);
      noticeTimer = 0;
    }
  }

  /** Show a "done" line, then go back to the last-synced line. */
  function noticeSoon() {
    if (noticeTimer) clearTimeout(noticeTimer);
    noticeTimer = setTimeout(() => {
      noticeTimer = 0;
      notice = '';
      render();
    }, NOTICE_MS);
  }

  /** The line when there is no notice and no transfer. @returns {string} */
  function normalStatus() {
    if (!navigator.onLine) return OFFLINE_TEXT;
    // Not connected: nothing to say. The sign-in script is only fetched when a
    // grown-up presses Connect, so there is nothing "loading" to report.
    if (!auth.connected()) return '';
    const comic = editor.comic;
    return lastSyncedText(readDriveState().records[comic.id], comic, Date.now());
  }

  /**
   * The one short line that says where the comics are in Drive, with a link to
   * the folder. It is built only from the folder id and name this browser
   * already stored, so showing it asks Google nothing and needs no token: the
   * link still works after the token lapses, and a real Disconnect has already
   * cleared the folder id, which is what takes the line away.
   *
   * The line belongs to the last save or list on this page, so it also needs
   * the folder that action left in storage to still be the stored folder: if
   * something replaced it since (another tab, a folder that was binned), the
   * line would name a folder these comics are not in, so it goes.
   */
  function renderWhere() {
    if (!whereEl) return;
    const state = readDriveState();
    const line = whereKind && state.folderId === whereFolderId ? whereLine(whereKind, state) : null;
    if (!line) {
      whereEl.hidden = true;
      whereEl.textContent = '';
      return;
    }
    // The folder's name comes from Drive, so it goes in as text, never HTML.
    whereEl.textContent = `${line.text} `;
    const link = document.createElement('a');
    link.href = line.href;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    link.textContent = OPEN_IN_DRIVE;
    whereEl.append(link);
    whereEl.hidden = false;
  }

  function render() {
    const online = navigator.onLine;
    const isConnected = auth.connected();
    const stopped = busy || !online;

    block.hidden = false;
    connectBtn.hidden = isConnected;
    saveBtn.hidden = !isConnected;
    openBtn.hidden = !isConnected;
    newerBtn.hidden = !(isConnected && newer);
    disconnectBtn.hidden = !isConnected;
    pinBtn.hidden = !isConnected;

    hintEl.hidden = isConnected || CONSENT_MODE !== 'testing';
    hintEl.textContent = UNVERIFIED_HINT;

    connectBtn.disabled = stopped;
    saveBtn.disabled = stopped;
    openBtn.disabled = stopped;
    newerBtn.disabled = stopped;
    disconnectBtn.disabled = stopped;
    pinBtn.disabled = stopped;

    if (!isConnected) {
      listEl.hidden = true;
      listEl.textContent = '';
    }
    renderWhere();

    statusEl.textContent = notice || normalStatus();
  }

  /**
   * A cheap look at Drive for the open comic. Never asks for a token and never
   * shows an error: at most it offers the "newer copy" button.
   */
  function checkNewer() {
    newer = false;
    if (!auth.connected()) {
      render();
      return;
    }
    const comic = editor.comic;
    sync.checkOnOpen(comic).then(
      (answer) => {
        if (answer === 'newer' && editor.comic === comic) {
          newer = true;
          render();
        }
      },
      () => {},
    );
  }

  /** Called every time "📚 My comics" opens: it asks Google nothing. */
  function refresh() {
    render();
    checkNewer();
  }

  /** A "done" line, then the last-synced line comes back. */
  function showConnectResult(result) {
    if (result.ok) {
      setNotice('Connected to Drive ✓');
      noticeSoon();
      // One My cast sync, now that Drive is connected — never on a timer and
      // never in the background. A failure is not the connect's failure (Drive
      // is connected either way), so it is only noted and the tab says the rest
      // when the child opens it.
      syncCastOnConnect({ assets: editor.assets, comicsStore: store, comic: editor.comic })
        .catch((e) => console.warn('Could not sync My cast after connecting Drive:', e));
      return;
    }
    // An empty message is a cancel: nothing to say, just the buttons again.
    if (result.message) setNotice(result.message);
    else {
      clearNotice();
      render();
    }
  }

  /** @param {any} error */
  function failWith(error) {
    if (error && error.code === 'auth') auth.forget();
    setNotice(driveMessage(error, saveWords && saveWords()));
  }

  /** Open the conflict dialog and answer with the button that was pressed. */
  function askConflict(title, remote) {
    if (!conflictDialog) return Promise.resolve('cancel');
    const textEl = conflictDialog.querySelector('[data-text]');
    if (textEl) textEl.textContent = conflictText(title, remote, readDriveState().deviceId);
    conflictDialog.returnValue = '';
    try {
      conflictDialog.showModal();
    } catch {
      return Promise.resolve('cancel');
    }
    return new Promise((resolve) => {
      conflictDialog.addEventListener(
        'close',
        () => resolve(conflictDialog.returnValue || 'cancel'),
        { once: true },
      );
    });
  }

  /**
   * The way back after a Drive action that ended with a copy in My comics:
   * close the dialog so the list is built again when it next opens.
   */
  function closeMyComics() {
    if (!dialog || !dialog.open) return;
    try {
      dialog.close();
    } catch {
      // Nothing to close.
    }
  }

  /** Is Drive usable right now? Otherwise say so and stop. @returns {Promise<boolean>} */
  async function allowed() {
    if (await auth.beforeAction()) return true;
    setNotice(ASK_AGAIN);
    return false;
  }

  async function onSave() {
    if (busy) return;
    busy = true;
    clearNotice();
    // A save answers the question afresh: until it succeeds there is no line,
    // so a failure can never leave an older "Saved to" under its error.
    whereKind = '';
    render();
    try {
      if (!(await allowed())) return;
      await saver.flush();
      const title = String(editor.comic.title || 'My comic');
      const onProgress = (/** @type {number} */ done, /** @type {number} */ total) => {
        setProgress(progressText('Saving to', done, total));
      };
      const first = await sync.saveComic(editor.comic, { onProgress });
      if (first.status === 'ask') {
        const choice = await askConflict(title, first.remote);
        if (choice === 'cancel') {
          setNotice('Nothing changed.');
          return;
        }
        const answer = await sync.resolve(editor.comic, choice, { onProgress });
        if (answer.open) {
          await switchTo(answer.open, `Opened the Drive copy. This laptop's version was kept as "${title} (this laptop)".`);
          return;
        }
        if (choice === 'keep-both') {
          // The copy is in My comics, which is closing, so the top bar says so
          // and the list is built again the next time My comics opens.
          say(`Both copies are kept: look for "${title} (from Drive)" in My comics.`);
          closeMyComics();
          return;
        }
      }
      whereKind = 'saved';
      whereFolderId = readDriveState().folderId;
      setNotice('Saved to Drive ✓');
      noticeSoon();
    } catch (error) {
      failWith(error);
    } finally {
      busy = false;
      render();
    }
  }

  /** @param {Array<{ fileId: string, title: string, modifiedTime: string, onThisLaptop: boolean, binned?: boolean }>} entries */
  function fillList(entries) {
    listEl.textContent = '';
    if (!entries.length) {
      const none = document.createElement('p');
      none.textContent = 'No comics on Drive yet.';
      listEl.append(none);
    }
    for (const entry of entries) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'drive-open';
      // A binned comic is in this browser but not in My comics: say where it
      // really is instead of "on this laptop too" (review fix 6).
      button.textContent = `📖 ${entry.title} · ${agoText(entry.modifiedTime, Date.now())}` +
        (entry.binned ? ' · 🗑️ in the bin' : entry.onThisLaptop ? ' · 📥 on this laptop too' : '');
      button.addEventListener('click', () => openEntry(entry.fileId));
      listEl.append(button);
    }
    listEl.hidden = false;
  }

  async function onOpenList() {
    if (busy) return;
    busy = true;
    clearNotice();
    // As on a save: no line until the list comes back, so a failure finds none.
    whereKind = '';
    render();
    try {
      if (!(await allowed())) return;
      const entries = await sync.listRemote();
      fillList(entries);
      whereKind = 'list';
      whereFolderId = readDriveState().folderId;
    } catch (error) {
      failWith(error);
      listEl.hidden = true;
    } finally {
      busy = false;
      render();
    }
  }

  /** @param {string} fileId */
  async function openEntry(fileId) {
    if (busy) return;
    busy = true;
    clearNotice();
    render();
    try {
      if (!(await allowed())) return;
      await saver.flush();
      const opened = await sync.openRemote(fileId, {
        onProgress: (/** @type {number} */ done, /** @type {number} */ total) => {
          setProgress(progressText('Opening from', done, total));
        },
      });
      await switchTo(
        opened.comic,
        opened.copied
          ? 'The Drive copy is older than the one here, so it opened as a copy. Nothing was lost.'
          : 'Opened from Drive ✓',
      );
    } catch (error) {
      failWith(error);
    } finally {
      busy = false;
      render();
    }
  }

  async function onNewer() {
    if (busy) return;
    busy = true;
    clearNotice();
    render();
    try {
      if (!(await allowed())) return;
      const title = String(editor.comic.title || 'My comic');
      const answer = await sync.resolve(editor.comic, 'use-drive', {
        onProgress: (/** @type {number} */ done, /** @type {number} */ total) => {
          setProgress(progressText('Opening from', done, total));
        },
      });
      if (answer.open) {
        await switchTo(answer.open, `Opened the Drive copy. This laptop's version was kept as "${title} (this laptop)".`);
      }
    } catch (error) {
      failWith(error);
    } finally {
      newer = false;
      busy = false;
      render();
    }
  }

  async function onDisconnect() {
    if (busy) return;
    busy = true;
    clearNotice();
    render();
    try {
      const result = await auth.disconnect();
      if (result.ok) {
        sync.forget();
        newer = false;
        whereKind = '';
        whereFolderId = '';
        setNotice(result.message);
      }
    } finally {
      busy = false;
      render();
    }
  }

  async function onChangePin() {
    if (busy) return;
    if (await pin.changePin()) setNotice('New PIN saved ✓');
  }

  // The popup must stay tied to the click, so auth.connect() is the first thing
  // this handler does: no await before it.
  connectBtn.addEventListener('click', () => {
    const answer = auth.connect();
    clearNotice();
    render();
    answer.then(showConnectResult, () => setNotice(driveMessage({ code: 'auth' }, saveWords && saveWords())));
  });
  saveBtn.addEventListener('click', () => {
    onSave();
  });
  openBtn.addEventListener('click', () => {
    onOpenList();
  });
  newerBtn.addEventListener('click', () => {
    onNewer();
  });
  disconnectBtn.addEventListener('click', () => {
    onDisconnect();
  });
  pinBtn.addEventListener('click', () => {
    onChangePin();
  });

  const onConnectivity = () => {
    clearNotice();
    render();
  };
  window.addEventListener('online', onConnectivity);
  window.addEventListener('offline', onConnectivity);

  // A comic opened or switched to while a token is live gets the same cheap
  // "is Drive newer?" look as opening My comics. checkNewer() ignores a result
  // for a comic that has since been switched away from.
  //
  // The where-is-it line describes the last save of the comic that was open, so
  // a newly opened comic clears it: it must never suggest an unsaved comic is on
  // Drive. With no kind the line shows nothing at all (location.js).
  editor.on('comic', () => {
    if (whereKind) {
      whereKind = '';
      whereFolderId = '';
      render();
    }
    if (auth.connected()) checkNewer();
  });

  render();

  return {
    refresh,
    connected: () => auth.connected(),
  };
}
