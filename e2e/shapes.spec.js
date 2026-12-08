/**
 * The New-comic shape chooser (page shapes piece 15, plan v2 section 5).
 *
 * A child starts a comic the way they always did — "📚 My comics", type a name,
 * "✨ Start a new comic" — and the same dialog now asks what shape the comic is:
 * three big cards, Tall picked to start with, moving with the arrow keys.
 *
 * The test drives the real buttons at 1366x768 and checks the comic itself: the
 * page canvas is drawn 16:9 for a Wide comic (within 1%), the Layout tool offers
 * the Wide layouts in order, Cancel leaves the current comic alone, the next
 * episode of a Wide comic is Wide again, and Change shape keeps a copy that My
 * comics lists with the shape in its title and that survives a reload.
 *
 * Google Drive is stubbed with page.route (the same way e2e/drive.spec.js does
 * it), so the last check proves the Drive panel of the same dialog still lists
 * comics after the chooser moved in. Nothing leaves the machine.
 */
import { test, expect } from '@playwright/test';
import { PAGE_SIZES } from '../src/format/shapes.js';

const SCOPE = 'https://www.googleapis.com/auth/drive.file';

const GIS_STUB = `window.google = { accounts: { oauth2: {
  initTokenClient: function (c) { return { requestAccessToken: function () {
    setTimeout(function () { c.callback({ access_token: 'test-token', expires_in: 3600, scope: '${SCOPE}', token_type: 'Bearer' }); }, 0);
  } }; },
  revoke: function (t, done) { window.__revoked = (window.__revoked || 0) + 1; if (done) done({ successful: true }); }
} } };`;

const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'GET, POST, PATCH, PUT, OPTIONS',
  'access-control-allow-headers': 'authorization, content-type, content-range, x-upload-content-type, x-upload-content-length',
  'access-control-expose-headers': 'location, range',
};

/**
 * A Drive with one folder and one comic on it, enough for "Open from Drive" to
 * list something. Only the calls the panel makes are answered.
 * @param {import('@playwright/test').Page} page
 */
async function stubDrive(page) {
  const FOLDER = 'application/vnd.google-apps.folder';
  const folder = (id, name, app) => ({
    id, name, mimeType: FOLDER, size: '0', version: '1',
    modifiedTime: '2026-12-06T09:00:00.000Z', appProperties: { app }, trashed: false,
  });
  const comic = {
    id: 'file1',
    name: 'Zoo Trip.comic',
    mimeType: 'application/zip',
    size: '1234',
    version: '1',
    modifiedTime: '2026-12-06T09:30:00.000Z',
    appProperties: { app: 'comic-studio', comicId: 'comic_zoo', updatedAt: '2026-12-06T09:30:00.000Z' },
    trashed: false,
  };
  const json = (route, status, body) => route.fulfill({
    status,
    headers: { ...CORS, 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  await page.route('https://accounts.google.com/gsi/client', (route) => route.fulfill({
    status: 200, contentType: 'text/javascript', body: GIS_STUB,
  }));
  await page.route('https://www.googleapis.com/**', (route) => {
    const req = route.request();
    const method = req.method();
    if (method === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS, body: '' });
    const url = new URL(req.url());
    const q = url.searchParams.get('q') || '';
    if (method === 'GET' && url.pathname === '/drive/v3/files') {
      if (q.includes(FOLDER)) return json(route, 200, { files: [folder('folder1', 'Comic Studio', 'comic-studio-folder')] });
      // "Is Drive newer than this comic?" must find nothing, so no question is
      // asked about a comic this stub never wrote.
      if (q.includes("key='comicId'")) return json(route, 200, { files: [] });
      return json(route, 200, { files: [comic] });
    }
    return json(route, 400, { error: { code: 400, message: `unexpected ${method} ${url.pathname}` } });
  });
}

/** Height over width of the page canvas as it is drawn on screen. */
async function canvasRatio(page) {
  const box = await page.locator('#stage canvas.lower-canvas').boundingBox();
  return box.height / box.width;
}

/** The drawn page keeps its shape within 1% (plan: no distortion). */
async function expectRatio(page, want) {
  await expect.poll(() => canvasRatio(page)).toBeGreaterThan(want * 0.99);
  await expect.poll(() => canvasRatio(page)).toBeLessThan(want * 1.01);
}

const TALL = PAGE_SIZES.tall.height / PAGE_SIZES.tall.width;
const WIDE = PAGE_SIZES.wide.height / PAGE_SIZES.wide.width;

/** Open "📚 My comics" and hand back the dialog. */
async function myComics(page) {
  const dialog = page.locator('#comics-dialog');
  if (!(await dialog.evaluate((d) => d.open))) await page.getByRole('button', { name: /My comics/ }).click();
  await expect(dialog).toBeVisible();
  return dialog;
}

/** Press the grown-up PIN and let Google say yes. */
async function connectDrive(page) {
  const dialog = await myComics(page);
  const block = dialog.locator('[data-drive]');
  await expect(block).toBeVisible();
  await block.getByRole('button', { name: /Connect Google Drive/ }).click();
  const pin = page.locator('dialog.grown-up-pin');
  await expect(pin.getByRole('heading', { name: /Set a grown-up PIN/ })).toBeVisible();
  await pin.locator('[data-new-pin]').fill('1234');
  await pin.locator('[data-again-pin]').fill('1234');
  await pin.locator('[data-ok]').click();
  await expect(block.getByRole('button', { name: /Save to Drive/ })).toBeVisible();
}

test('the chooser starts a Wide comic, moves with the arrow keys and keeps the comic on Cancel', async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));

  await page.goto('./');
  await expect.poll(() => page.locator('.page-thumb').count()).toBeGreaterThan(1);
  const startPages = await page.locator('.page-thumb').count();

  const dialog = await myComics(page);
  const chooser = dialog.locator('.choose-shape');
  await expect(chooser).toBeVisible();
  await expect(chooser.getByRole('heading', { name: /What shape is your comic/ })).toBeVisible();

  // Three cards, each at least 44 px tall, Tall picked to start with.
  const cards = chooser.locator('.choose-card');
  await expect(cards).toHaveCount(3);
  for (let i = 0; i < 3; i++) {
    const box = await cards.nth(i).boundingBox();
    expect(box.height).toBeGreaterThanOrEqual(44);
  }
  await expect(cards.nth(0)).toHaveAttribute('data-shape', 'tall');
  await expect(cards.nth(0)).toHaveAttribute('aria-pressed', 'true');
  await expect(cards.nth(1)).toHaveAttribute('aria-pressed', 'false');

  // The arrow keys move the choice: right twice to Square, left back to Wide.
  await cards.nth(0).focus();
  await page.keyboard.press('ArrowRight');
  await expect(cards.nth(1)).toHaveAttribute('aria-pressed', 'true');
  await expect(cards.nth(0)).toHaveAttribute('aria-pressed', 'false');
  await page.keyboard.press('ArrowRight');
  await expect(cards.nth(2)).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('ArrowLeft');
  await expect(cards.nth(1)).toHaveAttribute('aria-pressed', 'true');

  // A name and "✨ Start a new comic": a Wide comic, drawn 16:9.
  await dialog.getByLabel('New comic name').fill('Wide one');
  await dialog.getByRole('button', { name: /Start a new comic/ }).click();
  await expect(dialog).toBeHidden();
  await expect(page.locator('.page-thumb')).toHaveCount(1);
  await expectRatio(page, WIDE);

  // The Layout tool offers the Wide layouts, in reading order.
  await page.locator('#tools button[data-tool="layout"]').click();
  const labels = page.locator('.panels-choice');
  await expect(labels).toHaveCount(6);
  expect(await labels.allTextContents()).toEqual([
    '🌟 Splash', '1️⃣ 1', '2️⃣ 2 across', '3️⃣ 3 across', '3️⃣ 1 + 2', '4️⃣ 4',
  ]);
  await page.keyboard.press('Escape');

  // Cancel picks a shape and then changes nothing: the comic is still Wide.
  const again = await myComics(page);
  const againCards = again.locator('.choose-card');
  await againCards.nth(2).click();
  await expect(againCards.nth(2)).toHaveAttribute('aria-pressed', 'true');
  await again.getByLabel('New comic name').fill('Never made');
  await again.locator('.choose-cancel').click();
  await expect(again).toBeHidden();
  await expect(page.locator('.page-thumb')).toHaveCount(1);
  await expectRatio(page, WIDE);

  // The next episode starts Wide too, not back at Tall.
  const third = await myComics(page);
  await expect(third.locator('.choose-card').nth(0)).toHaveAttribute('aria-pressed', 'true');
  await third.getByRole('button', { name: /Next episode/ }).click();
  await expect(third).toBeHidden();
  await expect(page.locator('.page-thumb')).toHaveCount(1);
  await expectRatio(page, WIDE);
  await expect(page.locator('#status')).toHaveText(/"Wide one 2" started with the same characters./);

  expect(errors).toEqual([]);
  expect(startPages).toBeGreaterThan(1);
});

test('Change shape keeps a copy that My comics lists, and it survives a reload', async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));

  await page.goto('./');
  await expect.poll(() => page.locator('.page-thumb').count()).toBeGreaterThan(1);

  // A Wide comic, made with the chooser.
  const dialog = await myComics(page);
  await dialog.getByLabel('New comic name').fill('Space Cats');
  await dialog.locator('.choose-card[data-shape="wide"]').click();
  await dialog.getByRole('button', { name: /Start a new comic/ }).click();
  await expect(page.locator('.page-thumb')).toHaveCount(1);
  await expectRatio(page, WIDE);

  // Change shape to Tall, with the copy ticked (it starts ticked).
  await page.locator('#tools button', { hasText: 'Change shape' }).click();
  const shapes = page.locator('dialog.shapes-dialog');
  await expect(shapes).toBeVisible();
  await shapes.locator('.shape-card[data-shape="tall"]').click();
  await expect(shapes.locator('.shapes-keep-copy')).toBeChecked();
  await shapes.locator('.shapes-change').click();
  await expect(shapes).toBeHidden();
  await expect(page.locator('#status')).toHaveText("Changed to Tall. Press ↩️ Undo if you don't like it.");
  await expectRatio(page, TALL);

  // The old Wide comic is safe in My comics, named after its shape.
  const after = await myComics(page);
  await expect(after.getByRole('button', { name: /📖 Space Cats \(Wide\)/ })).toBeVisible();
  // The comic being worked on is Tall now, and the copy is a different comic.
  await expect(after.getByRole('button', { name: /📖 Space Cats$/ })).toHaveCount(0);
  await after.getByRole('button', { name: 'Close' }).click();
  await expect(after).toBeHidden();

  // It is really saved: after a reload, the copy is still listed.
  await page.reload();
  const recover = page.locator('#recover-dialog');
  await expect(recover).toBeVisible();
  await recover.getByRole('button', { name: 'Yes, open it' }).click();
  await expect(page.locator('.page-thumb')).toHaveCount(1);
  await expectRatio(page, TALL);
  const reopened = await myComics(page);
  await expect(reopened.getByRole('button', { name: /📖 Space Cats \(Wide\)/ })).toBeVisible();

  expect(errors).toEqual([]);
});

test('the Drive panel of the same dialog still lists comics', async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.addInitScript(() => { globalThis.__COMIC_DRIVE_TEST_CLIENT_ID__ = 'e2e.apps.googleusercontent.com'; });
  await stubDrive(page);

  await page.goto('./');
  await expect.poll(() => page.locator('.page-thumb').count()).toBeGreaterThan(1);

  // Make a comic through the chooser, so the chooser's own buttons are in play.
  const dialog = await myComics(page);
  await dialog.getByLabel('New comic name').fill('Drive check');
  await dialog.locator('.choose-card[data-shape="wide"]').click();
  await dialog.getByRole('button', { name: /Start a new comic/ }).click();
  await expect(page.locator('.page-thumb')).toHaveCount(1);

  await connectDrive(page);
  const block = page.locator('#comics-dialog [data-drive]');
  await block.getByRole('button', { name: /Open from Drive/ }).click();
  const entries = block.locator('[data-drive-list] button.drive-open');
  await expect(entries).toHaveCount(1);
  await expect(entries.first()).toContainText('📖 Zoo Trip');

  expect(errors).toEqual([]);
});
