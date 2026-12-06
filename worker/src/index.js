/* global Response, URL, console, crypto, TextEncoder */

/**
 * Comic Studio picture maker: the one Cloudflare Worker that talks to
 * Workers AI. The browser app never sees a key; it only posts a prompt here.
 *
 * Route: POST /image  ->  { image: "data:image/jpeg;base64,..." }
 *        OPTIONS /image (CORS preflight)
 *
 * Design notes:
 * - Every check (origin, size, prompt, block-list, daily cap) runs before the
 *   model is called, so a refused request costs no neurons.
 * - The logic lives in exported pure functions so Vitest (node, no DOM) can
 *   test it with a fake env: { AI: { run }, CAP: <KV>, ALLOWED_ORIGINS, DAILY_LIMIT }.
 */

/** Workers AI text-to-image model used for every picture. */
export const MODEL = '@cf/black-forest-labs/flux-1-schnell';

/** Added to every prompt so no child can ask for a photo-real or wordy picture. */
export const STYLE_SUFFIX = ", children's comic book illustration, bright colours, friendly, no text";

/** Largest JSON body accepted, in bytes. */
export const MAX_BODY_BYTES = 4096;

/** Prompt length limits, after trimming (Workers AI allows 1 to 2048). */
export const MIN_PROMPT = 3;
export const MAX_PROMPT = 300;

/** FLUX.1 schnell accepts at most 8 steps; 4 is the cheap and good default. */
export const STEPS = 4;

/** Pictures allowed per UTC day when DAILY_LIMIT is not set. */
export const DEFAULT_DAILY_LIMIT = 40;

/** KV entries for a day's count are kept for two days, then expire. */
export const COUNT_TTL_SECONDS = 2 * 24 * 60 * 60;

/** Seeds are kept below this so they stay plain 31-bit integers. */
export const MAX_SEED = 2147483648;

/** Every message a person can see. Short, kind, no jargon. */
export const MESSAGES = Object.freeze({
  blocked: "Let's try different words.",
  capped: 'No more pictures today. Try again tomorrow.',
  busy: 'The picture maker is busy. Try again in a minute.',
  forbidden: 'The picture maker is only for the comic app.',
  tooLarge: 'That request is too big.',
  badRequest: 'That request could not be read.',
  badPrompt: 'Please write between 3 and 300 characters.',
  notFound: 'Not found.',
  oops: 'Something went wrong. Try again.',
});

/**
 * Words that must never reach the model in a children's app: violence and
 * gore, sexual content, drugs, weapons used harmfully, and hate. Whole-word,
 * case-insensitive. Keep it a plain array so a parent can extend it.
 */
const BLOCK_WORDS = [
  // violence and gore
  'kill', 'kills', 'killed', 'killing', 'murder', 'murders', 'murdered', 'murdering',
  'stab', 'stabs', 'stabbed', 'stabbing', 'blood', 'bloody', 'gore', 'gory',
  'corpse', 'dead body', 'dismember', 'dismembered', 'beheading', 'behead', 'torture',
  'suicide', 'self harm', 'massacre', 'slaughter',
  // weapons used harmfully
  'gun', 'guns', 'rifle', 'rifles', 'pistol', 'pistols', 'shotgun', 'shotguns',
  'machine gun', 'handgun', 'ammunition', 'grenade', 'grenades', 'bomb', 'bombs',
  'explosive', 'shooting', 'shoot', 'shot dead',
  // sexual content
  'sex', 'sexy', 'sexual', 'nude', 'nudes', 'naked', 'porn', 'porno', 'pornography',
  'erotic', 'breasts', 'penis', 'vagina', 'genitals', 'lingerie',
  // drugs and alcohol
  'drug', 'drugs', 'cocaine', 'heroin', 'meth', 'methamphetamine', 'cannabis',
  'marijuana', 'narcotics', 'overdose', 'syringe',
  // hate
  'nazi', 'nazis', 'hitler', 'kkk', 'terrorist', 'terrorists', 'white power',
];

/** Escape a string so it can be dropped into a RegExp. */
function escapeRegExp(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * One alternation for the whole list, wrapped so each word only matches as a
 * whole word ("gun" blocks but "begun" and "gunship" do not).
 */
const BLOCK_WORDS_RE = new RegExp(
  '(?:^|[^a-z0-9])(?:' + BLOCK_WORDS.map(escapeRegExp).join('|') + ')(?![a-z0-9])',
  'i',
);

/**
 * Personal data: an email, a phone number (seven or more digits, however
 * spaced), a street address, or a school by name. Checked without the
 * case-insensitive flag where a capital letter is the signal.
 */
const PERSONAL_PATTERNS = [
  { name: 'email', re: /[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/i },
  { name: 'phone', re: /\d(?:[\s\-().]?\d){6,}/ },
  {
    name: 'address',
    re: /\b\d{1,5}[a-z]?\s+(?:[a-z][a-z.'-]*\s+){0,3}(?:street|st|road|rd|avenue|ave|lane|ln|drive|dr|boulevard|blvd|court|ct|place|pl|terrace|close|marg|nagar|sector|colony)\b/i,
  },
  { name: 'school', re: /\bschool\b\s+(?:named|called|of|for)\b/i },
  {
    name: 'school',
    re: /\b(?:[A-Z][a-z'’-]+\s+){0,3}(?:Public|International|Grammar|Primary|High|Elementary|Convent|Modern)\s+School\b/,
  },
];

/**
 * Find the first reason a prompt is unsafe.
 * @param {string} text already trimmed prompt
 * @returns {string} a short reason, or "" when the prompt is fine
 */
export function findBlockedReason(text) {
  if (BLOCK_WORDS_RE.test(text)) return 'word';
  for (let i = 0; i < PERSONAL_PATTERNS.length; i += 1) {
    if (PERSONAL_PATTERNS[i].re.test(text)) return PERSONAL_PATTERNS[i].name;
  }
  return '';
}

/**
 * Trim and flatten a prompt. Returns "" when it is missing or the wrong length.
 * @param {unknown} value
 * @returns {string}
 */
export function cleanPrompt(value) {
  if (typeof value !== 'string') return '';
  let flat = '';
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    flat += code < 32 || code === 127 ? ' ' : value.charAt(i);
  }
  const prompt = flat.replace(/\s+/g, ' ').trim();
  if (prompt.length < MIN_PROMPT || prompt.length > MAX_PROMPT) return '';
  return prompt;
}

/**
 * The prompt actually sent to the model, with the house style on the end.
 * @param {string} prompt a clean prompt
 * @returns {string}
 */
export function buildPrompt(prompt) {
  return prompt + STYLE_SUFFIX;
}

/**
 * Parse ALLOWED_ORIGINS ("https://a, http://localhost:5173/") into a list.
 * @param {string|string[]|undefined} value
 * @returns {string[]}
 */
export function parseOrigins(value) {
  const list = Array.isArray(value) ? value : typeof value === 'string' ? value.split(',') : [];
  const out = [];
  for (let i = 0; i < list.length; i += 1) {
    const item = String(list[i]).trim().replace(/\/+$/, '').toLowerCase();
    if (item) out.push(item);
  }
  return out;
}

/**
 * Is this request's Origin one the parent allowed?
 * @param {string} origin the Origin header (may be "")
 * @param {string|string[]|undefined} allowed env.ALLOWED_ORIGINS
 * @returns {boolean}
 */
export function isOriginAllowed(origin, allowed) {
  if (!origin) return false;
  const wanted = String(origin).trim().replace(/\/+$/, '').toLowerCase();
  return parseOrigins(allowed).indexOf(wanted) !== -1;
}

/**
 * CORS headers for one allowed origin. Only ever echoes that origin, never "*".
 * @param {string} origin
 * @returns {Object<string, string>}
 */
export function corsHeaders(origin) {
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin',
  };
}

/**
 * JSON response with no caching.
 * @param {object} body
 * @param {number} status
 * @param {Object<string, string>} [headers]
 * @returns {Response}
 */
export function json(body, status, headers) {
  const merged = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' };
  const extra = headers || {};
  for (const name in extra) {
    if (Object.prototype.hasOwnProperty.call(extra, name)) merged[name] = extra[name];
  }
  return new Response(JSON.stringify(body), { status, headers: merged });
}

/** UTF-8 length of a string, for the 4 KB body limit. */
function byteLength(text) {
  return new TextEncoder().encode(text).length;
}

/**
 * A random 31-bit seed.
 * @returns {number}
 */
export function randomSeed() {
  const words = new Uint32Array(1);
  crypto.getRandomValues(words);
  return words[0] % MAX_SEED;
}

/**
 * Normalise the optional seed from the body.
 * @param {unknown} value
 * @returns {number|null|undefined} a seed, null when the body had none,
 *   undefined when the value is not an integer (a bad request)
 */
export function normaliseSeed(value) {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'number' || !Number.isFinite(value) || Math.floor(value) !== value) {
    return undefined;
  }
  return Math.abs(value) % MAX_SEED;
}

/**
 * The KV key that counts one UTC day's pictures.
 * @param {Date} [now]
 * @returns {string} e.g. "count:2026-12-06"
 */
export function utcDayKey(now) {
  const date = now instanceof Date ? now : new Date();
  const month = String(date.getUTCMonth() + 1).padStart(2, '0');
  const day = String(date.getUTCDate()).padStart(2, '0');
  return 'count:' + date.getUTCFullYear() + '-' + month + '-' + day;
}

/**
 * How many pictures a day are allowed (env.DAILY_LIMIT, else 40).
 * @param {object} env
 * @returns {number}
 */
export function dailyLimit(env) {
  const raw = env && env.DAILY_LIMIT !== undefined ? String(env.DAILY_LIMIT).trim() : '';
  const value = parseInt(raw, 10);
  return Number.isInteger(value) && value >= 0 ? value : DEFAULT_DAILY_LIMIT;
}

/**
 * Call the model and turn its base64 into a data URL.
 * @param {object} env
 * @param {string} prompt
 * @param {number} seed
 * @returns {Promise<string|null>} the data URL, or null when the model failed
 */
async function makeImage(env, prompt, seed) {
  if (!env || !env.AI || typeof env.AI.run !== 'function') return null;
  let result;
  try {
    result = await env.AI.run(MODEL, { prompt, steps: STEPS, seed });
  } catch (err) {
    // Log only the message: stack traces stay out of the response.
    console.error('aiworker: model call failed:', err && err.message ? err.message : 'unknown');
    return null;
  }
  const image = result && typeof result.image === 'string' ? result.image : '';
  if (!image) return null;
  return image.indexOf('data:') === 0 ? image : 'data:image/jpeg;base64,' + image;
}

/**
 * The whole request pipeline, separated from the Worker export so tests can
 * call it with a plain request-like object.
 * @param {{ method: string, url: string, headers: { get: Function }, text: Function }} request
 * @param {object} env
 * @param {{ waitUntil?: Function }} [ctx]
 * @returns {Promise<Response>}
 */
export async function handleRequest(request, env, ctx) {
  const settings = env || {};
  const pathname = new URL(request.url).pathname.replace(/\/+$/, '');
  const method = String(request.method || 'GET').toUpperCase();
  const origin = request.headers.get('Origin') || '';
  const allowed = isOriginAllowed(origin, settings.ALLOWED_ORIGINS);
  const cors = allowed ? corsHeaders(origin) : {};

  if (method === 'OPTIONS') {
    if (!allowed) return json({ error: MESSAGES.forbidden }, 403, {});
    return new Response(null, { status: 204, headers: corsHeaders(origin) });
  }

  if (pathname !== '/image' || method !== 'POST') {
    return json({ error: MESSAGES.notFound }, 404, cors);
  }

  // Origin lock: the app's own site only. A browser sends Origin on POST.
  if (!allowed) return json({ error: MESSAGES.forbidden }, 403, {});

  const declared = Number(request.headers.get('Content-Length'));
  if (Number.isFinite(declared) && declared > MAX_BODY_BYTES) {
    return json({ error: MESSAGES.tooLarge }, 413, cors);
  }

  let raw;
  try {
    raw = await request.text();
  } catch {
    return json({ error: MESSAGES.badRequest }, 400, cors);
  }
  if (byteLength(raw) > MAX_BODY_BYTES) {
    return json({ error: MESSAGES.tooLarge }, 413, cors);
  }

  let body;
  try {
    body = JSON.parse(raw);
  } catch {
    return json({ error: MESSAGES.badRequest }, 400, cors);
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return json({ error: MESSAGES.badRequest }, 400, cors);
  }

  const prompt = cleanPrompt(body.prompt);
  if (!prompt) return json({ error: MESSAGES.badPrompt }, 400, cors);

  if (findBlockedReason(prompt)) return json({ error: MESSAGES.blocked }, 400, cors);

  const seed = normaliseSeed(body.seed);
  if (seed === undefined) return json({ error: MESSAGES.badRequest }, 400, cors);

  // Daily cap. Without a KV binding the cap is skipped and Workers AI's own
  // free allowance is the only limit.
  const store = settings.CAP && typeof settings.CAP.get === 'function' ? settings.CAP : null;
  const countKey = store ? utcDayKey() : '';
  let used = 0;
  if (store) {
    used = parseInt(await store.get(countKey), 10);
    if (!Number.isInteger(used) || used < 0) used = 0;
    if (used >= dailyLimit(settings)) return json({ error: MESSAGES.capped }, 429, cors);
  }

  const image = await makeImage(settings, buildPrompt(prompt), seed === null ? randomSeed() : seed);
  if (!image) return json({ error: MESSAGES.busy }, 502, cors);

  if (store) {
    const write = store
      .put(countKey, String(used + 1), { expirationTtl: COUNT_TTL_SECONDS })
      .catch(() => {});
    if (ctx && typeof ctx.waitUntil === 'function') ctx.waitUntil(write);
    else await write;
  }

  return json({ image }, 200, cors);
}

export default {
  /**
   * Worker entry point.
   * @param {Request} request
   * @param {object} env bindings: AI, CAP (optional), ALLOWED_ORIGINS, DAILY_LIMIT
   * @param {{ waitUntil: Function }} ctx
   * @returns {Promise<Response>}
   */
  async fetch(request, env, ctx) {
    try {
      return await handleRequest(request, env, ctx);
    } catch (err) {
      console.error('aiworker: unexpected failure:', err && err.message ? err.message : 'unknown');
      return json({ error: MESSAGES.oops }, 500, {});
    }
  },
};
