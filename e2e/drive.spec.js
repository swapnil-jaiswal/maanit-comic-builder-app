/**
 * Google Drive sync in the browser (piece D). Google's sign-in script and the
 * Drive API are stubbed with page.route, so nothing leaves the machine. Two
 * browser contexts sharing one stub Drive play the two laptops.
 */
import { test, expect } from '@playwright/test';

const SCOPE = 'https://www.googleapis.com/auth/drive.file';
const TOKEN = 'test-token';

const GIS_STUB = `window.google = { accounts: { oauth2: {
  initTokenClient: function (c) { return { requestAccessToken: function () {
    setTimeout(function () { c.callback({ access_token: '${TOKEN}', expires_in: 3600, scope: '${SCOPE}', token_type: 'Bearer' }); }, 0);
  } }; },
  revoke: function (t, done) { window.__revoked = (window.__revoked || 0) + 1; if (done) done({ successful: true }); }
} } };`;

const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'GET, POST, PATCH, PUT, OPTIONS',
  'access-control-allow-headers': 'authorization, content-type, content-range, x-upload-content-type, x-upload-content-length',
  'access-control-expose-headers': 'location, range',
};

/** A tiny Drive v3 in a Map, shared by every context in a test. */
function stubDrive() {
  const files = new Map();
  const sessions = new Map();
  let next = 1;
  let clock = Date.now();
  let requests = 0;
  const stamp = () => new Date((clock = Math.max(clock + 1000, Date.now()))).toISOString();
  const pick = (f) => ({ id: f.id, name: f.name, mimeType: f.mimeType, size: String(f.bytes.length), version: String(f.version), modifiedTime: f.modifiedTime, appProperties: { ...f.appProperties } });
  const json = (route, status, body, headers = {}) => route.fulfill({ status, headers: { ...CORS, 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });
  function matches(f, q) {
    if (/trashed=false/.test(q) && f.trashed) return false;
    const mime = /mimeType='([^']+)'/.exec(q);
    if (mime && f.mimeType !== mime[1]) return false;
    const parent = /'([^']+)' in parents/.exec(q);
    if (parent && !f.parents.includes(parent[1])) return false;
    const re = /appProperties has \{ key='([^']+)' and value='([^']*)' \}/g;
    let m;
    while ((m = re.exec(q))) if (f.appProperties[m[1]] !== m[2]) return false;
    return true;
  }
  async function handle(route) {
    const req = route.request();
    const method = req.method();
    if (method === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS, body: '' });
    requests += 1;
    const headers = req.headers();
    if (headers.authorization !== `Bearer ${TOKEN}`) return json(route, 401, { error: { code: 401 } });
    const u = new URL(req.url());
    const path = u.pathname;
    if (method === 'GET' && path === '/drive/v3/files') {
      const q = u.searchParams.get('q') || '';
      const list = [...files.values()].filter((f) => matches(f, q)).sort((a, b) => (a.modifiedTime < b.modifiedTime ? 1 : -1));
      return json(route, 200, { files: list.map(pick) });
    }
    if (method === 'POST' && path === '/drive/v3/files') {
      const meta = JSON.parse(req.postData() || '{}');
      const id = `f${next++}`;
      files.set(id, { id, name: meta.name, mimeType: meta.mimeType, parents: meta.parents || [], appProperties: meta.appProperties || {}, version: 1, modifiedTime: stamp(), bytes: Buffer.alloc(0) });
      return json(route, 200, pick(files.get(id)));
    }
    const one = /^\/drive\/v3\/files\/([^/]+)$/.exec(path);
    if (method === 'GET' && one) {
      const f = files.get(one[1]);
      if (!f) return json(route, 404, { error: { code: 404 } });
      if (u.searchParams.get('alt') === 'media') return route.fulfill({ status: 200, headers: { ...CORS, 'content-type': 'application/zip' }, body: f.bytes });
      return json(route, 200, pick(f));
    }
    const upOld = /^\/upload\/drive\/v3\/files\/([^/]+)$/.exec(path);
    if (((method === 'POST' && path === '/upload/drive/v3/files') || (method === 'PATCH' && upOld)) && u.searchParams.get('uploadType') === 'resumable') {
      const meta = JSON.parse(req.postData() || '{}');
      const sid = `s${next++}`;
      sessions.set(sid, { fileId: upOld ? upOld[1] : null, meta, size: Number(headers['x-upload-content-length']), got: [], received: 0 });
      return route.fulfill({ status: 200, headers: { ...CORS, location: `https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&upload_id=${sid}` }, body: '' });
    }
    if (method === 'PUT' && path === '/upload/drive/v3/files' && u.searchParams.get('upload_id')) {
      const s = sessions.get(u.searchParams.get('upload_id'));
      if (!s) return json(route, 404, { error: { code: 404 } });
      const range = headers['content-range'] || '';
      if (!/^bytes \*\//.test(range)) {
        // Playwright 1.32.3 hands back a null body for a Blob. The Content-Range
        // header still says how much arrived (`bytes start-end/total`), so the
        // upload can progress; `bytes */total` is a status query, not data.
        const part = req.postDataBuffer();
        if (part && part.length) {
          s.got.push(part);
          s.received += part.length;
        } else {
          const span = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(range);
          if (span) s.received = Math.max(s.received, Number(span[2]) + 1);
        }
      }
      if (s.received < s.size) {
        return route.fulfill({ status: 308, headers: { ...CORS, ...(s.received ? { range: `bytes=0-${s.received - 1}` } : {}) }, body: '' });
      }
      let f = s.fileId ? files.get(s.fileId) : null;
      if (!f) {
        const id = `f${next++}`;
        f = { id, name: s.meta.name, mimeType: s.meta.mimeType, parents: s.meta.parents || [], appProperties: {}, version: 0, modifiedTime: '', bytes: Buffer.alloc(0) };
        files.set(id, f);
      }
      f.name = s.meta.name || f.name;
      f.appProperties = { ...f.appProperties, ...(s.meta.appProperties || {}) };
      f.bytes = Buffer.concat(s.got);
      f.version += 1;
      f.modifiedTime = stamp();
      return json(route, 200, pick(f));
    }
    return json(route, 400, { error: { code: 400, message: `unexpected ${method} ${path}` } });
  }
  const comics = () => [...files.values()].filter((f) => f.appProperties.app === 'comic-studio');
  const folder = () => [...files.values()].find((f) => f.appProperties.app === 'comic-studio-folder');
  return { files, handle, comics, folder, requests: () => requests };
}

/** A laptop: a page with Google stubbed and a test client id. */
async function laptop(context, drive, { clientId = 'e2e.apps.googleusercontent.com', page: given = null } = {}) {
  const page = given || await context.newPage();
  page.errors = [];
  page.on('pageerror', (e) => page.errors.push(e.message));
  // How many times this tab has fetched Google's sign-in script.
  page.gsi = 0;
  await page.addInitScript((id) => { if (id) globalThis.__COMIC_DRIVE_TEST_CLIENT_ID__ = id; }, clientId);
  await page.route('https://accounts.google.com/gsi/client', (route) => {
    page.gsi += 1;
    return route.fulfill({ status: 200, contentType: 'text/javascript', body: GIS_STUB });
  });
  await page.route('https://www.googleapis.com/**', (route) => drive.handle(route));
  await page.goto('./');
  await expect.poll(() => page.locator('.page-thumb').count()).toBeGreaterThan(0);
  return page;
}

const comicsDialog = (page) => page.locator('#comics-dialog');
const driveBlock = (page) => page.locator('[data-drive]');

async function openMyComics(page) {
  if (!(await comicsDialog(page).evaluate((d) => d.open))) await page.getByRole('button', { name: /My comics/ }).click();
  await expect(comicsDialog(page)).toBeVisible();
}

async function closeMyComics(page) {
  await comicsDialog(page).getByRole('button', { name: 'Close' }).click();
  await expect(comicsDialog(page)).toBeHidden();
}

async function newComic(page, name) {
  await openMyComics(page);
  await page.getByLabel('New comic name').fill(name);
  await page.getByRole('button', { name: /Start a new comic/ }).click();
  await expect(page.locator('.page-thumb')).toHaveCount(1);
}

/** First connect on a laptop: set the grown-up PIN, then Google says yes. */
async function connect(page) {
  await openMyComics(page);
  const button = driveBlock(page).getByRole('button', { name: /Connect Google Drive/ });
  await expect(button).toBeEnabled();
  await button.click();
  const pin = page.locator('dialog.grown-up-pin');
  await expect(pin.getByRole('heading', { name: /Set a grown-up PIN/ })).toBeVisible();
  await pin.locator('[data-new-pin]').fill('1234');
  await pin.locator('[data-again-pin]').fill('1234');
  await pin.locator('[data-ok]').click();
  await expect(driveBlock(page).getByRole('button', { name: /Save to Drive/ })).toBeVisible();
}

async function saveToDrive(page) {
  await openMyComics(page);
  await driveBlock(page).getByRole('button', { name: /Save to Drive/ }).click();
}

async function openFromDrive(page, title) {
  await openMyComics(page);
  await driveBlock(page).getByRole('button', { name: /Open from Drive/ }).click();
  await driveBlock(page).locator('[data-drive-list] button', { hasText: title }).first().click();
}

async function addPage(page) {
  const before = await page.locator('.page-thumb').count();
  await page.locator('.page-add').click();
  await expect(page.locator('.page-thumb')).toHaveCount(before + 1);
  await page.waitForTimeout(1500); // let the auto-save settle
}

// A Playwright page is automated (navigator.webdriver), so without a test id
// it gets no client id: this is what every other spec sees.
test('with no client id the Drive block stays hidden and Google is never asked', async ({ page }) => {
  let googleCalls = 0;
  await page.route('https://accounts.google.com/**', (route) => { googleCalls += 1; return route.abort(); });
  await page.route('https://www.googleapis.com/**', (route) => { googleCalls += 1; return route.abort(); });
  await page.goto('./');
  await expect.poll(() => page.locator('.page-thumb').count()).toBeGreaterThan(0);
  await page.getByRole('button', { name: /My comics/ }).click();
  await expect(page.locator('#comics-dialog')).toBeVisible();
  await expect(page.locator('[data-drive]')).toBeHidden();
  expect(googleCalls).toBe(0);
});

test('a grown-up sets a PIN and connects; the comic is saved to Drive; no token is stored', async ({ page, context }) => {
  const drive = stubDrive();
  page = await laptop(context, drive);
  await newComic(page, 'Space Cats');
  await openMyComics(page);
  await expect(driveBlock(page)).toBeVisible();
  await expect(driveBlock(page).getByRole('button', { name: /Save to Drive/ })).toBeHidden();
  await connect(page);
  await expect(driveBlock(page)).toContainText('Not on Drive yet');
  const box = await driveBlock(page).getByRole('button', { name: /Save to Drive/ }).boundingBox();
  expect(box.height).toBeGreaterThanOrEqual(48);
  await saveToDrive(page);
  await expect(driveBlock(page)).toContainText('Saved to Drive ✓');
  await expect(driveBlock(page)).toContainText(/Last saved to Drive: today/, { timeout: 5000 });
  expect(drive.comics().length).toBe(1);
  expect(drive.comics()[0].name).toBe('Space Cats.comic');
  expect(drive.comics()[0].appProperties.comicId).toBeTruthy();
  const stored = await page.evaluate(() => JSON.stringify({ ...localStorage }) + JSON.stringify({ ...sessionStorage }) + document.documentElement.outerHTML);
  expect(stored).not.toContain('test-token');
  expect(stored).toContain('comic-studio:grown-up-pin');
  expect(page.errors).toEqual([]);
});

test('the Drive block says where the comic is saved, with a link to the folder', async ({ page, context }) => {
  const drive = stubDrive();
  page = await laptop(context, drive);
  await newComic(page, 'Space Cats');
  await connect(page);

  const where = driveBlock(page).locator('[data-drive-where]');
  // Nothing is stored about a folder yet, so there is no line to show: no
  // Google request is made just to find out where the comics are.
  await expect(where).toBeHidden();

  await saveToDrive(page);
  await expect(driveBlock(page)).toContainText('Saved to Drive ✓');
  const asked = drive.requests();
  const folder = drive.folder();
  expect(folder.name).toBe('Comic Studio');
  const href = `https://drive.google.com/drive/folders/${folder.id}`;

  await expect(where).toBeVisible();
  // The line comes from what this laptop stored; showing it asks Google nothing.
  expect(drive.requests()).toBe(asked);
  await expect(where).toContainText('Saved to: My Drive > Comic Studio');
  const link = where.getByRole('link', { name: 'Open in Drive' });
  await expect(link).toHaveAttribute('href', href);
  await expect(link).toHaveAttribute('target', '_blank');
  await expect(link).toHaveAttribute('rel', 'noopener noreferrer');
  const box = await link.boundingBox();
  // A child's finger needs a target in both directions, not just a tall one.
  expect(box.height).toBeGreaterThanOrEqual(44);
  expect(box.width).toBeGreaterThanOrEqual(44);

  // The same line, worded for the list, inside "Open from Drive".
  await driveBlock(page).getByRole('button', { name: /Open from Drive/ }).click();
  await expect(driveBlock(page).locator('[data-drive-list] button.drive-open')).toHaveCount(1);
  await expect(where).toContainText('Comics are in: My Drive > Comic Studio');
  await expect(where.getByRole('link', { name: 'Open in Drive' })).toHaveAttribute('href', href);
  expect(page.errors).toEqual([]);
});

test('a second laptop opens the comic from Drive', async ({ browser }) => {
  const drive = stubDrive();
  const one = await laptop(await browser.newContext(), drive);
  await newComic(one, 'Space Cats');
  await addPage(one);
  await connect(one);
  await saveToDrive(one);
  await expect(driveBlock(one)).toContainText('Saved to Drive ✓');

  const two = await laptop(await browser.newContext(), drive);
  const before = await two.locator('.page-thumb').count();
  await connect(two);
  await openMyComics(two);
  await driveBlock(two).getByRole('button', { name: /Open from Drive/ }).click();
  await expect(driveBlock(two).locator('[data-drive-list] button', { hasText: 'Space Cats' })).toContainText('saved just now');
  await driveBlock(two).locator('[data-drive-list] button', { hasText: 'Space Cats' }).click();
  await expect(two.getByText('Opened from Drive ✓')).toBeVisible();
  await expect(two.locator('.page-thumb')).toHaveCount(2);
  expect(before).not.toBe(2);
  expect(one.errors).toEqual([]);
  expect(two.errors).toEqual([]);
});

/** Laptop one and two both change "Space Cats"; two saves first. */
async function conflict(browser) {
  const drive = stubDrive();
  const one = await laptop(await browser.newContext(), drive);
  await newComic(one, 'Space Cats');
  await connect(one);
  await saveToDrive(one);
  await expect(driveBlock(one)).toContainText('Saved to Drive ✓');
  await closeMyComics(one);

  const two = await laptop(await browser.newContext(), drive);
  await connect(two);
  await openFromDrive(two, 'Space Cats');
  await expect(two.getByText('Opened from Drive ✓')).toBeVisible();
  await addPage(two);
  await saveToDrive(two);
  await expect(driveBlock(two)).toContainText('Saved to Drive ✓');

  await addPage(one);
  await saveToDrive(one);
  const ask = one.locator('#drive-conflict-dialog');
  await expect(ask).toBeVisible();
  await expect(ask).toContainText('Drive has a newer copy of "Space Cats", saved from another laptop');
  return { drive, one, two, ask };
}

test('conflict: 💻 Keep this one uploads over the Drive file', async ({ browser }) => {
  const { drive, one, ask } = await conflict(browser);
  await ask.getByRole('button', { name: /Keep this one/ }).click();
  await expect(driveBlock(one)).toContainText('Saved to Drive ✓');
  expect(drive.comics().length).toBe(1);
  await expect(one.locator('.page-thumb')).toHaveCount(2);
  expect(one.errors).toEqual([]);
});

test('conflict: ☁️ Use the Drive one keeps this laptop\'s comic as a copy', async ({ browser }) => {
  const { drive, one, ask } = await conflict(browser);
  await ask.getByRole('button', { name: /Use the Drive one/ }).click();
  await expect(one.getByText(/Opened the Drive copy/)).toBeVisible();
  expect(drive.comics().length).toBe(1);
  await openMyComics(one);
  await expect(comicsDialog(one).getByRole('button', { name: /Space Cats \(this laptop\)/ })).toBeVisible();
  expect(one.errors).toEqual([]);
});

test('conflict: 📚 Keep both puts both on Drive and here', async ({ browser }) => {
  const { drive, one, ask } = await conflict(browser);
  await ask.getByRole('button', { name: /Keep both/ }).click();
  await expect(one.getByText(/Both copies are kept/)).toBeVisible();
  await expect.poll(() => drive.comics().length).toBe(2);
  await openMyComics(one);
  await expect(comicsDialog(one).getByRole('button', { name: /Space Cats \(from Drive\)/ })).toBeVisible();
  expect(one.errors).toEqual([]);
});

test('offline: the Drive buttons are disabled with "Needs the internet"', async ({ page, context }) => {
  const drive = stubDrive();
  page = await laptop(context, drive);
  await connect(page);
  await context.setOffline(true);
  await expect(driveBlock(page)).toContainText('Needs the internet');
  await expect(driveBlock(page).getByRole('button', { name: /Save to Drive/ })).toBeDisabled();
  await expect(driveBlock(page).getByRole('button', { name: /Open from Drive/ })).toBeDisabled();
  await context.setOffline(false);
  await expect(driveBlock(page).getByRole('button', { name: /Save to Drive/ })).toBeEnabled();
});

test('disconnect asks for the PIN, revokes and goes back to Connect', async ({ page, context }) => {
  const drive = stubDrive();
  page = await laptop(context, drive);
  await connect(page);
  // A save gives this laptop a device id, which a disconnect must keep.
  await saveToDrive(page);
  await expect(driveBlock(page)).toContainText('Saved to Drive ✓');
  const where = driveBlock(page).locator('[data-drive-where]');
  await expect(where).toBeVisible();
  const deviceId = await page.evaluate(() => JSON.parse(localStorage.getItem('comic-studio:drive')).deviceId);
  await driveBlock(page).getByRole('button', { name: /Disconnect Drive/ }).click();
  const pin = page.locator('dialog.grown-up-pin');
  await pin.locator('[data-pin]').fill('1234');
  await pin.locator('[data-ok]').click();
  await expect(driveBlock(page).getByRole('button', { name: /Connect Google Drive/ })).toBeVisible();
  await expect(driveBlock(page)).toContainText('Drive is disconnected');
  expect(await page.evaluate(() => window.__revoked)).toBe(1);
  // The folder and records are gone, but the device id stays so a later save is
  // recognised as an update of this laptop's own file.
  const state = await page.evaluate(() => JSON.parse(localStorage.getItem('comic-studio:drive')));
  expect(state.folderId).toBe('');
  expect(state.records).toEqual({});
  expect(state.deviceId).toBe(deviceId);
  // The line pointed at a folder this laptop no longer tracks, so it is gone.
  await expect(where).toBeHidden();
});
// Piece 8: a comic that is on Drive and is renamed in My comics goes through
// the ordinary save path. No Drive call renames the file: the next "Save to
// Drive" uploads the comic, and the file takes its name from the title.
test('a renamed comic is saved to Drive under its new name, over its own file', async ({ page, context }) => {
  const drive = stubDrive();
  page = await laptop(context, drive);
  await newComic(page, 'Space Cats');
  await connect(page);
  await saveToDrive(page);
  await expect(driveBlock(page)).toContainText('Saved to Drive ✓');
  expect(drive.comics().map((f) => f.name)).toEqual(['Space Cats.comic']);

  // Leave that comic in My comics by starting another one.
  await newComic(page, 'Second comic');
  await openMyComics(page);
  const row = comicsDialog(page).locator('[data-list] .comic-row', { hasText: 'Space Cats' }).first();
  await row.getByRole('button', { name: /Rename/ }).click();
  const ask = page.locator('#rename-dialog');
  await ask.getByLabel(/What should it be called/).fill('Moon Cats');
  await ask.getByRole('button', { name: /Save the new name/ }).click();
  await expect(ask).toBeHidden();

  // Open the renamed comic and use the normal Drive save: the same file, now
  // called "Moon Cats.comic".
  const renamed = comicsDialog(page).locator('[data-list] .comic-row', { hasText: 'Moon Cats' }).first();
  await expect(renamed.locator('.comic-open')).toContainText('Moon Cats');
  await renamed.locator('.comic-open').click();
  await expect(comicsDialog(page)).toBeHidden();
  await saveToDrive(page);
  await expect(driveBlock(page)).toContainText('Saved to Drive ✓');
  expect(drive.comics().length).toBe(1);
  expect(drive.comics()[0].name).toBe('Moon Cats.comic');
  expect(page.errors).toEqual([]);
});

// The sign-in script is fetched when a grown-up presses Connect, and not
// before: showing My comics, or the wifi coming back, must not contact Google
// or run its code.
test('Google\'s sign-in script is fetched only when Connect is pressed', async ({ page, context }) => {
  const drive = stubDrive();
  page = await laptop(context, drive);
  await newComic(page, 'Space Cats');
  await openMyComics(page);
  const connectBtn = driveBlock(page).getByRole('button', { name: /Connect Google Drive/ });
  // Pressable straight away: the press is what fetches the script.
  await expect(connectBtn).toBeEnabled();
  expect(page.gsi).toBe(0);

  // Losing and regaining the internet does not fetch it either.
  await context.setOffline(true);
  await expect(driveBlock(page)).toContainText('Needs the internet');
  await context.setOffline(false);
  await expect(connectBtn).toBeEnabled();
  expect(page.gsi).toBe(0);

  // Connect does: the PIN box opens and the script is on its way while it is up.
  await connectBtn.click();
  const pin = page.locator('dialog.grown-up-pin');
  await expect(pin.getByRole('heading', { name: /Set a grown-up PIN/ })).toBeVisible();
  await expect.poll(() => page.gsi).toBe(1);
  await pin.locator('[data-new-pin]').fill('1234');
  await pin.locator('[data-again-pin]').fill('1234');
  await pin.locator('[data-ok]').click();
  await expect(driveBlock(page).getByRole('button', { name: /Save to Drive/ })).toBeVisible();
  // One script, however many times the grown-up connects.
  expect(page.gsi).toBe(1);
  expect(page.errors).toEqual([]);
});

// The lockout lives in localStorage, so a new tab cannot hand out fresh tries.
test('three wrong PINs in one tab lock the PIN in another tab', async ({ page, context }) => {
  const drive = stubDrive();
  page = await laptop(context, drive);
  // A second tab was open before anything went wrong here.
  const other = await laptop(context, drive, { page: await context.newPage() });
  await newComic(page, 'Space Cats');
  await connect(page);

  const pin = page.locator('dialog.grown-up-pin');
  const disconnect = driveBlock(page).getByRole('button', { name: /Disconnect Drive/ });
  for (let i = 1; i <= 3; i += 1) {
    await disconnect.click();
    await expect(pin.locator('[data-stage="check"]')).toBeVisible();
    await pin.locator('[data-pin]').fill('0000');
    await pin.locator('[data-ok]').click();
    if (i < 3) await expect(pin.locator('[data-msg]')).toHaveText('That PIN is not right.');
    else await expect(pin.locator('[data-msg]')).toContainText('Too many tried PINs');
    await pin.locator('[data-cancel]').click();
    await expect(pin).toBeHidden();
  }

  // The other tab asks for Connect and finds the PIN locked.
  await openMyComics(other);
  await driveBlock(other).getByRole('button', { name: /Connect Google Drive/ }).click();
  const otherPin = other.locator('dialog.grown-up-pin');
  await expect(otherPin.locator('[data-stage="check"]')).toBeVisible();
  await expect(otherPin.locator('[data-ok]')).toBeDisabled();
  await expect(otherPin.locator('[data-msg]')).toContainText('Too many tried PINs');
  expect(page.errors).toEqual([]);
  expect(other.errors).toEqual([]);
});
