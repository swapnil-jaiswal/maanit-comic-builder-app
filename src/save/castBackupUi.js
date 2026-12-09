/**
 * The two buttons that carry My cast to a file and bring it back (plan B9):
 * "💾 Save My cast to a file" and "📂 Restore My cast from a file".
 *
 * Both are behind the grown-up PIN, because both leave the device: one writes
 * every saved character into a file that can be mailed or dropped in a folder,
 * the other reads a file somebody else made. The PIN box is the one the Drive
 * block uses (src/ui/grownUpPin.js), so a grown-up only ever learns one PIN.
 *
 * The file itself is made and opened in ./castBackup.js; this file only draws
 * the buttons, asks for the PIN, hands the file to the same share-or-download
 * offer a comic uses, and puts the answer into the child's words.
 */
import { createGrownUpPin } from '../ui/grownUpPin.js';
import { offerFile } from '../core/shareFile.js';
import {
  CAST_BACKUP_EXT,
  CastBackupError,
  castBackupFileName,
  readCastBackup,
  writeCastBackup,
} from './castBackup.js';

const SAVE_LABEL = '💾 Save My cast to a file';
const RESTORE_LABEL = '📂 Restore My cast from a file';
const SAVE_TITLE = '💾 Save My cast';
const RESTORE_TITLE = '📂 Restore My cast';

const SAVING = 'Making your My cast file…';
const READY = 'Your My cast file is ready. Tap “Share or save”.';
const SAVED = 'Saved ✓ Your My cast file is in your downloads.';
const MAKE_FAILED = "I couldn't make the My cast file. Try again.";
const READ_FAILED = "I couldn't read that file. Try another one.";
const NOTHING = 'There was nothing new in that file.';

/** The one PIN box for this page, built the first time a button is pressed. */
let pinBox = null;

/** @returns {{ askPin: (title: string) => Promise<boolean> }} */
function grownUpPin() {
  if (!pinBox) pinBox = createGrownUpPin();
  return pinBox;
}

/**
 * Ask the grown-up for the PIN. A PIN box that cannot answer at all (a page
 * without https) counts as "no", exactly as a wrong PIN does.
 * @param {string} title
 * @returns {Promise<boolean>}
 */
async function pinSaysYes(title) {
  try {
    return (await grownUpPin().askPin(title)) === true;
  } catch (e) {
    console.warn('The grown-up PIN could not be asked:', e);
    return false;
  }
}

/**
 * What a restore says, in the child's words. Only what happened is mentioned,
 * so a backup that was all new is one short sentence rather than a list of
 * zeroes.
 * @param {{ added: number, same: number, keptBoth: number, failed: number }} report
 * @returns {string}
 */
export function restoreWords({ added = 0, same = 0, keptBoth = 0, failed = 0 } = {}) {
  const said = [];
  if (added) said.push(`put back ${added}`);
  if (same) said.push(`${same} already there`);
  if (keptBoth) said.push(`${keptBoth} kept as both`);
  if (failed) said.push(`${failed} could not be read`);
  return said.length ? `My cast: ${said.join(', ')}.` : NOTHING;
}

/**
 * The words for a failure: ours are already written for a child, anything else
 * (a full disk, a store the browser refused) is replaced with plain words,
 * because its message would be a code.
 * @param {unknown} error
 * @param {string} fallback
 * @returns {string}
 */
function failureWords(error, fallback) {
  if (error instanceof CastBackupError) return error.message;
  if (error && /** @type {any} */ (error).name === 'CastFullError' && typeof /** @type {any} */ (error).message === 'string') {
    return /** @type {any} */ (error).message;
  }
  console.warn('My cast backup failed:', error);
  return fallback;
}

/**
 * Add the two backup buttons to a My cast tab.
 *
 * The buttons never do their work first and ask afterwards: a child who does
 * not know the PIN learns nothing about what is in My cast, not even that a
 * file was made. A restore then opens the file picker straight away (a picker
 * only opens while the page is still acting on a click), and one backup or
 * restore at a time keeps a double tap from writing two files.
 *
 * @param {HTMLElement} container where the buttons go (the My cast tab body)
 * @param {object} options
 * @param {object} options.castStore the CastStore (src/core/castStore.js)
 * @param {object} options.assets the AssetStore (src/core/assets.js)
 * @param {object} [options.comicsStore] My comics, so a restored item's
 *   pictures are swept only when no comic uses them
 * @param {object | null} [options.comic] the comic that is open, if any
 * @param {(message: string) => void} [options.say] the dialog's message line
 * @returns {void}
 */
export function renderCastBackupButtons(container, { castStore, assets, comicsStore = null, comic = null, say = () => {} }) {
  // The tab may be drawn again (another tab opened, an item saved): the row
  // this function made last time is taken away so the buttons never double.
  for (const old of container.querySelectorAll('[data-cast-backup], [data-cast-backup-file]')) old.remove();

  const row = document.createElement('div');
  row.className = 'mychars-row';
  row.setAttribute('data-cast-backup', '');

  /** @param {string} label @returns {HTMLButtonElement} */
  function makeButton(label) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'mychars-btn';
    b.textContent = label;
    return b;
  }

  const saveButton = makeButton(SAVE_LABEL);
  const restoreButton = makeButton(RESTORE_LABEL);

  // The picker is a plain file input, kept out of sight: the visible button
  // asks the grown-up first, and only then opens it.
  const picker = document.createElement('input');
  picker.type = 'file';
  picker.accept = `${CAST_BACKUP_EXT},application/zip`;
  picker.hidden = true;
  picker.setAttribute('data-cast-backup-file', '');

  /** One backup or restore at a time: a second tap waits. */
  let busy = false;
  /**
   * The grown-up answered the PIN for the picker that is open right now. A file
   * picker looks the same however it was opened, so the change event alone is
   * not proof that a grown-up said yes: only a tap that answered the PIN sets
   * this, and the change handler spends it on the one file that arrives.
   */
  let pinOk = false;
  /** @param {boolean} value */
  function setBusy(value) {
    busy = value;
    saveButton.disabled = value;
    restoreButton.disabled = value;
  }

  saveButton.addEventListener('click', async () => {
    if (busy) return;
    if (!(await pinSaysYes(SAVE_TITLE))) return;
    setBusy(true);
    try {
      say(SAVING);
      const blob = await writeCastBackup({ castStore, assets });
      // The same offer a comic uses: a phone can share or save the file, a
      // laptop downloads it at once.
      const offer = offerFile(blob, castBackupFileName(), { title: 'My cast', say });
      say(offer ? READY : SAVED);
    } catch (e) {
      say(failureWords(e, MAKE_FAILED));
    } finally {
      setBusy(false);
    }
  });

  restoreButton.addEventListener('click', async () => {
    if (busy) return;
    if (!(await pinSaysYes(RESTORE_TITLE))) return;
    // The PIN is answered: the next file the picker hands over may be read.
    pinOk = true;
    // The same file may be put back twice: an emptied picker hands it over
    // again instead of staying silent.
    picker.value = '';
    picker.click();
  });

  picker.addEventListener('change', async () => {
    const file = picker.files && picker.files[0];
    // Only a file the grown-up let in is read, and a yes is spent on one file:
    // a change event that no PIN-answered tap stands behind reads nothing.
    const allowed = pinOk;
    pinOk = false;
    if (!allowed) {
      picker.value = '';
      return;
    }
    if (!file || busy) return;
    setBusy(true);
    try {
      const report = await readCastBackup(file, { castStore, assets, comicsStore, comic });
      say(restoreWords(report));
    } catch (e) {
      say(failureWords(e, READ_FAILED));
    } finally {
      setBusy(false);
      picker.value = '';
    }
  });

  row.append(saveButton, restoreButton);
  container.append(row, picker);
}
