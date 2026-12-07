/**
 * The camera under the editor's Content Security Policy (security finding 5).
 *
 * The camera is the one feature that starts a media stream; the policy names
 * media-src and blob:, and this proves a real getUserMedia stream still opens
 * and flows with the strict policy in place. Chromium's own fake device stands
 * in for a webcam, so no permission box and no hardware is involved.
 *
 * It launches its own browser, because the fake device is a launch flag and the
 * suite's shared browser is already running by the time this file starts.
 */
import { test, expect, chromium } from '@playwright/test';

test('a camera picture still starts and flows', async () => {
  const browser = await chromium.launch({
    executablePath: process.env.PW_CHROMIUM,
    args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'],
  });
  try {
    const context = await browser.newContext();
    await context.grantPermissions(['camera']);
    const page = await context.newPage();
    const errors = [];
    const violations = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    await page.addInitScript(() => {
      window.__violations = [];
      document.addEventListener('securitypolicyviolation', (e) => {
        window.__violations.push(`${e.violatedDirective} ${e.blockedURI}`);
      });
    });

    const { baseURL } = test.info().project.use;
    await page.goto(new URL('.', baseURL).href);
    await page.locator('#tools button[data-tool="image"]').click();
    await page.getByRole('button', { name: /Camera/ }).click();
    await expect(page.locator('video.images-video')).toBeVisible({ timeout: 15000 });
    await expect(page.getByText('Take a picture')).toBeVisible();
    // The stream is asked for after the heading shows, so wait for it to flow.
    await expect.poll(async () => page.evaluate(() => {
      const video = document.querySelector('video.images-video');
      return Boolean(video && video.srcObject && video.srcObject.getVideoTracks().length);
    }), { timeout: 15000 }).toBe(true);

    violations.push(...await page.evaluate(() => window.__violations));
    expect(violations).toEqual([]);
    expect(errors).toEqual([]);
  } finally {
    await browser.close();
  }
});
