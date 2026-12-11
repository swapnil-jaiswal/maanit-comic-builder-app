/**
 * The comic's own ChatGPT chat (owner: K1). FORMAT_VERSION stays 6: the field
 * is OPTIONAL and checked only when present (like comic.artLook):
 *
 *   comic.chatgpt = { url: string, savedAt: string }
 *     url      the canonical link parseChatLink() returns (https://chatgpt.com/...)
 *     savedAt  ISO 8601 date-time it was kept
 *   Unknown extra keys are ignored (forward compatible).
 *
 * PRIVATE: never drawn in PNG/PDF/print, never put in a published comic.
 * Pure: no DOM, no network. Nothing here ever fetches the link.
 */

/** Where every ChatGPT button goes when the comic has no chat of its own. */
export const CHATGPT_HOME = 'https://chatgpt.com/';

/** Longest link accepted, in characters (after trimming). */
export const MAX_CHAT_URL = 300;

/** The one sentence a wrong paste gets. */
export const WRONG_LINK = 'That is not a ChatGPT chat link. It starts with https://chatgpt.com/c/ '
  + '(copy it from the address bar at the top of your chat).';

const HOSTS = ['chatgpt.com', 'chat.openai.com'];
const ID = '[A-Za-z0-9_-]{1,100}';
const CHAT_PATH = new RegExp(`^/c/${ID}$`);
const PROJECT_PATH = new RegExp(`^/g/g-p-${ID}/project$`);
const PROJECT_CHAT_PATH = new RegExp(`^/g/g-p-${ID}/c/${ID}$`);
/**
 * The one date-time rule of the comic file, shared with continuity.js so a
 * `chatgpt.savedAt` and a `scene.at` are read the same way: date, `T`, hours
 * and minutes, optional seconds (with optional fraction), then Z or an offset.
 * Seconds are optional because an older writer may have dropped them; every
 * value this app writes has them.
 */
export const ISO_DATE_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/;

/**
 * Read a pasted link. Accepted, after trimming white space (and only these):
 *   https://chatgpt.com/c/<id>                     kind 'chat'
 *   https://chatgpt.com/g/<g-p-id>/project         kind 'project'
 *   https://chatgpt.com/g/<g-p-id>/c/<id>          kind 'projectChat'
 * where <id> and the part after "g-p-" are 1..100 of [A-Za-z0-9_-], and
 * <g-p-id> starts with the lowercase "g-p-" (a custom GPT "g-..." is refused).
 * Host chatgpt.com or chat.openai.com (any letter case; chat.openai.com is
 * rewritten to chatgpt.com); no other host (not www.chatgpt.com), scheme https
 * only, no user/password, no port. One trailing slash is allowed. Query and
 * hash are stripped. The returned url is 'https://chatgpt.com' + the path,
 * no trailing slash. Longer than MAX_CHAT_URL, not a string, or anything
 * else: null. Never throws, never fetches.
 * @param {unknown} text
 * @returns {{ url: string, kind: 'chat'|'project'|'projectChat' } | null}
 */
export function parseChatLink(text) {
  if (typeof text !== 'string') return null;
  const t = text.trim();
  if (t.length === 0 || t.length > MAX_CHAT_URL) return null;
  // new URL() silently drops tabs/newlines and turns a backslash into "/": refuse both first.
  // (Other control characters are percent-encoded by URL and fail the path rules below.)
  if (/[\s\\]/.test(t)) return null;
  // The raw address must be https://<host>/..., with no user, password or port.
  const m = /^https:\/\/([^/?#@:]+)(?=[/?#]|$)/i.exec(t);
  if (!m) return null;
  const host = m[1].toLowerCase();
  if (!HOSTS.includes(host)) return null;
  let u;
  try { u = new URL(t); } catch { return null; }
  if (u.protocol !== 'https:' || u.username || u.password || u.port) return null;
  if (u.hostname !== host) return null;
  const path = u.pathname.length > 1 && u.pathname.endsWith('/') ? u.pathname.slice(0, -1) : u.pathname;
  let kind = null;
  if (CHAT_PATH.test(path)) kind = 'chat';
  else if (PROJECT_PATH.test(path)) kind = 'project';
  else if (PROJECT_CHAT_PATH.test(path)) kind = 'projectChat';
  if (!kind) return null;
  return { url: `https://chatgpt.com${path}`, kind };
}

/**
 * Check the comic's optional `chatgpt` field (caller skips undefined). Reports
 * through err(path, msg): not an object -> ('chatgpt', ...); url not a string
 * or not canonical (parseChatLink(url)?.url !== url) -> ('chatgpt.url', ...);
 * savedAt missing or not an ISO date-time (ISO_DATE_TIME above, seconds
 * optional) -> ('chatgpt.savedAt', ...).
 * @param {unknown} value
 * @param {(path: string, msg: string) => void} err
 */
export function validateChatgpt(value, err) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    err('chatgpt', 'must be an object');
    return;
  }
  const parsed = typeof value.url === 'string' ? parseChatLink(value.url) : null;
  if (!parsed || parsed.url !== value.url) {
    err('chatgpt.url', 'must be a canonical ChatGPT chat link (https://chatgpt.com/...)');
  }
  const at = value.savedAt;
  if (typeof at !== 'string' || !ISO_DATE_TIME.test(at) || Number.isNaN(Date.parse(at))) {
    err('chatgpt.savedAt', 'must be an ISO date and time');
  }
}
