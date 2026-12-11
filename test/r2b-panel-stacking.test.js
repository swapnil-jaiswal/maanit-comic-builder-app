// @vitest-environment jsdom
/**
 * R2, panel by panel: a page read one panel at a time keeps the page's own
 * stacking order inside each panel.
 *
 * DeepSeek's and Sol's final-round finding: motionGroups put every stationary
 * object of the whole page into ONE bottom raster (reveal.js "still") and gave
 * each reading stop's layer only its movers, so a zooming background painted
 * over the characters, captions and words the page draws on top of it. The fix
 * hands each stop the whole of its own picture from its lowest mover to the end
 * of that picture's objects, in page order, and leaves only what sits under the
 * first picture's lowest mover for the shared raster.
 */
import { describe, expect, it, vi } from 'vitest';
import { createComic, createPage } from '../src/format/comic.js';
import { motionGroups } from '../src/packages/export/motion/reveal.js';
import { mountMotion } from '../src/packages/export/motion/layer.js';

/** Every drawn thing comes back as its own see-through picture, named after its id. */
vi.mock('../src/packages/export/motion/objectImage.js', () => ({
  renderObjectImage: vi.fn(async (_comic, object) => ({
    url: `data:obj-${object.id}`,
    box: { x: object.x, y: object.y, w: object.w, h: object.h },
  })),
}));

/** The layer's own word for "nothing to paint here". */
const CLEAR_PICTURE = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';

const picture = (id, box, more = {}) => ({
  id,
  type: 'image',
  rotation: 0,
  flipX: false,
  flipY: false,
  locked: false,
  panelId: null,
  ...box,
  ...more,
});

/**
 * A two-panel page whose second picture is a red background slowly zooming in,
 * with a blue picture the page draws on top of it. Both sit inside the lower
 * panel (page 1240x1754, lower panel y 667..1264), so nothing crosses a panel
 * and the page is read panel by panel.
 */
function redUnderBlue() {
  const comic = createComic('R');
  const page = createPage('story', '2');
  comic.pages.push(page);
  const red = picture('red', { x: 45, y: 670, w: 1150, h: 590 }, { camera: 'zoom' });
  const blue = picture('blue', { x: 200, y: 760, w: 500, h: 400 });
  page.objects.push(red, blue);
  return { comic, page, red, blue };
}

/**
 * Build the reader's layers the way export/index.js:makeLayers does: one layer
 * per reading stop, bottom first, only the bottom one painting the shared still
 * picture and every layer above it carrying a clear picture.
 * @returns {Promise<string[]>} every picture drawn, in the order it paints
 */
async function composeLayers(comic, page) {
  const host = document.createElement('div');
  const { groups } = motionGroups(comic, page, { whole: false });
  expect(groups.length).toBeGreaterThan(0);
  const stillPages = [];
  const sharedStill = async (_comic, drawn) => {
    stillPages.push(drawn.objects.map((object) => object.id));
    return 'data:still';
  };
  for (let i = 0; i < groups.length; i++) {
    const drawPage = i === 0 ? sharedStill : async () => CLEAR_PICTURE;
    const layer = await mountMotion({
      host,
      comic,
      page: groups[i].page,
      assets: {},
      scale: 1,
      once: false,
      renderPageImage: drawPage,
    });
    if (layer) layer.pause();
  }
  const urls = [...host.querySelectorAll('img')].map((img) => img.getAttribute('src'));
  return { urls, stillPages };
}

describe('a page read panel by panel', () => {
  it('keeps the blue picture in the zooming red picture\'s own group, over it', () => {
    const { comic, page } = redUnderBlue();
    const made = motionGroups(comic, page, { whole: false });
    const lower = made.groups.find((group) => group.stop === 1);
    expect(lower.page.objects.map((o) => o.id)).toEqual(['red', 'blue']);
    // The bottom raster carries neither: the layer paints both, blue last.
    expect(made.still.objects.map((o) => o.id)).toEqual([]);
  });

  it('paints blue after red, so the zooming background never hides it', async () => {
    const { comic, page } = redUnderBlue();
    const { urls, stillPages } = await composeLayers(comic, page);
    expect(stillPages[0]).not.toContain('blue');
    expect(urls).toEqual(['data:still', 'data:obj-red', 'data:obj-blue']);
  });

  it('still leaves a thing drawn under the first picture to the bottom raster', async () => {
    const comic = createComic('R');
    const page = createPage('story', '2');
    comic.pages.push(page);
    const paper = picture('paper', { x: 45, y: 670, w: 1150, h: 590 });
    const red = picture('red', { x: 45, y: 670, w: 1150, h: 590 }, { camera: 'zoom' });
    page.objects.push(paper, red);
    const made = motionGroups(comic, page, { whole: false });
    expect(made.still.objects.map((o) => o.id)).toEqual(['paper']);
    expect(made.groups.map((group) => group.page.objects.map((o) => o.id))).toEqual([['red']]);
  });
});
