// @vitest-environment jsdom
/**
 * FY2 2-5: the dialog's own side of the continuity flow.
 *
 * - the hero button copies the comic's character, never "the last scene", so
 *   the words must not claim that picture was the background just made;
 * - a whole panel with no last scene still offers the hero's picture;
 * - a saved scene/panel request copied again becomes the pending request;
 * - the one-paste (way B) copy records the pending request too.
 *
 * The clipboard and the picture shrinker are mocked: this file is about what
 * the dialog tells them, not about the browser's clipboard.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const clip = vi.hoisted(() => ({ mode: 'two', copyPicture: vi.fn(), copyPictureAndWords: vi.fn() }));

vi.mock('../../src/packages/aipicture/continuity/clipboard.js', () => ({
  ONE_PASTE_ENABLED: false,
  COPY_PICTURE_FAILED: 'The picture could not be copied. Press the button again.',
  canCopyBoth: () => false,
  clipboardMode: () => clip.mode,
  copyPicture: (...args) => clip.copyPicture(...args),
  copyPictureAndWords: (...args) => clip.copyPictureAndWords(...args),
}));

vi.mock('../../src/packages/aipicture/continuity/reference.js', () => ({
  REFERENCE_SIDE: 1024,
  referenceSize: (width, height) => ({ width, height }),
  referencePicture: () => Promise.resolve(new Blob(['png'], { type: 'image/png' })),
}));

import { Editor } from '../../src/core/editor.js';
import { registry } from '../../src/core/registry.js';
import { createComic, createObject } from '../../src/format/comic.js';
import { pictureCharacter } from '../../src/packages/mychars/poses.js';
import { setup } from '../../src/packages/aipicture/index.js';
import { addToHistory } from '../../src/packages/aipicture/history.js';
import { clearPending, takePending } from '../../src/packages/aipicture/continuity/pending.js';

const H = (c) => c.repeat(64);
const HERO_PICTURE = 'The picture I just pasted is the last scene.';

/**
 * A comic with a background (with or without scene provenance) and a picture
 * character called Robo.
 * @param {{ scene?: boolean }} [options]
 */
function comicWith({ scene = true } = {}) {
  const comic = createComic('Continuity test');
  comic.assets[H('bg')] = { hash: H('bg'), mime: 'image/png', width: 900, height: 600 };
  if (scene) comic.assets[H('bg')].scene = { at: '2026-12-11T10:00:00.000Z', words: 'a castle on a hill' };
  comic.assets[H('hero')] = { hash: H('hero'), mime: 'image/png', width: 300, height: 600 };
  if (scene) comic.pages[0].objects.push(createObject('image', { assetHash: H('bg') }));
  comic.characters.push(pictureCharacter({ id: 'char_hero', name: 'Robo', hash: H('hero') }));
  return comic;
}

/** Open the dialog on a comic; `got` collects the picture hashes it reads. */
function open(comic) {
  const got = [];
  const editor = new Editor({
    comic,
    assets: {
      get: async (hash) => {
        got.push(hash);
        return new Blob(['bytes'], { type: 'image/png' });
      },
    },
  });
  const cleanUp = setup(editor);
  registry.get('ai-picture').activate(editor);
  const dialog = document.querySelector('dialog.aipic-dialog');
  return { dialog, got, cleanUp };
}

/** The dialog's own words box (the history step has a second one). */
function wordsBox(dialog) {
  return dialog.querySelector('textarea.aipic-words');
}

const buttons = (dialog) => [...dialog.querySelectorAll('button, a')];
const buttonWith = (dialog, text) => buttons(dialog).find((b) => b.textContent.includes(text));

/** The click path: 🏞️ A scene, then 🎬 A whole panel. */
function openPanel(dialog) {
  buttonWith(dialog, 'A scene').click();
  buttonWith(dialog, '🎬 A whole panel').click();
}

/** Let the promise chains the dialog starts finish. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

beforeEach(() => {
  clip.mode = 'two';
  clip.copyPicture.mockReset().mockResolvedValue({ ok: true });
  clip.copyPictureAndWords.mockReset().mockResolvedValue({ ok: true });
  clearPending();
  localStorage.clear();
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: { writeText: () => Promise.resolve(), write: () => Promise.resolve() },
  });
});

afterEach(() => {
  const close = buttonWith(document, 'Close');
  if (close) close.click();
  vi.restoreAllMocks();
  while (document.body.firstChild) document.body.removeChild(document.body.firstChild);
  while (document.head.firstChild) document.head.removeChild(document.head.firstChild);
  clearPending();
});

describe('the hero picture button', () => {
  it("says only that the hero's picture is copied, and never claims the last scene", async () => {
    const comic = comicWith();
    const { dialog, got } = open(comic);
    openPanel(dialog);
    const before = wordsBox(dialog).value;
    expect(before).not.toContain(HERO_PICTURE);

    const hero = buttonWith(dialog, "Robo's picture");
    expect(hero).not.toBe(undefined);
    hero.click();
    await settle();

    // The clipboard holds the hero, so the words must not say a picture came
    // through, and the line on the box says what really happened.
    expect(wordsBox(dialog).value).toBe(before);
    expect(wordsBox(dialog).value).not.toContain(HERO_PICTURE);
    expect(dialog.textContent).toContain("Robo's picture is copied ✔");
    expect(dialog.textContent).not.toContain('The picture is copied ✔ Now copy the words below.');
    expect(got).toContain(H('hero'));
  });

  it('is shown for a whole panel even when there is no last scene to continue from', () => {
    const comic = comicWith({ scene: false });
    const { dialog } = open(comic);
    openPanel(dialog);
    expect(dialog.querySelector('section.aipic-continue')).toBe(null);
    expect(buttonWith(dialog, "Robo's picture")).not.toBe(undefined);
  });
});

describe('the pending request', () => {
  it('a saved scene request copied again is what the next background follows', async () => {
    const comic = comicWith({ scene: false });
    const words = 'Make a dark cave with a fire in the middle of it.';
    addToHistory(localStorage, comic.id, { mode: 'scene', what: 'a cave', text: words });

    const { dialog } = open(comic);
    buttonWith(dialog, 'My past requests').click();
    const again = buttonWith(dialog, 'Copy again');
    expect(again).not.toBe(undefined);
    again.click();
    await settle();

    expect(takePending(comic.id)).toMatchObject({
      words, mode: 'scene', continued: false, choice: null,
    });
  });

  it('the one-paste copy (way B) records the words it copied', async () => {
    clip.mode = 'one';
    const comic = comicWith();
    const { dialog } = open(comic);
    openPanel(dialog);
    const words = wordsBox(dialog).value;

    const both = buttonWith(dialog, 'picture and the words');
    expect(both).not.toBe(undefined);
    both.click();
    await settle();

    expect(clip.copyPictureAndWords).toHaveBeenCalled();
    expect(takePending(comic.id)).toMatchObject({ words, mode: 'panel', continued: true });
  });
});
