/**
 * Saving a picture character, in one undo step.
 *
 * A new character needs its picture in `comic.assets`, the character itself and
 * the object on the page: addObject refuses a character that is not in the
 * comic yet, and the character refuses a pose whose picture is not in the
 * assets, so all three go into one transaction. Undo then takes the object, the
 * character and the picture entry away together (docs/FORMAT.md section 2).
 *
 * No DOM here, so the undo behaviour is unit-tested in a node environment.
 */
import { addObject, putCharacter } from '../../core/edits.js';
import { addAssetCommand, assetInUse, removeAssetCommand } from '../../core/assetEdits.js';
import { createObject, newId } from '../../format/comic.js';
import { cleanLabel, pictureCharacter, placeSize, withPose, withoutPose } from './poses.js';

/**
 * Add a picture character and put it on the current page.
 * @param {import('../../core/editor.js').Editor} editor
 * @param {{ name: string, poseName: string, entry: { hash: string, mime: string, width: number, height: number } }} props
 * @returns {object} the new character object on the page
 */
export function addPictureCharacter(editor, { name, poseName, entry }) {
  const comic = editor.comic;
  const pageId = editor.currentPageId;
  const made = pictureCharacter({
    id: newId('char'),
    name: cleanLabel(name),
    hash: entry.hash,
    poseName: cleanLabel(poseName),
  });
  const size = placeSize(entry.width, entry.height, comic.page);
  const object = createObject('character', {
    characterId: made.id,
    expression: made.poses[0].name,
    x: size.x,
    y: size.y,
    w: size.w,
    h: size.h,
  });
  editor.stack.sealLast();
  editor.stack.transaction(`add ${made.name}`, () => {
    editor.stack.execute(addAssetCommand(comic, entry));
    editor.stack.execute(putCharacter(comic, made, `add ${made.name}`));
    editor.stack.execute(addObject(comic, pageId, object));
  });
  editor.stack.sealLast();
  editor.select([object.id]);
  return object;
}

/**
 * Add one more pose to a picture character.
 * @param {import('../../core/editor.js').Editor} editor
 * @param {string} characterId
 * @param {{ poseName: string, entry: { hash: string, mime: string, width: number, height: number } }} props
 * @returns {object} the changed character
 */
export function addCharacterPose(editor, characterId, { poseName, entry }) {
  const comic = editor.comic;
  const fresh = comic.characters.find((c) => c.id === characterId);
  if (!fresh) throw new Error('That character is not in this comic any more.');
  const updated = withPose(fresh, { name: cleanLabel(poseName), hash: entry.hash });
  editor.stack.sealLast();
  editor.stack.transaction(`add ${cleanLabel(poseName)} pose`, () => {
    editor.stack.execute(addAssetCommand(comic, entry));
    editor.stack.execute(putCharacter(comic, updated, `change ${updated.name}`));
  });
  editor.stack.sealLast();
  return updated;
}

/**
 * Take one pose off a picture character, and take its picture out of
 * `comic.assets` with it when nothing else shows that picture — all in one
 * undo step, so Ctrl+Z brings the pose and its bytes back together.
 * @param {import('../../core/editor.js').Editor} editor
 * @param {string} characterId
 * @param {string} poseName
 * @returns {object} the changed character
 */
export function removeCharacterPose(editor, characterId, poseName) {
  const comic = editor.comic;
  const fresh = comic.characters.find((c) => c.id === characterId);
  if (!fresh) throw new Error('That character is not in this comic any more.');
  const pose = (Array.isArray(fresh.poses) ? fresh.poses : []).find((p) => p.name === poseName) || null;
  const updated = withoutPose(fresh, poseName);
  editor.stack.sealLast();
  editor.stack.transaction(`remove ${poseName} pose`, () => {
    // The character first: after that the picture is free to go.
    editor.stack.execute(putCharacter(comic, updated, `change ${updated.name}`));
    if (pose && pose.hash && !assetInUse(comic, pose.hash)) {
      editor.stack.execute(removeAssetCommand(comic, pose.hash, `remove ${poseName} picture`));
    }
  });
  editor.stack.sealLast();
  return updated;
}
