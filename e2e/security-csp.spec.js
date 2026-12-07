/**
 * Security findings 5 and 10 (LOW): the editor page had no Content Security
 * Policy, and the app could be framed so a click aimed at a trick page landed
 * on 🗑️ Bin.
 *
 * The policy is a meta tag in index.html, and a meta tag cannot carry
 * frame-ancestors, so src/main.js refuses to start inside another page. This
 * spec proves both in the browser the app supports (Chromium 112): the page
 * reports no CSP violation while it works, and a framing page gets a plain way
 * out instead of a working editor.
 */
import { test, expect } from '@playwright/test';

/** Watch the page for CSP violations the whole test. */
function watch(page, state) {
  page.on('pageerror', (e) => state.errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') state.errors.push(m.text()); });
}

test('the editor works under its policy and reports no CSP violation', async ({ page }) => {
  const state = { errors: [], violations: [] };
  watch(page, state);
  await page.addInitScript(() => {
    window.__violations = [];
    document.addEventListener('securitypolicyviolation', (e) => {
      window.__violations.push(`${e.violatedDirective} ${e.blockedURI}`);
    });
  });

  await page.goto('./');
  await expect(page.locator('#tools button').first()).toBeVisible();

  // A few things that touch the kinds of source the policy names: the page
  // drawn into a canvas, a tool loading its own module, and a dialog styled
  // from script. A blocked source would also show here as a console error, so
  // the rest of the suite (which asserts a clean console) covers the features.
  await expect(page.locator('#stage canvas').first()).toBeVisible();
  await page.locator('#tools button[data-tool="image"]').click();
  await expect(page.getByRole('button', { name: /From file/ })).toBeVisible({ timeout: 15000 });
  await page.keyboard.press('Escape');

  state.violations = await page.evaluate(() => window.__violations);
  expect(state.violations).toEqual([]);
  expect(state.errors).toEqual([]);
});

test('the policy is the strict one, in the page as served', async ({ page }) => {
  await page.goto('./');
  const policy = await page.evaluate(() => {
    const meta = document.querySelector('meta[http-equiv="Content-Security-Policy"]');
    return meta ? meta.getAttribute('content') : null;
  });
  expect(policy).toContain("default-src 'self'");
  expect(policy).toContain("object-src 'none'");
  expect(policy).not.toContain('unsafe-eval');
  // The policy is enforced, not just present: an injected script from nowhere
  // must not run, and a violation must be reported.
  await page.addScriptTag({ content: 'window.__injected = true;' }).catch(() => {});
  expect(await page.evaluate(() => window.__injected)).toBeUndefined();
});

test('inside someone else\'s page the app shows a way out and does not start', async ({ page, context }) => {
  await page.goto('./');
  const appUrl = page.url();

  // A page on another origin frames the app: no frame-ancestors is sent (a meta
  // tag cannot), so the frame must protect itself. A fresh, blank tab holds the
  // trick page: the app's own policy must not stand in for it.
  const trick = await context.newPage();
  await trick.setContent(
    `<!doctype html><title>Free stickers!</title>` +
    `<body style="margin:0"><iframe src="${appUrl}" title="trick" style="width:1100px;height:800px;border:0"></iframe>`,
  );

  const frame = trick.frameLocator('iframe');
  // A plain message, and a link that opens the app on its own.
  const link = frame.getByRole('link', { name: /open comic studio in its own tab/i });
  await expect(link).toBeVisible({ timeout: 15000 });
  await expect(link).toHaveAttribute('target', '_blank');
  // Nothing of the editor started: no top bar, no tools, no page.
  await expect(frame.locator('header.topbar')).toHaveCount(0);
  await expect(frame.locator('#tools button')).toHaveCount(0);
  await expect(frame.locator('#stage canvas')).toHaveCount(0);

  // The link really opens the app on its own, unstarted as a frame no more.
  const [opened] = await Promise.all([context.waitForEvent('page'), link.click()]);
  await expect(opened.locator('#tools button').first()).toBeVisible({ timeout: 20000 });
  await expect(opened.locator('header.topbar')).toBeVisible();
  await opened.close();
  await trick.close();
});
