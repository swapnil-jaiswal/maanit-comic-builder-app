/* global document, getComputedStyle */
import { test, expect } from '@playwright/test';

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
  await page.getByRole('button', { name: /Whole page/ }).click();
  await expect(page.getByRole('textbox', { name: 'The words to give ChatGPT' })).toHaveValue(/Shape: tall/);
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

test('a character uses the My characters pickers', async ({ page }) => {
  await page.goto('./');
  await openTool(page);
  await page.getByRole('button', { name: /A character/ }).click();
  await page.getByLabel('Who is it?').fill('a friendly robot');
  await page.getByLabel('Pose').selectOption('waving');
  const words = page.getByRole('textbox', { name: 'The words to give ChatGPT' });
  await expect(words).toHaveValue(/friendly robot/);
  await expect(words).toHaveValue(/waving/);
  await expect(words).toHaveValue(/Plain white background/);
  await expect(page.getByText(/Add a pose/)).toBeVisible();
  const popup = page.waitForEvent('popup');
  await page.getByRole('link', { name: /Copy and open ChatGPT/ }).click();
  await (await popup).close();
  expect((await page.evaluate(() => globalThis.__copied))[0]).toContain('friendly robot');
  await expect(page.getByText(/My stuff and press ➕ New character from a picture/)).toBeVisible();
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
  await expect(words).toHaveValue(/^Please draw one vehicle for a kids' comic: a flying bus\./);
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

test('when the browser will not copy, the child is told to press Ctrl+C', async ({ page }) => {
  await page.addInitScript(() => {
    document.execCommand = () => false;
    Object.defineProperty(navigator, 'clipboard', { value: undefined, configurable: true });
  });
  await page.goto('./');
  await openTool(page);
  await page.getByRole('button', { name: /A character/ }).click();
  const popup = page.waitForEvent('popup');
  await page.getByRole('link', { name: /Copy and open ChatGPT/ }).click();
  await (await popup).close();
  await expect(page.getByText('Press Ctrl+C to copy the words, then open ChatGPT.')).toBeVisible();
  await expect(page.getByText(/Paste the words in ChatGPT/)).toBeHidden();
});
