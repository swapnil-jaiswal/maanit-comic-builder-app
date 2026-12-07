#!/usr/bin/env node
/**
 * Builds the two checked-in page-shape fixtures (plan C13):
 *
 *  - test/fixtures/wide-3page.comic   a real .comic zip (Wide, three pages)
 *  - test/fixtures/wide-3page.json    the same comic.json, pretty, for reading
 *  - test/fixtures/tall-legacy-v2.json an awkward format v2 Tall comic
 *
 * Everything is deterministic: fixed ids and fixed dates, so running the
 * script twice gives byte-identical files and a diff only shows a real change.
 * Ids and dates are set by hand because createComic/createObject use random
 * ids and the current time.
 *
 * Usage: node scripts/fixtures/make-wide-fixture.mjs [--out <dir>]
 */
/* global process, Buffer, Blob */
import { writeFileSync, mkdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createComic, createPage, createObject } from '../../src/format/comic.js';
import { PAGE_SIZES } from '../../src/format/shapes.js';
import { writeComicFile } from '../../src/save/comicFile.js';

/** The date every fixture claims, so the zip's entry times never move. */
const BUILT_AT = '2026-12-06T00:00:00.000Z';

/**
 * Wide page metrics from PAGE-SHAPES-PLAN.md section 3: margin 30, gutter 24,
 * story text 200. The generator has to place objects on the Wide page before
 * piece 2's metricsFor exists.
 */
const WIDE = Object.freeze({ margin: 30, gutter: 24, story: 200 });

/** A 1 x 1 PNG, the smallest real picture a comic can hold. */
const ONE_PIXEL_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

/** @param {Buffer} bytes @returns {string} lowercase SHA-256 hex */
function hashOf(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

/**
 * The area a panel page gives its panels: margins, the title bar and the
 * story-text block taken out.
 * @param {{ width: number, height: number }} size
 * @param {{ titleBar?: boolean, storyText?: boolean }} [options]
 * @returns {{ x: number, y: number, w: number, h: number }}
 */
function wideContentArea(size, { titleBar = false, storyText = true } = {}) {
  const top = WIDE.margin + (titleBar ? 90 + WIDE.gutter : 0);
  const bottom = WIDE.margin + (storyText ? WIDE.story + WIDE.gutter : 0);
  return {
    x: WIDE.margin,
    y: top,
    w: size.width - WIDE.margin * 2,
    h: size.height - top - bottom,
  };
}

/**
 * Three panels across, the Wide "w3" template.
 * @param {{ width: number, height: number }} size
 * @returns {Array<{ x: number, y: number, w: number, h: number }>}
 */
function wideThreeAcross(size) {
  const area = wideContentArea(size);
  const col = Math.round((area.w - WIDE.gutter * 2) / 3);
  return [0, 1, 2].map((i) => ({
    x: area.x + i * (col + WIDE.gutter),
    y: area.y,
    w: i === 2 ? area.w - 2 * (col + WIDE.gutter) : col,
    h: area.h,
  }));
}

/**
 * The four frames of layout "4" on a Wide page.
 * @param {{ width: number, height: number }} size
 * @returns {Array<{ x: number, y: number, w: number, h: number }>}
 */
function wideFourFrames(size) {
  const a = wideContentArea(size);
  const halfH = (a.h - WIDE.gutter) / 2;
  const halfW = (a.w - WIDE.gutter) / 2;
  return [
    { x: a.x, y: a.y, w: halfW, h: halfH },
    { x: a.x + halfW + WIDE.gutter, y: a.y, w: a.w - halfW - WIDE.gutter, h: halfH },
    { x: a.x, y: a.y + halfH + WIDE.gutter, w: halfW, h: a.h - halfH - WIDE.gutter },
    { x: a.x + halfW + WIDE.gutter, y: a.y + halfH + WIDE.gutter, w: a.w - halfW - WIDE.gutter, h: a.h - halfH - WIDE.gutter },
  ];
}

/** The three sticker colours, one per w3 panel (readable at thumbnail size). */
const PANEL_COLOURS = ['#e53935', '#43a047', '#1e88e5'];

/**
 * The sticker the three pictures are drawn with: a blocky star, which is
 * recolourable (pack.json says `recolourable: true`), so the `tint` below is
 * really the colour of the picture. A star is also solid where it matters, so
 * the phone reader can tell the three crops apart by colour alone.
 */
const PANEL_STICKER = 'blocky-basic/star';

/**
 * The Wide three-page fixture: a title cover, a page with three saved panels,
 * and a page whose panels are only implied by its layout.
 * @returns {object} a complete format v3 comic
 */
function wideComic() {
  const comic = createComic('Wide test comic', 'wide');
  comic.id = 'comic_wide_3page';
  comic.createdAt = BUILT_AT;
  comic.updatedAt = BUILT_AT;
  comic.credits = ['Made for the Wide fixture.'];
  comic.characters = [{ id: 'char_wide_mia', name: 'Mia', style: 'blocky', parts: {}, colors: {} }];

  // Page 1: the cover, one splash picture with the title bar.
  const cover = comic.pages[0];
  cover.id = 'page_wide_1';
  cover.kind = 'cover';
  cover.layout = 'splash';
  cover.titleBar = { text: 'Wide test', color: '#1e88e5' };

  // Page 2: three saved panels, so effectivePanels must use the saved ones.
  const story = createPage('story', 'w3');
  story.id = 'page_wide_2';
  const ids = ['panel_wide_w3_1', 'panel_wide_w3_2', 'panel_wide_w3_3'];
  story.panels = wideThreeAcross(PAGE_SIZES.wide).map((rect, i) => ({ id: ids[i], ...rect }));
  ids.forEach((id, i) => {
    const panel = story.panels[i];
    story.objects.push(
      createObject('sticker', {
        id: `obj_wide_sticker_${i + 1}`,
        assetRef: PANEL_STICKER,
        tint: PANEL_COLOURS[i],
        x: panel.x + 70,
        y: panel.y + 90,
        w: 240,
        h: 240,
        panelId: id,
      }),
      createObject('bubble', {
        id: `obj_wide_bubble_${i + 1}`,
        text: ['One', 'Two', 'Three'][i],
        style: 'speech',
        x: panel.x + 90,
        y: panel.y + 400,
        w: 360,
        h: 170,
        panelId: id,
        // The tail lands below the box, so the bubble must be drawn (and the
        // reader cropped) bigger than the object.
        tail: { x: 180, y: 250 },
      }),
    );
  });

  // Page 3: layout "4" with no saved panels; one character sits in the
  // bottom-right frame and is pinned to nothing.
  const empty = createPage('story', '4');
  empty.id = 'page_wide_3';
  empty.narration = 'Mia steps out of the pod.\nThe planet is wide open.';
  const corner = wideFourFrames(PAGE_SIZES.wide)[3];
  empty.objects.push(
    createObject('character', {
      id: 'obj_wide_mia',
      characterId: 'char_wide_mia',
      expression: 'happy',
      x: corner.x + 210,
      y: corner.y + 35,
      w: 240,
      h: 260,
    }),
  );

  comic.pages.push(story, empty);
  return comic;
}

/**
 * The awkward format v2 comic: an implicit three-panel page with an unpinned
 * bubble, a long title bar, a half-off-the-edge rotated sticker, a 20-line
 * dialogue page, a rotated flipbook and a 1 x 1 picture.
 * @returns {object} a valid format v2 comic (v3 reinterprets nothing, so it
 *   migrates by only raising the version)
 */
function legacyComic() {
  const comic = createComic('The Old Tall Comic');
  comic.version = 2;
  comic.id = 'comic_legacy_v2';
  comic.createdAt = '2026-01-02T03:04:05.000Z';
  comic.updatedAt = '2026-01-02T03:04:05.000Z';
  comic.credits = ['A comic made before page shapes existed.'];

  // Page 1: layout "3" with no saved panels, so the frames are implied.
  const implicit = comic.pages[0];
  implicit.id = 'page_legacy_1';
  implicit.kind = 'story';
  implicit.layout = '3';
  implicit.titleBar = {
    text: 'The Old Tall Comic · A very long bar that has to fit a Wide page too · Page one',
    color: '#7fd3ff',
  };
  implicit.narration = 'The old app saved panels once, and this page is not one of them.';
  // Panel 2 of layout "3" on a Tall page with a title bar and story text:
  // content area x 40, y 180, w 1160, h 1084, gutter 30.
  implicit.objects.push(
    createObject('bubble', {
      id: 'obj_legacy_bubble',
      text: 'This bubble has no panelId, but it sits inside panel two.',
      style: 'speech',
      x: 120,
      y: 800,
      w: 360,
      h: 160,
      tail: { x: 60, y: 170 },
    }),
    createObject('sticker', {
      id: 'obj_legacy_sticker',
      assetRef: 'blocky-basic/star',
      x: 1225,
      y: 200,
      w: 30,
      h: 30,
      rotation: 30,
    }),
  );

  // Page 2: twenty dialogue lines, a rotated flipbook and a 1 x 1 picture.
  const dialogue = createPage('story', '4');
  dialogue.id = 'page_legacy_2';
  dialogue.narration = 'Twenty lines of talk, which only the Tall story box has room for.';
  dialogue.dialogue = Array.from({ length: 20 }, (_, i) => ({
    speaker: i % 2 === 0 ? 'Mia' : 'Sam',
    text: `Line ${i + 1}: we keep talking until the box is full.`,
  }));
  const png = ONE_PIXEL_PNG;
  const pngHash = hashOf(png);
  comic.assets[pngHash] = { hash: pngHash, mime: 'image/png', width: 1, height: 1 };
  dialogue.objects.push(
    createObject('flipbook', {
      id: 'obj_legacy_flipbook',
      x: 200,
      y: 300,
      w: 400,
      h: 300,
      rotation: 30,
      // An old comic keeps the speed it was saved with: new flipbooks start at
      // 12 frames a second, this one was drawn at 6 and must still play so.
      fps: 6,
      frames: [{ id: 'f1', hold: 1, strokes: [{ color: '#000000', width: 4, points: [10, 10, 60, 60] }] }],
    }),
    createObject('image', {
      id: 'obj_legacy_pixel',
      assetHash: pngHash,
      x: 800,
      y: 1200,
      w: 40,
      h: 40,
    }),
  );

  comic.pages.push(dialogue);
  return comic;
}

/**
 * Write the fixtures. The .comic is made by the app's own writer, with an
 * in-memory picture store (a Map of hash to Blob), so the fixture is produced
 * exactly the way a saved comic is.
 * @param {string} out directory to write into
 * @returns {Promise<void>}
 */
async function build(out) {
  mkdirSync(out, { recursive: true });
  const pictures = new Map([[hashOf(ONE_PIXEL_PNG), new Blob([ONE_PIXEL_PNG], { type: 'image/png' })]]);
  const assets = { get: async (hash) => pictures.get(hash) || null };

  const wide = wideComic();
  // The fixture stays a format 3 file on purpose: it is the old sample the
  // migration tests read, and format 4 reinterprets none of its fields.
  wide.version = 3;
  const blob = await writeComicFile(wide, assets);
  writeFileSync(join(out, 'wide-3page.comic'), Buffer.from(await blob.arrayBuffer()));
  writeFileSync(join(out, 'wide-3page.json'), `${JSON.stringify(wide, null, 2)}\n`);

  const legacy = legacyComic();
  writeFileSync(join(out, 'tall-legacy-v2.json'), `${JSON.stringify(legacy, null, 2)}\n`);

  process.stdout.write(`wrote wide-3page.comic (${blob.size} bytes), wide-3page.json and tall-legacy-v2.json in ${out}\n`);
}

const here = dirname(fileURLToPath(import.meta.url));
const runDirectly = process.argv[1] !== undefined
  && import.meta.url === pathToFileURL(process.argv[1]).href;

if (runDirectly) {
  const args = process.argv.slice(2);
  const flag = args.indexOf('--out');
  const out = flag >= 0 && args[flag + 1] ? resolve(args[flag + 1]) : join(here, '..', '..', 'test', 'fixtures');
  await build(out);
}

export { build, wideComic, legacyComic };
