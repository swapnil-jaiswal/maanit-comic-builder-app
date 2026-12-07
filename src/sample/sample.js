/**
 * The ready-made 3-page adventure the app opens with (plan B2: "Remix the
 * sample"). A child changes the words, characters and stickers instead of
 * starting from a blank page.
 *
 * Its two friends are drawn in the block-world style: JJ in blue and Mikey in
 * green, built from the blockworld-basic pack. The story, the words, the
 * layout and the objects are the same as they were.
 */
import { createComic, createPage, createObject, newId } from '../format/comic.js';
import { panelsForLayout, reservesStoryText } from '../packages/panels/layouts.js';
import { figureFloorGap } from '../packages/characters/parts.js';
import {
  BLOCKWORLD_FRAME, BLOCKWORLD_INK_HEIGHT, BLOCKWORLD_PLACE, BLOCKWORLD_STYLE, blockworldDefaultParts,
} from '../packages/characters/blockworld.js';

/**
 * A block-world figure is drawn in the pack's own art frame scaled to fit its
 * box, and only BLOCKWORLD_INK_HEIGHT of those rows are ink (head to feet) —
 * the numbers blockworld.js draws with. So the box is as many times taller
 * than the figure seen in it as the frame is taller than its ink, and the feet
 * stand one figureFloorGap above the box's floor (blockworldBox's FLOOR_GAP),
 * not on it.
 */
const INK_SHARE = BLOCKWORLD_INK_HEIGHT / BLOCKWORLD_FRAME.h;
const BOX_FLOOR = 1 - figureFloorGap(BLOCKWORLD_STYLE);
/** A block-world box is the pack's own 3 tall to 1 wide (BLOCKWORLD_PLACE). */
const BOX_W_PER_H = BLOCKWORLD_PLACE.w / BLOCKWORLD_PLACE.h;

/**
 * The box for a block-world figure `inkH` tall (the height a child sees, not
 * the box's, which is half again as tall), centred on `cx`, feet on `feetY`,
 * belonging to the panel `panelId`.
 * @param {number} cx centre, in page units
 * @param {number} feetY where the figure stands
 * @param {number} inkH how tall the drawn figure is
 * @param {string} panelId the panel the figure stands in
 * @returns {{ x: number, y: number, w: number, h: number, panelId: string }}
 */
function figureIn(cx, feetY, inkH, panelId) {
  const h = Math.round(inkH / INK_SHARE);
  const w = Math.round(h * BOX_W_PER_H);
  // The pack's frame has empty rows above the head and below the feet, so the
  // feet stand just above the box's floor, not on it.
  return { x: Math.round(cx - w / 2), y: Math.round(feetY - BOX_FLOOR * h), w, h, panelId };
}

/**
 * The sample's two friends in the block-world style: the same names and the
 * same two looks (JJ in blue, Mikey in green), built from the pack's own
 * explorer parts — no art of its own, and no hat: their parts set is hat-none,
 * and the pack's explorer hat is Tavi's own look.
 * Mikey's hair is black where JJ's is brown. Their ids keep the sample apart
 * from the blocky starters, so both stay on offer in Ready-made.
 * @returns {object[]} two format v1 characters
 */
export function sampleCharacters() {
  return [
    {
      id: 'char_bw_jj',
      name: 'JJ',
      style: BLOCKWORLD_STYLE,
      parts: blockworldDefaultParts(),
      colors: {
        skin: '#f2c9a0', hair: '#58362e', shirt: '#2f6fdf', pants: '#37474f', shoes: '#413c4d',
      },
    },
    {
      id: 'char_bw_mikey',
      name: 'Mikey',
      style: BLOCKWORLD_STYLE,
      parts: blockworldDefaultParts(),
      colors: {
        skin: '#c68a5a', hair: '#211c1f', shirt: '#43a047', pants: '#455a64', shoes: '#413c4d',
      },
    },
  ];
}

function withPanels(comic, page) {
  page.panels = panelsForLayout(page.layout, comic.page, {
    titleBar: Boolean(page.titleBar),
    storyText: reservesStoryText(page.layout),
  }).map((r) => ({ id: newId('panel'), ...r }));
  return page;
}

function inPanel(panel, fx, fy, w, h) {
  return { x: Math.round(panel.x + panel.w * fx), y: Math.round(panel.y + panel.h * fy), w, h, panelId: panel.id };
}

/** @returns {object} a valid format v1 comic */
export function sampleComic() {
  const comic = createComic('The Amazing Story of JJ and Mikey');
  comic.credits = ['Story and pictures: you!'];
  comic.characters = sampleCharacters();
  const [jj, mikey] = comic.characters;

  // Cover
  const cover = withPanels(comic, comic.pages[0]);
  const cp = cover.panels[0];
  cover.objects.push(
    createObject('caption', { text: 'The Amazing Story of JJ and Mikey', ...inPanel(cp, 0.06, 0.04, 1000, 260), panelId: cp.id, fill: '#ffcc00', fontSize: null, align: 'center' }),
    createObject('character', { characterId: jj.id, expression: 'happy', ...figureIn(349, 1430, 870, cp.id) }),
    createObject('character', { characterId: mikey.id, expression: 'surprised', ...figureIn(860, 1430, 870, cp.id) }),
    createObject('sfx', { text: 'WOW!', ...inPanel(cp, 0.33, 0.2, 380, 180), rotation: -8 }),
    createObject('caption', { text: 'Two best friends. One giant treasure hunt.', ...inPanel(cp, 0.08, 0.84, 940, 180), fill: '#ffffff' }),
  );

  // Story page
  const story = withPanels(comic, createPage('story', '2'));
  story.titleBar = { text: 'Page 1 · Episode 1', color: '#7fd3ff' };
  withPanels(comic, story);
  const [top, bottom] = story.panels;
  story.narration = 'JJ and Mikey find an old map inside a stone block.';
  story.dialogue = [
    { speaker: 'JJ', text: 'Look, a map!' },
    { speaker: 'Mikey', text: 'Treasure! Let\'s go!' },
  ];
  story.objects.push(
    createObject('sticker', { assetRef: 'blocky-basic/block-stone', ...inPanel(top, 0.42, 0.45, 200, 200) }),
    createObject('character', { characterId: jj.id, expression: 'surprised', ...figureIn(242, 700, 400, top.id) }),
    createObject('bubble', { text: 'Look, a map!', style: 'speech', ...inPanel(top, 0.32, 0.06, 380, 200), tail: { x: 40, y: 240 } }),
    createObject('character', { characterId: mikey.id, expression: 'happy', ...figureIn(915, 1257, 400, bottom.id) }),
    createObject('bubble', { text: 'Treasure! Let\'s go!', style: 'shout', ...inPanel(bottom, 0.18, 0.08, 420, 230), tail: { x: 430, y: 160 } }),
    createObject('sticker', { assetRef: 'blockworld-stickers/ore-treasure-chest', ...inPanel(bottom, 0.08, 0.55, 200, 200) }),
  );

  // Recap page
  const recap = withPanels(comic, createPage('recap', '1'));
  recap.titleBar = { text: 'Recap', color: '#b9f6ca' };
  withPanels(comic, recap);
  const rp = recap.panels[0];
  recap.narration = 'What happened: ✔ found a map  ✔ made a plan  ✔ set off on an adventure';
  recap.objects.push(
    createObject('character', { characterId: jj.id, expression: 'happy', ...figureIn(266, 1257, 420, rp.id) }),
    createObject('character', { characterId: mikey.id, expression: 'happy', ...figureIn(962, 1257, 420, rp.id) }),
    createObject('sfx', { text: 'To be continued...', ...inPanel(rp, 0.25, 0.42, 560, 200), fill: '#ff8a80' }),
  );

  comic.pages.push(story, recap);
  return comic;
}
