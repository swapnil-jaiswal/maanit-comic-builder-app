import { describe, expect, it, vi } from 'vitest';
import worker, {
  BLOCK_EXCEPTIONS,
  BLOCK_WORDS,
  BODY_KEYS,
  COUNT_TTL_SECONDS,
  MESSAGES,
  MOOD,
  PLACE,
  STYLE_SUFFIX,
  WHO,
  buildPrompt,
  cleanPrompt,
  dailyLimit,
  findBlockedReason,
  handleRequest,
  isOriginAllowed,
  matchForms,
  normalise,
  normaliseSeed,
  parseOrigins,
  readBody,
  squeeze,
  tokensMatch,
  utcDayKey,
} from '../../worker/src/index.js';

const ORIGIN = 'https://swapnil-jaiswal.github.io';
const URL_IMAGE = 'https://comic-studio-ai.example.workers.dev/image';

/** The smallest body the Worker accepts: three picker indexes. */
function choices(overrides) {
  const base = { who: 0, place: 0, mood: 0 };
  const extra = overrides || {};
  for (const key in extra) {
    if (Object.prototype.hasOwnProperty.call(extra, key)) base[key] = extra[key];
  }
  return base;
}

/**
 * A request-like object: no real network, no browser header rules. With
 * `stream: true` the body is a ReadableStream-like object and no
 * Content-Length is set, which is the case the byte counter is for.
 */
function fakeRequest(options) {
  const opts = options || {};
  const method = opts.method || 'POST';
  const url = opts.url || URL_IMAGE;
  const body = opts.body === undefined ? JSON.stringify(choices()) : opts.body;
  const text = typeof body === 'string' ? body : JSON.stringify(body);
  const headers = new Map();
  if (opts.origin !== null && opts.origin !== undefined) headers.set('origin', opts.origin);
  else if (opts.origin === undefined) headers.set('origin', ORIGIN);
  const extra = opts.headers || {};
  for (const key in extra) {
    if (Object.prototype.hasOwnProperty.call(extra, key)) headers.set(key.toLowerCase(), String(extra[key]));
  }
  if (!headers.has('content-length') && method !== 'OPTIONS' && !opts.stream) {
    headers.set('content-length', String(new TextEncoder().encode(text).length));
  }
  const request = {
    method,
    url,
    headers: { get: (name) => (headers.has(String(name).toLowerCase()) ? headers.get(String(name).toLowerCase()) : null) },
    text: async () => text,
  };
  if (opts.stream) {
    const bytes = new TextEncoder().encode(text);
    request.body = byteStream(bytes, opts.chunkSize || 512);
  }
  return request;
}

/** A minimal ReadableStream-like reader over the given bytes. */
function byteStream(bytes, chunkSize) {
  let at = 0;
  let cancelled = false;
  return {
    get cancelled() {
      return cancelled;
    },
    getReader() {
      return {
        async read() {
          if (cancelled || at >= bytes.length) return { done: true, value: undefined };
          const slice = bytes.slice(at, Math.min(at + chunkSize, bytes.length));
          at += slice.length;
          return { done: false, value: slice };
        },
        async cancel() {
          cancelled = true;
        },
      };
    },
  };
}

function fakeCtx() {
  const pending = [];
  return {
    pending,
    waitUntil(promise) {
      pending.push(Promise.resolve(promise));
    },
    async settle() {
      await Promise.all(pending);
    },
  };
}

function fakeKV(initial) {
  const store = new Map(Object.entries(initial || {}));
  const puts = [];
  return {
    store,
    puts,
    async get(key) {
      return store.has(key) ? store.get(key) : null;
    },
    async put(key, value, options) {
      store.set(key, value);
      puts.push({ key, value, options });
    },
  };
}

function makeEnv(overrides) {
  const run = vi.fn(async () => ({ image: 'QUJD' }));
  return Object.assign(
    { ALLOWED_ORIGINS: ORIGIN, DAILY_LIMIT: '40', CAP: fakeKV(), AI: { run } },
    overrides || {},
  );
}

async function call(request, env, ctx) {
  const response = await handleRequest(request, env || makeEnv(), ctx || fakeCtx());
  const text = await response.text();
  let body;
  try {
    body = JSON.parse(text);
  } catch {
    body = null;
  }
  return { response, body, text };
}

describe('routing', () => {
  it('answers OPTIONS with a CORS preflight and no model call', async () => {
    const env = makeEnv();
    const ctx = fakeCtx();
    const { response } = await call(fakeRequest({ method: 'OPTIONS', body: '' }), env, ctx);
    expect(response.status).toBe(204);
    expect(response.headers.get('Access-Control-Allow-Origin')).toBe(ORIGIN);
    expect(response.headers.get('Access-Control-Allow-Methods')).toContain('POST');
    expect(response.headers.get('Access-Control-Allow-Headers')).toContain('X-App-Token');
    expect(response.headers.get('Vary')).toBe('Origin');
    expect(env.AI.run).not.toHaveBeenCalled();
  });

  it('refuses a preflight from an unknown origin', async () => {
    const { response } = await call(fakeRequest({ method: 'OPTIONS', origin: 'https://evil.example', body: '' }));
    expect(response.status).toBe(403);
    expect(response.headers.get('Access-Control-Allow-Origin')).toBeNull();
  });

  it('404s other paths and other methods', async () => {
    const wrongPath = await call(fakeRequest({ url: 'https://x.workers.dev/health' }));
    expect(wrongPath.response.status).toBe(404);
    expect(wrongPath.body.error).toBe(MESSAGES.notFound);
    const wrongMethod = await call(fakeRequest({ method: 'GET', body: '' }));
    expect(wrongMethod.response.status).toBe(404);
  });
});

describe('origin lock', () => {
  it('accepts an allowed origin and echoes only that origin', async () => {
    const { response } = await call(fakeRequest({}));
    expect(response.status).toBe(200);
    expect(response.headers.get('Access-Control-Allow-Origin')).toBe(ORIGIN);
    expect(response.headers.get('Vary')).toBe('Origin');
  });

  it('refuses a request from another site without calling the model', async () => {
    const env = makeEnv();
    const { response, body } = await call(fakeRequest({ origin: 'https://example.com' }), env);
    expect(response.status).toBe(403);
    expect(body.error).toBe(MESSAGES.forbidden);
    expect(response.headers.get('Access-Control-Allow-Origin')).toBeNull();
    expect(env.AI.run).not.toHaveBeenCalled();
  });

  it('refuses a request with no Origin at all', async () => {
    const { response } = await call(fakeRequest({ origin: null }));
    expect(response.status).toBe(403);
  });

  it('matches origins ignoring case and a trailing slash', () => {
    expect(isOriginAllowed('https://A.example/', 'https://a.example')).toBe(true);
    expect(isOriginAllowed('https://a.example', 'https://a.example, http://localhost:5173')).toBe(true);
    expect(isOriginAllowed('https://b.example', 'https://a.example')).toBe(false);
    expect(parseOrigins('')).toEqual([]);
  });
});

describe('the shared token', () => {
  it('is optional: without APP_TOKEN nothing is asked for', async () => {
    expect((await call(fakeRequest({}), makeEnv())).response.status).toBe(200);
  });

  it('is required when set, and answers 401 with a grown-up message', async () => {
    const env = makeEnv({ APP_TOKEN: 'secret-key' });
    const missing = await call(fakeRequest({}), env);
    expect(missing.response.status).toBe(401);
    expect(missing.body.error).toBe(MESSAGES.settings);
    const wrong = await call(fakeRequest({ headers: { 'X-App-Token': 'nope' } }), env);
    expect(wrong.response.status).toBe(401);
    expect(env.AI.run).not.toHaveBeenCalled();
    const right = await call(fakeRequest({ headers: { 'X-App-Token': 'secret-key' } }), env);
    expect(right.response.status).toBe(200);
  });

  it('compares without leaking the match length', () => {
    expect(tokensMatch('abc', 'abc')).toBe(true);
    expect(tokensMatch('abc', 'abd')).toBe(false);
    expect(tokensMatch('abc', 'ab')).toBe(false);
    expect(tokensMatch('abc', 'abcd')).toBe(false);
    expect(tokensMatch('', '')).toBe(true);
  });
});

describe('body limits', () => {
  it('413s on a declared Content-Length over 4 KB', async () => {
    const { response } = await call(fakeRequest({ headers: { 'Content-Length': '5000' } }));
    expect(response.status).toBe(413);
  });

  it('413s on a body that is really over 4 KB', async () => {
    const body = JSON.stringify({ who: 0, place: 0, mood: 0, extra: 'a'.repeat(5000) });
    const { response } = await call(fakeRequest({ body, headers: { 'Content-Length': '' } }));
    expect(response.status).toBe(413);
  });

  it('counts bytes on a stream with no Content-Length and stops at 4 KB', async () => {
    const big = JSON.stringify({ who: 0, place: 0, mood: 0, extra: 'a'.repeat(9000) });
    const first = fakeRequest({ body: big, stream: true, chunkSize: 1024 });
    const result = await readBody(first);
    expect(result.tooLarge).toBe(true);
    expect(first.body.cancelled).toBe(true);
    const { response } = await call(fakeRequest({ body: big, stream: true, chunkSize: 1024 }));
    expect(response.status).toBe(413);
  });

  it('reads a small stream normally', async () => {
    const first = fakeRequest({ body: JSON.stringify(choices({ extra: 'a hat' })), stream: true });
    expect((await readBody(first)).text).toContain('a hat');
    const second = fakeRequest({ body: JSON.stringify(choices({ extra: 'a hat' })), stream: true });
    expect((await call(second)).response.status).toBe(200);
  });

  it('400s on broken JSON and on a JSON array', async () => {
    expect((await call(fakeRequest({ body: '{not json' }))).response.status).toBe(400);
    expect((await call(fakeRequest({ body: '[1,2,3]' }))).response.status).toBe(400);
  });
});

describe('the choices', () => {
  it('400s when an index is missing, out of range or not a whole number', async () => {
    const bodies = [
      { place: 0, mood: 0 },
      { who: 0, place: 99, mood: 0 },
      { who: 0, place: 0, mood: -1 },
      { who: '0', place: 0, mood: 0 },
      { who: 0.5, place: 0, mood: 0 },
      {},
    ];
    for (const body of bodies) {
      const env = makeEnv();
      const { response } = await call(fakeRequest({ body: JSON.stringify(body) }), env);
      expect(response.status, JSON.stringify(body)).toBe(400);
      expect(env.AI.run).not.toHaveBeenCalled();
    }
  });

  it('refuses a ready-made prompt and any other key', async () => {
    const bodies = [
      { prompt: 'a happy dragon' },
      { who: 0, place: 0, mood: 0, prompt: 'a happy dragon' },
      { who: 0, place: 0, mood: 0, style: 'painted' },
      { who: 0, place: 0, mood: 0, n: 2 },
    ];
    for (const body of bodies) {
      const env = makeEnv();
      const { response } = await call(fakeRequest({ body: JSON.stringify(body) }), env);
      expect(response.status, JSON.stringify(body)).toBe(400);
      expect(env.AI.run).not.toHaveBeenCalled();
    }
    expect(BODY_KEYS).toEqual(['who', 'place', 'mood', 'extra', 'seed']);
  });

  it('400s free text that is not a string, or is too long', async () => {
    expect((await call(fakeRequest({ body: JSON.stringify(choices({ extra: 42 })) }))).response.status).toBe(400);
    expect(
      (await call(fakeRequest({ body: JSON.stringify(choices({ extra: 'a'.repeat(61) })) }))).response.status,
    ).toBe(400);
  });

  it('400s a seed that is not an integer', async () => {
    const env = makeEnv();
    const { response } = await call(fakeRequest({ body: JSON.stringify(choices({ seed: 1.5 })) }), env);
    expect(response.status).toBe(400);
    expect(env.AI.run).not.toHaveBeenCalled();
  });

  it('normalises the seed', () => {
    expect(normaliseSeed(undefined)).toBeNull();
    expect(normaliseSeed(-7)).toBe(7);
    expect(normaliseSeed('7')).toBeUndefined();
  });

  it('still flattens a prompt helper', () => {
    expect(cleanPrompt('  a   happy\tcat \n')).toBe('a happy cat');
    expect(cleanPrompt(123)).toBe('');
  });
});

describe('block-list', () => {
  it('blocks violence, weapons, sexual, alcohol, tobacco, drug and hate words', async () => {
    const extras = [
      'lots of blood',
      'a big gun',
      'something sexy',
      'a pile of cocaine',
      'a proud nazi',
      'a bottle of beer',
      'a cigarette',
      'a vape pen',
      'a bikini',
      'someone naked',
    ];
    for (const extra of extras) {
      const env = makeEnv();
      const { response, body } = await call(fakeRequest({ body: JSON.stringify(choices({ extra })) }), env);
      expect(response.status, extra).toBe(400);
      expect(body.error).toBe(MESSAGES.blocked);
      expect(env.AI.run).not.toHaveBeenCalled();
    }
  });

  it('blocks emails, phone numbers, street addresses and named schools', async () => {
    const extras = [
      'called tom.robot@example.com',
      'calling 9876543210',
      'a house at 12 Baker Street',
      'Delhi Public School',
      'a school named Green Valley',
    ];
    for (const extra of extras) {
      const { response, body } = await call(fakeRequest({ body: JSON.stringify(choices({ extra })) }));
      expect(response.status, extra).toBe(400);
      expect(body.error).toBe(MESSAGES.blocked);
    }
  });

  it('sees through leetspeak and spaced-out letters', () => {
    expect(findBlockedReason('k1ll')).toBe('word');
    expect(findBlockedReason('s e x')).toBe('word');
    expect(findBlockedReason('k.i.l.l')).toBe('word');
    expect(normalise('k1ll', 'i')).toBe('kill');
    expect(normalise('sh0t', 'i')).toBe('shot');
    expect(squeeze('s e x')).toBe('sex');
    expect(matchForms('s e x')).toContain('sex');
  });

  it('lets the harmless phrases and ordinary sentences through', () => {
    for (const phrase of BLOCK_EXCEPTIONS) expect(findBlockedReason(`a ${phrase} picture`)).toBe('');
    expect(findBlockedReason('3 cats close to a tree')).toBe('');
    expect(findBlockedReason('2 dogs drive a car')).toBe('');
    expect(findBlockedReason('a happy dragon flying over a castle')).toBe('');
    expect(findBlockedReason('a friendly robot with a painted gunship')).toBe('');
    expect(findBlockedReason('a begun story about a kitten')).toBe('');
  });

  it('is case-insensitive and keeps a plain list', () => {
    expect(findBlockedReason('A GIANT GUN')).toBe('word');
    expect(Array.isArray(BLOCK_WORDS)).toBe(true);
    expect(BLOCK_WORDS).toContain('beer');
  });
});

describe('model call', () => {
  it('builds the prompt itself from the lists, with the house style', async () => {
    const env = makeEnv();
    const { response, body } = await call(
      fakeRequest({ body: JSON.stringify(choices({ who: 1, place: 4, mood: 2, seed: 42 })) }),
      env,
    );
    expect(response.status).toBe(200);
    expect(body.image).toBe('data:image/jpeg;base64,QUJD');
    expect(env.AI.run).toHaveBeenCalledTimes(1);
    const [model, options] = env.AI.run.mock.calls[0];
    expect(model).toBe('@cf/black-forest-labs/flux-1-schnell');
    expect(options.steps).toBe(4);
    expect(options.seed).toBe(42);
    expect(options.prompt).toBe(buildPrompt({ who: WHO[1], place: PLACE[4], mood: MOOD[2] }));
    expect(options.prompt).toContain('a dragon in a castle');
    expect(options.prompt.endsWith(STYLE_SUFFIX + '.')).toBe(true);
  });

  it('never asks for the absence of text, because FLUX has no negative prompt', async () => {
    expect(STYLE_SUFFIX).not.toMatch(/no (text|words|letters)/i);
    const prompt = buildPrompt({ who: WHO[0], place: PLACE[0], mood: MOOD[0] });
    expect(prompt).not.toMatch(/no (text|words|letters)/i);
  });

  it('passes the free text through as the end of the prompt', async () => {
    const env = makeEnv();
    await call(fakeRequest({ body: JSON.stringify(choices({ extra: 'a big hat' })) }), env);
    expect(env.AI.run.mock.calls[0][1].prompt).toContain('Also: a big hat.');
  });

  it('uses a random integer seed when the body has none', async () => {
    const env = makeEnv();
    await call(fakeRequest({}), env);
    const options = env.AI.run.mock.calls[0][1];
    expect(Number.isInteger(options.seed)).toBe(true);
    expect(options.seed).toBeGreaterThanOrEqual(0);
  });

  it('always answers with the jpeg prefix, whatever the model sent', async () => {
    const env = makeEnv({ AI: { run: vi.fn(async () => ({ image: 'data:image/png;charset=utf-8;base64,ZZZ' })) } });
    const { body } = await call(fakeRequest({}), env);
    expect(body.image).toBe('data:image/jpeg;base64,ZZZ');
  });

  it('502s with a friendly message when the model fails, hiding the details', async () => {
    const env = makeEnv({
      AI: {
        run: vi.fn(async () => {
          throw new Error('internal stack trace in the worker');
        }),
      },
    });
    const { response, body, text } = await call(fakeRequest({}), env);
    expect(response.status).toBe(502);
    expect(body.error).toBe(MESSAGES.busy);
    expect(text).not.toContain('stack');
  });

  it('429s on a quota or rate-limit error from Workers AI', async () => {
    const errors = [
      'You have exceeded your workers ai quota',
      'rate limit: too many requests',
      '429 Too Many Requests',
    ];
    for (const message of errors) {
      const env = makeEnv({
        AI: {
          run: vi.fn(async () => {
            throw new Error(message);
          }),
        },
      });
      const { response, body } = await call(fakeRequest({}), env);
      expect(response.status, message).toBe(429);
      expect(body.error).toBe(MESSAGES.capped);
    }
  });

  it('502s when the model returns no image', async () => {
    const env = makeEnv({ AI: { run: vi.fn(async () => ({})) } });
    expect((await call(fakeRequest({}), env)).response.status).toBe(502);
  });
});

describe('setup and the daily cap', () => {
  it('503s when the cap is not configured, before calling the model', async () => {
    const env = makeEnv();
    delete env.CAP;
    const { response, body } = await call(fakeRequest({}), env);
    expect(response.status).toBe(503);
    expect(body.error).toBe(MESSAGES.notSetUp);
    expect(env.AI.run).not.toHaveBeenCalled();
  });

  it('503s when CAP is not a usable KV binding', async () => {
    const env = makeEnv({ CAP: { get: async () => null } });
    expect((await call(fakeRequest({}), env)).response.status).toBe(503);
  });

  it('503s when the reserved count cannot be written, before calling the model', async () => {
    const kv = fakeKV();
    kv.put = async () => {
      throw new Error('KV write failed');
    };
    const env = makeEnv({ CAP: kv });
    const { response, body } = await call(fakeRequest({}), env);
    expect(response.status).toBe(503);
    expect(body.error).toBe(MESSAGES.notSetUp);
    expect(env.AI.run).not.toHaveBeenCalled();
  });

  it('reserves the count BEFORE calling the model, and expires it after two days', async () => {
    const kv = fakeKV();
    const env = makeEnv({ CAP: kv });
    const seen = [];
    env.AI.run = vi.fn(async () => {
      seen.push(kv.store.get(utcDayKey()));
      return { image: 'QUJD' };
    });
    const { response } = await call(fakeRequest({}), env);
    expect(response.status).toBe(200);
    expect(seen).toEqual(['1']); // already counted when the model was called
    expect(kv.puts[0].options.expirationTtl).toBe(COUNT_TTL_SECONDS);
  });

  it('refuses with 429 once the day is full, without calling the model', async () => {
    const kv = fakeKV({ [utcDayKey()]: '2' });
    const env = makeEnv({ CAP: kv, DAILY_LIMIT: '2' });
    const { response, body } = await call(fakeRequest({}), env);
    expect(response.status).toBe(429);
    expect(body.error).toBe(MESSAGES.capped);
    expect(env.AI.run).not.toHaveBeenCalled();
  });

  it('increments the count when the day is not yet full', async () => {
    const kv = fakeKV({ [utcDayKey()]: '1' });
    const env = makeEnv({ CAP: kv, DAILY_LIMIT: '2' });
    expect((await call(fakeRequest({}), env)).response.status).toBe(200);
    expect(kv.store.get(utcDayKey())).toBe('2');
  });

  it('ignores a junk counter value', async () => {
    const kv = fakeKV({ [utcDayKey()]: 'many' });
    const env = makeEnv({ CAP: kv, DAILY_LIMIT: '2' });
    const { response } = await call(fakeRequest({}), env);
    expect(response.status).toBe(200);
    expect(kv.store.get(utcDayKey())).toBe('1');
  });

  it('reads the limit from env, defaulting to 40', () => {
    expect(dailyLimit({ DAILY_LIMIT: '7' })).toBe(7);
    expect(dailyLimit({})).toBe(40);
    expect(dailyLimit({ DAILY_LIMIT: 'nope' })).toBe(40);
    expect(dailyLimit({ DAILY_LIMIT: '0' })).toBe(0);
  });

  it('formats the day key in UTC with padded parts', () => {
    expect(utcDayKey(new Date(Date.UTC(2026, 0, 5, 23, 30)))).toBe('count:2026-01-05');
  });
});

describe('worker entry', () => {
  it('returns a JSON 200 for a good request', async () => {
    const env = makeEnv();
    const response = await worker.fetch(fakeRequest({}), env, fakeCtx());
    expect(response.status).toBe(200);
    expect(response.headers.get('Content-Type')).toContain('application/json');
    const body = JSON.parse(await response.text());
    expect(body.image.startsWith('data:image/jpeg;base64,')).toBe(true);
  });

  it('turns an unexpected failure into a JSON 500 with no details', async () => {
    const env = makeEnv({
      ALLOWED_ORIGINS: ORIGIN,
      CAP: {
        get: async () => {
          throw new Error('kv exploded');
        },
        put: async () => {},
      },
    });
    const response = await worker.fetch(fakeRequest({}), env, fakeCtx());
    expect(response.status).toBe(500);
    const text = await response.text();
    expect(JSON.parse(text).error).toBe(MESSAGES.oops);
    expect(text).not.toContain('kv exploded');
  });
});
