// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest';
import { createComic, createPage } from '../../src/format/comic.js';
import { Editor } from '../../src/core/editor.js';
import {
  STARTER_MAX, STARTER_LABEL_MAX, starterItems, starterPath, importStarter, appendStarterTab, STARTER_TAB_LABEL,
} from '../../src/packages/mychars/starter.js';
import { forgetPanels } from '../../src/packages/images/paste.js';

const item = (over) => ({ file: 'meadow.png', label: 'Meadow', shelf: 'background', width: 800, height: 600, ...over });
const PNG = new Uint8Array([137, 80, 78, 71]);

/** A fetch that answers with `blob`. */
function stubFetch(blob) {
  const spy = vi.fn(async () => ({ ok: true, status: 200, blob: async () => blob }));
  vi.stubGlobal('fetch', spy);
  return spy;
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe('starterItems', () => {
  it('drops a file outside starter/, a gif and a label over 40 letters', () => {
    const kept = starterItems({
      items: [
        item({ file: '../x.png' }),
        item({ file: 'party.gif' }),
        item({ file: 'tall.png', label: 'x'.repeat(STARTER_LABEL_MAX + 1) }),
        item({ file: 'good.jpg', label: 'Good tree', shelf: 'object', width: 400, height: 300 }),
      ],
    });
    expect(kept).toHaveLength(1);
    expect(kept[0].file).toBe('good.jpg');
    expect(kept[0].label).toBe('Good tree');
    expect(kept[0].shelf).toBe('object');
  });

  it('drops absolute paths, hidden folders, unknown shelves and missing sizes', () => {
    const kept = starterItems({
      items: [
        item({ file: '/etc/passwd.png' }),
        item({ file: '.hidden/a.png' }),
        item({ file: 'ok/../../escape.png' }),
        item({ file: 'a.png', shelf: 'sofa' }),
        item({ file: 'b.png', width: 0 }),
        item({ file: 'c.png', height: 'big' }),
        item({ file: 'd.png', label: '' }),
        item({ file: 'real.png', label: 'Real', shelf: 'object', width: 10, height: 10 }),
      ],
    });
    expect(kept.map((one) => one.file)).toEqual(['real.png']);
  });

  it('accepts jpeg as well as png, keeps at most 24 items, and nothing at all without a list', () => {
    const many = [];
    for (let i = 0; i < 30; i += 1) many.push(item({ file: `p${i}.jpeg`, label: `Picture ${i}` }));
    expect(starterItems({ items: many })).toHaveLength(STARTER_MAX);
    expect(STARTER_MAX).toBe(24);
    expect(starterItems(undefined)).toEqual([]);
    expect(starterItems({})).toEqual([]);
    expect(starterItems({ items: 'nope' })).toEqual([]);
  });
});

describe('the Starter tab', () => {
  it('is hidden when the manifest has no items', () => {
    const tablist = document.createElement('div');
    expect(appendStarterTab(tablist, { items: [] }, () => {})).toBe(null);
    expect(appendStarterTab(tablist, undefined, () => {})).toBe(null);
    expect(tablist.children).toHaveLength(0);
    expect(tablist.querySelector(`[id="mychars-tab-starter"]`)).toBe(null);
  });

  it('is a real tab button, 44 px and 18 px text through its class, when items exist', () => {
    const tablist = document.createElement('div');
    const onOpen = vi.fn();
    const button = appendStarterTab(tablist, { items: [item({})] }, onOpen);
    expect(tablist.children).toHaveLength(1);
    expect(button.textContent).toBe(STARTER_TAB_LABEL);
    expect(STARTER_TAB_LABEL).toBe('⭐ Starter');
    expect(button.getAttribute('role')).toBe('tab');
    expect(button.id).toBe('mychars-tab-starter');
    expect(button.className).toBe('mychars-tab');
    button.click();
    expect(onOpen).toHaveBeenCalledTimes(1);
  });

  it('ignores a manifest whose items are all bad, so the tab stays hidden', () => {
    const tablist = document.createElement('div');
    expect(appendStarterTab(tablist, { items: [item({ file: 'x.gif' })] }, () => {})).toBe(null);
    expect(tablist.children).toHaveLength(0);
  });
});

describe('starterPath', () => {
  it('reads a file under starter/, in front of the site\'s base', () => {
    // vitest runs with the site's own base (vite.config.js); the path a
    // picture is fetched from must carry it, or a site served from a folder
    // (GitHub Pages serves /<repo>/ ) asks for /starter/... and gets a 404.
    expect(import.meta.env.BASE_URL).toBe('/');
    expect(starterPath('meadow.png')).toBe('/starter/meadow.png');
    expect(starterPath('props/lantern.png')).toBe('/starter/props/lantern.png');
    expect(starterPath('a b.jpg')).toBe('/starter/a%20b.jpg');
  });

  it('follows a site served from a folder', () => {
    vi.stubEnv('BASE_URL', '/comic-studio/');
    expect(starterPath('props/lantern.png')).toBe('/comic-studio/starter/props/lantern.png');
  });
});

describe('importStarter', () => {
  it('imports through the pasted-picture function once, as one undo step', async () => {
    const editor = new Editor({ comic: createComic('test') });
    const blob = new Blob([PNG], { type: 'image/png' });
    const fetchSpy = stubFetch(blob);
    const addPicture = vi.fn(async () => ({ id: 'object-1' }));
    const object = await importStarter(editor, starterItems({ items: [item({})] })[0], { addPicture });

    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(fetchSpy.mock.calls[0][0]).toBe('/starter/meadow.png');
    expect(addPicture).toHaveBeenCalledTimes(1);
    const args = addPicture.mock.calls[0];
    expect(args[0]).toBe(editor);
    expect(args[1]).toBeInstanceOf(Blob);
    expect(args[1].type).toBe('image/png');
    expect(args[2]).toBe(800);
    expect(args[3]).toBe(600);
    expect(typeof args[4]).toBe('function'); // stillWanted, as the paste passes it
    expect(args[5]).toEqual({ panelId: null, label: 'add starter picture' });
    expect(object).toEqual({ id: 'object-1' });
  });

  it('goes into the selected panel, exactly where a paste would land', async () => {
    const editor = new Editor({ comic: createComic('test') });
    const page = editor.currentPage;
    // A page with one panel, and the child has just picked something in it.
    const panel = { id: 'panel-1', x: 0, y: 0, w: 300, h: 200 };
    page.panels = [panel];
    forgetPanels();
    const chosen = { id: 'shape-1', type: 'shape', panelId: null, x: 20, y: 20, w: 40, h: 40 };
    page.objects.push(chosen);
    editor.select([chosen.id]);
    const blob = new Blob([PNG], { type: 'image/png' });
    stubFetch(blob);
    const addPicture = vi.fn(async () => ({}));
    await importStarter(editor, starterItems({ items: [item({ shelf: 'object', width: 400, height: 300 })] })[0], { addPicture });
    // Same panelForPaste() the paste path uses, so the picture lands in the panel.
    expect(addPicture.mock.calls[0][5]).toEqual({ panelId: 'panel-1', label: 'add starter picture' });
  });

  it('uses the page itself when nothing picks a panel', async () => {
    const editor = new Editor({ comic: createComic('test') });
    const page = editor.currentPage;
    page.panels = [{ id: 'panel-1', x: 0, y: 0, w: 300, h: 200 }];
    forgetPanels();
    stubFetch(new Blob([PNG], { type: 'image/png' }));
    const addPicture = vi.fn(async () => ({}));
    await importStarter(editor, starterItems({ items: [item()] })[0], { addPicture });
    expect(addPicture.mock.calls[0][5]).toEqual({ panelId: null, label: 'add starter picture' });
  });

  it('says so and imports nothing when the file is missing', async () => {
    const editor = new Editor({ comic: createComic('test') });
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 404, blob: async () => new Blob([]) })));
    const addPicture = vi.fn(async () => ({}));
    await expect(importStarter(editor, starterItems({ items: [item({})] })[0], { addPicture }))
      .rejects.toThrow('That starter picture could not be found.');
    expect(addPicture).not.toHaveBeenCalled();
  });

  it('refuses a file that is not png or jpeg and imports nothing', async () => {
    const editor = new Editor({ comic: createComic('test') });
    stubFetch(new Blob([PNG], { type: 'image/gif' }));
    const addPicture = vi.fn(async () => ({}));
    await expect(importStarter(editor, starterItems({ items: [item({})] })[0], { addPicture }))
      .rejects.toThrow('That starter picture is not a PNG or JPEG.');
    expect(addPicture).not.toHaveBeenCalled();
  });

  it('drops the picture when the comic or the page changed while it fetched', async () => {
    const editor = new Editor({ comic: createComic('test') });
    const blob = new Blob([PNG], { type: 'image/png' });
    const addPicture = vi.fn(async () => ({}));
    vi.stubGlobal('fetch', vi.fn(async () => {
      editor.loadComic(createComic('another'));
      return { ok: true, status: 200, blob: async () => blob };
    }));
    const object = await importStarter(editor, starterItems({ items: [item({})] })[0], { addPicture });
    expect(object).toBe(null);
    expect(addPicture).not.toHaveBeenCalled();
  });

  it('never lands on the page the child turned to while it fetched', async () => {
    const { addPicture } = await import('../../src/packages/images/index.js');
    const comic = createComic('test');
    const second = createPage('story', '1');
    comic.pages.push(second);
    const assets = { put: async () => ({ hash: 'a'.repeat(64), mime: 'image/png', width: 800, height: 600 }) };
    const editor = new Editor({ comic, assets });
    const first = editor.currentPage;
    const blob = new Blob([PNG], { type: 'image/png' });
    vi.stubGlobal('fetch', vi.fn(async () => {
      // The child picked a picture on page A, then turned to page B while the
      // picture was still coming. Page A still exists, so a guard that only
      // asks "is the page still here?" lets it land on B.
      editor.setCurrentPage(second.id);
      return { ok: true, status: 200, blob: async () => blob };
    }));
    const object = await importStarter(editor, starterItems({ items: [item({})] })[0], { addPicture });
    expect(object).toBe(null);
    expect(second.objects).toHaveLength(0);
    expect(first.objects).toHaveLength(0);
  });

  it('goes through the size-budget guard: a full comic refuses and keeps nothing', async () => {
    const { addPicture } = await import('../../src/packages/images/index.js');
    const { ComicFullError, comicBytes, recount } = await import('../../src/core/sizeBudget.js');
    const comic = createComic('test');
    comic.title = 'x'.repeat(7_999_500); // right under the 8 000 000 byte ceiling
    recount(comic);
    expect(comicBytes(comic)).toBeGreaterThan(7_990_000);
    const assets = { put: async () => ({ hash: 'a'.repeat(64), mime: 'image/png', width: 800, height: 600 }) };
    const editor = new Editor({ comic, assets });
    stubFetch(new Blob([PNG], { type: 'image/png' }));
    await expect(importStarter(editor, starterItems({ items: [item({})] })[0], { addPicture }))
      .rejects.toBeInstanceOf(ComicFullError);
    expect(Object.keys(comic.assets)).toEqual([]);
    expect(editor.currentPage.objects).toHaveLength(0);
  });
});

describe('the ⭐ Starter tab of 🧺 My stuff', () => {
  it('is a real tab whose cards are the manifest\'s pictures', async () => {
    const { registry } = await import('../../src/core/registry.js');
    await import('../../src/packages/mychars/index.js');
    const manifest = {
      items: [
        item({}),
        item({ file: 'props/lantern.png', label: 'Lantern', shelf: 'object', width: 400, height: 600 }),
      ],
    };
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, status: 200, json: async () => manifest })));
    const editor = new Editor({ comic: createComic('test') });
    registry.get('mychars').activate(editor);

    await vi.waitFor(() => expect(document.querySelector('#mychars-tab-starter')).not.toBe(null));
    const tab = document.querySelector('#mychars-tab-starter');
    expect(tab.textContent).toBe(STARTER_TAB_LABEL);
    expect(tab.getAttribute('role')).toBe('tab');

    tab.click();
    const panel = document.querySelector('#mychars-panel');
    const cards = [...panel.querySelectorAll('button.mychars-pick')];
    expect(cards.map((card) => card.getAttribute('aria-label'))).toEqual(['Add Meadow', 'Add Lantern']);
    expect(panel.querySelector('img.mychars-thumb').getAttribute('src')).toBe('/starter/meadow.png');
    expect(tab.getAttribute('aria-selected')).toBe('true');

    registry.get('mychars').deactivate?.();
    document.querySelectorAll('dialog.mychars-dialog').forEach((d) => d.remove());
  });

  it('is not shown at all when the site ships no pictures', async () => {
    const { registry } = await import('../../src/core/registry.js');
    await import('../../src/packages/mychars/index.js');
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ items: [] }) })));
    const editor = new Editor({ comic: createComic('test') });
    registry.get('mychars').activate(editor);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(document.querySelector('#mychars-tab-starter')).toBe(null);
    // The four fixed tabs (🎭 My cast first), and no ⭐ Starter among them.
    expect(document.querySelectorAll('dialog.mychars-dialog .mychars-tab')).toHaveLength(4);
    document.querySelectorAll('dialog.mychars-dialog').forEach((d) => d.remove());
  });

  it('opens on ⭐ Starter again when that was the tab the child left open', async () => {
    const { registry } = await import('../../src/core/registry.js');
    await import('../../src/packages/mychars/index.js');
    const manifest = { items: [item({})] };
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, status: 200, json: async () => manifest })));
    const editor = new Editor({ comic: createComic('test') });
    const closeButton = () => [...document.querySelectorAll('dialog.mychars-dialog button')]
      .find((b) => b.textContent === '✖️ Close');

    registry.get('mychars').activate(editor);
    await vi.waitFor(() => expect(document.querySelector('#mychars-tab-starter')).not.toBe(null));
    document.querySelector('#mychars-tab-starter').click();
    expect(document.querySelector('#mychars-tab-starter').getAttribute('aria-selected')).toBe('true');
    closeButton().click();

    // Opened again: the manifest is still on its way, so the strip has no
    // ⭐ Starter tab for the first moment. It must not stay on Characters.
    registry.get('mychars').activate(editor);
    await vi.waitFor(() => {
      expect(document.querySelector('#mychars-tab-starter').getAttribute('aria-selected')).toBe('true');
    });
    expect(document.querySelector('#mychars-panel button.mychars-pick')?.getAttribute('aria-label')).toBe('Add Meadow');
    expect(document.querySelector('#mychars-panel').querySelectorAll('.mychars-empty')).toHaveLength(0);

    closeButton().click();
    document.querySelectorAll('dialog.mychars-dialog').forEach((d) => d.remove());
  });
});
