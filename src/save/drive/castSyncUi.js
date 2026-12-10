/**
 * The "☁️ Sync My cast" button, its "N new to send" badge and its progress line
 * (plan B7, wave 2).
 *
 * Nothing here decides anything about a sync: the button is a way to start
 * castSync.js's runCastSync() and a place to say how it went. The two plain
 * lines it carries are shown once, because they answer the two questions every
 * grown-up asks the first time: which account, and can I just drag files into
 * Drive instead.
 *
 * Reused classes only (drive-block, drive-status, drive-hint, dialog-buttons):
 * a phone shows this inside a dialog body capped at 68vh, so the block is a few
 * short lines and never a panel of its own.
 */
import { CastStore } from '../../core/castStore.js';
import { driveMessage } from './words.js';
import { ASK_AGAIN, REBUILD_NO, REBUILD_YES, castToSend, rebuildQuestion, runCastSync } from './castSync.js';

/** Said when there is no Drive client yet: the same plain tone as words.js. */
export const CONNECT_FIRST = 'Ask a grown-up to connect Google Drive first.';
/** The two lines that are shown once, under the button. */
export const SAME_ACCOUNT = 'Use the same Google account on both devices.';
export const BY_HAND = 'Pictures put into Drive by hand are not seen.';
/** What the line says while it works. */
export const WORKING = 'Syncing My cast…';

/**
 * What one sync did, in a line a child reads: nothing counts, everything counts.
 * @param {{ sent: number, received: number, keptBoth: number, removed: number,
 *   failed: number, needsQuestion?: boolean }} counts
 * @returns {string}
 */
export function summaryText(counts) {
  const { sent = 0, received = 0, keptBoth = 0, removed = 0, failed = 0, needsQuestion = false } = counts || {};
  // The run stopped before sending anything, so its first-upload question can
  // be asked in the open (src/save/drive/castSync.js's ASK_AGAIN).
  if (needsQuestion) return ASK_AGAIN;
  if (failed && !sent && !received && !removed && !keptBoth) {
    return 'Drive did not answer. My cast is still safe on this device. Try again in a minute.';
  }
  const parts = [];
  if (sent) parts.push(`sent ${sent}`);
  if (received) parts.push(`got ${received} from Drive`);
  if (removed) parts.push(`${removed} put in the bin`);
  if (keptBoth) parts.push(`${keptBoth} kept as two copies`);
  if (!parts.length) return 'My cast is the same on both devices ✓';
  const line = `My cast: ${parts.join(', ')}.`;
  return failed ? `${line} ${failed} did not go: try again in a minute.` : line;
}

// ------------------------------------------------------- the page's one ---

/**
 * How many syncs are running on this page right now, and who wants to know.
 *
 * One ☁️ button cannot ask the first-upload question twice: its own press is
 * refused while a sync runs. A page can hold a second button for the same
 * Drive and the same My cast (a tab drawn again, a dialog opened twice), and
 * that one must be off for the same reason — a second question would spend an
 * offer the grown-up has not answered yet.
 */
let pageRuns = 0;
/** @type {Set<() => void>} */
const watchers = new Set();

/**
 * Note a sync starting or ending, and tell every button on the page.
 * @param {number} delta 1 when one starts, -1 when one ends
 */
function noteRun(delta) {
  pageRuns = Math.max(0, pageRuns + delta);
  for (const watcher of [...watchers]) watcher();
}

/**
 * The Drive client a connect left on this page, as a getter (src/save/drive/
 * ui.js), so a token that has gone answers null instead of an old client.
 * @type {(() => object | null) | null}
 */
let sharedDrive = null;
/** The My cast store opened for a connect-time sync: one per page. */
let connectStore = null;

/**
 * Offer the page's Drive client to 🎭 My cast, so its ☁️ button appears while
 * Drive is connected — and only then.
 * @param {(() => object | null) | null} getApi
 * @returns {void}
 */
export function shareCastDrive(getApi) {
  sharedDrive = typeof getApi === 'function' ? getApi : null;
}

/** @returns {object | null} the Drive client, or null while none is connected. */
export function castDriveApi() {
  return sharedDrive ? sharedDrive() || null : null;
}

/**
 * One My cast sync, run the moment a grown-up connects Drive.
 *
 * Nothing is on a timer and nothing runs in the background: this is called once,
 * from the connect flow, and its answer is the counts runCastSync() reports.
 * The first-upload question ("add them from your comics too?") belongs to the
 * tab's own ☁️ button, where the child can see it, so this sync sends what is
 * in My cast and asks nothing.
 * @param {object} options
 * @param {object} options.assets the picture store
 * @param {object | null} [options.comicsStore] My comics, so a picture a saved
 *   comic shows is never swept
 * @param {object | null} [options.comic] the comic that is open, if any
 * @returns {Promise<object | null>} the counts, or null when no Drive is
 *   connected (or there is no picture store to sync with)
 */
export async function syncCastOnConnect({ assets, comicsStore = null, comic = null } = {}) {
  const api = castDriveApi();
  if (!api || !assets) return null;
  if (!connectStore) {
    connectStore = CastStore.open(undefined, { assets }).catch((e) => {
      // A refused open is not remembered: the next connect may work.
      connectStore = null;
      throw e;
    });
  }
  const castStore = await connectStore;
  return runCastSync({ api, castStore, assets, comicsStore, comic });
}

/**
 * The count the badge shows, from this device's own state.
 * @param {object} castStore
 * @returns {Promise<number>}
 */
export async function badgeCount(castStore) {
  try {
    return await castToSend({ castStore });
  } catch {
    return 0;
  }
}

/**
 * Put the sync button in a container and keep it up to date.
 *
 * @param {HTMLElement} container
 * @param {object} options
 * @param {() => object | null} options.getApi the Drive client, or null while no
 *   grown-up has connected Drive
 * @param {object} options.castStore the My cast store
 * @param {object} options.assets the picture store
 * @param {object} [options.comicsStore] My comics (saved ones and the bin): a
 *   downloaded item's pictures are swept only if no comic uses them
 * @param {object | null} [options.comic] the comic that is open, if any
 * @param {Function} [options.rebuild] what "add them from my comics" runs
 * @param {(message: string) => void} [options.say] the top-bar message
 * @returns {{ refresh: () => Promise<void>, running: () => boolean }}
 */
export function renderCastSyncButton(container, { getApi, castStore, assets, comicsStore = null, comic = null, rebuild, say }) {
  const root = document.createElement('div');
  root.className = 'drive-block';
  root.setAttribute('data-cast-sync', '');
  root.innerHTML = [
    '<div class="dialog-buttons">',
    '  <button type="button" class="primary" data-cast-sync-run>☁️ Sync My cast</button>',
    '  <span class="drive-status" data-cast-sync-badge role="status" hidden></span>',
    '</div>',
    '<p class="drive-status" data-cast-sync-progress role="status"></p>',
    '<div class="dialog-buttons" data-cast-sync-ask hidden>',
    '  <p class="drive-status" data-cast-sync-question></p>',
    '  <button type="button" class="primary" data-cast-sync-yes></button>',
    '  <button type="button" data-cast-sync-no></button>',
    '</div>',
    '<p class="drive-hint" data-cast-sync-same></p>',
    '<p class="drive-hint" data-cast-sync-hand></p>',
  ].join('\n');
  container.append(root);

  const runBtn = /** @type {HTMLButtonElement} */ (root.querySelector('[data-cast-sync-run]'));
  const badgeEl = /** @type {HTMLElement} */ (root.querySelector('[data-cast-sync-badge]'));
  const progressEl = /** @type {HTMLElement} */ (root.querySelector('[data-cast-sync-progress]'));
  const askEl = /** @type {HTMLElement} */ (root.querySelector('[data-cast-sync-ask]'));
  const questionEl = /** @type {HTMLElement} */ (root.querySelector('[data-cast-sync-question]'));
  const yesBtn = /** @type {HTMLButtonElement} */ (root.querySelector('[data-cast-sync-yes]'));
  const noBtn = /** @type {HTMLButtonElement} */ (root.querySelector('[data-cast-sync-no]'));
  /** The two plain lines: plain words, set once, never HTML. */
  const sameEl = /** @type {HTMLElement} */ (root.querySelector('[data-cast-sync-same]'));
  const handEl = /** @type {HTMLElement} */ (root.querySelector('[data-cast-sync-hand]'));
  sameEl.textContent = SAME_ACCOUNT;
  handEl.textContent = BY_HAND;
  yesBtn.textContent = REBUILD_YES;
  noBtn.textContent = REBUILD_NO;

  let busy = false;
  /** True once the tab that held this button is gone: nothing may wait again. */
  let gone = false;
  /** @type {((yes: boolean) => void) | null} */
  let answer = null;

  /**
   * Show the question and wait for a button: never a silent rebuild.
   *
   * A question reached after the tab has gone is CANCELLED at once (`null`),
   * not answered "no": the grown-up never saw it, so nothing is recorded for it
   * and the offer comes back on the next sync. Answering "no" here would spend
   * the one offer on a question that was never on the page.
   * @param {{ count?: number | null }} [options]
   * @returns {Promise<boolean | null>} the answer; `null` means the tab went
   *   away while the question was up, so no answer was given
   */
  function askRebuild({ count = null } = {}) {
    if (gone) return Promise.resolve(null);
    questionEl.textContent = rebuildQuestion(count);
    askEl.hidden = false;
    // ☁️ is switched off while the question is up, so it cannot be pressed for
    // a second sync (a second question) before this one is answered.
    render();
    yesBtn.focus();
    return new Promise((resolve) => {
      answer = (yes) => {
        askEl.hidden = true;
        answer = null;
        resolve(yes);
      };
    });
  }

  function renderProgress(text) {
    progressEl.textContent = text;
  }

  function render() {
    const connected = Boolean(getApi());
    // The button is shown only while Drive is connected: nothing to press when
    // there is nowhere to send My cast, and the line under it says what to do.
    // It is also off while ANY sync on this page runs — this one, or another
    // button's — because a sync with its first-upload question open must not be
    // joined by a second one that asks the same question again.
    runBtn.hidden = !connected;
    runBtn.disabled = busy || pageRuns > 0 || !connected;
    yesBtn.disabled = !busy;
    noBtn.disabled = !busy;
    if (!connected && !busy) renderProgress(CONNECT_FIRST);
  }

  async function refreshBadge() {
    const count = await badgeCount(castStore);
    if (count > 0) {
      badgeEl.textContent = `${count} new to send`;
      badgeEl.hidden = false;
    } else {
      badgeEl.textContent = '';
      badgeEl.hidden = true;
    }
  }

  async function run() {
    if (busy || gone) return;
    const api = getApi();
    if (!api) {
      renderProgress(CONNECT_FIRST);
      if (typeof say === 'function') say(CONNECT_FIRST);
      return;
    }
    busy = true;
    noteRun(1);
    renderProgress(WORKING);
    render();
    let counts;
    try {
      counts = await runCastSync({
        api,
        castStore,
        assets,
        comicsStore,
        comic,
        rebuild,
        ask: askRebuild,
        onProgress: ({ done, total, label }) => renderProgress(`${label}… ${done} of ${total}`),
      });
      const line = summaryText(counts);
      renderProgress(line);
      if (typeof say === 'function') say(line);
    } catch (error) {
      // The code only: an error's own message may hold a URL with a secret in it.
      const line = driveMessage(error);
      renderProgress(line);
      if (typeof say === 'function') say(line);
    } finally {
      busy = false;
      if (askEl.hidden === false) askEl.hidden = true;
      noteRun(-1);
      render();
      await refreshBadge();
    }
  }

  yesBtn.addEventListener('click', () => { if (answer) answer(true); });
  noBtn.addEventListener('click', () => { if (answer) answer(false); });
  runBtn.addEventListener('click', () => { run(); });
  // Another button on the page starting or ending a sync changes this one's
  // state; a button that has gone away is not told (and stops listening).
  const watcher = () => { if (!gone) render(); };
  watchers.add(watcher);

  /**
   * The tab that held this button is gone.
   *
   * A question left open is CANCELLED, not answered: its sync ends instead of
   * waiting for a button that no longer exists, no answer is remembered (so
   * the offer comes back on the next sync, rather than being spent on a tab
   * the child never answered in) and every later sync is free to start.
   */
  function destroy() {
    if (gone) return;
    gone = true;
    watchers.delete(watcher);
    if (answer) answer(null);
  }

  render();
  refreshBadge();

  return {
    refresh: async () => {
      if (gone) return;
      render();
      await refreshBadge();
    },
    running: () => busy,
    destroy,
  };
}
