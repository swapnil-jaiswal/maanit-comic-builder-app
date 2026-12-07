// @vitest-environment jsdom
/**
 * The question asked when a file holds a different version of a comic that is
 * saved here (src/save/ui.js createImportQuestion).
 *
 * What matters for the child: the words are plain, "Open as a copy" is the
 * default (the primary button), and nothing here can replace a comic on its
 * own: only a click on "Replace mine" replaces, while Escape (which closes a
 * dialog with no value) and any value nobody recognises mean "Not now".
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { createImportQuestion, IMPORT_CONFLICT_TEXT } from '../../src/save/ui.js';

/** jsdom has no dialog support: stand in for showModal, as a browser would. */
function opened(dialog) {
  dialog.showModal = () => {
    dialog.open = true;
  };
}

function buttonLabels(dialog) {
  return [...dialog.querySelectorAll('.dialog-buttons button')].map((b) => b.textContent);
}

beforeEach(() => {
  document.body.innerHTML = '';
});

describe('the copy-or-replace question', () => {
  it('asks in plain words, with "Open as a copy" as the default', () => {
    const question = createImportQuestion(document);
    question.ask();
    const dialog = document.getElementById('import-conflict-dialog');
    expect(dialog).not.toBeNull();
    expect(dialog.className).toBe('words-dialog');
    expect(dialog.querySelector('[data-text]').textContent).toBe(
      'You already have this comic. Open this file as a copy, or replace yours?',
    );
    expect(IMPORT_CONFLICT_TEXT).toContain('Open this file as a copy');
    expect(buttonLabels(dialog)).toEqual(['📄 Open as a copy', '🔁 Replace mine', '✖️ Not now']);
    const first = dialog.querySelector('.dialog-buttons button');
    expect(first.className).toBe('primary');
    expect(dialog.querySelectorAll('.dialog-buttons button')).toHaveLength(3);
    // Built once: a second question reuses the same dialog.
    question.ask();
    expect(document.querySelectorAll('#import-conflict-dialog')).toHaveLength(1);
  });

  it('answers "copy" for the primary button', async () => {
    const question = createImportQuestion(document);
    // The first ask builds the dialog. jsdom has no dialog support, so it is
    // answered the safe way and the test then stands in for a browser.
    expect(await question.ask()).toBe('copy');
    const dialog = document.getElementById('import-conflict-dialog');
    opened(dialog);
    const answer = question.ask();
    dialog.returnValue = 'copy';
    dialog.dispatchEvent(new Event('close'));
    expect(await answer).toBe('copy');
  });

  it('answers "cancel" for Escape, which closes a dialog with no value at all', async () => {
    const question = createImportQuestion(document);
    await question.ask();
    const dialog = document.getElementById('import-conflict-dialog');
    opened(dialog);
    // Escape closes a dialog with an empty returnValue: nothing was chosen, so
    // nothing may change (finding 3). It used to be read as "open as a copy".
    const escaped = question.ask();
    dialog.showModal();
    dialog.returnValue = '';
    dialog.dispatchEvent(new Event('close'));
    expect(await escaped).toBe('cancel');
  });

  it('answers "cancel" for a value nobody recognises', async () => {
    const question = createImportQuestion(document);
    await question.ask();
    const dialog = document.getElementById('import-conflict-dialog');
    opened(dialog);
    for (const value of ['close', 'ok', 'Cancel', 'REPLACE']) {
      const answer = question.ask();
      dialog.showModal();
      dialog.returnValue = value;
      dialog.dispatchEvent(new Event('close'));
      expect(await answer).toBe('cancel');
      dialog.returnValue = '';
    }
  });

  it('answers "replace" only when that button was chosen', async () => {
    const question = createImportQuestion(document);
    await question.ask();
    const dialog = document.getElementById('import-conflict-dialog');
    opened(dialog);
    const answer = question.ask();
    dialog.returnValue = 'replace';
    dialog.dispatchEvent(new Event('close'));
    expect(await answer).toBe('replace');
  });

  it('answers "cancel" for "Not now", so nothing changes', async () => {
    const question = createImportQuestion(document);
    await question.ask();
    const dialog = document.getElementById('import-conflict-dialog');
    opened(dialog);
    const answer = question.ask();
    dialog.returnValue = 'cancel';
    dialog.dispatchEvent(new Event('close'));
    expect(await answer).toBe('cancel');
  });

  it('falls back to the safe answer when the browser cannot show a dialog', async () => {
    const question = createImportQuestion(document);
    // jsdom, like an old browser, has no working showModal.
    expect(await question.ask()).toBe('copy');
  });
});
