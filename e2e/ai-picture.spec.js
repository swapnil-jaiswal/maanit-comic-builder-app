/* global document, getComputedStyle, DataTransfer, ClipboardEvent, indexedDB */
import { test, expect } from '@playwright/test';

/** Dispatch a paste with a w x h PNG, as the browser does for Ctrl+V. */
async function pastePicture(page, { w = 400, h = 300 } = {}) {
  await page.evaluate(async ({ w, h }) => {
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const g = c.getContext('2d');
    g.fillStyle = '#33aa55';
    g.fillRect(0, 0, w, h);
    const blob = await new Promise((resolve) => c.toBlob(resolve, 'image/png'));
    const dt = new DataTransfer();
    dt.items.add(new File([blob], 'image.png', { type: 'image/png' }));
    document.body.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
  }, { w, h });
}

/** The newest comic the app auto-saved, read straight out of IndexedDB. */
function savedComic(page) {
  return page.evaluate(() => new Promise((resolve, reject) => {
    const open = indexedDB.open('comic-studio');
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result;
      const all = db.transaction('comics', 'readonly').objectStore('comics').getAll();
      all.onerror = () => reject(all.error);
      all.onsuccess = () => {
        const rows = all.result.sort((a, b) => (a.savedAt < b.savedAt ? 1 : -1));
        resolve(JSON.parse(rows[0].json));
      };
    };
  }));
}

test.beforeEach(async ({ page, context }) => {
  // Stub the clipboard: record what the old copy command copies.
  await page.addInitScript(() => {
    const original = document.execCommand.bind(document);
    globalThis.__copied = [];
    document.execCommand = (command, ...rest) => {
      if (command === 'copy') {
        const box = document.activeElement;
        globalThis.__copied.push(box && 'value' in box ? box.value.slice(box.selectionStart, box.selectionEnd) : '');
        return true;
      }
      return original(command, ...rest);
    };
  });
  // Stub the new tab: chatgpt.com never really loads.
  await context.route('https://chatgpt.com/**', (route) => route.fulfill({ status: 200, contentType: 'text/html', body: '<p>stub</p>' }));
});

async function openTool(page) {
  await page.locator('#tools button[data-tool="ai-picture"]').click();
  await expect(page.locator('dialog.aipic-dialog')).toBeVisible();
}

async function pickScene(page, which) {
  await page.getByRole('button', { name: /A scene/ }).click();
  await page.getByRole('button', { name: which }).click();
}

test('a place request is copied first, then ChatGPT opens in a new tab', async ({ page }) => {
  const outside = [];
  page.on('request', (r) => { if (!r.url().startsWith('http://127.0.0.1')) outside.push(r.url()); });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('./');
  await page.locator('.page-add').click();
  await openTool(page);
  await expect(page.locator('dialog.ai-pin')).toHaveCount(0);
  await expect(page.locator('#tools button[data-tool="ai-picture"]')).toHaveText('✨ Make with ChatGPT');
  await pickScene(page, /A place/);
  await page.getByPlaceholder(/castle on a hill/).fill('a castle on a hill');
  const words = page.getByRole('textbox', { name: 'The words to give ChatGPT' });
  await expect(words).toHaveValue(/a castle on a hill/);
  await expect(words).toHaveValue(/Shape: (wide|tall|square)/);
  await expect(words).toHaveValue(/or the closest size you can/);
  await expect(words).toHaveValue(/No people/);
  const link = page.getByRole('link', { name: /Copy and open ChatGPT/ });
  await expect(link).toHaveAttribute('href', 'https://chatgpt.com/');
  await expect(link).toHaveAttribute('target', '_blank');
  await expect(link).toHaveAttribute('rel', 'noopener noreferrer');
  const popupPromise = page.waitForEvent('popup');
  await link.click();
  const popup = await popupPromise;
  expect(popup.url()).toBe('https://chatgpt.com/');
  const copied = await page.evaluate(() => globalThis.__copied);
  expect(copied).toHaveLength(1);
  expect(copied[0]).toContain('a castle on a hill');
  await expect(page.getByText(/Paste the words in ChatGPT/)).toBeVisible();
  expect(outside).toEqual([]);
  expect(errors).toEqual([]);
});

test('a panel request says the characters are made up', async ({ page }) => {
  await page.goto('./');
  await openTool(page);
  await pickScene(page, /A whole panel/);
  await expect(page.getByRole('textbox', { name: 'The words to give ChatGPT' })).toHaveValue(/made-up characters \(not real people\)/);
  await expect(page.getByText('Use made-up characters, not real people.')).toBeVisible();
  await expect(page.getByText(/Never put your real name/)).toBeVisible();
  await expect(page.getByText("Don't type real names, your school or where you live.")).toBeVisible();
  await page.getByRole('button', { name: /Whole page/ }).click();
  await expect(page.getByRole('textbox', { name: 'The words to give ChatGPT' })).toHaveValue(/Shape: tall/);
});

test('"Use my story words" leaves the cast alone, and each tick is by character (review fix 8)', async ({ page }) => {
  await page.goto('./');
  await openTool(page);
  await pickScene(page, /A whole panel/);
  const words = page.getByRole('textbox', { name: 'The words to give ChatGPT' });
  await expect(words).toHaveValue(/Characters: JJ/);
  await expect(words).toHaveValue(/The story here:/);
  // The story switch only takes the narration, captions and dialogue away.
  await page.getByLabel('Use my story words').uncheck();
  await expect(words).not.toHaveValue(/The story here:/);
  await expect(words).toHaveValue(/Characters: JJ/);
  // A character tick takes that one character out, and the other stays.
  await page.getByRole('checkbox', { name: 'JJ' }).uncheck();
  await expect(words).not.toHaveValue(/Characters: JJ/);
  await expect(words).toHaveValue(/Characters: Mikey/);
});

test('past requests can be copied again and changed', async ({ page }) => {
  await page.goto('./');
  await openTool(page);
  await pickScene(page, /A place/);
  await page.getByPlaceholder(/castle on a hill/).fill('a spooky forest');
  const first = page.waitForEvent('popup');
  await page.getByRole('link', { name: /Copy and open ChatGPT/ }).click();
  await (await first).close();
  await page.getByRole('button', { name: /Back/ }).click();
  await page.getByRole('button', { name: /My past requests/ }).click();
  const row = page.locator('.aipic-history li').filter({ hasText: 'a spooky forest' });
  await expect(row).toHaveCount(1);
  const again = page.waitForEvent('popup');
  await row.getByRole('link', { name: /Copy again/ }).click();
  await (await again).close();
  const copied = await page.evaluate(() => globalThis.__copied);
  expect(copied).toHaveLength(2);
  expect(copied[1]).toBe(copied[0]);
  await page.locator('.aipic-history li').filter({ hasText: 'a spooky forest' }).getByRole('button', { name: /Change it/ }).click();
  await expect(page.getByPlaceholder(/castle on a hill/)).toHaveValue('a spooky forest');
});

test('buttons are big enough for a child', async ({ page }) => {
  await page.goto('./');
  await openTool(page);
  await pickScene(page, /A place/);
  const sizes = await page.locator('dialog.aipic-dialog').evaluate((d) =>
    [...d.querySelectorAll('button, a.aipic-btn')].filter((b) => b.offsetParent !== null).map((b) => ({
      text: b.textContent, height: b.getBoundingClientRect().height, font: getComputedStyle(b).fontSize,
    })));
  expect(sizes.length).toBeGreaterThan(3);
  for (const s of sizes) {
    expect(s.height, s.text).toBeGreaterThanOrEqual(44);
    expect(s.font, s.text).toBe('18px');
  }
});

test('a character uses the My characters pickers and Change it brings them back', async ({ page }) => {
  await page.goto('./');
  await openTool(page);
  const dialog = page.locator('dialog.aipic-dialog');
  await page.getByRole('button', { name: /A character/ }).click();
  await dialog.getByLabel('Who is it?').fill('a friendly robot');
  await dialog.getByLabel('Clothes', { exact: true }).fill('a red scarf');
  await dialog.getByLabel('Colours', { exact: true }).fill('silver and blue');
  await dialog.getByLabel('Pose').selectOption('waving');
  await dialog.getByLabel('Style').selectOption('cute');
  const words = page.getByRole('textbox', { name: 'The words to give ChatGPT' });
  await expect(words).toHaveValue(/friendly robot/);
  await expect(words).toHaveValue(/waving/);
  await expect(words).toHaveValue(/Plain white background/);
  await expect(words).toHaveValue(/All names are made-up comic characters, not real or famous people\./);
  await expect(page.getByText(/Add a pose/)).toBeVisible();
  await expect(page.getByText("Don't type real names, your school or where you live.")).toBeVisible();
  const popup = page.waitForEvent('popup');
  await page.getByRole('link', { name: /Copy and open ChatGPT/ }).click();
  await (await popup).close();
  expect((await page.evaluate(() => globalThis.__copied))[0]).toContain('friendly robot');
  await expect(page.getByText(/My stuff and press ➕ New character from a picture/)).toBeVisible();
  // Step 2 itself offers the past requests (review fix 7).
  await page.locator('dialog.aipic-dialog').getByRole('button', { name: /My past requests/ }).click();
  const row = page.locator('.aipic-history li').filter({ hasText: 'a friendly robot' });
  await expect(row).toHaveCount(1);
  await row.getByRole('button', { name: /Change it/ }).click();
  await expect(dialog.getByLabel('Who is it?')).toHaveValue('a friendly robot');
  await expect(dialog.getByLabel('Clothes', { exact: true })).toHaveValue('a red scarf');
  await expect(dialog.getByLabel('Colours', { exact: true })).toHaveValue('silver and blue');
  await expect(dialog.getByLabel('Pose')).toHaveValue('waving');
  await expect(dialog.getByLabel('Style')).toHaveValue('cute');
});

test('a failed Copy again shows the reason in the history step (review fix 5)', async ({ page }) => {
  let popups = 0;
  page.on('popup', () => { popups += 1; });
  await page.goto('./');
  await openTool(page);
  await pickScene(page, /A place/);
  await page.getByPlaceholder(/castle on a hill/).fill('a quiet lake');
  await page.getByRole('link', { name: /Copy and open ChatGPT/ }).click();
  // Step 2 offers My past requests, so the dialog stays open here.
  await page.locator('dialog.aipic-dialog').getByRole('button', { name: /My past requests/ }).click();
  // Copying is broken now: the old command says no and there is no clipboard API.
  await page.evaluate(() => {
    document.execCommand = () => false;
    Object.defineProperty(navigator, 'clipboard', { value: undefined, configurable: true });
  });
  const row = page.locator('.aipic-history li').filter({ hasText: 'a quiet lake' });
  await row.getByRole('link', { name: /Copy again/ }).click();
  await expect(page.getByText('Press Ctrl+C to copy the words, then press the button again.')).toBeVisible();
  expect(popups).toBe(1); // only the first, successful tab
  const selected = await page.locator('textarea[aria-label="The saved words"]').evaluate((box) => box.value.slice(box.selectionStart, box.selectionEnd));
  expect(selected).toContain('a quiet lake');
});

test('an old character entry without picker answers opens with the defaults (review fix 9)', async ({ page }) => {
  await page.goto('./');
  await openTool(page);
  const dialog = page.locator('dialog.aipic-dialog');
  await page.getByRole('button', { name: /A character/ }).click();
  await dialog.getByLabel('Who is it?').fill('Zed');
  await page.getByRole('link', { name: /Copy and open ChatGPT/ }).click();
  // Put a pre-fix entry (no `character` field) at the top of this comic's list.
  await page.evaluate(() => {
    const raw = JSON.parse(localStorage.getItem('comic-studio:ai-requests'));
    const comics = raw.comics;
    const id = Object.keys(comics).find((key) => comics[key].some((entry) => entry.mode === 'character'));
    comics[id].unshift({ id: 'old-entry', at: Date.now(), mode: 'character', what: 'Old Zed', text: 'Old words' });
    localStorage.setItem('comic-studio:ai-requests', JSON.stringify(raw));
  });
  await page.locator('dialog.aipic-dialog').getByRole('button', { name: /My past requests/ }).click();
  const row = page.locator('.aipic-history li').filter({ hasText: 'Old Zed' });
  await row.getByRole('button', { name: /Change it/ }).click();
  await expect(dialog.getByLabel('Who is it?')).toHaveValue('Old Zed');
  await expect(dialog.getByLabel('Clothes', { exact: true })).toHaveValue('');
  await expect(dialog.getByLabel('Pose')).toHaveValue('standing');
  await expect(dialog.getByLabel('Style')).toHaveValue('cartoon');
});

test('an object asks for a 3D-looking picture of the chosen kind', async ({ page }) => {
  await page.goto('./');
  await openTool(page);
  await page.getByRole('button', { name: /An object/ }).click();
  for (const label of [/Cave/, /House or building/, /Tree or nature/, /Vehicle/, /Animal/, /Weapon or tool/, /Food/, /Other world item/]) {
    await expect(page.getByRole('button', { name: label })).toBeVisible();
  }
  await page.getByRole('button', { name: /Vehicle/ }).click();
  await expect(page.getByRole('button', { name: /Vehicle/ })).toHaveAttribute('aria-pressed', 'true');
  await page.getByLabel('What is it?').fill('a flying bus');
  const words = page.getByRole('textbox', { name: 'The words to give ChatGPT' });
  await expect(words).toHaveValue(/Please draw one vehicle for a kids' comic: a flying bus\./);
  await expect(words).toHaveValue(/Make it look 3D/);
  await expect(words).toHaveValue(/Plain white background/);
  const popup = page.waitForEvent('popup');
  await page.getByRole('link', { name: /Copy and open ChatGPT/ }).click();
  await (await popup).close();
  await page.getByRole('button', { name: /Back/ }).click();
  await page.getByRole('button', { name: /My past requests/ }).click();
  const row = page.locator('.aipic-history li').filter({ hasText: 'a flying bus' });
  await expect(row).toContainText('📦');
  await row.getByRole('button', { name: /Change it/ }).click();
  await expect(page.getByRole('button', { name: /Vehicle/ })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByLabel('What is it?')).toHaveValue('a flying bus');
});

test('startup keeps only the Drive PIN hash in the old AI key (review fix 11)', async ({ page }) => {
  const hash = 'b'.repeat(64);
  await page.addInitScript((value) => {
    localStorage.setItem('comic-studio:ai', JSON.stringify({ enabled: true, workerUrl: 'https://old.example', pinHash: value, appToken: 'secret' }));
  }, hash);
  await page.goto('./');
  const stored = await page.evaluate(() => JSON.parse(localStorage.getItem('comic-studio:ai')));
  expect(stored).toEqual({ pinHash: hash });
});

test('startup removes the old AI key when it holds no PIN hash (review fix 11)', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('comic-studio:ai', JSON.stringify({ enabled: false, workerUrl: 'https://old.example', appToken: 'secret' }));
  });
  await page.goto('./');
  expect(await page.evaluate(() => localStorage.getItem('comic-studio:ai'))).toBe(null);
});

test('when the browser will not copy, the child is told to press Ctrl+C and the tab stays shut', async ({ page }) => {
  await page.addInitScript(() => {
    document.execCommand = () => false;
    Object.defineProperty(navigator, 'clipboard', { value: undefined, configurable: true });
  });
  let popups = 0;
  page.on('popup', () => { popups += 1; });
  await page.goto('./');
  await openTool(page);
  await page.getByRole('button', { name: /A character/ }).click();
  await page.getByRole('link', { name: /Copy and open ChatGPT/ }).click();
  await expect(page.getByText('Press Ctrl+C to copy the words, then press the button again.')).toBeVisible();
  await expect(page.getByText(/Paste the words in ChatGPT/)).toBeHidden();
  expect(popups).toBe(0);
  // The words are selected, so one Ctrl+C copies them.
  const selected = await page.getByRole('textbox', { name: 'The words to give ChatGPT' }).evaluate((box) => box.value.slice(box.selectionStart, box.selectionEnd));
  expect(selected).toContain('made-up');
});

test('the whole loop: copy, ChatGPT opens, the dialog steps aside, Ctrl+V fills the chosen panel, one undo clears it', async ({ page }) => {
  await page.goto('./');
  await openTool(page);
  await pickScene(page, /A place/);
  // The cover has one panel; press it so the request and the paste agree.
  const panelButton = page.locator('dialog.aipic-dialog').getByRole('button', { name: '1', exact: true });
  await expect(panelButton).toHaveAttribute('aria-pressed', 'true');
  await panelButton.click();
  const popupPromise = page.waitForEvent('popup');
  await page.getByRole('link', { name: /Copy and open ChatGPT/ }).click();
  const popup = await popupPromise;
  await expect(page.getByRole('button', { name: /Done, back to my comic/ })).toBeVisible();
  await popup.close();
  // About 1.5 s later the dialog gets out of the way by itself.
  await expect(page.locator('dialog.aipic-dialog')).toBeHidden({ timeout: 6000 });
  await pastePicture(page);
  await expect(page.locator('#undo')).toHaveAttribute('title', 'Undo paste picture');
  // The picture landed inside the panel that was chosen, not on the page.
  await page.waitForTimeout(1500);
  const after = await savedComic(page);
  const pageWithPicture = after.pages.find((p) => p.objects.some((o) => o.type === 'image'));
  expect(pageWithPicture).toBeTruthy();
  const image = pageWithPicture.objects.find((o) => o.type === 'image');
  expect(image.panelId).toBe(pageWithPicture.panels[0].id);
  // One Undo takes it away (and its bytes with it).
  await page.locator('#undo').click();
  await page.waitForTimeout(1500);
  const undone = await savedComic(page);
  expect(undone.pages.some((p) => p.objects.some((o) => o.type === 'image'))).toBe(false);
});
