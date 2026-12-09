/**
 * Starting the next episode (plan A5).
 *
 * "Make another episode" keeps the people a child worked hard on and throws
 * away the pages, so episode 2 starts with the same cast and a fresh cover.
 * Everything here is plain data work, so it runs in unit tests without a DOM.
 */
import { createComic, objectPictureHashes } from '../../format/comic.js';
import { shapeOf } from '../../format/shapes.js';

/**
 * The number the next episode gets.
 * "My comic" gives 2; "Episode 2" gives 3.
 * @param {string} [title]
 * @returns {number}
 */
export function nextEpisodeNumber(title) {
  const m = String(title === undefined || title === null ? '' : title).trim().match(/(\d+)\s*$/);
  return m ? Number(m[1]) + 1 : 2;
}

/**
 * The title of the next episode.
 * "My comic" gives "My comic 2"; "Episode 2" gives "Episode 3".
 * @param {string} [title]
 * @returns {string}
 */
export function nextEpisodeTitle(title) {
  const base = String(title === undefined || title === null ? '' : title).trim() || 'My comic';
  // Only a number after some other words counts as an episode number, so a
  // comic called "2" becomes "2 2" rather than losing its name.
  const m = base.match(/^(.*\S)\s*\d+$/);
  return m ? `${m[1]} ${nextEpisodeNumber(base)}` : `${base} 2`;
}

/**
 * A deep copy of the characters, safe to move into another comic. Pack
 * characters use pack art ("<pack>/<item>"); picture characters name stored
 * pictures, which nextEpisodeComic copies into the new asset table.
 * @param {object[]} [characters]
 * @returns {object[]}
 */
export function copyCharacters(characters) {
  return (characters || []).map((c) => JSON.parse(JSON.stringify(c)));
}

/**
 * The asset entries (image bytes live in IndexedDB under these hashes) used
 * by these objects, copied straight from the comic's asset table.
 * @param {object} comic
 * @param {object[]} objects
 * @returns {Record<string, object>}
 */
export function collectAssets(comic, objects) {
  const out = {};
  const table = (comic && comic.assets) || {};
  for (const object of objects || []) {
    // An object can show more than one picture: a flipbook's actors may hold
    // picture stickers or images of their own.
    for (const hash of objectPictureHashes(object)) {
      if (table[hash]) out[hash] = { ...table[hash] };
    }
  }
  return out;
}

/**
 * The next episode: the same characters and credit list, a fresh cover page
 * carrying the new title, and none of the old pages. The page shape comes
 * across too, so episode 2 of a Wide comic is Wide.
 * @param {object} comic
 * @returns {object} a complete comic, ready for editor.loadComic()
 */
export function nextEpisodeComic(comic) {
  const out = createComic(nextEpisodeTitle(comic.title), shapeOf(comic.page));
  out.characters = copyCharacters(comic.characters);
  out.credits = JSON.parse(JSON.stringify(comic.credits || []));
  // createComic starts with one cover page; give it the episode's name.
  const cover = out.pages[0];
  cover.kind = 'cover';
  cover.layout = 'splash';
  cover.titleBar = { text: out.title, color: '#ffdd00' };
  // Nothing is copied with the pages, but anything the cover keeps needs its
  // pictures, so ask rather than assume.
  out.assets = collectAssets(comic, out.pages.flatMap((p) => p.objects));
  // Picture characters bring their pose pictures along.
  for (const character of out.characters) {
    for (const pose of character.poses || []) {
      if (comic.assets && comic.assets[pose.hash]) out.assets[pose.hash] = { ...comic.assets[pose.hash] };
    }
  }
  return out;
}
