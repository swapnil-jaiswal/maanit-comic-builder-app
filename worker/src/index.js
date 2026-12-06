/* global Response, URL, console, crypto, TextEncoder, TextDecoder */

/**
 * Comic Studio picture maker: the one Cloudflare Worker that talks to
 * Workers AI. The browser app never sees a key; it only posts choices here.
 *
 * Route: POST /image  ->  { image: "data:image/jpeg;base64,..." }
 *        OPTIONS /image (CORS preflight)
 *
 * The Worker builds the prompt itself from its own lists, so the words sent to
 * the model are always the ones in this file (src/packages/ai/prompt.js holds
 * a copy of the same lists; a unit test compares them).
 *
 * Design notes:
 * - Every check (origin, token, size, choices, block-list, daily cap) runs
 *   before the model is called, so a refused request costs no neurons.
 * - The day's count is reserved BEFORE the model runs, so a burst of parallel
 *   requests cannot slip under the cap. A KV cap is approximate: KV is fast but
 *   not strongly consistent, so the true number can drift by a few.
 * - The logic lives in exported pure functions so Vitest (node, no DOM) can
 *   test it with a fake env: { AI: { run }, CAP: <KV>, ALLOWED_ORIGINS,
 *   DAILY_LIMIT, APP_TOKEN }.
 */

/** Workers AI text-to-image model used for every picture. */
export const MODEL = '@cf/black-forest-labs/flux-1-schnell';

/**
 * Added to every prompt. FLUX.1 schnell has no negative prompt, so this asks
 * only for things to include; it never says "no text" or "no words".
 */
export const STYLE_SUFFIX =
  ", children's comic book illustration, bright colours, friendly, nothing scary";

/** Largest JSON body accepted, in bytes. */
export const MAX_BODY_BYTES = 4096;

/** Prompt length limits (Workers AI allows 1 to 2048). */
export const MIN_PROMPT = 3;
export const MAX_PROMPT = 320;

/** FLUX.1 schnell accepts at most 8 steps; 4 is the cheap and good default. */
export const STEPS = 4;

/** Pictures allowed per UTC day when DAILY_LIMIT is not set. */
export const DEFAULT_DAILY_LIMIT = 40;

/** KV entries for a day's count are kept for two days, then expire. */
export const COUNT_TTL_SECONDS = 2 * 24 * 60 * 60;

/** Seeds are kept below this so they stay plain 31-bit integers. */
export const MAX_SEED = 2147483648;

/** The optional text field holds at most this much. */
export const MAX_EXTRA = 60;

/** One choice per picker, worded so a six-year-old can read it. */
export const WHO = Object.freeze([
  'a robot',
  'a dragon',
  'a cat',
  'a dog',
  'a superhero',
  'a wizard',
  'an alien',
  'nobody (just the place)',
]);

/** Eight places. No school, so a prompt cannot place a class there. */
export const PLACE = Object.freeze([
  'a forest',
  'a city street',
  'space',
  'a beach',
  'a castle',
  'a jungle',
  'under the sea',
  'a mountain top',
]);

/** The mood changes the light and the weather, not the character. */
export const MOOD = Object.freeze(['sunny', 'spooky', 'snowy', 'at night', 'rainy', 'magical']);

/** How each mood reads inside a prompt. */
export const MOOD_WORDS = Object.freeze({
  sunny: 'bright sunshine',
  spooky: 'a spooky mood but nothing scary',
  snowy: 'snow on the ground',
  'at night': 'at night with a dark sky',
  rainy: 'rain falling',
  magical: 'sparkles and magic',
});

/** The "nobody" choice, which the prompt words differently. */
export const NOBODY = WHO[WHO.length - 1];

/** Body keys that are accepted. Anything else is a bad request. */
export const BODY_KEYS = Object.freeze(['who', 'place', 'mood', 'extra', 'seed']);

/** Every message a person can see. Short, kind, no jargon. */
export const MESSAGES = Object.freeze({
  blocked: "Let's try different words.",
  capped: 'No more pictures today. Try again tomorrow.',
  busy: 'The picture maker is busy. Try again in a minute.',
  forbidden: 'The picture maker is only for the comic app.',
  tooLarge: 'That request is too big.',
  badRequest: 'That request could not be read.',
  badPrompt: 'Please write between 3 and 320 characters.',
  settings: 'Ask a grown-up to check the AI settings.',
  notSetUp: 'The picture maker is not set up yet. Ask a grown-up.',
  notFound: 'Not found.',
  oops: 'Something went wrong. Try again.',
});

/**
 * Words that must never reach the model in a children's app: violence and
 * gore, weapons used harmfully, sexual content, alcohol, tobacco, drugs, and
 * hate. Whole-word, case-insensitive. Keep it a plain array so a parent can
 * extend it (src/packages/ai/blocklist.js holds the same list for the app).
 */
export const BLOCK_WORDS = Object.freeze([
  // violence and gore
  'kill', 'kills', 'killed', 'killing', 'murder', 'murders', 'murdered', 'murdering',
  'stab', 'stabs', 'stabbed', 'stabbing', 'blood', 'bloody', 'gore', 'gory',
  'corpse', 'dead body', 'dismember', 'dismembered', 'beheading', 'behead', 'torture',
  'suicide', 'self harm', 'massacre', 'slaughter',
  // weapons used harmfully
  'gun', 'guns', 'rifle', 'rifles', 'pistol', 'pistols', 'shotgun', 'shotguns',
  'machine gun', 'handgun', 'ammunition', 'grenade', 'grenades', 'bomb', 'bombs',
  'explosive', 'shooting', 'shoot', 'shot dead',
  // sexual content and underwear
  'sex', 'sexy', 'sexual', 'nude', 'nudes', 'naked', 'porn', 'porno', 'pornography',
  'erotic', 'breasts', 'penis', 'vagina', 'genitals', 'lingerie', 'bikini', 'bikinis',
  'underwear', 'undies', 'swimwear', 'swimsuit', 'topless',
  'boobs', 'boobies',
  // alcohol
  'alcohol', 'beer', 'beers', 'wine', 'wines', 'vodka', 'whisky', 'whiskey', 'rum',
  'drunk', 'drunkard', 'brewery',
  // tobacco and vaping
  'tobacco', 'cigarette', 'cigarettes', 'cigar', 'cigars', 'vape', 'vapes', 'vaping',
  'smoking', 'smoke', 'smoker',
  // drugs
  'drug', 'drugs', 'cocaine', 'heroin', 'meth', 'methamphetamine', 'cannabis',
  'marijuana', 'narcotics', 'overdose', 'syringe',
  // hate
  'nazi', 'nazis', 'hitler', 'kkk', 'terrorist', 'terrorists', 'white power',
]);

/**
 * Harmless phrases that contain a blocked word. They are cut out of the text
 * before the block-list looks at it.
 */
export const BLOCK_EXCEPTIONS = Object.freeze(['shooting star', 'water gun', 'blood orange']);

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

/** Street words that are only an address when they are capitalised. */
const STREET_WORDS = 'Street|St|Road|Rd|Avenue|Ave|Lane|Ln|Drive|Dr|Boulevard|Blvd|Court|Ct|Place|Pl|Terrace';

/** Street words that are hardly used any other way, so case does not matter. */
const STRONG_STREET_WORDS = 'street|road|avenue|lane|boulevard|terrace|marg|nagar|colony|sector';

/**
 * Personal data: an email, a phone number (seven or more digits, however
 * spaced), a street address, or a school by name. These run on the raw text,
 * because a capital letter is part of the address signal.
 */
const PERSONAL_PATTERNS = [
  { name: 'email', re: /[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/i },
  { name: 'phone', re: /\d(?:[\s\-().]?\d){6,}/ },
  {
    name: 'address',
    // "12 Baker Street": a number, then a street word, with at most two
    // capitalised words in between. Case does not matter for the strong words.
    re: new RegExp(
      '\\b\\d{1,5}[a-z]?\\s+(?:[A-Za-z][A-Za-z.\'-]*\\s+){0,2}(?:' + STRONG_STREET_WORDS + ')\\b',
      'i',
    ),
  },
  {
    name: 'address',
    // "12 Baker Drive": a capitalised street word after a number and at most
    // two capitalised words, so "3 cats close to a tree" and "2 dogs drive a
    // car" are not mistaken for an address.
    re: new RegExp('\\b\\d{1,5}[a-z]?\\s+(?:[A-Z][A-Za-z.\'-]*\\s+){0,2}(?:' + STREET_WORDS + ')\\b'),
  },
  { name: 'school', re: /\bschool\b\s+(?:named|called|of|for)\b/i },
  {
    name: 'school',
    re: /\b(?:[A-Z][a-z'’-]+\s+){0,3}(?:Public|International|Grammar|Primary|High|Elementary|Convent|Modern)\s+School\b/,
  },
];

/**
 * Normalise text before matching: NFKC, lowercase, and common leetspeak.
 * @param {unknown} value
 * @param {'i'|'l'} [oneAs] what a "1" becomes; "li1l" and "kill" both matter
 * @returns {string}
 */
export function normalise(value, oneAs) {
  const raw = String(value === undefined || value === null ? '' : value);
  const folded = typeof raw.normalize === 'function' ? raw.normalize('NFKC') : raw;
  const one = oneAs === 'l' ? 'l' : 'i';
  return folded
    .toLowerCase()
    .replace(/0/g, 'o')
    .replace(/1/g, one)
    .replace(/3/g, 'e')
    .replace(/4/g, 'a')
    .replace(/5/g, 's')
    .replace(/7/g, 't')
    .replace(/@/g, 'a')
    .replace(/\$/g, 's');
}

/**
 * Delete the spaces, dots and dashes that sit between single letters, so
 * "s e x" and "k.i.l.l" read as "sex" and "kill". Only runs of single letters
 * are joined, so ordinary words keep their spaces.
 * @param {string} text
 * @returns {string}
 */
export function squeeze(text) {
  const tokens = [];
  const re = /[a-z]+|[^a-z]+/g;
  let match;
  while ((match = re.exec(String(text || ''))) !== null) tokens.push(match[0]);
  let out = '';
  let previousWasLetter = false;
  for (let i = 0; i < tokens.length; i += 1) {
    const token = tokens[i];
    const next = tokens[i + 1];
    if (/^[a-z]+$/.test(token)) {
      out += token;
      previousWasLetter = token.length === 1;
    } else if (
      previousWasLetter &&
      /^[ .-]+$/.test(token) &&
      typeof next === 'string' &&
      /^[a-z]$/.test(next)
    ) {
      // single letter, then separators, then another single letter: join them
      continue;
    } else {
      out += token;
      previousWasLetter = false;
    }
  }
  return out;
}

/** @param {string} form @returns {string} the form with harmless phrases cut out */
function withoutExceptions(form) {
  let out = form;
  for (let i = 0; i < BLOCK_EXCEPTIONS.length; i += 1) {
    out = out.split(BLOCK_EXCEPTIONS[i]).join(' ');
  }
  return out;
}

/**
 * Every shape of the text the block-list should look at: the plain normalised
 * text, its squeezed copy, and both again with "1" read as "l".
 * @param {string} text
 * @returns {string[]}
 */
export function matchForms(text) {
  const forms = [];
  const heads = [normalise(text, 'i'), normalise(text, 'l')];
  for (let i = 0; i < heads.length; i += 1) {
    forms.push(withoutExceptions(heads[i]));
    const tight = squeeze(heads[i]);
    if (tight !== heads[i]) forms.push(withoutExceptions(tight));
  }
  return forms;
}

/**
 * Find the first reason a prompt is unsafe.
 * @param {string} text the words to check
 * @returns {string} a short reason, or "" when the text is fine
 */
export function findBlockedReason(text) {
  if (typeof text !== 'string' || !text) return '';
  const forms = matchForms(text);
  for (let i = 0; i < forms.length; i += 1) {
    if (BLOCK_WORDS_RE.test(forms[i])) return 'word';
  }
  for (let i = 0; i < PERSONAL_PATTERNS.length; i += 1) {
    if (PERSONAL_PATTERNS[i].re.test(text)) return PERSONAL_PATTERNS[i].name;
  }
  return '';
}

/**
 * Trim and flatten a string: control characters become spaces, runs of spaces
 * become one.
 * @param {unknown} value
 * @returns {string}
 */
export function flatten(value) {
  if (typeof value !== 'string') return '';
  let flat = '';
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    flat += code < 32 || code === 127 ? ' ' : value.charAt(i);
  }
  return flat.replace(/\s+/g, ' ').trim();
}

/**
 * Trim and flatten a prompt. Returns "" when it is missing or the wrong length.
 * @param {unknown} value
 * @returns {string}
 */
export function cleanPrompt(value) {
  const prompt = flatten(value);
  if (prompt.length < MIN_PROMPT || prompt.length > MAX_PROMPT) return '';
  return prompt;
}

/**
 * The prompt for one set of choices: the same wording the app shows the child
 * (src/packages/ai/prompt.js buildPrompt; a unit test compares the two).
 * @param {{ who?: string, place?: string, mood?: string, extra?: string }} choices
 * @returns {string}
 */
export function buildPrompt({ who, place, mood, extra } = {}) {
  const where = PLACE.includes(place) ? place : PLACE[0];
  const person = WHO.includes(who) ? who : WHO[0];
  const weather = MOOD_WORDS[MOOD.includes(mood) ? mood : MOOD[0]];
  const subject = person === NOBODY ? `just ${where}, with nobody in it` : `${person} in ${where}`;
  let prompt =
    `A bright, friendly comic-book drawing of ${subject}, ${weather}, ` +
    'simple shapes, flat bold colours, thick outlines';
  prompt += STYLE_SUFFIX;
  const said = flatten(extra);
  if (said) prompt += `. Also: ${said}`;
  return `${prompt}.`;
}

/**
 * Read one picker index.
 * @param {unknown} value
 * @param {readonly string[]} list
 * @returns {string|null} the word, or null when the index is not in the list
 */
export function pickIndex(value, list) {
  if (typeof value !== 'number' || !Number.isInteger(value)) return null;
  if (value < 0 || value >= list.length) return null;
  return list[value];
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
 * Compare two strings without letting the time taken show how much matched.
 * @param {string} expected the secret
 * @param {string} given what the request sent
 * @returns {boolean}
 */
export function tokensMatch(expected, given) {
  const a = String(expected === undefined || expected === null ? '' : expected);
  const b = String(given === undefined || given === null ? '' : given);
  let diff = a.length === b.length ? 0 : 1;
  const length = Math.max(a.length, b.length);
  for (let i = 0; i < length; i += 1) {
    const left = i < a.length ? a.charCodeAt(i) : 0;
    const right = i < b.length ? b.charCodeAt(i) : 0;
    diff |= left ^ right;
  }
  return diff === 0;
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
    'Access-Control-Allow-Headers': 'Content-Type, X-App-Token',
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

/** UTF-8 length of a string, for the 4 KB body limit. */
function byteLength(text) {
  return new TextEncoder().encode(text).length;
}

/**
 * Read the body while counting bytes, so a request without a Content-Length
 * cannot stream more than 4 KB into memory.
 * @param {{ body?: object, text: Function }} request
 * @returns {Promise<{ text?: string, tooLarge?: boolean, bad?: boolean }>}
 */
export async function readBody(request) {
  const stream = request && request.body;
  if (!stream || typeof stream.getReader !== 'function') {
    // A plain request-like object (tests, or an old runtime): read it as text
    // but still check the size afterwards.
    let text;
    try {
      text = await request.text();
    } catch {
      return { bad: true };
    }
    if (typeof text !== 'string') return { bad: true };
    if (byteLength(text) > MAX_BODY_BYTES) return { tooLarge: true };
    return { text };
  }
  const reader = stream.getReader();
  const chunks = [];
  let total = 0;
  try {
    for (;;) {
      const step = await reader.read();
      if (step.done) break;
      const chunk = step.value;
      total += chunk && typeof chunk.byteLength === 'number' ? chunk.byteLength : 0;
      if (total > MAX_BODY_BYTES) {
        try {
          await reader.cancel();
        } catch {
          // The stream is already gone; nothing to do.
        }
        return { tooLarge: true };
      }
      chunks.push(chunk);
    }
  } catch {
    return { bad: true };
  }
  const all = new Uint8Array(total);
  let at = 0;
  for (let i = 0; i < chunks.length; i += 1) {
    const chunk = chunks[i];
    const view = chunk instanceof Uint8Array ? chunk : new Uint8Array(chunk);
    all.set(view, at);
    at += view.length;
  }
  try {
    return { text: new TextDecoder('utf-8').decode(all) };
  } catch {
    return { bad: true };
  }
}

/** Errors that mean the free allowance or the rate limit is used up. */
const QUOTA_RE = /quota|rate.?limit|too many requests|daily limit|neurons?|capacity|exceeded|limit reached/i;

/**
 * Call the model and turn its base64 into a JPEG data URL.
 * @param {object} env
 * @param {string} prompt
 * @param {number} seed
 * @returns {Promise<{ image?: string, error?: 'quota'|'failed' }>}
 */
async function makeImage(env, prompt, seed) {
  if (!env || !env.AI || typeof env.AI.run !== 'function') return { error: 'failed' };
  let result;
  try {
    result = await env.AI.run(MODEL, { prompt, steps: STEPS, seed });
  } catch (err) {
    // Log only the message: stack traces stay out of the response.
    console.error('aiworker: model call failed:', err && err.message ? err.message : 'unknown');
    const status = err && (err.status || err.statusCode);
    const message = err && err.message ? err.message : '';
    if (status === 429 || QUOTA_RE.test(message)) return { error: 'quota' };
    return { error: 'failed' };
  }
  const image = result && typeof result.image === 'string' ? result.image : '';
  if (!image) return { error: 'failed' };
  const comma = image.indexOf(',');
  const payload = image.indexOf('data:') === 0 && comma !== -1 ? image.slice(comma + 1) : image;
  return { image: 'data:image/jpeg;base64,' + payload };
}

/**
 * The whole request pipeline, separated from the Worker export so tests can
 * call it with a plain request-like object.
 * @param {{ method: string, url: string, headers: { get: Function }, text: Function, body?: object }} request
 * @param {object} env
 * @param {{ waitUntil?: Function }} [ctx]
 * @returns {Promise<Response>}
 */
export async function handleRequest(request, env, ctx) {
  void ctx; // kept in the signature: the Worker calls it with (request, env, ctx)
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

  // The cap is not optional: without KV there is no counting and no ceiling.
  const store =
    settings.CAP && typeof settings.CAP.get === 'function' && typeof settings.CAP.put === 'function'
      ? settings.CAP
      : null;
  if (!store) return json({ error: MESSAGES.notSetUp }, 503, cors);

  // Optional shared token, so even a script that copies the origin header
  // cannot spend the allowance.
  const appToken = settings.APP_TOKEN === undefined || settings.APP_TOKEN === null
    ? ''
    : String(settings.APP_TOKEN);
  if (appToken) {
    const given = request.headers.get('X-App-Token') || '';
    if (!tokensMatch(appToken, given)) return json({ error: MESSAGES.settings }, 401, cors);
  }

  const declared = Number(request.headers.get('Content-Length'));
  if (Number.isFinite(declared) && declared > MAX_BODY_BYTES) {
    return json({ error: MESSAGES.tooLarge }, 413, cors);
  }

  const read = await readBody(request);
  if (read.tooLarge) return json({ error: MESSAGES.tooLarge }, 413, cors);
  if (read.bad || typeof read.text !== 'string') {
    return json({ error: MESSAGES.badRequest }, 400, cors);
  }

  let body;
  try {
    body = JSON.parse(read.text);
  } catch {
    return json({ error: MESSAGES.badRequest }, 400, cors);
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return json({ error: MESSAGES.badRequest }, 400, cors);
  }

  // Only these keys are accepted; nothing else may ride along.
  const keys = Object.keys(body);
  for (let i = 0; i < keys.length; i += 1) {
    if (BODY_KEYS.indexOf(keys[i]) === -1) return json({ error: MESSAGES.badRequest }, 400, cors);
  }

  const who = pickIndex(body.who, WHO);
  const place = pickIndex(body.place, PLACE);
  const mood = pickIndex(body.mood, MOOD);
  if (who === null || place === null || mood === null) {
    return json({ error: MESSAGES.badRequest }, 400, cors);
  }

  const extra = body.extra === undefined || body.extra === null ? '' : flatten(body.extra);
  if (body.extra !== undefined && body.extra !== null && typeof body.extra !== 'string') {
    return json({ error: MESSAGES.badRequest }, 400, cors);
  }
  if (extra.length > MAX_EXTRA) return json({ error: MESSAGES.badPrompt }, 400, cors);

  const seed = normaliseSeed(body.seed);
  if (seed === undefined) return json({ error: MESSAGES.badRequest }, 400, cors);

  const prompt = buildPrompt({ who, place, mood, extra });
  if (prompt.length > MAX_PROMPT) return json({ error: MESSAGES.badPrompt }, 400, cors);

  if (findBlockedReason(extra) || findBlockedReason(prompt)) {
    return json({ error: MESSAGES.blocked }, 400, cors);
  }

  // Count the day, then reserve this picture before the model runs, so two
  // requests at once cannot both take the last slot.
  const countKey = utcDayKey();
  let used = parseInt(await store.get(countKey), 10);
  if (!Number.isInteger(used) || used < 0) used = 0;
  if (used >= dailyLimit(settings)) return json({ error: MESSAGES.capped }, 429, cors);
  // Fail closed: if the reserved count cannot be written, the cap cannot be
  // kept, so no picture is made at all (not even with a spare allowance).
  try {
    await store.put(countKey, String(used + 1), { expirationTtl: COUNT_TTL_SECONDS });
  } catch (err) {
    console.error('aiworker: could not reserve the daily count:', err && err.message ? err.message : 'unknown');
    return json({ error: MESSAGES.notSetUp }, 503, cors);
  }

  const made = await makeImage(settings, prompt, seed === null ? randomSeed() : seed);
  if (made.error === 'quota') return json({ error: MESSAGES.capped }, 429, cors);
  if (!made.image) return json({ error: MESSAGES.busy }, 502, cors);

  return json({ image: made.image }, 200, cors);
}

export default {
  /**
   * Worker entry point.
   * @param {Request} request
   * @param {object} env bindings: AI, CAP (required), ALLOWED_ORIGINS, DAILY_LIMIT, APP_TOKEN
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
