/**
 * The ONE place that decides where a ChatGPT button goes (owner: K2).
 * No button keeps its own copy of the address.
 */
import { parseChatLink, CHATGPT_HOME, WRONG_LINK } from '../../../format/chatgpt.js';
import { patchDelta, guardGrowth, chargeGrowth, ComicFullError } from '../../../core/sizeBudget.js';

const has = (object, key) => Object.prototype.hasOwnProperty.call(object, key);

export { CHATGPT_HOME, WRONG_LINK };

/**
 * The comic's own chat when it has a valid one (parseChatLink(url)?.url ===
 * url), else CHATGPT_HOME. Never throws (null, undefined, junk -> home).
 * @param {object | null | undefined} comic
 * @returns {string}
 */
export function chatUrlFor(comic) {
  const url = comic && comic.chatgpt && comic.chatgpt.url;
  if (typeof url !== 'string') return CHATGPT_HOME;
  const parsed = parseChatLink(url);
  return parsed && parsed.url === url ? url : CHATGPT_HOME;
}

/**
 * True when chatUrlFor(comic) is the comic's own chat.
 * @param {object | null | undefined} comic
 * @returns {boolean}
 */
export function hasChat(comic) {
  return chatUrlFor(comic) !== CHATGPT_HOME;
}

/**
 * Undoable: set (url) or forget (null) comic.chatgpt. Shaped like
 * continuity/commands.js setArtLookCommand (sizeBudget patchDelta/guardGrowth/
 * chargeGrowth, comic.updatedAt). do() writes { url, savedAt: now.toISOString() }
 * (or deletes the key); undo() restores the earlier value exactly (deletes the
 * key when it was absent).
 * @param {object} comic
 * @param {string | null} url  must already be canonical (parseChatLink(url).url === url)
 * @param {Date} [now]
 * @returns {{ label: 'chat link', kind: 'setChat', do: () => void, undo: () => void }}
 * @throws {Error} WRONG_LINK, at creation, when url is not null and not canonical
 */
export function setChatCommand(comic, url, now = new Date()) {
  if (url !== null && parseChatLink(url)?.url !== url) throw new Error(WRONG_LINK);
  let had = false;
  let before;
  let delta = 0;
  return {
    label: 'chat link',
    kind: 'setChat',
    do() {
      had = has(comic, 'chatgpt');
      before = comic.chatgpt;
      const next = url === null ? undefined : { url, savedAt: now.toISOString() };
      delta = patchDelta(comic, { chatgpt: next });
      guardGrowth(comic, delta);
      if (next) comic.chatgpt = next;
      else delete comic.chatgpt;
      chargeGrowth(comic, delta);
      comic.updatedAt = new Date().toISOString();
    },
    undo() {
      if (had) comic.chatgpt = before;
      else delete comic.chatgpt;
      chargeGrowth(comic, -delta);
      comic.updatedAt = new Date().toISOString();
    },
  };
}

/**
 * Keep a pasted link for editor.comic: parse it, then ONE editor.stack.execute(
 * setChatCommand(...)) (one Ctrl+Z, auto-saved like any edit). A wrong paste
 * executes nothing. A comic at its 8 MB ceiling refuses the command
 * (ComicFullError from guardGrowth): that sentence comes back as the message,
 * so the child reads why the press did nothing instead of the press dying.
 * @param {{ comic: object, stack: { execute: (cmd: object) => void } }} editor
 * @param {unknown} text
 * @returns {{ ok: true, url: string } | { ok: false, message: string }}  message = WRONG_LINK or the size refusal
 */
export function keepChat(editor, text) {
  const parsed = parseChatLink(text);
  if (!parsed) return { ok: false, message: WRONG_LINK };
  try {
    editor.stack.execute(setChatCommand(editor.comic, parsed.url));
  } catch (error) {
    if (!(error instanceof ComicFullError)) throw error;
    return { ok: false, message: error.message };
  }
  return { ok: true, url: parsed.url };
}

/**
 * Forget editor.comic's chat (🆕 New chat): ONE editor.stack.execute(
 * setChatCommand(comic, null)). Nothing to forget: no command, `ok: false`
 * with no message. The same size-budget refusal as keepChat comes back as a
 * message rather than thrown out of the click.
 * @param {{ comic: object, stack: { execute: (cmd: object) => void } }} editor
 * @returns {{ ok: boolean, message: string }}  message is '' unless a refusal has a sentence
 */
export function forgetChat(editor) {
  if (!has(editor.comic, 'chatgpt')) return { ok: false, message: '' };
  try {
    editor.stack.execute(setChatCommand(editor.comic, null));
  } catch (error) {
    if (!(error instanceof ComicFullError)) throw error;
    return { ok: false, message: error.message };
  }
  return { ok: true, message: '' };
}
