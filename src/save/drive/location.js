/**
 * Where the app's comics are in Drive, in one short plain line a parent can
 * follow (piece I).
 *
 * The line is built only from what this browser already recorded about the
 * folder (`folderId`, and the folder's own name), so showing it costs no
 * Google request. Nothing else may go into the link: the token never reaches a
 * URL, and the folder id is the only thing after `/folders/`, encoded.
 */
import { FOLDER_NAME } from './api.js';

/** The words of the link that comes after the line. */
export const OPEN_IN_DRIVE = 'Open in Drive';

/** A folder name longer than this is cut: the line has to stay one line. */
const MAX_NAME_CHARS = 60;

/**
 * The Drive address of the app's folder, or '' when its id is not known.
 * @param {unknown} folderId
 * @returns {string}
 */
export function folderUrl(folderId) {
  const id = typeof folderId === 'string' ? folderId : '';
  if (!id) return '';
  return `https://drive.google.com/drive/folders/${encodeURIComponent(id)}`;
}

/**
 * `My Drive > <name>`, with the name as the app's folder record has it. A
 * missing name falls back to the name the app gives the folder it makes in the
 * Drive root. Zero-width and bidi characters are dropped, then line breaks and
 * runs of spaces are folded to one space: a name pasted from a right-to-left
 * document can carry a bidirectional override or an isolate that would reorder
 * the rest of the line, and a zero-width character would show as a gap.
 *
 * The name is cut to MAX_NAME_CHARS characters counted with Array.from, so a
 * face made of two UTF-16 units is one character and is never split in half,
 * and a cut name ends in "…" so a grown-up can see it is shorter than Drive's.
 * @param {unknown} [name]
 * @returns {string}
 */
export function folderPath(name) {
  const clean = String(typeof name === 'string' ? name : '')
    .replace(/[\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  const chars = Array.from(clean);
  const shown = chars.length > MAX_NAME_CHARS
    ? `${chars.slice(0, MAX_NAME_CHARS - 1).join('')}…`
    : clean;
  return `My Drive > ${shown || FOLDER_NAME}`;
}

/**
 * The line for the Drive block, or null when there is nothing to say. `kind` is
 * 'saved' after a save and 'list' while the comics on Drive are listed; any
 * other kind (nothing yet, or a line that has been reset) has no line, so a
 * stale one can never linger beside a comic it does not describe.
 * @param {'saved' | 'list'} kind
 * @param {{ folderId?: string, folderName?: string } | null | undefined} state
 *   the stored Drive state (syncState.js): only the folder fields are read
 * @returns {{ text: string, href: string } | null}
 */
export function whereLine(kind, state) {
  if (kind !== 'saved' && kind !== 'list') return null;
  if (!state || typeof state !== 'object') return null;
  const href = folderUrl(state.folderId);
  if (!href) return null;
  const lead = kind === 'list' ? 'Comics are in:' : 'Saved to:';
  return { text: `${lead} ${folderPath(state.folderName)}`, href };
}
