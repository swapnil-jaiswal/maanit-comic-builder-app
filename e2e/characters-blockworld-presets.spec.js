import { test, expect } from '@playwright/test';

// Acceptance test for the block-world presets. It needs piece 1 (format +
// 47 base parts), piece 2 (this renderer) and piece 4 (expressions) merged:
// on the renderer branch alone there is no art to draw and no pack to load,
// so only `npx playwright test --list` is expected to work.
const PRESETS = ['Tavi', 'Nira', 'Bonto', 'Pipglint', 'Wickmoss', 'Prismback'];
const EXPRESSIONS = ['😢 Sad', '😠 Angry', '😮 Surprised'];

test('the six block-world presets stand on a page and change expression', async ({ page }) => {
  const errors = [];
  const missing = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('response', (r) => { if (r.url().includes('/packs/') && r.status() >= 400) missing.push(r.url()); });
  await page.goto('./');

  // Add a character from the library; the new one is selected afterwards.
  const add = async (name) => {
    await page.locator('#tools button[data-tool="character"]').click();
    const library = page.getByRole('dialog', { name: 'Add a character' });
    await expect(library).toBeVisible();
    const button = library.getByRole('button', { name: `🧍 ${name}`, exact: true });
    await expect(button).toBeVisible();
    await button.click();
    await expect(library).toBeHidden();
    await expect(page.getByRole('button', { name: EXPRESSIONS[0] })).toBeVisible();
  };

  // The library shows the blocky starters first, then the block-world six.
  await page.locator('#tools button[data-tool="character"]').click();
  const order = await page.getByRole('dialog', { name: 'Add a character' }).getByRole('button').allTextContents();
  const names = order.map((t) => t.replace('🧍', '').trim());
  expect(names.indexOf('JJ')).toBeLessThan(names.indexOf('Tavi'));
  expect(names.slice(names.indexOf('Tavi'), names.indexOf('Tavi') + 6)).toEqual(PRESETS);

  const setExpression = async (name, label) => {
    const button = page.getByRole('button', { name: label, exact: true });
    await expect(button).toBeVisible();
    await button.click();
    await expect(button).toHaveAttribute('aria-pressed', 'true');
    await page.waitForTimeout(200);
    return name;
  };

  // Tavi first, so its expression bar is up right after it is placed.
  await page.getByRole('dialog', { name: 'Add a character' }).getByRole('button', { name: 'Close' }).click();
  await add('Tavi');
  for (const label of EXPRESSIONS) await setExpression('Tavi', label);

  await add('Pipglint');
  for (const label of EXPRESSIONS) await setExpression('Pipglint', label);

  for (const name of ['Nira', 'Bonto', 'Wickmoss', 'Prismback']) await add(name);

  // Click away from the selection so nothing is highlighted in the shot.
  await page.locator('#stage').click({ position: { x: 20, y: 20 } });
  await page.waitForTimeout(600);
  await page.screenshot({ path: 'test-results/bw-presets.png' });

  expect(missing).toEqual([]);
  expect(errors).toEqual([]);
});
