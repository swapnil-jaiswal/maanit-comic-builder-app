/**
 * The first-run note quotes the button that is really on the screen.
 *
 * The note tells a child how to move a comic between the home-screen app and
 * the browser by naming the Save button. The button's words depend on the
 * shape of the screen (src/save/ui.js): the long sentence on a phone, the
 * short one everywhere else -- including a tablet wide enough and tall enough
 * not to match the phone rule, where the note still shows because it is for a
 * finger. So the note has to ask the button what it says, and this spec asks
 * the same question of the page: at every size the note appears on, the
 * sentence it shows names the words the child can see, and never the other
 * size's words.
 *
 * The note is dismissed for the rest of the suite (playwright.config.js's
 * SEEN_NOTES, so the editor is not covered by it), so this file clears the
 * flag before the app starts.
 */
import { test, expect } from '@playwright/test';

/** The same key src/ui/installNote.js remembers being read under. */
const NOTE_KEY = 'comic-studio.install-note-seen';

/** What the button says at each size, copied from src/save/ui.js. */
const PHONE_WORDS = '💾 Save an editable copy';
const SHORT_WORDS = '💾 Save a copy';

/** Phone rule: (max-width: 700px), (max-height: 500px) -- never the user agent. */
function isPhoneSize(viewport) {
  return viewport.width <= 700 || viewport.height <= 500;
}

test('the note names the Save button the child can see', async ({ page }, testInfo) => {
  test.skip(
    testInfo.project.name === 'chromium-laptop-1366x768',
    'a 1366x768 mouse laptop never sees the note, and its own spec owns that page',
  );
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

  const note = page.locator('[data-install-note]');
  await expect(note).toBeVisible();
  await expect(page.locator('#stage canvas.lower-canvas')).toBeVisible();

  const onScreen = ((await page.locator('#save-file').textContent()) || '').trim();
  // The button's own words at this size, so the check is not circular: a note
  // that quoted the wrong label and a button that read it would still fail
  // here.
  expect(onScreen, `the Save button at ${testInfo.project.name}`).toBe(isPhoneSize(page.viewportSize()) ? PHONE_WORDS : SHORT_WORDS);

  const text = (await note.textContent()) || '';
  expect(text).toContain(`tap ${onScreen},`);
  expect(text).toContain('Open file');
  const other = onScreen === PHONE_WORDS ? SHORT_WORDS : PHONE_WORDS;
  expect(text, `the note quotes ${other}, which no child sees here`).not.toContain(other);
});
