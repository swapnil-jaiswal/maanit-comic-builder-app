/**
 * "🧑 Make it a character": a picture that is already on the page becomes a
 * picture character, in the very same spot.
 *
 * The picture is not copied or re-encoded: the character's one pose points at
 * the same hash in `comic.assets`, so nothing grows in the file. The new
 * character object takes the image object's box, panel and stacking place, and
 * the image goes away — all in one transaction, so Ctrl+Z gives the picture
 * back exactly where it was.
 *
 * No DOM here (plan speed, piece A2): the button lives in My stuff.
 */
import { addObject, putCharacter, removeObject } from '../../core/edits.js';
import { createObject, newId } from '../../format/comic.js';
import { pictureCharacter } from './poses.js';

/**
 * Turn one image object into a picture character.
 * @param {import('../../core/editor.js').Editor} editor
 * @param {string} objectId  the image object on the current page
 * @param {{ name: string }} props
 * @returns {object} the character object now on the page
 * @throws {Error} when that object is not a picture on this page
 */
export function promoteToCharacter(editor, objectId, { name }) {
  const comic = editor.comic;
  const pageId = editor.currentPageId;
  const page = editor.currentPage;
  const objects = Array.isArray(page.objects) ? page.objects : [];
  const at = objects.findIndex((o) => o.id === objectId);
  if (at < 0) throw new Error('That picture is not on this page any more.');
  const image = objects[at];
  if (!image || image.type !== 'image' || typeof image.assetHash !== 'string' || !image.assetHash) {
    throw new Error('Only a picture can be made into a character.');
  }
  if (!comic.assets || !Object.prototype.hasOwnProperty.call(comic.assets, image.assetHash)) {
    throw new Error('That picture is no longer in this comic.');
  }
  const made = pictureCharacter({
    id: newId('char'),
    name,
    hash: image.assetHash,
    poseName: 'standing',
  });
  const object = createObject('character', {
    characterId: made.id,
    expression: made.poses[0].name,
    x: image.x,
    y: image.y,
    w: image.w,
    h: image.h,
    rotation: image.rotation,
    flipX: image.flipX,
    flipY: image.flipY,
    panelId: image.panelId === undefined ? null : image.panelId,
  });
  editor.stack.sealLast();
  editor.stack.transaction('make character', () => {
    // The character first (a character object needs its character in the
    // comic), then the picture goes and the character object takes its
    // stacking place in the same step. Removing before adding keeps the page
    // at the same number of objects, so a page that is already full can still
    // be turned into one: adding first would go one over the limit. Undo walks
    // it back the other way and the picture returns to the very same spot.
    editor.stack.execute(putCharacter(comic, made, 'make character'));
    editor.stack.execute(removeObject(comic, pageId, image.id));
    editor.stack.execute(addObject(comic, pageId, object, at));
  });
  editor.stack.sealLast();
  editor.select([object.id]);
  return object;
}
