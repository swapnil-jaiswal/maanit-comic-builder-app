/**
 * The home-screen app, in the browser's own words.
 *
 * The manifest and its icons are plain files, so most of this spec asks the
 * server for them and checks what a browser would check: a name, a standalone
 * display, a start URL in scope, and 192 and 512 pixel PNG icons, one of them
 * maskable. The last test asks Chromium itself whether it would offer to
 * install the app, and fails on anything it complains about other than the
 * throwaway profile Playwright starts in (which Chrome always reports as
 * incognito, on any site).
 *
 * The manifest link in index.html is piece mob-shell's job. Until that lands,
 * this spec adds the link itself, so the manifest and icons can be proved now;
 * once the real link is there the spec leaves it alone.
 */
import { test, expect } from '@playwright/test';

/* The page-side snippets below run in the browser; the spec file itself is not
   covered by the browser globals in eslint.config.js. */
/* global document, navigator, setTimeout, URL */

/** Poll a page-side expression; the app's CSP forbids eval, so no waitForFunction. */
async function until(page, expression, timeout = 60000, step = 500) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    const answer = await page.evaluate(expression).catch(() => false);
    if (answer) return true;
    await new Promise((resolve) => setTimeout(resolve, step));
  }
  return false;
}

/** The site's folder, as an absolute URL, from the page that just loaded. */
function siteRoot(page) {
  return new URL('./', page.url()).href;
}

test('the manifest is served with what a home screen needs', async ({ page, request }) => {
  await page.goto('./');
  const url = `${siteRoot(page)}manifest.webmanifest`;
  const response = await request.get(url);
  expect(response.status()).toBe(200);
  const manifest = await response.json();

  expect(manifest.name).toBe('Comic Studio');
  expect(manifest.short_name).toBe('Comic Studio');
  expect(manifest.display).toBe('standalone');
  // Relative, so the same file is right at / and at /mj-comic-studio/.
  expect(manifest.start_url).toBe('./');
  expect(manifest.scope).toBe('./');
  expect(manifest.theme_color).toMatch(/^#[0-9a-f]{6}$/i);
  expect(manifest.background_color).toMatch(/^#[0-9a-f]{6}$/i);
});

test('every icon in the manifest downloads at the size it claims', async ({ page, request }) => {
  await page.goto('./');
  const root = siteRoot(page);
  const manifest = await (await request.get(`${root}manifest.webmanifest`)).json();
  expect(manifest.icons.length).toBeGreaterThanOrEqual(3);
  for (const icon of manifest.icons) {
    const response = await request.get(new URL(icon.src, `${root}manifest.webmanifest`).href);
    expect(response.status(), icon.src).toBe(200);
    expect(response.headers()['content-type']).toContain('image/png');
    const bytes = await response.body();
    expect([...bytes.subarray(0, 8)], icon.src).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    expect(`${bytes.readUInt32BE(16)}x${bytes.readUInt32BE(20)}`, icon.src).toBe(icon.sizes);
  }
  // The Apple touch icon iOS reads; the shell links to it with apple-touch-icon.
  const apple = await request.get(`${root}icons/apple-touch-icon-180.png`);
  expect(apple.status()).toBe(200);
  const appleBytes = await apple.body();
  expect(appleBytes.readUInt32BE(16)).toBe(180);
});

test('offline mode keeps the manifest and the icons', async ({ page, request }) => {
  await page.goto('./');
  const root = siteRoot(page);
  const worker = await (await request.get(`${root}sw.js`)).text();
  const manifest = await (await request.get(`${root}manifest.webmanifest`)).json();
  // The precache list is written into sw.js at build time as site paths, each
  // starting with the site's base path.
  expect(worker).toContain(new URL('manifest.webmanifest', root).pathname);
  for (const icon of manifest.icons) {
    expect(worker, icon.src).toContain(new URL(icon.src, `${root}manifest.webmanifest`).pathname);
  }
});

test('Chromium says the app can be installed', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'only Chromium installs web apps');

  // Until mob-shell links the manifest from index.html, add the link the app
  // will have; a duplicate would make Chromium pick the first, so only add one.
  await page.addInitScript(() => {
    document.addEventListener('DOMContentLoaded', () => {
      if (document.querySelector('link[rel="manifest"]')) return;
      const link = document.createElement('link');
      link.rel = 'manifest';
      link.href = './manifest.webmanifest';
      document.head.append(link);
    });
  });

  await page.goto('./');
  // The service worker must be in charge: an installable app has to work offline.
  const controlled = await until(page, () => Boolean(navigator.serviceWorker && navigator.serviceWorker.controller));
  expect(controlled, 'the service worker controls the page').toBe(true);

  const client = await page.context().newCDPSession(page);
  const manifest = await client.send('Page.getAppManifest');
  expect(manifest.url).toContain('manifest.webmanifest');
  // Chromium parsed the file itself; an unreadable or invalid one shows here.
  expect(manifest.errors).toEqual([]);
  const parsed = JSON.parse(manifest.data);
  expect(parsed.name).toBe('Comic Studio');
  expect(parsed.display).toBe('standalone');
  expect(parsed.icons.length).toBeGreaterThanOrEqual(2);

  const { installabilityErrors } = await client.send('Page.getInstallabilityErrors');
  // A throwaway Playwright profile is always "incognito", on every site; every
  // other id (no-manifest, not-offline-capable, manifest-display, ...) is real.
  const real = installabilityErrors.map((error) => error.errorId).filter((id) => id !== 'in-incognito');
  expect(real).toEqual([]);
});
