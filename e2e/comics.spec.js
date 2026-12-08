import { test, expect } from '@playwright/test';

/**
 * A picture for a person to look at, written only when BIN_SHOT_DIR names a
 * folder: CI has no fixed place to write to, and an assertion must never depend
 * on writing one. The test itself always runs.
 * @param {import('@playwright/test').Page} page
 * @param {string} name
 */
const saveShot = async (page, name) => {
  const dir = process.env.BIN_SHOT_DIR;
  if (!dir) return;
  await page.screenshot({ path: `${dir.replace(/\/+$/, '')}/${name}` });
};

/**
 * Every press of "🗑️ Put in the bin" asks first, in the app's own small
 * #delete-dialog (piece del-local): the answer that changes something is
 * "🗑️ Delete", and the question is waited on to close before the test goes on.
 * @param {import('@playwright/test').Page} page
 */
const confirmDelete = async (page) => {
  const ask = page.locator('#delete-dialog');
  await expect(ask).toBeVisible();
  await ask.getByRole('button', { name: /Delete/ }).click();
  await expect(ask).toBeHidden();
};


test('My comics starts a new comic and opens the old one again', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('./');
  await expect.poll(() => page.locator('.page-thumb').count()).toBeGreaterThan(1);
  const before = await page.locator('.page-thumb').count();
  await page.getByRole('button', { name: /My comics/ }).click();
  // The shape chooser is part of starting a comic; Tall is picked to begin with.
  const cards = page.locator('#comics-dialog .choose-card');
  await expect(cards).toHaveCount(3);
  await expect(cards.nth(0)).toHaveAttribute('data-shape', 'tall');
  await expect(cards.nth(0)).toHaveAttribute('aria-pressed', 'true');
  await page.getByLabel('New comic name').fill('Space Cats');
  await page.getByRole('button', { name: /Start a new comic/ }).click();
  await expect(page.locator('.page-thumb')).toHaveCount(1);
  await expect(page.getByText(/New comic "Space Cats" started/)).toBeVisible();

  // The sample is still saved in this browser and can be opened again.
  await page.getByRole('button', { name: /My comics/ }).click();
  await page.getByRole('button', { name: /JJ and Mikey/ }).click();
  await expect(page.locator('.page-thumb')).toHaveCount(before);
  expect(errors).toEqual([]);
});

test('the shape cards sit with the name field, above Start a new comic and Close', async ({ page }) => {
  await page.goto('./');
  await expect.poll(() => page.locator('.page-thumb').count()).toBeGreaterThan(1);
  await page.getByRole('button', { name: /My comics/ }).click();
  const dialog = page.locator('#comics-dialog');
  await expect(dialog).toBeVisible();
  await expect(dialog.locator('.choose-shape')).toBeVisible();

  // Order in the page: heading, shape cards, "New comic name", the start
  // buttons, then the saved comics and Close at the bottom.
  const order = await dialog.evaluate((d) => {
    const chooser = d.querySelector('.choose-shape');
    const name = d.querySelector('#new-comic-name');
    const start = d.querySelector('[data-new]');
    const close = [...d.querySelectorAll('button')].find((b) => b.value === 'close');
    const comesBefore = (a, b) => Boolean(a && b && (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING));
    return {
      chooserBeforeName: comesBefore(chooser, name),
      chooserBeforeStart: comesBefore(chooser, start),
      chooserBeforeClose: comesBefore(chooser, close),
    };
  });
  expect(order).toEqual({ chooserBeforeName: true, chooserBeforeStart: true, chooserBeforeClose: true });

  // And on screen: the cards are above the name field, which is above Close.
  const box = async (locator) => {
    const b = await locator.boundingBox();
    expect(b).not.toBeNull();
    return b;
  };
  const cards = await box(dialog.locator('.choose-cards'));
  const name = await box(dialog.locator('#new-comic-name'));
  const close = await box(dialog.getByRole('button', { name: 'Close' }));
  expect(cards.y + cards.height).toBeLessThanOrEqual(name.y);
  expect(name.y + name.height).toBeLessThanOrEqual(close.y);
});

test('a saved comic can be renamed from My comics, and the new name is kept', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  // A rename must never use the browser's own window.prompt.
  const nativePrompts = [];
  page.on('dialog', (d) => nativePrompts.push(d.message()));

  await page.goto('./');
  await expect.poll(() => page.locator('.page-thumb').count()).toBeGreaterThan(1);
  // Start another comic, so the sample is a saved comic in the list (the comic
  // being worked on is left out of it).
  await page.getByRole('button', { name: /My comics/ }).click();
  await page.getByLabel('New comic name').fill('Space Cats');
  await page.getByRole('button', { name: /Start a new comic/ }).click();
  await expect(page.locator('.page-thumb')).toHaveCount(1);

  await page.getByRole('button', { name: /My comics/ }).click();
  const dialog = page.locator('#comics-dialog');
  await expect(dialog).toBeVisible();

  // A saved comic that is not the one on screen (that one is marked "open now").
  const row = dialog.locator('[data-list] .comic-row:not(:has(.comic-now))').first();
  const renameButton = row.getByRole('button', { name: /Rename/ });
  await expect(renameButton).toBeVisible();
  const button = await renameButton.boundingBox();
  expect(button.height).toBeGreaterThanOrEqual(44);

  await renameButton.click();
  const ask = page.locator('#rename-dialog');
  await expect(ask).toBeVisible();
  await expect(ask).toContainText(/What should it be called/);
  // It starts from the name the comic has now.
  const field = ask.getByLabel(/What should it be called/);
  await expect(field).not.toHaveValue('');
  await field.fill('The Greatest Story');
  await ask.getByRole('button', { name: /Save the new name/ }).click();
  await expect(ask).toBeHidden();

  // The list shows the new name straight away, and My comics is still open.
  await expect(dialog).toBeVisible();
  await expect(dialog.locator('[data-list]')).toContainText('The Greatest Story');
  expect(nativePrompts).toEqual([]);

  // It was saved: after a reload the comic comes back under its new name.
  await dialog.getByRole('button', { name: 'Close' }).click();
  await page.reload();
  await expect(page.locator('#recover-dialog')).toBeVisible();
  await expect(page.locator('#recover-dialog [data-title]')).toHaveText('The Greatest Story');
  expect(errors).toEqual([]);
});

test('Cancel and an empty name leave the comic called what it was', async ({ page }) => {
  await page.goto('./');
  await expect.poll(() => page.locator('.page-thumb').count()).toBeGreaterThan(1);
  // A saved comic that is not the one being worked on.
  await page.getByRole('button', { name: /My comics/ }).click();
  await page.getByLabel('New comic name').fill('Space Cats');
  await page.getByRole('button', { name: /Start a new comic/ }).click();
  await expect(page.locator('.page-thumb')).toHaveCount(1);

  await page.getByRole('button', { name: /My comics/ }).click();
  const dialog = page.locator('#comics-dialog');
  const row = dialog.locator('[data-list] .comic-row:not(:has(.comic-now))').first();
  const original = (await row.locator('.comic-open').textContent()).replace(/^📖\s*/, '');
  const ask = page.locator('#rename-dialog');
  const field = ask.getByLabel(/What should it be called/);

  // Cancel changes nothing.
  await row.getByRole('button', { name: /Rename/ }).click();
  await expect(ask).toBeVisible();
  await ask.getByRole('button', { name: 'Cancel' }).click();
  await expect(ask).toBeHidden();
  await expect(row.locator('.comic-open')).toContainText(original);

  // An empty name cannot be saved at all.
  await row.getByRole('button', { name: /Rename/ }).click();
  await expect(ask).toBeVisible();
  await field.fill('   ');
  await expect(ask.getByRole('button', { name: /Save the new name/ })).toBeDisabled();
  await ask.getByRole('button', { name: 'Cancel' }).click();
  await expect(row.locator('.comic-open')).toContainText(original);
});

test('the comic being worked on is listed as open now, and can be renamed too', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('./');
  await expect.poll(() => page.locator('.page-thumb').count()).toBeGreaterThan(1);

  await page.getByRole('button', { name: /My comics/ }).click();
  await page.getByLabel('New comic name').fill('Space Cats');
  await page.getByRole('button', { name: /Start a new comic/ }).click();
  await expect(page.locator('.page-thumb')).toHaveCount(1);

  await page.getByRole('button', { name: /My comics/ }).click();
  const dialog = page.locator('#comics-dialog');
  const openRow = dialog.locator('[data-list] .comic-row', { hasText: 'open now' }).first();
  await expect(openRow.locator('.comic-now')).toContainText('Space Cats · open now');
  // It is not an open button: this comic is already open.
  await expect(openRow.locator('.comic-open')).toHaveCount(0);

  await openRow.getByRole('button', { name: /Rename/ }).click();
  const ask = page.locator('#rename-dialog');
  await ask.getByLabel(/What should it be called/).fill('Moon Cats');
  await ask.getByRole('button', { name: /Save the new name/ }).click();
  await expect(ask).toBeHidden();
  await expect(openRow.locator('.comic-now')).toContainText('Moon Cats · open now');

  // The comic on screen took the new name too, not just the list: the next
  // auto-save writes it, and after a reload it is still "Moon Cats".
  await dialog.getByRole('button', { name: 'Close' }).click();
  await page.locator('.page-add').click();
  await page.waitForTimeout(1500); // let the auto-save settle
  await page.reload();
  await expect(page.locator('#recover-dialog [data-title]')).toHaveText('Moon Cats');
  expect(errors).toEqual([]);
});

/**
 * Change one saved comic in this browser's own database, behind the app's
 * back: `delete` takes it away (as if another tab had), and `damage` leaves a
 * row the app can list but not read back.
 * @param {import('@playwright/test').Page} page
 * @param {string} title
 * @param {'delete' | 'damage'} what
 */
async function changeSavedComic(page, title, what) {
  await page.evaluate(async ({ wanted, how }) => {
    const db = await new Promise((resolve, reject) => {
      const open = indexedDB.open('comic-studio');
      open.onsuccess = () => resolve(open.result);
      open.onerror = () => reject(open.error);
    });
    const all = await new Promise((resolve, reject) => {
      const get = db.transaction('comics', 'readonly').objectStore('comics').getAll();
      get.onsuccess = () => resolve(get.result);
      get.onerror = () => reject(get.error);
    });
    const row = all.find((r) => r.title === wanted);
    if (!row) throw new Error(`no saved comic called ${wanted}`);
    await new Promise((resolve, reject) => {
      const tx = db.transaction('comics', 'readwrite');
      const store = tx.objectStore('comics');
      if (how === 'delete') store.delete(row.id);
      else store.put({ ...row, json: '{"title": ' });
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
    db.close();
  }, { wanted: title, how: what });
}

// Review fix 3: a rename that goes wrong says so and stays on screen instead
// of fading after six seconds, so the child is not left wondering why the name
// did not change.
test('a rename that cannot be saved says why and waits to be read', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('./');
  await expect.poll(() => page.locator('.page-thumb').count()).toBeGreaterThan(1);

  // Two comics of my own, so the list holds comics that are not open.
  await page.getByRole('button', { name: /My comics/ }).click();
  await page.getByLabel('New comic name').fill('Space Cats');
  await page.getByRole('button', { name: /Start a new comic/ }).click();
  await expect(page.locator('.page-thumb')).toHaveCount(1);
  await page.getByRole('button', { name: /My comics/ }).click();
  await page.getByLabel('New comic name').fill('Moon Bugs');
  await page.getByRole('button', { name: /Start a new comic/ }).click();
  await expect(page.locator('.page-thumb')).toHaveCount(1);

  await page.getByRole('button', { name: /My comics/ }).click();
  const dialog = page.locator('#comics-dialog');
  const ask = page.locator('#rename-dialog');
  const status = page.locator('#status');
  const closer = status.getByRole('button', { name: 'Hide this message' });
  const saveAsk = ask.getByRole('button', { name: /Save the new name/ });

  // 1. The comic went away after the list was built.
  const goneRow = dialog.locator('[data-list] .comic-row', { hasText: 'Space Cats' }).first();
  await expect(goneRow).toBeVisible();
  await changeSavedComic(page, 'Space Cats', 'delete');
  await goneRow.getByRole('button', { name: /Rename/ }).click();
  await expect(ask).toBeVisible();
  await ask.getByLabel(/What should it be called/).fill('Space Dogs');
  await saveAsk.click();
  await expect(ask).toBeHidden();
  await expect(status).toHaveText('That comic is not in this browser any more.');
  // Sticky: the ✖ is there, and the words do not time out.
  await expect(closer).toBeVisible();
  await page.waitForTimeout(6400);
  await expect(status).toHaveText('That comic is not in this browser any more.');

  // 2. The comic is there but its saved copy cannot be read back. (The row of
  // the comic taken away above is still in the list, so the oldest row — the
  // sample — is the one still in the database.)
  const brokenRow = dialog.locator('[data-list] .comic-row:not(:has(.comic-now))').last();
  const brokenTitle = (await brokenRow.locator('.comic-open').innerText()).replace(/^📖\s*/, '').trim();
  await changeSavedComic(page, brokenTitle, 'damage');
  await brokenRow.getByRole('button', { name: /Rename/ }).click();
  await expect(ask).toBeVisible();
  await ask.getByLabel(/What should it be called/).fill('A Better Name');
  await saveAsk.click();
  await expect(ask).toBeHidden();
  await expect(status).toHaveText('That new name could not be saved. Please try again.');
  await expect(closer).toBeVisible();

  // The message is still there with the list closed, and it is the child's to
  // close: choosing a name and losing it is not something to fade away.
  await dialog.getByRole('button', { name: 'Close' }).click();
  await expect(dialog).toBeHidden();
  await expect(status).toHaveText('That new name could not be saved. Please try again.');
  await expect(closer).toBeVisible();
  await closer.click();
  await expect(status).toBeHidden();
  expect(errors).toEqual([]);
});

/**
 * The id of the saved comic with this title, read from the browser's own
 * database (the app never shows ids, but the Drive record is kept by id).
 * @param {import('@playwright/test').Page} page
 * @param {string} title
 */
async function savedComicId(page, title) {
  return page.evaluate(async (wanted) => {
    const db = await new Promise((resolve, reject) => {
      const open = indexedDB.open('comic-studio');
      open.onsuccess = () => resolve(open.result);
      open.onerror = () => reject(open.error);
    });
    const all = await new Promise((resolve, reject) => {
      const get = db.transaction('comics', 'readonly').objectStore('comics').getAll();
      get.onsuccess = () => resolve(get.result);
      get.onerror = () => reject(get.error);
    });
    db.close();
    const row = all.find((r) => r.title === wanted);
    if (!row) throw new Error(`no saved comic called ${wanted}`);
    return row.id;
  }, title);
}

/** Start a comic of my own, so the sample is a saved comic that is not open. */
async function startComic(page, name) {
  await page.getByRole('button', { name: /My comics/ }).click();
  await page.getByLabel('New comic name').fill(name);
  await page.getByRole('button', { name: /Start a new comic/ }).click();
  await expect(page.locator('.page-thumb')).toHaveCount(1);
}

test('a saved comic can be put in the bin and taken back out', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('./');
  await expect.poll(() => page.locator('.page-thumb').count()).toBeGreaterThan(1);
  const samplePages = await page.locator('.page-thumb').count();
  await startComic(page, 'Space Cats');

  await page.getByRole('button', { name: /My comics/ }).click();
  const dialog = page.locator('#comics-dialog');
  await expect(dialog).toBeVisible();

  // The comic being worked on is never offered the bin: its own auto-save
  // would write it straight back.
  const openRow = dialog.locator('[data-list] .comic-row', { hasText: 'open now' }).first();
  await expect(openRow.getByRole('button', { name: /Put in the bin/ })).toHaveCount(0);

  const row = dialog.locator('[data-list] .comic-row:not(:has(.comic-now))').first();
  const title = (await row.locator('.comic-open').innerText()).replace(/^📖\s*/, '').trim();
  const binButton = row.getByRole('button', { name: /Put in the bin/ });
  await expect(binButton).toBeVisible();
  expect((await binButton.boundingBox()).height).toBeGreaterThanOrEqual(44);

  await binButton.click();
  await confirmDelete(page);

  // It left the list, and it says where it went.
  await expect(dialog.locator('[data-list] .comic-row', { hasText: title })).toHaveCount(0);
  await expect(page.locator('#status')).toContainText(/is in the bin/);

  // The bin is folded away, saying how many comics are in it and how much room
  // they take (review fix 7).
  const binToggle = dialog.locator('.bin-toggle');
  await expect(binToggle).toBeVisible();
  await expect(binToggle).toHaveText(/Bin \(1 comic · (less than 1 KB|about [\d.]+ [KM]B)\)/);
  await expect(binToggle).toHaveAttribute('aria-expanded', 'false');
  expect((await binToggle.boundingBox()).height).toBeGreaterThanOrEqual(44);

  await binToggle.click();
  await expect(binToggle).toHaveAttribute('aria-expanded', 'true');
  const binRow = dialog.locator('.bin-row', { hasText: title });
  await expect(binRow).toBeVisible();
  await expect(binRow.locator('.bin-days')).toHaveText('30 days left');
  await binRow.scrollIntoViewIfNeeded();
  await saveShot(page, 'bin-open.png');
  const takeBack = binRow.getByRole('button', { name: /Take it back/ });
  expect((await takeBack.boundingBox()).height).toBeGreaterThanOrEqual(44);

  // Taking it back puts the same comic back in the list, whole.
  await takeBack.click();
  await expect(binRow).toHaveCount(0);
  await expect(binToggle).toBeHidden();
  const backRow = dialog.locator('[data-list] .comic-row', { hasText: title });
  await expect(backRow).toBeVisible();
  await backRow.locator('.comic-open').click();
  await expect(page.locator('.page-thumb')).toHaveCount(samplePages);
  expect(errors).toEqual([]);
});

test('emptying the bin asks first, then the comics are gone for good', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  // Emptying asks in the app's own words, never with window.confirm.
  const nativePrompts = [];
  page.on('dialog', (d) => nativePrompts.push(d.message()));

  await page.goto('./');
  await expect.poll(() => page.locator('.page-thumb').count()).toBeGreaterThan(1);
  await startComic(page, 'Space Cats');
  await startComic(page, 'Moon Bugs');

  await page.getByRole('button', { name: /My comics/ }).click();
  const dialog = page.locator('#comics-dialog');
  const savedRows = dialog.locator('[data-list] .comic-row:not(:has(.comic-now))');
  await expect(savedRows).toHaveCount(2);

  await savedRows.first().getByRole('button', { name: /Put in the bin/ }).click();
  await confirmDelete(page);
  await expect(savedRows).toHaveCount(1);
  await savedRows.first().getByRole('button', { name: /Put in the bin/ }).click();
  await confirmDelete(page);
  await expect(savedRows).toHaveCount(0);

  const binToggle = dialog.locator('.bin-toggle');
  await expect(binToggle).toHaveText(/Bin \(2 comics · (less than 1 KB|about [\d.]+ [KM]B)\)/);
  await binToggle.click();

  const ask = page.locator('#empty-bin-dialog');
  await dialog.getByRole('button', { name: /Empty the bin/ }).click();
  await expect(ask).toBeVisible();
  // Plain words, the number, and that there is no way back.
  await expect(ask).toContainText('2 comics will be thrown away for good.');
  await expect(ask).toContainText('This cannot be undone.');

  // Saying no keeps them.
  await ask.getByRole('button', { name: 'Keep them' }).click();
  await expect(ask).toBeHidden();
  await expect(dialog.locator('.bin-row')).toHaveCount(2);

  // Saying yes empties it.
  await dialog.getByRole('button', { name: /Empty the bin/ }).click();
  await expect(ask).toBeVisible();
  await ask.getByRole('button', { name: /Yes, throw them away/ }).click();
  await expect(ask).toBeHidden();
  await expect(binToggle).toBeHidden();
  await expect(dialog.locator('.bin-row')).toHaveCount(0);
  await expect(page.locator('#status')).toContainText(/bin is empty/);
  expect(nativePrompts).toEqual([]);

  // Gone for good: after a reload only the comic that is open is left.
  await dialog.getByRole('button', { name: 'Close' }).click();
  await page.reload();
  await expect(page.locator('#recover-dialog')).toBeVisible();
  await page.locator('#recover-dialog').getByRole('button', { name: /Yes, open it/ }).click();
  await page.getByRole('button', { name: /My comics/ }).click();
  await expect(dialog.locator('[data-list] .comic-row')).toHaveCount(1);
  await expect(savedRows).toHaveCount(0);
  await expect(dialog.locator('.bin-toggle')).toBeHidden();
  expect(errors).toEqual([]);
});

test('a binned comic that was saved to Google Drive says where it still is', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('./');
  await expect.poll(() => page.locator('.page-thumb').count()).toBeGreaterThan(1);
  await startComic(page, 'Space Cats');

  await page.getByRole('button', { name: /My comics/ }).click();
  const dialog = page.locator('#comics-dialog');
  const row = dialog.locator('[data-list] .comic-row:not(:has(.comic-now))').first();
  const title = (await row.locator('.comic-open').innerText()).replace(/^📖\s*/, '').trim();

  // This browser has already saved that comic to Drive (the app remembers it
  // by comic id, in localStorage). Nothing is deleted on Drive, ever.
  const id = await savedComicId(page, title);
  await page.evaluate((comicId) => {
    const record = { fileId: 'drive-file-1', version: 1, updatedAt: '2026-12-01T00:00:00.000Z', syncedAt: '2026-12-01T00:00:00.000Z' };
    localStorage.setItem('comic-studio:drive', JSON.stringify({ folderId: 'folder-1', deviceId: 'device-1', records: { [comicId]: record } }));
  }, id);

  await row.getByRole('button', { name: /Put in the bin/ }).click();
  await confirmDelete(page);
  await dialog.locator('.bin-toggle').click();
  const binRow = dialog.locator('.bin-row', { hasText: title });
  await expect(binRow).toBeVisible();
  await expect(binRow.locator('.bin-drive')).toHaveText('Still saved on Google Drive');
  expect(errors).toEqual([]);
});

test('a comic open in another window is not put in the bin, in plain words', async ({ context }) => {
  const errors = [];
  // One window works on Space Cats...
  const one = await context.newPage();
  one.on('pageerror', (e) => errors.push(e.message));
  await one.goto('./');
  await expect.poll(() => one.locator('.page-thumb').count()).toBeGreaterThan(1);
  await startComic(one, 'Space Cats');

  // ...and a second window on a comic of its own.
  const two = await context.newPage();
  two.on('pageerror', (e) => errors.push(e.message));
  await two.goto('./');
  await two.locator('#recover-dialog').getByRole('button', { name: /Start a new comic/ }).click();
  await startComic(two, 'Moon Bugs');

  await two.getByRole('button', { name: /My comics/ }).click();
  const dialog = two.locator('#comics-dialog');
  const row = dialog.locator('[data-list] .comic-row', { hasText: 'Space Cats' });
  await expect(row).toBeVisible();
  await row.getByRole('button', { name: /Put in the bin/ }).click();
  await confirmDelete(two);

  // The other window is still working on it, and its auto-save would put the
  // comic straight back, so it is refused — and the child is told why.
  await expect(two.locator('#status')).toContainText('That comic is open in another window.');
  await expect(row).toBeVisible();
  await expect(dialog.locator('.bin-toggle')).toBeHidden();

  // Once that window is gone, the same comic can go in the bin.
  await one.close();
  await row.getByRole('button', { name: /Put in the bin/ }).click();
  await confirmDelete(two);
  await expect(two.locator('#status')).toContainText(/is in the bin/);
  await expect(row).toHaveCount(0);
  await expect(dialog.locator('.bin-toggle')).toBeVisible();
  expect(errors).toEqual([]);
});

test('a comic thrown away in another window says so, instead of doing nothing', async ({ context }) => {
  const errors = [];
  // Window one has its own comic; the sample is saved and not open anywhere.
  const one = await context.newPage();
  one.on('pageerror', (e) => errors.push(e.message));
  await one.goto('./');
  await expect.poll(() => one.locator('.page-thumb').count()).toBeGreaterThan(1);
  await startComic(one, 'Space Cats');

  // Window two lists both comics, so its list holds a row for the sample.
  const two = await context.newPage();
  two.on('pageerror', (e) => errors.push(e.message));
  await two.goto('./');
  await two.locator('#recover-dialog').getByRole('button', { name: /Start a new comic/ }).click();
  await startComic(two, 'Moon Bugs');
  await two.getByRole('button', { name: /My comics/ }).click();
  const dialog = two.locator('#comics-dialog');
  const row = dialog.locator('[data-list] .comic-row', { hasText: 'JJ and Mikey' });
  await expect(row).toBeVisible();

  // In the first window the sample is put in the bin and the bin is emptied,
  // so the comic is gone for good while the second window still shows its row.
  await one.getByRole('button', { name: /My comics/ }).click();
  const oneDialog = one.locator('#comics-dialog');
  await oneDialog.locator('[data-list] .comic-row', { hasText: 'JJ and Mikey' })
    .getByRole('button', { name: /Put in the bin/ }).click();
  await confirmDelete(one);
  await oneDialog.locator('.bin-toggle').click();
  await oneDialog.getByRole('button', { name: /Empty the bin/ }).click();
  await one.locator('#empty-bin-dialog').getByRole('button', { name: /Yes, throw them away/ }).click();
  await expect(one.locator('#status')).toContainText(/bin is empty/);

  // The second window's row is out of date. Tapping it says why, in plain
  // words, and the list is brought up to date — it does not do nothing.
  await row.getByRole('button', { name: /Put in the bin/ }).click();
  await confirmDelete(two);
  await expect(two.locator('#status')).toContainText('That comic is not here any more.');
  await expect(row).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('a comic opened from its own .comic file comes out of the bin, so the bin cannot take it away', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('./');
  await expect.poll(() => page.locator('.page-thumb').count()).toBeGreaterThan(1);
  await startComic(page, 'Space Cats');

  // Keep the comic as a file of its own to open again later, the way a child
  // does after a laptop swap.
  const [download] = await Promise.all([page.waitForEvent('download'), page.locator('#save-file').click()]);
  const file = /** @type {string} */ (await download.path());

  // Work on the sample for a moment, so Space Cats is saved but not open: only
  // a comic that is not on screen can be put in the bin.
  await page.getByRole('button', { name: /My comics/ }).click();
  const dialog = page.locator('#comics-dialog');
  await dialog.getByRole('button', { name: /JJ and Mikey/ }).click();
  await expect.poll(() => page.locator('.page-thumb').count()).toBeGreaterThan(1);

  // Space Cats is put in the bin, so it is out of My comics and queued for
  // deletion.
  await page.getByRole('button', { name: /My comics/ }).click();
  const row = dialog.locator('[data-list] .comic-row', { hasText: 'Space Cats' });
  await row.getByRole('button', { name: /Put in the bin/ }).click();
  await confirmDelete(page);
  await expect(dialog.locator('.bin-toggle')).toHaveText(/Bin \(1 comic/);

  // The child opens the same comic from its own file.
  await dialog.getByRole('button', { name: 'Close' }).click();
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.locator('#open-file').click()]);
  await chooser.setFiles(file);
  await expect(page.locator('.page-thumb')).toHaveCount(1);

  // New work is added to it, and the auto-save settles.
  await page.locator('.page-add').click();
  await expect(page.locator('.page-thumb')).toHaveCount(2);
  await page.waitForTimeout(1500);

  // It is open, it is in My comics, and the bin is empty: nothing can throw it
  // away while the child is working on it (finding 1).
  await page.getByRole('button', { name: /My comics/ }).click();
  await expect(dialog).toBeVisible();
  const backRow = dialog.locator('[data-list] .comic-row', { hasText: 'Space Cats' });
  await expect(backRow).toContainText('open now');
  await expect(dialog.locator('.bin-toggle')).toBeHidden();
  expect(errors).toEqual([]);
});

test('a comic the clock guard kept is still shown in the bin, waiting, and can be taken back', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('./');
  await expect.poll(() => page.locator('.page-thumb').count()).toBeGreaterThan(1);
  await startComic(page, 'Space Cats');

  await page.getByRole('button', { name: /My comics/ }).click();
  const dialog = page.locator('#comics-dialog');
  const row = dialog.locator('[data-list] .comic-row', { hasText: 'JJ and Mikey' });
  await row.getByRole('button', { name: /Put in the bin/ }).click();
  await confirmDelete(page);
  await expect(dialog.locator('.bin-toggle')).toHaveText(/Bin \(1 comic/);

  // The laptop's clock jumped: the comic went in forty days ago, and the last
  // time My comics was open was ten days ago, which the guard refuses to trust.
  await page.evaluate(async () => {
    const db = await new Promise((resolve, reject) => {
      const open = indexedDB.open('comic-studio');
      open.onsuccess = () => resolve(open.result);
      open.onerror = () => reject(open.error);
    });
    const all = await new Promise((resolve, reject) => {
      const get = db.transaction('comics', 'readonly').objectStore('comics').getAll();
      get.onsuccess = () => resolve(get.result);
      get.onerror = () => reject(get.error);
    });
    const sample = all.find((entry) => String(entry.title).includes('JJ and Mikey'));
    await new Promise((resolve, reject) => {
      const tx = db.transaction('comics', 'readwrite');
      tx.objectStore('comics').put({ ...sample, binnedAt: new Date(Date.now() - 40 * 86400000).toISOString() });
      tx.oncomplete = resolve;
      tx.onerror = () => reject(tx.error);
    });
    localStorage.setItem('comic-studio:bin-seen', String(Date.now() - 10 * 86400000));
    db.close();
  });

  await page.reload();
  const recover = page.locator('#recover-dialog');
  await expect(recover).toBeVisible();
  await recover.getByRole('button', { name: /Yes, open it/ }).click();
  await expect(page.locator('.page-thumb')).toHaveCount(1);

  // Nothing was deleted, and the bin says so in plain words.
  await page.getByRole('button', { name: /My comics/ }).click();
  await expect(page.locator('#status')).toContainText(/the time on this laptop looks wrong/i);

  // The comic is still there to see: shown as waiting, not hidden (finding 2).
  const binToggle = dialog.locator('.bin-toggle');
  await expect(binToggle).toBeVisible();
  await binToggle.click();
  const binRow = dialog.locator('.bin-row', { hasText: 'JJ and Mikey' });
  await expect(binRow).toBeVisible();
  await expect(binRow.locator('.bin-days')).toContainText(/waiting/);

  // And it can still be taken back, which is all a waiting comic needs.
  await binRow.getByRole('button', { name: /Take it back/ }).click();
  await expect(binRow).toHaveCount(0);
  await expect(binToggle).toBeHidden();
  await expect(dialog.locator('[data-list] .comic-row', { hasText: 'JJ and Mikey' })).toBeVisible();
  expect(errors).toEqual([]);
});
