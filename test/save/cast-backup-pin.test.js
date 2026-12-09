// @vitest-environment jsdom
/**
 * The restore button's PIN (src/save/castBackupUi.js).
 *
 * A file picker looks the same however it was opened, so the change event on
 * its own is not proof that a grown-up said yes: the restore must only run for
 * a file the picker was opened for by a tap that answered the PIN. Without
 * that, anything that can fire a change event — a phone offering "share to this
 * page", a script, a leftover selection — would put a stranger's cast or comic
 * into the child's My cast.
 */
import { IDBFactory } from 'fake-indexeddb';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { CastStore } from '../../src/core/castStore.js';
import { memoryAssets } from '../cast/helpers.js';
import { renderCastBackupButtons } from '../../src/save/castBackupUi.js';
import { readCastBackup } from '../../src/save/castBackup.js';

/** The PIN box and the share offer, replaced so no dialog and no download run. */
const { askPin } = vi.hoisted(() => ({ askPin: vi.fn() }));
vi.mock('../../src/ui/grownUpPin.js', () => ({ createGrownUpPin: () => ({ askPin }) }));
vi.mock('../../src/core/shareFile.js', () => ({ offerFile: vi.fn(() => null) }));
vi.mock('../../src/save/castBackup.js', () => ({
  readCastBackup: vi.fn(async () => ({ added: 1, same: 0, keptBoth: 0, failed: 0 })),
  writeCastBackup: vi.fn(),
  CastBackupError: class CastBackupError extends Error {},
  CAST_BACKUP_EXT: '.mycast',
  castBackupFileName: () => 'my-cast-2026-12-08.mycast',
}));

beforeEach(() => {
  vi.clearAllMocks();
  askPin.mockReset();
  document.body.textContent = '';
});

/** A My cast tab with the two buttons on it. */
async function tab() {
  const castStore = await CastStore.open(new IDBFactory());
  const assets = memoryAssets();
  const container = document.createElement('div');
  document.body.append(container);
  const say = vi.fn();
  renderCastBackupButtons(container, { castStore, assets, say });
  const picker = container.querySelector('input[type="file"]');
  const restoreButton = [...container.querySelectorAll('button')]
    .find((button) => button.textContent.includes('Restore My cast'));
  return { picker, restoreButton, say };
}

/** Hand the picker a file, as a child who chose one would. */
function handOver(picker, name = 'my-cast.mycast') {
  const file = new Blob(['not really a backup'], { type: 'application/zip' });
  Object.defineProperty(picker, 'files', { value: [file], configurable: true, writable: true });
  picker.dispatchEvent(new Event('change'));
}

describe('the restore button and the PIN', () => {
  it('reads a file only when the grown-up has just said yes', async () => {
    const { picker, restoreButton, say } = await tab();

    // A file handed over without the PIN being answered: nothing is read.
    handOver(picker);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(readCastBackup).not.toHaveBeenCalled();
    expect(say).not.toHaveBeenCalled();

    // The grown-up answers no: the picker never opens, so no file can arrive.
    askPin.mockResolvedValue(false);
    const opened = vi.spyOn(picker, 'click').mockImplementation(() => {});
    restoreButton.click();
    await vi.waitFor(() => expect(askPin).toHaveBeenCalledTimes(1));
    expect(opened).not.toHaveBeenCalled();

    // The grown-up says yes, the picker opens, and the file it hands over is read.
    askPin.mockResolvedValue(true);
    restoreButton.click();
    await vi.waitFor(() => expect(opened).toHaveBeenCalledTimes(1));
    expect(readCastBackup).not.toHaveBeenCalled();
    handOver(picker);
    await vi.waitFor(() => expect(readCastBackup).toHaveBeenCalledTimes(1));
    expect(say).toHaveBeenCalledWith('My cast: put back 1.');
  });

  it('a yes is spent on one file: the next change event needs a new one', async () => {
    const { picker, restoreButton, say } = await tab();
    askPin.mockResolvedValue(true);
    const opened = vi.spyOn(picker, 'click').mockImplementation(() => {});
    restoreButton.click();
    await vi.waitFor(() => expect(opened).toHaveBeenCalledTimes(1));

    handOver(picker);
    await vi.waitFor(() => expect(readCastBackup).toHaveBeenCalledTimes(1));

    handOver(picker, 'second.mycast');
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(readCastBackup).toHaveBeenCalledTimes(1);
    expect(say).toHaveBeenCalledTimes(1);
  });
});
