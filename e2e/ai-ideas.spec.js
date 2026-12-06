/* global getComputedStyle */
import { test, expect } from '@playwright/test';

async function openTool(page) {
  await page.goto('./');
  await page.locator('.page-add').click();
  await page.locator('#tools button[data-tool="ai-picture"]').click();
  const dialog = page.locator('dialog.aipic-dialog');
  await expect(dialog).toBeVisible();
  return dialog;
}

test('the ideas row fills the words box with a place, and the buttons are big enough', async ({ page }) => {
  const dialog = await openTool(page);

  await dialog.getByRole('button', { name: '💡 Ideas' }).click();
  const cave = dialog.getByRole('button', { name: 'Crystal cave' });

  // Every button a child can see, ideas included, is easy to hit.
  const sizes = await dialog.evaluate((d) => [...d.querySelectorAll('button, a.aipic-btn')]
    .filter((b) => b.offsetParent !== null)
    .map((b) => ({ text: b.textContent, height: b.getBoundingClientRect().height, font: getComputedStyle(b).fontSize })));
  expect(sizes.length).toBeGreaterThan(20);
  for (const s of sizes) {
    expect(s.height, s.text).toBeGreaterThanOrEqual(44);
    expect(s.font, s.text).toBe('18px');
  }

  await expect(cave).toBeVisible();
  await cave.click();

  const words = page.getByRole('textbox', { name: 'The words to give ChatGPT' });
  await expect(words).toHaveValue(/a crystal cave with glowing blue and purple crystals/);
  // The realism sentence is still last, exactly as for words the child types.
  await expect(words).toHaveValue(/Soft natural light from one side, clear depth with a near, middle and far part/);
  await expect(dialog.getByPlaceholder(/castle on a hill/)).toHaveValue(/a crystal cave/);
});

test('light and camera are buttons that add their words, and a thing picks its kind', async ({ page }) => {
  const dialog = await openTool(page);
  await dialog.getByRole('button', { name: 'A scene' }).click();
  await dialog.getByRole('button', { name: '🏞️ A place' }).click();
  const words = page.getByRole('textbox', { name: 'The words to give ChatGPT' });
  await expect(words).not.toHaveValue(/Cave light/);
  await expect(dialog.getByRole('button', { name: '☀️ Day' })).toHaveAttribute('aria-pressed', 'false');

  const caveLight = dialog.getByRole('button', { name: '🔥 Cave glow' });
  await caveLight.click();
  await expect(caveLight).toHaveAttribute('aria-pressed', 'true');
  await expect(words).toHaveValue(/Cave light, a warm glow from a fire inside the cave/);

  const above = dialog.getByRole('button', { name: '⬆️ From above' });
  await above.click();
  await expect(above).toHaveAttribute('aria-pressed', 'true');
  await expect(words).toHaveValue(/Camera from above, looking a little down at the action/);

  // A thing from the ideas row fills the box and the kind.
  await dialog.getByRole('button', { name: '⬅️ Back' }).click();
  await dialog.getByRole('button', { name: '💡 Ideas' }).click();
  await dialog.getByRole('button', { name: 'Treasure chest' }).click();
  await expect(dialog.getByLabel('What is it?')).toHaveValue(/a wooden treasure chest/);
  await expect(dialog.getByRole('button', { name: /Other world item/ })).toHaveAttribute('aria-pressed', 'true');
  await expect(words).toHaveValue(/for a kids' comic: a wooden treasure chest with dark metal bands/);
  await expect(words).not.toHaveValue(/Cave light/);
});
