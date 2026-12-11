/**
 * What a background that just landed remembers (owner: C5). Pure glue over
 * C3's pending.js / scenes.js / commands.js, so images/index.js only has to run
 * the returned commands inside its existing 'paste picture' transaction (one
 * Ctrl+Z still takes the picture AND its scene away).
 *
 * Two rules of the plan hold here, and they are why this is not a bare
 * setSceneCommand (fix round, PR 58):
 *
 * - A scene problem never loses the picture. The commands are run
 *   best-effort by runSceneCommands: each one in its own nested step, so a
 *   guardGrowth refusal (ComicFullError, at the comic's byte ceiling) undoes
 *   only the scene, never the asset the paste has just added. Both callers
 *   (the single paste and the tray) go through that one function.
 * - A failed paste never eats the child's words. The pending request is taken
 *   inside the command's do() — that is, once the asset is really in the
 *   comic — and given back with notePending() when the scene itself could not
 *   be kept, or when the paste around it rolls back afterwards (the command's
 *   undo() runs while the stack's group is still open; an ordinary Ctrl+Z
 *   runs it with no group open and keeps the words as the command's own).
 */
import { notePending, takePending } from '../aipicture/continuity/pending.js';
import { sceneFields } from '../aipicture/continuity/scenes.js';
import { setSceneCommand } from '../aipicture/continuity/commands.js';

/**
 * Run a background's scene commands inside the caller's undo step.
 *
 * Each command goes through its own nested stack.transaction: the nested call
 * joins the outer 'paste picture' / 'add pictures' group (so one Ctrl+Z still
 * takes picture and scene together) but undoes its own part when it throws.
 * The error is warned about and swallowed, so the picture that is already in
 * the transaction stays.
 * @param {{ transaction: Function, execute: Function }} stack  the editor's command stack
 * @param {object[]} commands  what backgroundSceneCommands() returned
 * @returns {number} how many scene commands were kept
 */
export function runSceneCommands(stack, commands) {
  const list = Array.isArray(commands) ? commands : [];
  if (!stack || typeof stack.transaction !== 'function' || typeof stack.execute !== 'function') return 0;
  let kept = 0;
  for (const command of list) {
    if (!command) continue;
    // Lets the command tell a roll back of the paste around it (the group is
    // still open) from an ordinary undo.
    if (typeof command.joinStack === 'function') command.joinStack(stack);
    try {
      stack.transaction('remember scene', () => stack.execute(command));
      kept += 1;
    } catch (e) {
      // A scene is a memory of the picture, never a reason to lose it.
      console.warn('The scene was not remembered:', e);
    }
  }
  return kept;
}

/**
 * One background's scene as an undoable command that claims the words only
 * when it is really run.
 *
 * The take happens in do(), after addAssetCommand has put the asset in the
 * comic: a picture the paste then refuses leaves the pending request where it
 * was. A do() that throws (guardGrowth / ComicFullError) gives the words back
 * with notePending, so the next background still gets them. The words are
 * taken once only — a redo after an undo reuses them instead of asking the
 * tab for a request that has already gone.
 * @param {object} comic
 * @param {string} hash  the asset the paste just added
 * @param {{ comicId: string, photo: boolean, now: number, batch: boolean }} info
 * @returns {{ label: string, kind: string, hash: string, do: () => void, undo: () => void }}
 */
function rememberSceneCommand(comic, hash, { comicId, photo, now, batch }) {
  /** The scene field, worked out on the first do() and kept for a redo. */
  let scene = null;
  /** The setSceneCommand that last ran, so undo() reverses exactly that one. */
  let command = null;
  /** The words this command took from the child (null for a batch). */
  let taken = null;
  /** The take happens once; after that the words are this command's own. */
  let asked = false;
  /** The stack that runs this command (set by runSceneCommands), if any. */
  let stack = null;
  return {
    label: 'remember scene',
    kind: 'setScene',
    hash,
    joinStack(next) {
      stack = next;
    },
    do() {
      if (!asked) {
        asked = true;
        taken = !batch && comicId ? takePending(comicId, now) : null;
      }
      if (!scene) scene = sceneFields({ pending: taken, photo, now });
      command = setSceneCommand(comic, hash, scene);
      try {
        command.do();
      } catch (e) {
        // The picture is in and the scene is not: the child's words go back
        // into the tab's memory (notePending) so the next background gets them.
        if (taken) {
          notePending(taken);
          taken = null;
          asked = false;
        }
        throw e;
      }
    },
    undo() {
      if (command) command.undo();
      // The group is still open only while a transaction rolls back (the paste
      // failed after its scene had gone in): the words go back to the tab, as
      // they do when the scene itself is refused. An ordinary undo / redo runs
      // with no group open and keeps the words as this command's own.
      if (taken && stack && stack.openGroup) {
        notePending(taken);
        taken = null;
        asked = false;
        scene = null;
      }
    },
  };
}

/**
 * The commands to run after addAssetCommand for a background that came in.
 * The pending request for comic.id is claimed by the command itself, when it
 * runs (takePending inside do()), and the field is built with
 * sceneFields({ pending, photo: mime === 'image/jpeg', now }).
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
  return [rememberSceneCommand(comic, hash, {
    comicId,
    photo,
    now,
    batch: opts.batch === true,
  })];
}
