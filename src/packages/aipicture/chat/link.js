/**
 * The ONE place that decides where a ChatGPT button goes (owner: K2).
 * No button keeps its own copy of the address.
 */
import { parseChatLink, CHATGPT_HOME, WRONG_LINK } from '../../../format/chatgpt.js';
import { patchDelta, guardGrowth, chargeGrowth } from '../../../core/sizeBudget.js';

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
 * executes nothing.
 * @param {{ comic: object, stack: { execute: (cmd: object) => void } }} editor
 * @param {unknown} text
 * @returns {{ ok: true, url: string } | { ok: false, message: string }}  message = WRONG_LINK
 */
export function keepChat(editor, text) {
  const parsed = parseChatLink(text);
  if (!parsed) return { ok: false, message: WRONG_LINK };
  editor.stack.execute(setChatCommand(editor.comic, parsed.url));
  return { ok: true, url: parsed.url };
}

/**
 * Forget editor.comic's chat (🆕 New chat): ONE editor.stack.execute(
 * setChatCommand(comic, null)). Nothing to forget: no command, returns false.
 * @param {{ comic: object, stack: { execute: (cmd: object) => void } }} editor
 * @returns {boolean}
 */
export function forgetChat(editor) {
  if (!has(editor.comic, 'chatgpt')) return false;
  editor.stack.execute(setChatCommand(editor.comic, null));
  return true;
}
