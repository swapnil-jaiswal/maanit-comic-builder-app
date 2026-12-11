/**
 * What a background that just landed remembers (owner: C5). Pure glue over
 * C3's pending.js / scenes.js / commands.js, so images/index.js only has to run
 * the returned commands inside its existing 'paste picture' transaction (one
 * Ctrl+Z still takes the picture AND its scene away).
 */
import { takePending } from '../aipicture/continuity/pending.js';
import { sceneFields } from '../aipicture/continuity/scenes.js';
import { setSceneCommand } from '../aipicture/continuity/commands.js';

/**
 * The commands to run after addAssetCommand for a background that came in.
 * Takes the pending request for comic.id (takePending), builds the field with
 * sceneFields({ pending, photo: mime === 'image/jpeg', now }) and returns
 * [setSceneCommand(comic, hash, field)].
 * With { batch: true } the pending request is NOT taken (a tray of many
 * pictures never claims the words) and the field is { at } (+ photo).
 * @param {object} comic
 * @param {string} hash the asset just added
 * @param {{ mime: string, now?: number, batch?: boolean }} info
 * @returns {Array<{ label: string, kind: string, do: () => void, undo: () => void }>}
 */
export function backgroundSceneCommands(comic, hash, info) {
  const opts = info && typeof info === 'object' ? info : {};
  const given = Number(opts.now);
  const now = Number.isFinite(given) ? given : Date.now();
  const photo = opts.mime === 'image/jpeg';
  // A tray of many pictures is not the request the child has just copied, so
  // it never claims the words: only a single background takes them, once.
  const comicId = comic && typeof comic.id === 'string' ? comic.id : '';
  const pending = opts.batch === true || !comicId ? null : takePending(comicId, now);
  return [setSceneCommand(comic, hash, sceneFields({ pending, photo, now }))];
}
