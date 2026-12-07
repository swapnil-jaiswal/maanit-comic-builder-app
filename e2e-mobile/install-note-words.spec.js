/**
 * The first-run note quotes the button that is really on the screen.
 *
 * The note tells a child how to move a comic between the home-screen app and
 * the browser by naming the Save button. The button's words depend on the
 * shape of the screen (src/save/labels.js, chosen by src/save/ui.js): the long
 * sentence on a phone, the short one everywhere else -- including a tablet wide
 * enough and tall enough not to match the phone rule, where the note still
 * shows because it is for a finger. So the note has to ask the button what it
 * says, and this spec asks the same question of the page: at every size the
 * note appears on, the sentence it shows names the words the child can see, and
 * never the other size's words.
 *
 * The note shows on a phone-shaped screen OR on anything with a finger
 * (src/ui/installNote.js's own test), so a project is skipped by that reason
 * and not by its name: a mouse laptop at 1366x768 sees no note, and its own
 * spec owns that page.
 *
 * The note is dismissed for the rest of the suite (playwright.config.js's
 * SEEN_NOTES, so the editor is not covered by it), so this file clears the
 * flag before the app starts.
 */
import { test, expect } from '@playwright/test';
import { SAVE_COPY_LABEL, SAVE_SHORT_LABEL } from '../src/save/labels.js';

/** The same key src/ui/installNote.js remembers being read under. */
const NOTE_KEY = 'comic-studio.install-note-seen';

/** What the button says at each size, from src/save/labels.js. */
const PHONE_WORDS = SAVE_COPY_LABEL;
const SHORT_WORDS = SAVE_SHORT_LABEL;

/** Phone rule: (max-width: 700px), (max-height: 500px) -- never the user agent. */
function isPhoneSize(viewport) {
  return viewport.width <= 700 || viewport.height <= 500;
}

test('the note names the Save button the child can see', async ({ page }, testInfo) => {
  // A first visit: the note has not been read yet. The suite's storage state
  // says it has, so it is taken back before a single script runs.
  await page.addInitScript((key) => {
    try {
      localStorage.removeItem(key);
    } catch {
      // A browser that refuses storage shows the note anyway.
    }
  }, NOTE_KEY);

  await page.goto('./');

  // The note is for a phone-shaped screen or a finger, so a screen with neither
  // never sees it. Asked of the page, as the note asks it, rather than read off
  // the project's name: a project added later is covered by this the day it is
  // added, and a laptop-sized finger project is not wrongly left out.
  //
  // The size is the page's own, not the project's `use.viewport`: a project's
  // viewport is a wish handed to the browser, and a run that opened at another
  // size (a real window, a page that resized itself, a device whose screen is
  // the real one) would be judged against a size it never had. A page that
  // reports no size at all is judged on the finger alone.
  const finger = await page.evaluate(() => window.matchMedia('(pointer: coarse)').matches);
  const vp = page.viewportSize();
  const phoneSized = Boolean(vp) && isPhoneSize(vp);
  test.skip(
    !finger && !phoneSized,
    'no note on a big screen with a mouse: it is for a finger or a phone-sized screen',
  );

  const note = page.locator('[data-install-note]');
  await expect(note).toBeVisible();
  await expect(page.locator('#stage canvas.lower-canvas')).toBeVisible();

  const onScreen = ((await page.locator('#save-file').textContent()) || '').trim();
  // The button's own words at this size, so the check is not circular: a note
  // that quoted the wrong label and a button that read it would still fail
  // here.
  expect(onScreen, `the Save button at ${testInfo.project.name}`).toBe(phoneSized ? PHONE_WORDS : SHORT_WORDS);

  const text = (await note.textContent()) || '';
  expect(text).toContain(`tap ${onScreen},`);
  expect(text).toContain('Open file');
  const other = onScreen === PHONE_WORDS ? SHORT_WORDS : PHONE_WORDS;
  expect(text, `the note quotes ${other}, which no child sees here`).not.toContain(other);
});
