/**
 * The published reader, named by hash, on a web host (security finding 3).
 *
 * The reader's policy used to allow any inline script; it now allows exactly
 * the one script the page was built with, by its sha256. The reader has to keep
 * working from a web host as well as from a file (e2e/reader-sounds.spec.js
 * reads one from file://), so this publishes the comic through the app, unpacks
 * the zip onto disk, serves it over http and turns a page in it. If the hash
 * were wrong the script would not run at all and the page would sit on page 1.
 */
import { test, expect } from '@playwright/test';
import { readFileSync, mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, extname, join } from 'node:path';
import { unzipSync } from 'fflate';

const TYPES = { '.html': 'text/html; charset=utf-8', '.jpg': 'image/jpeg', '.json': 'application/json', '.png': 'image/png' };

test('a published reader runs under its hash policy when served over http', async ({ page }) => {
  test.setTimeout(90000);
  // 1. Publish the comic through the app.
  await page.goto('./');
  await page.locator('#tools button[data-tool="publish"]').click();
  await expect(page.getByText('Anyone can view this')).toBeVisible();
  await page.locator('.publish-dialog').getByLabel(/Comic name/i).fill('Hash host test');
  await page.locator('.publish-dialog').getByLabel(/nickname/i).fill('MJ');
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: /Make the zip/ }).click(),
  ]);

  // 2. Unpack it onto disk, ready for a static server: a web host, not a file.
  const files = unzipSync(new Uint8Array(readFileSync(await download.path())));
  const names = Object.keys(files);
  const published = names[0].split('/')[0];
  const html = Buffer.from(files[`${published}/index.html`]).toString('utf8');
  expect(html).toMatch(/script-src 'sha256-[A-Za-z0-9+/=]+'/);
  expect(html).not.toContain("script-src 'unsafe-inline'");
  const root = mkdtempSync(join(tmpdir(), 'reader-host-'));
  for (const [name, bytes] of Object.entries(files)) {
    const target = join(root, ...name.split('/'));
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, Buffer.from(bytes));
  }

  const server = createServer((req, res) => {
    const file = join(root, decodeURIComponent((req.url || '/').split('?')[0]));
    if (!file.startsWith(root)) { res.writeHead(403).end(); return; }
    let body;
    try {
      body = readFileSync(file);
    } catch {
      res.writeHead(404).end();
      return;
    }
    res.writeHead(200, { 'Content-Type': TYPES[extname(file)] || 'application/octet-stream' });
    res.end(body);
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();

  try {
    const reader = await page.context().newPage();
    const errors = [];
    const violations = [];
    reader.on('pageerror', (e) => errors.push(e.message));
    await reader.addInitScript(() => {
      window.__violations = [];
      document.addEventListener('securitypolicyviolation', (e) => {
        window.__violations.push(`${e.violatedDirective} ${e.blockedURI}`);
      });
    });
    await reader.goto(`http://127.0.0.1:${port}/${published}/index.html`);
    await expect(reader.locator('#reader-count')).toHaveText(/Page 1 of \d+/);

    // The script really ran: Next turns the page. A blocked script does nothing,
    // so the counter would never leave page 1.
    const total = Number((await reader.locator('#reader-count').textContent()).match(/of (\d+)/)[1]);
    expect(total).toBeGreaterThan(1);
    await reader.getByRole('button', { name: /Next/ }).click();
    await expect(reader.locator('#reader-count')).toHaveText(`Page 2 of ${total}`);
    // The page pictures are served from the host and shown.
    await expect(reader.locator('#reader-page')).toHaveJSProperty('complete', true);

    violations.push(...await reader.evaluate(() => window.__violations));
    expect(violations).toEqual([]);
    expect(errors).toEqual([]);
    await reader.close();
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
