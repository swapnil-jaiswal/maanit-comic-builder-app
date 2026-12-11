// @vitest-environment jsdom
/* global document -- this test runs in the jsdom environment */
/**
 * Reopening a character request from "My past requests" keeps a pose or style
 * the child left on "Choose…" ('' saved on purpose). Only an entry with no
 * pose / style key at all opens with standing / cartoon.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Editor } from '../../src/core/editor.js';
import { registry } from '../../src/core/registry.js';
import { createComic } from '../../src/format/comic.js';
import { setup } from '../../src/packages/aipicture/index.js';
import { addToHistory } from '../../src/packages/aipicture/history.js';

const click = (label) => {
  const b = [...document.querySelectorAll('dialog.aipic-dialog button')].find((x) => x.textContent.includes(label));
  b.click();
};
const picked = () => [...document.querySelectorAll('dialog.aipic-dialog select.aipic-select')].map((s) => s.value);

/** Put one saved entry in history for this comic, open the dialog and press Change it. */
function reopen(entry) {
  const editor = new Editor({ comic: createComic('Reopen') });
  addToHistory(localStorage, editor.comic.id, { text: 'words', what: 'a fox', ...entry });
  const cleanUp = setup(editor);
  registry.get('ai-picture').activate(editor);
  click('My past requests');
  click('Change it');
  return cleanUp;
}

beforeEach(() => localStorage.clear());
afterEach(() => {
  document.querySelector('dialog.aipic-dialog')?.querySelector('button')?.click();
  while (document.body.firstChild) document.body.removeChild(document.body.firstChild);
});

describe('reopening a character request from history', () => {
  it('keeps a pose and style saved as "Choose…"', () => {
    const cleanUp = reopen({ mode: 'character', character: { who: 'a fox', clothes: '', colours: '', pose: '', style: '' } });
    expect(picked()).toEqual(['', '']);
    cleanUp();
  });
  it('keeps a saved pose and style', () => {
    const cleanUp = reopen({ mode: 'character', character: { who: 'a fox', clothes: '', colours: '', pose: 'jumping', style: 'pixel art' } });
    expect(picked()).toEqual(['jumping', 'pixel art']);
    cleanUp();
  });
  it('an entry with no pose or style at all opens on standing and cartoon', () => {
    const cleanUp = reopen({ mode: 'character' });
    expect(picked()).toEqual(['standing', 'cartoon']);
    cleanUp();
  });
});
