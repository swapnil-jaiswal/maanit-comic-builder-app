import { describe, expect, it, vi } from 'vitest';
import worker, {
  COUNT_TTL_SECONDS,
  MESSAGES,
  STYLE_SUFFIX,
  buildPrompt,
  cleanPrompt,
  dailyLimit,
  findBlockedReason,
  handleRequest,
  isOriginAllowed,
  normaliseSeed,
  parseOrigins,
  utcDayKey,
} from '../../worker/src/index.js';

const ORIGIN = 'https://swapnil-jaiswal.github.io';
const URL_IMAGE = 'https://comic-studio-ai.example.workers.dev/image';

/** A request-like object: no real network, no browser header rules. */
function fakeRequest(options) {
  const opts = options || {};
  const method = opts.method || 'POST';
  const url = opts.url || URL_IMAGE;
  const body = opts.body === undefined ? JSON.stringify({ prompt: 'a happy dragon' }) : opts.body;
  const text = typeof body === 'string' ? body : JSON.stringify(body);
  const headers = new Map();
  if (opts.origin !== null && opts.origin !== undefined) headers.set('origin', opts.origin);
  else if (opts.origin === undefined) headers.set('origin', ORIGIN);
  const extra = opts.headers || {};
  for (const key in extra) {
    if (Object.prototype.hasOwnProperty.call(extra, key)) headers.set(key.toLowerCase(), String(extra[key]));
  }
  if (!headers.has('content-length') && method !== 'OPTIONS') {
    headers.set('content-length', String(new TextEncoder().encode(text).length));
  }
  return {
    method,
    url,
    headers: { get: (name) => (headers.has(String(name).toLowerCase()) ? headers.get(String(name).toLowerCase()) : null) },
    text: async () => text,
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
  return Object.assign({ ALLOWED_ORIGINS: ORIGIN, DAILY_LIMIT: '40', AI: { run } }, overrides || {});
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

describe('body limits', () => {
  it('413s on a declared Content-Length over 4 KB', async () => {
    const { response } = await call(fakeRequest({ headers: { 'Content-Length': '5000' } }));
    expect(response.status).toBe(413);
  });

  it('413s on a body that is really over 4 KB', async () => {
    const body = JSON.stringify({ prompt: 'a'.repeat(5000) });
    const { response } = await call(fakeRequest({ body, headers: { 'Content-Length': '' } }));
    expect(response.status).toBe(413);
  });

  it('400s on broken JSON and on a JSON array', async () => {
    expect((await call(fakeRequest({ body: '{not json' }))).response.status).toBe(400);
    expect((await call(fakeRequest({ body: '[1,2,3]' }))).response.status).toBe(400);
  });
});

describe('prompt limits', () => {
  it('400s a missing, short or over-long prompt', async () => {
    expect((await call(fakeRequest({ body: JSON.stringify({}) }))).response.status).toBe(400);
    expect((await call(fakeRequest({ body: JSON.stringify({ prompt: 'ok' }) }))).response.status).toBe(400);
    expect((await call(fakeRequest({ body: JSON.stringify({ prompt: 'a'.repeat(301) }) }))).response.status).toBe(400);
  });

  it('accepts the boundaries (3 and 300 characters)', async () => {
    expect((await call(fakeRequest({ body: JSON.stringify({ prompt: 'cat' }) }))).response.status).toBe(200);
    expect((await call(fakeRequest({ body: JSON.stringify({ prompt: 'a'.repeat(300) }) }))).response.status).toBe(200);
  });

  it('trims and flattens whitespace', () => {
    expect(cleanPrompt('  a   happy\tcat \n')).toBe('a happy cat');
    expect(cleanPrompt(123)).toBe('');
  });
});

describe('block-list', () => {
  it('blocks violence, weapons, sexual, drug and hate words', async () => {
    const prompts = [
      'a monster with lots of blood',
      'a man with a gun',
      'a sexy cartoon lady',
      'a pile of cocaine',
      'a proud nazi soldier',
    ];
    for (const prompt of prompts) {
      const env = makeEnv();
      const { response, body } = await call(fakeRequest({ body: JSON.stringify({ prompt }) }), env);
      expect(response.status, prompt).toBe(400);
      expect(body.error).toBe(MESSAGES.blocked);
      expect(env.AI.run).not.toHaveBeenCalled();
    }
  });

  it('blocks emails, phone numbers, street addresses and named schools', async () => {
    const prompts = [
      'a robot called tom.robot@example.com',
      'a dragon calling 9876543210',
      'a house at 12 Baker Street',
      'a picture of Delhi Public School',
      'a poster for a school named Green Valley',
    ];
    for (const prompt of prompts) {
      const { response, body } = await call(fakeRequest({ body: JSON.stringify({ prompt }) }));
      expect(response.status, prompt).toBe(400);
      expect(body.error).toBe(MESSAGES.blocked);
    }
  });

  it('lets normal prompts through, including words that contain a blocked word', async () => {
    expect(findBlockedReason('a happy dragon flying over a castle')).toBe('');
    expect(findBlockedReason('a friendly robot with a painted gunship')).toBe('');
    expect(findBlockedReason('a begun story about a kitten')).toBe('');
  });

  it('is case-insensitive', () => {
    expect(findBlockedReason('A GIANT GUN')).toBe('word');
  });
});

describe('model call', () => {
  it('adds the house style suffix and uses 4 steps', async () => {
    const env = makeEnv();
    const { response, body } = await call(
      fakeRequest({ body: JSON.stringify({ prompt: 'a happy dragon', seed: 42 }) }),
      env,
    );
    expect(response.status).toBe(200);
    expect(body.image).toBe('data:image/jpeg;base64,QUJD');
    expect(env.AI.run).toHaveBeenCalledTimes(1);
    const [model, options] = env.AI.run.mock.calls[0];
    expect(model).toBe('@cf/black-forest-labs/flux-1-schnell');
    expect(options.steps).toBe(4);
    expect(options.seed).toBe(42);
    expect(options.prompt).toBe('a happy dragon' + STYLE_SUFFIX);
    expect(options.prompt.endsWith(STYLE_SUFFIX)).toBe(true);
  });

  it('uses a random integer seed when the body has none', async () => {
    const env = makeEnv();
    await call(fakeRequest({}), env);
    const options = env.AI.run.mock.calls[0][1];
    expect(Number.isInteger(options.seed)).toBe(true);
    expect(options.seed).toBeGreaterThanOrEqual(0);
  });

  it('400s a seed that is not an integer', async () => {
    const env = makeEnv();
    const { response } = await call(fakeRequest({ body: JSON.stringify({ prompt: 'a dragon', seed: 1.5 }) }), env);
    expect(response.status).toBe(400);
    expect(env.AI.run).not.toHaveBeenCalled();
  });

  it('normalises the seed', () => {
    expect(normaliseSeed(undefined)).toBeNull();
    expect(normaliseSeed(-7)).toBe(7);
    expect(normaliseSeed('7')).toBeUndefined();
  });

  it('502s with a friendly message when the model fails, hiding the details', async () => {
    const env = makeEnv({
      AI: {
        run: vi.fn(async () => {
          throw new Error('neuron quota exceeded: internal stack trace');
        }),
      },
    });
    const { response, body, text } = await call(fakeRequest({}), env);
    expect(response.status).toBe(502);
    expect(body.error).toBe(MESSAGES.busy);
    expect(text).not.toContain('neuron');
    expect(text).not.toContain('stack');
  });

  it('502s when the model returns no image', async () => {
    const env = makeEnv({ AI: { run: vi.fn(async () => ({})) } });
    expect((await call(fakeRequest({}), env)).response.status).toBe(502);
  });

  it('passes a data URL straight through if the model already returns one', async () => {
    const env = makeEnv({ AI: { run: vi.fn(async () => ({ image: 'data:image/png;base64,ZZZ' })) } });
    const { body } = await call(fakeRequest({}), env);
    expect(body.image).toBe('data:image/png;base64,ZZZ');
  });
});

describe('daily cap', () => {
  it('works without a KV binding', async () => {
    const env = makeEnv();
    delete env.CAP;
    const { response } = await call(fakeRequest({}), env);
    expect(response.status).toBe(200);
  });

  it('counts one image per day and expires the key after two days', async () => {
    const kv = fakeKV();
    const ctx = fakeCtx();
    const env = makeEnv({ CAP: kv });
    const { response } = await call(fakeRequest({}), env, ctx);
    expect(response.status).toBe(200);
    await ctx.settle();
    const key = utcDayKey();
    expect(key.startsWith('count:')).toBe(true);
    expect(kv.store.get(key)).toBe('1');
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
    const ctx = fakeCtx();
    const env = makeEnv({ CAP: kv, DAILY_LIMIT: '2' });
    const { response } = await call(fakeRequest({}), env, ctx);
    expect(response.status).toBe(200);
    await ctx.settle();
    expect(kv.store.get(utcDayKey())).toBe('2');
  });

  it('ignores a junk counter value', async () => {
    const kv = fakeKV({ [utcDayKey()]: 'many' });
    const env = makeEnv({ CAP: kv, DAILY_LIMIT: '2' });
    expect((await call(fakeRequest({}), env)).response.status).toBe(200);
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
      },
    });
    const response = await worker.fetch(fakeRequest({}), env, fakeCtx());
    expect(response.status).toBe(500);
    const text = await response.text();
    expect(JSON.parse(text).error).toBe(MESSAGES.oops);
    expect(text).not.toContain('kv exploded');
  });

  it('buildPrompt only appends the style suffix', () => {
    expect(buildPrompt('a cat')).toBe('a cat' + STYLE_SUFFIX);
  });
});
