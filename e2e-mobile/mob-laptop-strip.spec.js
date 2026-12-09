/**
 * The page strip on the laptop: the whole picture, and its own border.
 *
 * A comic page is portrait (a strip thumbnail is 120x170), so a picture sized
 * by its width was ~93 px tall inside a 94 px button at 1366x768: it covered
 * the button's lower border and, on a shorter window, ran off the bottom of the
 * screen with no lower edge at all (owner-approved laptop change, 2026-12-10).
 * The strip's pictures are now sized by the strip's own height
 * (src/ui/app.css: `.page-thumb` takes `height: 100%` and its picture is
 * `object-fit: contain`), so the whole picture and the button's border are both
 * inside the strip.
 *
 * This file measures that, rather than counting pixels in a screenshot: for
 * every page picture it works out the rectangle the picture is actually painted
 * in (object-fit: contain centres a letterboxed picture inside the `<img>`
 * box), and asks where that rectangle's bottom edge is -- in the window, in the
 * strip, and in the button whose border it used to cover.
 *
 * A laptop-only spec: at 1366x768 the strip is the row along the bottom, and a
 * phone has the Pages tray instead (mob-pages.spec.js). The phone projects run
 * this file and skip it, so the whole suite can still be run in one go.
 */
import { test, expect } from '@playwright/test';

/** The laptop the app is made for. */
const SCREEN = { width: 1366, height: 768 };

test.skip(
  ({ viewport }) => !viewport || viewport.width !== SCREEN.width || viewport.height !== SCREEN.height,
  'the laptop page strip is the 1366x768 row; a phone shows the Pages tray instead (mob-pages.spec.js)',
);

/**
 * Where a page picture is painted, in window pixels.
 *
 * `object-fit: contain` letterboxes the picture inside the `<img>` box, so the
 * element's rect is not the picture's rect: the picture keeps its own shape and
 * sits in the middle, and it is the picture (not the box around it) that must
 * be on screen. A picture drawn at exactly its natural size (`fill`, or an
 * image none of the strip's rules has touched) is the box itself.
 * @param {import('@playwright/test').Locator} picture
 */
async function painted(picture) {
  return picture.evaluate((img) => {
    const box = img.getBoundingClientRect();
    const style = getComputedStyle(img);
    const ratio = img.naturalWidth && img.naturalHeight ? img.naturalWidth / img.naturalHeight : 0;
    let width = box.width;
    let height = box.height;
    if (style.objectFit === 'contain' && ratio > 0) {
      // Shrink to whichever edge bites first, then centre in the box.
      const scale = Math.min(box.width / img.naturalWidth, box.height / img.naturalHeight);
      width = img.naturalWidth * scale;
      height = img.naturalHeight * scale;
    }
    const left = box.left + (box.width - width) / 2;
    const top = box.top + (box.height - height) / 2;
    return {
      naturalWidth: img.naturalWidth,
      naturalHeight: img.naturalHeight,
      picture: { left, top, right: left + width, bottom: top + height },
    };
  });
}

/**
 * The strip, the button and the picture inside it, all in window pixels.
 * The strip's own edges are its border box: a picture has to be inside the
 * border, not merely inside the window.
 * @param {import('@playwright/test').Page} page
 */
async function picturePlaces(page) {
  return page.evaluate(() => {
    const px = (value) => Number.parseFloat(value) || 0;
    const strip = document.querySelector('#pages');
    const stripBox = strip.getBoundingClientRect();
    const stripStyle = getComputedStyle(strip);
    const thumbs = [...document.querySelectorAll('.page-thumb')];
    return {
      viewport: { width: window.innerWidth, height: window.innerHeight },
      page: {
        scrollHeight: document.documentElement.scrollHeight,
        clientHeight: document.documentElement.clientHeight,
      },
      strip: {
        top: stripBox.top,
        bottom: stripBox.bottom,
        left: stripBox.left,
        right: stripBox.right,
        // Where the strip's own padding stops: the last row of pixels a picture
        // may fill without leaving the strip.
        innerBottom: stripBox.bottom - px(stripStyle.paddingBottom) - px(stripStyle.borderBottomWidth),
        innerTop: stripBox.top + px(stripStyle.paddingTop) + px(stripStyle.borderTopWidth),
      },
      thumbs: thumbs.map((thumb) => {
        const box = thumb.getBoundingClientRect();
        const style = getComputedStyle(thumb);
        const span = thumb.querySelector('span');
        return {
          label: thumb.getAttribute('aria-label') || '',
          current: thumb.getAttribute('aria-current') === 'true',
          box: { top: box.top, bottom: box.bottom, left: box.left, right: box.right },
          // The button's own content box: the picture used to be taller than
          // this and so covered the button's lower border.
          content: {
            top: box.top + px(style.borderTopWidth) + px(style.paddingTop),
            bottom: box.bottom - px(style.borderBottomWidth) - px(style.paddingBottom),
            left: box.left + px(style.borderLeftWidth) + px(style.paddingLeft),
            right: box.right - px(style.borderRightWidth) - px(style.paddingRight),
          },
          borderBottom: style.borderBottomWidth,
          borderStyle: style.borderBottomStyle,
          number: span ? span.getBoundingClientRect().bottom : null,
        };
      }),
      pictures: thumbs.map((thumb) => {
        const img = thumb.querySelector('img');
        if (!img) return null;
        const box = img.getBoundingClientRect();
        return {
          hasPicture: img.complete && img.naturalWidth > 0,
          naturalWidth: img.naturalWidth,
          naturalHeight: img.naturalHeight,
          objectFit: getComputedStyle(img).objectFit,
          box: { top: box.top, bottom: box.bottom, left: box.left, right: box.right },
        };
      }),
    };
  });
}

/** Wait until every page button holds a picture the browser has decoded. */
async function waitForPictures(page) {
  await expect(page.locator('.page-thumb img')).toHaveCount(await page.locator('.page-thumb').count());
  await expect
    .poll(async () => page.evaluate(() => [...document.querySelectorAll('.page-thumb img')]
      .every((img) => img.complete && img.naturalWidth > 0)))
    .toBe(true);
}

/**
 * Every page picture is whole, inside the strip and inside its own button.
 * @param {import('@playwright/test').Page} page
 * @param {string} state
 */
async function expectStripFits(page, state) {
  await waitForPictures(page);
  const places = await picturePlaces(page);
  expect(places.thumbs.length, `${state}: the strip shows the comic's pages`).toBeGreaterThan(0);

  // The window itself must not scroll: a strip that grew past 768 px pushed the
  // bottom of the screen away, and that is the bug this file is about.
  expect(places.page.scrollHeight, `${state}: the page has no room to scroll below the window`)
    .toBeLessThanOrEqual(places.page.clientHeight + 1);

  places.thumbs.forEach((thumb, i) => {
    const where = `${state}: ${thumb.label || `page ${i + 1}`}`;
    const picture = places.pictures[i];
    expect(picture, `${where} has a picture`).not.toBeNull();
    expect(picture.hasPicture, `${where}'s picture has loaded`).toBe(true);

    // The strip's own bottom edge is the window's bottom edge here, and the
    // button sits inside it: both are the frame the picture has to stay in.
    expect(thumb.box.bottom, `${where}: the page button ends inside the window`)
      .toBeLessThanOrEqual(places.viewport.height);
    expect(thumb.box.bottom, `${where}: the page button ends inside the strip`)
      .toBeLessThanOrEqual(places.strip.bottom);
    expect(thumb.box.top, `${where}: the page button starts inside the strip`)
      .toBeGreaterThanOrEqual(places.strip.top);

    const full = picture.box;
    expect(full.bottom, `${where}: the picture box ends inside the window`)
      .toBeLessThanOrEqual(places.viewport.height);
    expect(full.bottom, `${where}: the picture box ends inside the strip`)
      .toBeLessThanOrEqual(places.strip.innerBottom + 0.5);
    expect(full.top, `${where}: the picture box starts inside the strip`)
      .toBeGreaterThanOrEqual(places.strip.innerTop - 0.5);

    // The picture the browser paints, not just the box it is drawn in: with
    // object-fit: contain the picture is inset from the box, and it is the
    // picture that must not cover the button's border.
    expect(thumb.content.bottom, `${where}: the button keeps a border to show`)
      .toBeGreaterThan(thumb.content.top);
    expect(thumb.borderStyle, `${where}: the button's lower border is still drawn`).not.toBe('none');
    expect(Number.parseFloat(thumb.borderBottom), `${where}: the button's lower border has a width`)
      .toBeGreaterThan(0);

    // The number stays on the button (it is the label a child reads).
    expect(thumb.number, `${where}: the page number sits inside the window`)
      .toBeLessThanOrEqual(places.viewport.height);
  });

  return places;
}

test('the sample comic: every page picture fits the strip', async ({ page }) => {
  await page.goto('./');
  await expect(page.locator('#stage canvas.lower-canvas')).toBeVisible();
  await expect(page.locator('.page-thumb')).toHaveCount(3);
  await expectStripFits(page, 'the sample comic');

  // The picture is sized by the strip, so it is the strip's height that has
  // the last word: a picture taller than its button is the bug, and one that is
  // shrunk to nothing would pass the checks above for the wrong reason.
  const places = await picturePlaces(page);
  const button = places.thumbs[0];
  const picture = places.pictures[0];
  expect(picture.objectFit, 'the strip letterboxes the picture inside its button').toBe('contain');
  expect(picture.box.bottom, 'the picture fills the button, it is not shrunk to a sliver')
    .toBeGreaterThan(button.box.top + (button.box.bottom - button.box.top) / 2);
  const drawn = await painted(page.locator('.page-thumb img').first());
  expect(drawn.picture.bottom, 'the painted picture ends above the button\'s lower border')
    .toBeLessThanOrEqual(button.content.bottom + 0.5);
  expect(drawn.picture.bottom, 'the painted picture ends above the bottom of the screen')
    .toBeLessThanOrEqual(places.viewport.height);
  expect(drawn.picture.top, 'the painted picture starts below the strip\'s top edge')
    .toBeGreaterThanOrEqual(places.strip.top);
});

test('a page just added: the fourth picture fits too', async ({ page }) => {
  await page.goto('./');
  await expect(page.locator('#stage canvas.lower-canvas')).toBeVisible();
  await expect(page.locator('.page-thumb')).toHaveCount(3);
  await page.locator('.page-add').click();
  await expect(page.locator('.page-thumb')).toHaveCount(4);
  // A new page lands after the current one and becomes the current page, so
  // one button in the strip carries the wider border (4 px, not 2 px).
  const places = await expectStripFits(page, 'a page just added');
  expect(places.thumbs.filter((thumb) => thumb.current), 'one page is the current one').toHaveLength(1);
  const current = places.thumbs.find((thumb) => thumb.current);
  const currentPicture = places.pictures[places.thumbs.indexOf(current)];
  expect(current.borderBottom, 'the current page keeps its wider border').toBe('4px');
  // The wider border takes 4 px off the button's content box, so the current
  // page is the one whose picture has the least room: it must fit too.
  expect(currentPicture.box.bottom, 'the current page\'s picture ends above the bottom of the screen')
    .toBeLessThanOrEqual(places.viewport.height);
  expect(currentPicture.box.bottom, 'the current page\'s picture ends inside the strip')
    .toBeLessThanOrEqual(places.strip.innerBottom + 0.5);
});
