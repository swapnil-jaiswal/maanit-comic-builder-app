// @vitest-environment jsdom
/* global document -- this test runs in the jsdom environment */
/**
 * The ⭐ sticker step as a child's 1-2-3 (piece "castai", finding 11).
 *
 * The step used to be a wall of grown-up text with four equal buttons. It now
 * says the three moves in order — copy the words, make it in ChatGPT, bring it
 * in — bolds the one the child is on, and draws the next button to press in the
 * dialog's own primary style. Everything it says is still in the dialog: the
 * long guiding words stay behind "Show the words", and the three safety lines
 * stay exactly where they were, because a grown-up reads them.
 */
import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AssetStore } from '../../src/core/assets.js';
import { Editor } from '../../src/core/editor.js';
import { registry } from '../../src/core/registry.js';
import { createComic } from '../../src/format/comic.js';
import { STEPS_FOR } from '../../src/packages/aipicture/request.js';
import { setup } from '../../src/packages/aipicture/index.js';

let editor;
let cleanUp;

beforeEach(async () => {
  editor = new Editor({ comic: createComic('Sticker steps'), assets: await AssetStore.open() });
  cleanUp = setup(editor);
});

afterEach(() => {
  if (cleanUp) cleanUp();
  cleanUp = null;
  vi.restoreAllMocks();
  while (document.body.firstChild) document.body.removeChild(document.body.firstChild);
  while (document.head.firstChild) document.head.removeChild(document.head.firstChild);
});

const dialog = () => document.querySelector('dialog.aipic-dialog');
const buttonWith = (words) => [...dialog().querySelectorAll('button')].find((b) => b.textContent.includes(words));
const linkWith = (words) => [...dialog().querySelectorAll('a')].find((a) => a.textContent.includes(words));

/** Open the dialog on the ⭐ sticker step. */
function openSticker() {
  registry.get('ai-picture').activate(editor);
  const card = [...dialog().querySelectorAll('.aipic-card')].find((b) => /A sticker/.test(b.textContent));
  card.click();
}

/** The steps of the 1-2-3, in order. */
const steps = () => [...dialog().querySelectorAll('.aipic-sticker-steps li')];

describe('the ⭐ sticker step, as three moves', () => {
  it('says the three moves in order, and bolds the one the child is on', () => {
    openSticker();
    expect(steps().map((li) => li.textContent)).toEqual([
      '1 Copy the words and open ChatGPT',
      '2 Make it in ChatGPT',
      '3 ⭐ Bring in my sticker',
    ]);
    expect(steps().filter((li) => li.getAttribute('aria-current') === 'step')).toHaveLength(1);
    expect(steps()[0].getAttribute('aria-current')).toBe('step');
  });

  it('highlights the button that carries the next move, and only that one', () => {
    openSticker();
    const copy = linkWith('Copy and open ChatGPT');
    const bring = buttonWith('⭐ Bring in my sticker');
    // The dialog's own primary button style — no colour is invented here.
    expect(copy.classList.contains('aipic-done')).toBe(true);
    expect(bring.classList.contains('aipic-done')).toBe(false);
    expect([...dialog().querySelectorAll('.aipic-btn.aipic-done, a.aipic-done')]).toHaveLength(1);
    // A child who already has a picture can still bring it in straight away.
    expect(bring.disabled).toBe(false);
  });

  it('keeps the long guiding words in the dialog, behind "Show the words"', () => {
    openSticker();
    const words = dialog().querySelector('.aipic-sticker-words');
    expect(words).not.toBe(null);
    expect([...words.querySelectorAll('li')].map((li) => li.textContent)).toEqual([...STEPS_FOR.sticker]);
    expect(words.hidden).toBe(true);
    const show = buttonWith('Show the words');
    expect(show.getAttribute('aria-expanded')).toBe('false');
    show.click();
    expect(dialog().querySelector('.aipic-sticker-words').hidden).toBe(false);
    expect(buttonWith('Hide the words').getAttribute('aria-expanded')).toBe('true');
    // And away again.
    buttonWith('Hide the words').click();
    expect(dialog().querySelector('.aipic-sticker-words').hidden).toBe(true);
  });

  it('keeps all three safety lines on the screen, exactly as they were', () => {
    openSticker();
    const lines = [...dialog().querySelectorAll('.aipic-tip')].map((p) => p.textContent);
    for (const line of [
      'Use made-up characters, not real people.',
      'Never put your real name, school or address in the words.',
      'Ask a grown-up to sign in to ChatGPT first.',
    ]) {
      expect(lines).toContain(line);
    }
    for (const p of dialog().querySelectorAll('.aipic-tip')) expect(p.hidden).toBe(false);
  });

  it('moves on to step 3 once the words are copied, and stays open for the picture', () => {
    // The old copy command answers, as it does in a browser that copies.
    document.execCommand = vi.fn(() => true);
    openSticker();
    const copy = linkWith('Copy and open ChatGPT');
    // The words are a real link; this test is about what the step says next.
    copy.addEventListener('click', (e) => e.preventDefault());
    copy.click();

    expect(steps()[2].getAttribute('aria-current')).toBe('step');
    expect(steps()[0].getAttribute('aria-current')).toBe(null);
    const bring = buttonWith('⭐ Bring in my sticker');
    expect(bring.classList.contains('aipic-done')).toBe(true);
    expect(linkWith('Copy and open ChatGPT').classList.contains('aipic-done')).toBe(false);
    // The dialog waits: the child comes back to it with the picture.
    expect(dialog().open).toBe(true);
    expect(dialog().querySelector('.aipic-status').textContent).toContain('⭐ Bring in my sticker');
  });
});
