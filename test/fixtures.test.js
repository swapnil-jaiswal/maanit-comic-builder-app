/**
 * The two checked-in fixtures every later piece builds against (plan C13).
 *
 * wide-3page.comic is a real .comic file (zip + comic.json + images), made by
 * scripts/fixtures/make-wide-fixture.mjs, so pieces 4 to 12 can run in
 * parallel before the New-comic chooser exists.
 * tall-legacy-v2.json is the awkward old comic a migration has to survive.
 *
 * Both are generated: the script must stay deterministic (fixed ids and
 * dates), so a re-run gives byte-identical bytes and a diff only appears when
 * the content really changed.
 */
import 'fake-indexeddb/auto';
import { describe, it, expect } from 'vitest';
import { readFileSync, mkdtempSync, rmSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { unzipSync, strFromU8 } from 'fflate';
import { AssetStore } from '../src/core/assets.js';
import { readComicFile } from '../src/save/comicFile.js';
import { migrateComic, validateComic } from '../src/format/comic.js';
import { PAGE_SIZES } from '../src/format/shapes.js';

const here = dirname(fileURLToPath(import.meta.url));
const root = dirname(here);
const fixtures = join(here, 'fixtures');

const comicBytes = () => new Uint8Array(readFileSync(join(fixtures, 'wide-3page.comic')));
const zipJson = (bytes) => strFromU8(unzipSync(bytes)['comic.json']);
const readFixtureJson = (name) => JSON.parse(readFileSync(join(fixtures, name), 'utf8'));

/**
 * Wide page metrics from PAGE-SHAPES-PLAN.md section 3 (margin 30, gutter 24,
 * story text 200), mirrored here because piece 2 owns metricsFor and this test
 * has to state the frame on its own.
 */
const WIDE = Object.freeze({ margin: 30, gutter: 24, story: 200 });

/** The area a Wide page with a story-text block gives its panels. */
function wideContentArea(size) {
  return {
    x: WIDE.margin,
    y: WIDE.margin,
    w: size.width - WIDE.margin * 2,
    h: size.height - WIDE.margin * 2 - WIDE.story - WIDE.gutter,
  };
}

/** The four frames of layout "4" on a Wide page. */
function fourFrames(size) {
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

function inside(rect, point) {
  return point.x >= rect.x && point.x <= rect.x + rect.w
    && point.y >= rect.y && point.y <= rect.y + rect.h;
}

describe('wide-3page.comic', () => {
  it('opens through readComicFile as a valid version 3 Wide comic with three pages', async () => {
    const comic = await readComicFile(new Blob([comicBytes()]), await AssetStore.open());
    expect(validateComic(comic)).toEqual({ ok: true, errors: [] });
    expect(comic.version).toBe(7);
    expect(comic.page).toEqual({ width: 1760, height: 990 });
    expect(comic.pages).toHaveLength(3);
    expect(comic.pages.map((page) => page.layout)).toEqual(['splash', 'w3', '4']);
  });

  it('the cover is a splash page carrying the title bar "Wide test"', async () => {
    const comic = await readComicFile(new Blob([comicBytes()]), await AssetStore.open());
    const cover = comic.pages[0];
    expect(cover.kind).toBe('cover');
    expect(cover.layout).toBe('splash');
    expect(cover.titleBar).toEqual({ text: 'Wide test', color: expect.stringMatching(/^#[0-9a-f]{6}$/) });
  });

  it('the w3 story page keeps three saved panels, each with a solid sticker and a bubble that points out', async () => {
    const comic = await readComicFile(new Blob([comicBytes()]), await AssetStore.open());
    const page = comic.pages[1];
    expect(page.panels).toHaveLength(3);
    const ids = page.panels.map((panel) => panel.id);
    expect(new Set(ids).size).toBe(3);
    for (const id of ids) expect(id).toMatch(/^panel_/);

    const colours = ['#e53935', '#43a047', '#1e88e5'];
    page.panels.forEach((panel, i) => {
      const mine = page.objects.filter((o) => o.panelId === panel.id);
      const stickers = mine.filter((o) => o.type === 'sticker');
      const bubbles = mine.filter((o) => o.type === 'bubble');
      expect(stickers).toHaveLength(1);
      expect(bubbles).toHaveLength(1);
      // A blocky-basic star, which the pack says is recolourable, tinted one
      // flat colour: the reader can tell the three pictures apart by colour.
      expect(stickers[0].assetRef).toBe('blocky-basic/star');
      expect(stickers[0].tint).toBe(colours[i]);
      // The tail lands outside the bubble box, so the bubble package has to
      // draw a bubble bigger than its object (and the reader a bigger crop).
      const b = bubbles[0];
      const tail = b.tail;
      expect(tail.x < 0 || tail.x > b.w || tail.y < 0 || tail.y > b.h).toBe(true);
    });
  });

  it('the layout-4 story page has implicit panels and one unpinned character bottom right', async () => {
    const comic = await readComicFile(new Blob([comicBytes()]), await AssetStore.open());
    const page = comic.pages[2];
    expect(page.layout).toBe('4');
    expect(page.panels).toEqual([]);
    expect(page.narration.split('\n')).toHaveLength(2);

    const characters = page.objects.filter((o) => o.type === 'character');
    expect(characters).toHaveLength(1);
    expect(characters[0].panelId).toBeNull();
    const centre = {
      x: characters[0].x + characters[0].w / 2,
      y: characters[0].y + characters[0].h / 2,
    };
    const frames = fourFrames(PAGE_SIZES.wide);
    expect(inside(frames[3], centre)).toBe(true);
    expect(frames.slice(0, 3).some((frame) => inside(frame, centre))).toBe(false);
  });

  it('the pretty wide-3page.json is exactly the zip\'s comic.json', () => {
    const zipText = zipJson(comicBytes());
    const jsonText = readFileSync(join(fixtures, 'wide-3page.json'), 'utf8');
    expect(JSON.parse(jsonText)).toEqual(JSON.parse(zipText));
    // Pretty on disk (hand-readable), compact inside the zip (plan 6.3).
    expect(jsonText).toContain('\n  "format"');
    expect(zipText).not.toContain('\n');
  });
});

describe('tall-legacy-v2.json', () => {
  it('migrates from v2 to the newest version in place and validates as a Tall comic', () => {
    const doc = readFixtureJson('tall-legacy-v2.json');
    expect(doc.version).toBe(2);
    expect(migrateComic(doc)).toBe(doc);
    expect(doc.version).toBe(7);
    expect(validateComic(doc)).toEqual({ ok: true, errors: [] });
    expect(doc.page).toEqual({ width: 1240, height: 1754 });
  });

  it('keeps the awkward shapes the migration must not lose', () => {
    const doc = readFixtureJson('tall-legacy-v2.json');
    migrateComic(doc);
    const [implicit, dialogue] = doc.pages;
    expect(implicit.layout).toBe('3');
    expect(implicit.panels).toEqual([]);
    expect(dialogue.dialogue).toHaveLength(20);
    expect(implicit.titleBar.text.length).toBeGreaterThan(40);
    const sticker = doc.pages.flatMap((p) => p.objects).find((o) => o.type === 'sticker');
    expect(sticker).toMatchObject({ w: 30, h: 30, rotation: 30 });
    expect(sticker.x < 0 || sticker.x + sticker.w > doc.page.width).toBe(true);
    const flipbook = doc.pages.flatMap((p) => p.objects).find((o) => o.type === 'flipbook');
    expect(flipbook.rotation).toBe(30);
    const hashes = Object.keys(doc.assets);
    expect(hashes).toHaveLength(1);
    expect(doc.assets[hashes[0]]).toMatchObject({ mime: 'image/png', width: 1, height: 1 });
  });
});

describe('scripts/fixtures/make-wide-fixture.mjs', () => {
  it('re-runs to byte-identical fixtures', () => {
    const out = mkdtempSync(join(tmpdir(), 'wide-fixture-'));
    try {
      execFileSync(process.execPath, [join(root, 'scripts/fixtures/make-wide-fixture.mjs'), '--out', out], {
        cwd: root,
        stdio: 'pipe',
      });
      const fresh = new Uint8Array(readFileSync(join(out, 'wide-3page.comic')));
      expect(zipJson(fresh)).toBe(zipJson(comicBytes()));
      for (const name of ['wide-3page.json', 'tall-legacy-v2.json']) {
        expect(readFileSync(join(out, name), 'utf8')).toBe(readFileSync(join(fixtures, name), 'utf8'));
      }
    } finally {
      rmSync(out, { recursive: true, force: true });
    }
  });
});