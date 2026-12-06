/**
 * The ready-made 3-page adventure the app opens with (plan B2: "Remix the
 * sample"). A child changes the words, characters and stickers instead of
 * starting from a blank page.
 */
import { createComic, createPage, createObject, newId } from '../format/comic.js';
import { panelsForLayout, reservesStoryText } from '../packages/panels/layouts.js';
import { starterCharacters } from '../packages/characters/parts.js';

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
  comic.characters = starterCharacters();
  const [jj, mikey] = comic.characters;

  // Cover
  const cover = withPanels(comic, comic.pages[0]);
  const cp = cover.panels[0];
  cover.objects.push(
    createObject('caption', { text: 'The Amazing Story of JJ and Mikey', ...inPanel(cp, 0.06, 0.04, 1000, 260), panelId: cp.id, fill: '#ffcc00', fontSize: null, align: 'center' }),
    createObject('character', { characterId: jj.id, expression: 'happy', ...inPanel(cp, 0.12, 0.3, 340, 680) }),
    createObject('character', { characterId: mikey.id, expression: 'surprised', ...inPanel(cp, 0.56, 0.32, 340, 680) }),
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
    createObject('character', { characterId: jj.id, expression: 'surprised', ...inPanel(top, 0.08, 0.08, 220, 440) }),
    createObject('bubble', { text: 'Look, a map!', style: 'speech', ...inPanel(top, 0.32, 0.06, 380, 200), tail: { x: 40, y: 240 } }),
    createObject('character', { characterId: mikey.id, expression: 'happy', ...inPanel(bottom, 0.66, 0.08, 220, 440) }),
    createObject('bubble', { text: 'Treasure! Let\'s go!', style: 'shout', ...inPanel(bottom, 0.18, 0.08, 420, 230), tail: { x: 430, y: 160 } }),
    createObject('sticker', { assetRef: 'blocky-basic/treasure', ...inPanel(bottom, 0.08, 0.55, 180, 180) }),
  );

  // Recap page
  const recap = withPanels(comic, createPage('recap', '1'));
  recap.titleBar = { text: 'Recap', color: '#b9f6ca' };
  withPanels(comic, recap);
  const rp = recap.panels[0];
  recap.narration = 'What happened: ✔ found a map  ✔ made a plan  ✔ set off on an adventure';
  recap.objects.push(
    createObject('character', { characterId: jj.id, expression: 'happy', ...inPanel(rp, 0.1, 0.1, 220, 440) }),
    createObject('character', { characterId: mikey.id, expression: 'happy', ...inPanel(rp, 0.7, 0.1, 220, 440) }),
    createObject('sfx', { text: 'To be continued...', ...inPanel(rp, 0.25, 0.42, 560, 200), fill: '#ff8a80' }),
  );

  comic.pages.push(story, recap);
  return comic;
}
