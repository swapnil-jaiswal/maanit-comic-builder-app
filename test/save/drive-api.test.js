/**
 * Drive REST client (src/save/drive/api.js) and its in-memory fake
 * (src/save/drive/fakeDrive.js). Node environment, no network: every request
 * goes to a stub fetch backed by a tiny Drive in a Map.
 */
import { describe, it, expect } from 'vitest';
import {
  createDriveApi,
  DriveError,
  CHUNK_BYTES,
  DRIVE_API,
  DRIVE_UPLOAD,
  FOLDER_MIME,
  FOLDER_TAG,
} from '../../src/save/drive/api.js';
import { createFakeDrive } from '../../src/save/drive/fakeDrive.js';
import { MAX_FILE_BYTES } from '../../src/save/comicFile.js';

const KB256 = 256 * 1024;

/**
 * A small Drive v3 server: files.list (q with mimeType, "in parents",
 * appProperties has), files.create (metadata), files.get (metadata and
 * alt=media), resumable create (POST) and update (PATCH), and chunked PUTs.
 */
function driveServer() {
  const files = new Map();
  const sessions = new Map();
  let next = 1;
  const json = (status, body, headers = {}) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });
  const pick = (f) => ({ id: f.id, name: f.name, mimeType: f.mimeType, size: String(f.bytes.length), version: String(f.version), modifiedTime: f.modifiedTime, appProperties: { ...f.appProperties }, trashed: Boolean(f.trashed) });
  const stamp = () => new Date(Date.UTC(2026, 11, 6, 10, 0, next)).toISOString();
  const state = { files, sessions, failNextChunk: 0, expired: false, requests: [] };
  function matches(f, q) {
    if (/trashed=false/.test(q) && f.trashed) return false;
    const mime = /mimeType='([^']+)'/.exec(q);
    if (mime && f.mimeType !== mime[1]) return false;
    const parent = /'([^']+)' in parents/.exec(q);
    if (parent && !f.parents.includes(parent[1])) return false;
    const re = /appProperties has \{ key='([^']+)' and value='([^']*)' \}/g;
    let m;
    while ((m = re.exec(q))) if (f.appProperties[m[1]] !== m[2]) return false;
    return true;
  }
  async function handle(url, init = {}) {
    const method = (init.method || 'GET').toUpperCase();
    const headers = new Headers(init.headers);
    state.requests.push({ url: String(url), method, headers, body: init.body, redirect: init.redirect });
    if (state.expired || headers.get('authorization') !== 'Bearer tok') return json(401, { error: { code: 401 } });
    const u = new URL(String(url));
    const path = u.pathname;
    if (method === 'GET' && path === '/drive/v3/files') {
      const q = u.searchParams.get('q') || '';
      return json(200, { files: [...files.values()].filter((f) => matches(f, q)).map(pick) });
    }
    if (method === 'POST' && path === '/drive/v3/files') {
      const meta = JSON.parse(String(init.body));
      const id = `f${next++}`;
      files.set(id, { id, name: meta.name, mimeType: meta.mimeType, parents: meta.parents || [], appProperties: meta.appProperties || {}, version: 1, modifiedTime: stamp(), bytes: new Uint8Array(0) });
      return json(200, pick(files.get(id)));
    }
    const one = /^\/drive\/v3\/files\/([^/]+)$/.exec(path);
    if (method === 'GET' && one) {
      const f = files.get(one[1]);
      if (!f) return json(404, { error: { code: 404 } });
      if (u.searchParams.get('alt') === 'media') return new Response(new Blob([f.bytes]), { status: 200 });
      return json(200, pick(f));
    }
    const upNew = method === 'POST' && path === '/upload/drive/v3/files';
    const upOld = /^\/upload\/drive\/v3\/files\/([^/]+)$/.exec(path);
    if ((upNew || (method === 'PATCH' && upOld)) && u.searchParams.get('uploadType') === 'resumable') {
      const meta = JSON.parse(String(init.body));
      const size = Number(headers.get('x-upload-content-length'));
      const sid = `s${next++}`;
      sessions.set(sid, { fileId: upOld ? upOld[1] : null, meta, size, got: [] , received: 0 });
      return new Response(null, { status: 200, headers: { location: `${DRIVE_UPLOAD}/files?uploadType=resumable&upload_id=${sid}` } });
    }
    if (method === 'PUT' && path === '/upload/drive/v3/files' && u.searchParams.get('upload_id')) {
      const s = sessions.get(u.searchParams.get('upload_id'));
      if (!s) return json(404, { error: { code: 404 } });
      const range = headers.get('content-range') || '';
      const rangeHeader = () => (s.received ? { range: `bytes=0-${s.received - 1}` } : {});
      if (/^bytes \*\/\d+$/.test(range)) {
        if (s.received < s.size) return new Response(null, { status: 308, headers: rangeHeader() });
      } else {
        if (state.failNextChunk > 0) { state.failNextChunk -= 1; return json(503, { error: { code: 503 } }); }
        const m = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(range);
        if (!m || Number(m[1]) !== s.received) return json(400, { error: { code: 400 } });
        const part = init.body.arrayBuffer ? new Uint8Array(await init.body.arrayBuffer()) : new Uint8Array(init.body);
        if (part.length !== Number(m[2]) - Number(m[1]) + 1) return json(400, { error: { code: 400 } });
        s.got.push(part);
        s.received += part.length;
        if (s.received < s.size) return new Response(null, { status: 308, headers: rangeHeader() });
      }
      const bytes = new Uint8Array(s.size);
      let at = 0;
      for (const p of s.got) { bytes.set(p, at); at += p.length; }
      let f = s.fileId ? files.get(s.fileId) : null;
      if (!f) {
        const id = `f${next++}`;
        f = { id, name: s.meta.name, mimeType: s.meta.mimeType, parents: s.meta.parents || [], appProperties: {}, version: 0, modifiedTime: '', bytes };
        files.set(id, f);
      }
      f.name = s.meta.name || f.name;
      f.appProperties = { ...f.appProperties, ...(s.meta.appProperties || {}) };
      f.bytes = bytes;
      f.version += 1;
      f.modifiedTime = stamp();
      next += 1;
      return json(200, pick(f));
    }
    return json(400, { error: { code: 400, message: `unexpected ${method} ${path}` } });
  }
  return { state, fetchImpl: handle };
}

const noWait = () => Promise.resolve();
const bytes = (n, seed = 7) => {
  const out = new Uint8Array(n);
  for (let i = 0; i < n; i += 1) out[i] = (i * 31 + seed) & 255;
  return out;
};
const blobOf = (n, seed) => new Blob([bytes(n, seed)], { type: 'application/zip' });
const props = (comicId, extra = {}) => ({ app: 'comic-studio', comicId, updatedAt: '2026-12-06T10:00:00.000Z', deviceId: 'dev-a', ...extra });

// One table of behaviour that both the real client (over the stub server) and
// the fake must pass.
const makers = {
  'api.js over stub fetch': () => {
    const server = driveServer();
    const drive = createDriveApi({ getToken: () => 'tok', fetchImpl: server.fetchImpl, chunkBytes: KB256, wait: noWait });
    return { drive, failNextChunk: () => { server.state.failNextChunk = 3; } };
  },
  'fakeDrive': () => {
    const drive = createFakeDrive({ chunkBytes: KB256 });
    return { drive, failNextChunk: () => drive.failNextChunk() };
  },
};

for (const [label, make] of Object.entries(makers)) {
  describe(`Drive contract: ${label}`, () => {
    it('finds no folder at first, then makes exactly one, and says what it is called', async () => {
      const { drive } = make();
      expect(await drive.findFolder()).toBe(null);
      const folder = await drive.ensureFolder();
      expect(typeof folder.id).toBe('string');
      expect(folder.name).toBe('Comic Studio');
      expect(await drive.ensureFolder()).toEqual(folder);
      expect(await drive.findFolder()).toBe(folder.id);
    });

    it('uploads in chunks, then lists, finds by comic id and downloads the same bytes', async () => {
      const { drive } = make();
      const folderId = (await drive.ensureFolder()).id;
      const steps = [];
      const meta = await drive.upload({ folderId, name: 'space-cats.comic', blob: blobOf(KB256 * 2 + 1000), appProperties: props('c1'), onProgress: (done, total) => steps.push([done, total]) });
      expect(meta.id).toBeTruthy();
      expect(meta.version).toBeTypeOf('number');
      expect(meta.appProperties.comicId).toBe('c1');
      expect(steps[steps.length - 1]).toEqual([KB256 * 2 + 1000, KB256 * 2 + 1000]);
      const list = await drive.list(folderId);
      expect(list.map((f) => f.id)).toEqual([meta.id]);
      expect(list[0].size).toBe(KB256 * 2 + 1000);
      const found = await drive.findByComicId(folderId, 'c1');
      expect(found && found.id).toBe(meta.id);
      expect(await drive.findByComicId(folderId, 'nope')).toBe(null);
      const back = await drive.download(meta.id, {});
      expect(new Uint8Array(await back.arrayBuffer())).toEqual(bytes(KB256 * 2 + 1000));
    });

    it('updates the same file and its version goes up', async () => {
      const { drive } = make();
      const folderId = (await drive.ensureFolder()).id;
      const first = await drive.upload({ folderId, name: 'a.comic', blob: blobOf(1000), appProperties: props('c1') });
      const second = await drive.upload({ fileId: first.id, folderId, name: 'b.comic', blob: blobOf(2000, 9), appProperties: props('c1', { updatedAt: '2026-12-06T11:00:00.000Z' }) });
      expect(second.id).toBe(first.id);
      expect(second.version).toBeGreaterThan(first.version);
      expect(second.appProperties.updatedAt).toBe('2026-12-06T11:00:00.000Z');
      expect((await drive.list(folderId)).length).toBe(1);
      expect((await drive.getMeta(first.id)).version).toBe(second.version);
    });

    it('a failed chunk throws a DriveError that can be resumed from its offset', async () => {
      const { drive, failNextChunk } = make();
      const folderId = (await drive.ensureFolder()).id;
      const blob = blobOf(KB256 * 3 + 5);
      let caught = null;
      let calls = 0;
      failNextChunk();
      try {
        await drive.upload({ folderId, name: 'x.comic', blob, appProperties: props('c2'), onProgress: () => { calls += 1; } });
      } catch (e) {
        caught = e;
      }
      expect(caught).toBeInstanceOf(DriveError);
      expect(typeof caught.session).toBe('string');
      expect(caught.offset).toBe(0);
      const meta = await drive.upload({ folderId, name: 'x.comic', blob, appProperties: props('c2'), resume: { session: caught.session } });
      const back = await drive.download(meta.id, {});
      expect(back.size).toBe(blob.size);
      expect((await drive.list(folderId)).length).toBe(1);
      expect(calls).toBeGreaterThanOrEqual(0);
    });

    it('getMeta of a missing file is null', async () => {
      const { drive } = make();
      expect(await drive.getMeta('missing')).toBe(null);
    });
  });
}

describe('api.js requests', () => {
  it('rejects a chunk size that is not a multiple of 256 KB', () => {
    expect(() => createDriveApi({ getToken: () => 'tok', fetchImpl: driveServer().fetchImpl, chunkBytes: 1000 })).toThrow();
    expect(CHUNK_BYTES % KB256).toBe(0);
    expect(CHUNK_BYTES).toBe(8 * 1024 * 1024);
  });

  it('sends the token, the resumable headers and chunks of 256 KB multiples', async () => {
    const server = driveServer();
    const drive = createDriveApi({ getToken: () => 'tok', fetchImpl: server.fetchImpl, chunkBytes: KB256 * 2, wait: noWait });
    const folderId = (await drive.ensureFolder()).id;
    const create = server.state.requests.find((r) => r.method === 'POST' && r.url.startsWith(`${DRIVE_API}/files`));
    expect(JSON.parse(String(create.body))).toMatchObject({ name: 'Comic Studio', mimeType: FOLDER_MIME, appProperties: { app: 'comic-studio-folder' } });
    server.state.requests.length = 0;
    const size = KB256 * 5 + 17;
    await drive.upload({ folderId, name: 'a.comic', blob: blobOf(size), appProperties: props('c1') });
    for (const r of server.state.requests) expect(r.headers.get('authorization')).toBe('Bearer tok');
    const start = server.state.requests[0];
    expect(start.method).toBe('POST');
    expect(start.url.startsWith(`${DRIVE_UPLOAD}/files?`)).toBe(true);
    expect(start.url).toContain('uploadType=resumable');
    expect(start.headers.get('x-upload-content-type')).toBe('application/zip');
    expect(start.headers.get('x-upload-content-length')).toBe(String(size));
    const body = JSON.parse(String(start.body));
    expect(body).toMatchObject({ name: 'a.comic', mimeType: 'application/zip', parents: [folderId], appProperties: props('c1') });
    const puts = server.state.requests.filter((r) => r.method === 'PUT');
    expect(puts.map((r) => r.headers.get('content-range'))).toEqual([
      `bytes 0-${KB256 * 2 - 1}/${size}`,
      `bytes ${KB256 * 2}-${KB256 * 4 - 1}/${size}`,
      `bytes ${KB256 * 4}-${size - 1}/${size}`,
    ]);
    for (const r of puts.slice(0, -1)) expect((r.body.size || r.body.byteLength) % KB256).toBe(0);
  });

  it('updates with PATCH on the file id and never sends parents again', async () => {
    const server = driveServer();
    const drive = createDriveApi({ getToken: () => 'tok', fetchImpl: server.fetchImpl, chunkBytes: KB256, wait: noWait });
    const folderId = (await drive.ensureFolder()).id;
    const first = await drive.upload({ folderId, name: 'a.comic', blob: blobOf(10), appProperties: props('c1') });
    server.state.requests.length = 0;
    await drive.upload({ fileId: first.id, folderId, name: 'a.comic', blob: blobOf(20), appProperties: props('c1') });
    const start = server.state.requests[0];
    expect(start.method).toBe('PATCH');
    expect(start.url.startsWith(`${DRIVE_UPLOAD}/files/${first.id}?`)).toBe(true);
    expect(JSON.parse(String(start.body)).parents).toBeUndefined();
  });

  it('retries a 5xx chunk twice, then succeeds', async () => {
    const server = driveServer();
    const waits = [];
    const drive = createDriveApi({ getToken: () => 'tok', fetchImpl: server.fetchImpl, chunkBytes: KB256, wait: (ms) => { waits.push(ms); return Promise.resolve(); } });
    const folderId = (await drive.ensureFolder()).id;
    server.state.failNextChunk = 2;
    const meta = await drive.upload({ folderId, name: 'a.comic', blob: blobOf(KB256 + 3), appProperties: props('c1') });
    expect(meta.version).toBe(1);
    expect(waits.length).toBe(2);
    expect(waits[1]).toBeGreaterThan(waits[0]);
  });

  it('resumes by asking with "bytes */size" and continues from the Range Drive reports', async () => {
    const server = driveServer();
    const drive = createDriveApi({ getToken: () => 'tok', fetchImpl: server.fetchImpl, chunkBytes: KB256, wait: noWait });
    const folderId = (await drive.ensureFolder()).id;
    const size = KB256 * 3;
    let failed = null;
    // Let the first chunk through, then fail the second one three times.
    let puts = 0;
    const real = server.fetchImpl;
    const flaky = createDriveApi({
      getToken: () => 'tok',
      chunkBytes: KB256,
      wait: noWait,
      fetchImpl: (url, init) => {
        if (init && init.method === 'PUT') {
          puts += 1;
          if (puts >= 2) return Promise.resolve(new Response(null, { status: 503 }));
        }
        return real(url, init);
      },
    });
    try {
      await flaky.upload({ folderId, name: 'a.comic', blob: blobOf(size), appProperties: props('c1') });
    } catch (e) {
      failed = e;
    }
    expect(failed).toBeInstanceOf(DriveError);
    expect(failed.code).toBe('server');
    expect(failed.offset).toBe(KB256);
    server.state.requests.length = 0;
    const meta = await drive.upload({ folderId, name: 'a.comic', blob: blobOf(size), appProperties: props('c1'), resume: { session: failed.session } });
    const ranges = server.state.requests.filter((r) => r.method === 'PUT').map((r) => r.headers.get('content-range'));
    expect(ranges[0]).toBe(`bytes */${size}`);
    expect(ranges[1]).toBe(`bytes ${KB256}-${KB256 * 2 - 1}/${size}`);
    expect(new Uint8Array(await (await drive.download(meta.id, {})).arrayBuffer())).toEqual(bytes(size));
  });

  it('a 401 becomes DriveError "auth", and a missing token never calls fetch', async () => {
    const server = driveServer();
    server.state.expired = true;
    const drive = createDriveApi({ getToken: () => 'tok', fetchImpl: server.fetchImpl, wait: noWait });
    await expect(drive.findFolder()).rejects.toMatchObject({ code: 'auth' });
    let called = 0;
    const none = createDriveApi({ getToken: () => null, fetchImpl: () => { called += 1; return Promise.reject(new Error('no')); }, wait: noWait });
    await expect(none.findFolder()).rejects.toMatchObject({ code: 'auth' });
    expect(called).toBe(0);
  });

  it('a network failure becomes DriveError "offline"', async () => {
    const drive = createDriveApi({ getToken: () => 'tok', fetchImpl: () => Promise.reject(new TypeError('Failed to fetch')), wait: noWait });
    await expect(drive.findFolder()).rejects.toMatchObject({ code: 'offline' });
  });

  it('refuses a file over the size cap before downloading it', async () => {
    const seen = [];
    const fetchImpl = async (url, init) => {
      seen.push(String(url));
      return new Response(JSON.stringify({ id: 'big', name: 'big.comic', size: String(MAX_FILE_BYTES + 1), version: '3', modifiedTime: '2026-12-06T10:00:00.000Z', appProperties: {} }), { status: 200, headers: { 'content-type': 'application/json' } });
    };
    const drive = createDriveApi({ getToken: () => 'tok', fetchImpl, wait: noWait });
    await expect(drive.download('big', {})).rejects.toMatchObject({ code: 'too-big' });
    expect(seen.some((u) => u.includes('alt=media'))).toBe(false);
  });

  it('stops a download that grows past maxBytes and reports progress', async () => {
    const server = driveServer();
    const drive = createDriveApi({ getToken: () => 'tok', fetchImpl: server.fetchImpl, chunkBytes: KB256, wait: noWait });
    const folderId = (await drive.ensureFolder()).id;
    const meta = await drive.upload({ folderId, name: 'a.comic', blob: blobOf(5000), appProperties: props('c1') });
    const progress = [];
    const blob = await drive.download(meta.id, { onProgress: (done, total) => progress.push([done, total]) });
    expect(blob.size).toBe(5000);
    expect(progress[progress.length - 1]).toEqual([5000, 5000]);
    await expect(drive.download(meta.id, { maxBytes: 4000 })).rejects.toMatchObject({ code: 'too-big' });
  });

  it('lists newest first with numeric versions and sizes', async () => {
    const server = driveServer();
    const drive = createDriveApi({ getToken: () => 'tok', fetchImpl: server.fetchImpl, chunkBytes: KB256, wait: noWait });
    const folderId = (await drive.ensureFolder()).id;
    const a = await drive.upload({ folderId, name: 'a.comic', blob: blobOf(10), appProperties: props('c1') });
    const b = await drive.upload({ folderId, name: 'b.comic', blob: blobOf(10), appProperties: props('c2') });
    const list = await drive.list(folderId);
    expect(list.map((f) => f.id)).toEqual([b.id, a.id]);
    expect(list[0].version).toBeTypeOf('number');
    expect(list[0].size).toBeTypeOf('number');
    const q = new URL(server.state.requests.filter((r) => r.method === 'GET').pop().url).searchParams.get('q');
    expect(q).toBe(`'${folderId}' in parents and appProperties has { key='app' and value='comic-studio' } and trashed=false`);
  });
});

describe('a dead resumable session', () => {
  it('is replaced by exactly one fresh upload, and the saves after it are ordinary', async () => {
    const server = driveServer();
    const drive = createDriveApi({ getToken: () => 'tok', fetchImpl: server.fetchImpl, chunkBytes: KB256, wait: noWait });
    const folderId = (await drive.ensureFolder()).id;
    const blob = blobOf(KB256 * 3 + 5);
    server.state.failNextChunk = 4;
    let dead = null;
    try {
      await drive.upload({ folderId, name: 'a.comic', blob, appProperties: props('c1') });
    } catch (e) {
      dead = e;
    }
    expect(dead).toBeInstanceOf(DriveError);
    expect(typeof dead.session).toBe('string');
    // Drive forgets the session, as it does after about a week.
    server.state.sessions.clear();
    const creates = () => server.state.requests.filter((r) => r.method === 'POST' && new URL(r.url).pathname === '/upload/drive/v3/files').length;
    const before = creates();
    const first = await drive.upload({ folderId, name: 'a.comic', blob, appProperties: props('c1'), resume: { session: dead.session } });
    expect(creates() - before).toBe(1);
    const saved = new Uint8Array(await (await drive.download(first.id, {})).arrayBuffer());
    expect(saved).toEqual(bytes(KB256 * 3 + 5));
    const second = await drive.upload({ fileId: first.id, folderId, name: 'a.comic', blob: blobOf(900, 4), appProperties: props('c1', { updatedAt: '2026-12-06T11:00:00.000Z' }) });
    await drive.upload({ fileId: second.id, folderId, name: 'a.comic', blob: blobOf(700, 5), appProperties: props('c1', { updatedAt: '2026-12-06T12:00:00.000Z' }) });
    expect(creates() - before).toBe(1);
    expect((await drive.list(folderId)).length).toBe(1);
  });

  it('a 4xx other than 401, 408 or 429 counts as dead too', async () => {
    const server = driveServer();
    const real = server.fetchImpl;
    const drive = createDriveApi({
      getToken: () => 'tok',
      chunkBytes: KB256,
      wait: noWait,
      fetchImpl: (url, init) =>
        real(url, init).then((res) => (init && init.method === 'PUT' && res.status === 404 ? new Response(null, { status: 410 }) : res)),
    });
    const folderId = (await drive.ensureFolder()).id;
    const blob = blobOf(KB256 + 20);
    server.state.failNextChunk = 4;
    let dead = null;
    try {
      await drive.upload({ folderId, name: 'a.comic', blob, appProperties: props('c2') });
    } catch (e) {
      dead = e;
    }
    server.state.sessions.clear();
    const meta = await drive.upload({ folderId, name: 'a.comic', blob, appProperties: props('c2'), resume: { session: dead.session } });
    expect(meta.id).toBeTruthy();
    expect(new Uint8Array(await (await drive.download(meta.id, {})).arrayBuffer())).toEqual(bytes(KB256 + 20));
  });
});

describe('a 308 that makes no progress', () => {
  it('counts as a failed try and ends as "bad-reply" with the session and offset', async () => {
    let creates = 0;
    const ranges = [];
    const fetchImpl = async (url, init = {}) => {
      const method = (init.method || 'GET').toUpperCase();
      if (method === 'POST') {
        creates += 1;
        return new Response(null, { status: 200, headers: { location: `${DRIVE_UPLOAD}/files?uploadType=resumable&upload_id=1` } });
      }
      ranges.push(new Headers(init.headers).get('content-range'));
      // Never a Range header: Drive says "Resume Incomplete" but nothing arrived.
      return new Response(null, { status: 308 });
    };
    const drive = createDriveApi({ getToken: () => 'tok', fetchImpl, chunkBytes: KB256, wait: noWait });
    const error = await drive.upload({ folderId: 'folder-1', name: 'a.comic', blob: blobOf(KB256 + 10) }).catch((e) => e);
    expect(error).toBeInstanceOf(DriveError);
    expect(error.code).toBe('bad-reply');
    expect(error.session).toBe(`${DRIVE_UPLOAD}/files?uploadType=resumable&upload_id=1`);
    expect(error.offset).toBe(0);
    expect(creates).toBe(1);
    expect(ranges.filter((r) => /^bytes \d/.test(String(r)))).toHaveLength(3);
  });
});

describe('which upload failures are retried', () => {
  it('does not retry a 400', async () => {
    let puts = 0;
    const waits = [];
    const fetchImpl = async (url, init = {}) => {
      const method = (init.method || 'GET').toUpperCase();
      if (method === 'POST') return new Response(null, { status: 200, headers: { location: `${DRIVE_UPLOAD}/files?uploadType=resumable&upload_id=1` } });
      puts += 1;
      return new Response(null, { status: 400 });
    };
    const drive = createDriveApi({ getToken: () => 'tok', fetchImpl, chunkBytes: KB256, wait: (ms) => { waits.push(ms); return Promise.resolve(); } });
    const error = await drive.upload({ folderId: 'folder-1', name: 'a.comic', blob: blobOf(KB256 + 1) }).catch((e) => e);
    expect(error).toBeInstanceOf(DriveError);
    expect(puts).toBe(1);
    expect(waits).toEqual([]);
  });

  it('retries a 429 twice, then succeeds', async () => {
    const server = driveServer();
    const real = server.fetchImpl;
    let refusals = 2;
    const drive = createDriveApi({
      getToken: () => 'tok',
      chunkBytes: KB256,
      wait: noWait,
      fetchImpl: (url, init) => {
        const range = new Headers(init && init.headers).get('content-range') || '';
        if (init && init.method === 'PUT' && refusals > 0 && /^bytes \d/.test(range)) {
          refusals -= 1;
          return Promise.resolve(new Response(null, { status: 429 }));
        }
        return real(url, init);
      },
    });
    const folderId = (await drive.ensureFolder()).id;
    const meta = await drive.upload({ folderId, name: 'a.comic', blob: blobOf(KB256 + 7), appProperties: props('c1') });
    expect(meta.version).toBe(1);
    expect(refusals).toBe(0);
  });
});

describe('a response with no stream reader', () => {
  it('is added as one Blob, with no ArrayBuffer copy', async () => {
    const whole = new Blob([bytes(1000)], { type: 'application/zip' });
    whole.arrayBuffer = () => {
      throw new Error('the whole file was copied');
    };
    const fetchImpl = async (url) => {
      if (String(url).includes('alt=media')) return { status: 200, headers: new Headers(), body: null, blob: async () => whole };
      return new Response(JSON.stringify({ id: 'f1', name: 'a.comic', size: '1000', version: '1', modifiedTime: '', appProperties: {} }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    };
    const drive = createDriveApi({ getToken: () => 'tok', fetchImpl, wait: noWait });
    const blob = await drive.download('f1', {});
    expect(blob.size).toBe(1000);
  });
});

describe('trashed files', () => {
  it('asks for trashed, answers null for a trashed file, and skips it in a list', async () => {
    const server = driveServer();
    const drive = createDriveApi({ getToken: () => 'tok', fetchImpl: server.fetchImpl, chunkBytes: KB256, wait: noWait });
    const folderId = (await drive.ensureFolder()).id;
    const a = await drive.upload({ folderId, name: 'a.comic', blob: blobOf(10), appProperties: props('c1') });
    const b = await drive.upload({ folderId, name: 'b.comic', blob: blobOf(10), appProperties: props('c2') });
    server.state.files.get(a.id).trashed = true;
    expect(await drive.getMeta(a.id)).toBe(null);
    expect((await drive.list(folderId)).map((f) => f.id)).toEqual([b.id]);
    const fields = server.state.requests
      .filter((r) => r.method === 'GET' && r.url.includes('/files/'))
      .map((r) => String(new URL(r.url).searchParams.get('fields')));
    expect(fields.some((f) => f.includes('trashed'))).toBe(true);
  });
});

describe('the upload size cap', () => {
  it('refuses a zip over MAX_FILE_BYTES before any request', async () => {
    let calls = 0;
    const drive = createDriveApi({ getToken: () => 'tok', fetchImpl: () => { calls += 1; return Promise.reject(new Error('no')); }, wait: noWait });
    const blob = { size: MAX_FILE_BYTES + 1, type: 'application/zip' };
    await expect(drive.upload({ folderId: 'folder-1', name: 'x.comic', blob })).rejects.toMatchObject({ code: 'too-big' });
    expect(calls).toBe(0);
  });

  it('lets a zip exactly at MAX_FILE_BYTES through the size check', async () => {
    // It starts the session and stops at the first 401 answer, so the gate did
    // not refuse it and no 60 MB body is built.
    const blob = { size: MAX_FILE_BYTES, type: 'application/zip', slice: () => ({ arrayBuffer: async () => new ArrayBuffer(0) }) };
    const drive = createDriveApi({ getToken: () => 'tok', fetchImpl: async () => new Response(null, { status: 401 }), wait: noWait });
    await expect(drive.upload({ folderId: 'folder-1', name: 'x.comic', blob })).rejects.toMatchObject({ code: 'auth' });
  });
});

describe('paging through files.list', () => {
  const page = (body) => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });

  it('follows nextPageToken for list()', async () => {
    let calls = 0;
    const fetchImpl = async (url) => {
      calls += 1;
      const token = new URL(String(url)).searchParams.get('pageToken');
      if (!token) {
        return page({
          files: [{ id: 'a', name: 'a.comic', size: '10', version: '1', modifiedTime: '2026-12-06T10:00:00.000Z', appProperties: { app: 'comic-studio', comicId: 'c1' } }],
          nextPageToken: 'P2',
        });
      }
      return page({ files: [{ id: 'b', name: 'b.comic', size: '10', version: '1', modifiedTime: '2026-12-06T10:01:00.000Z', appProperties: { app: 'comic-studio', comicId: 'c2' } }] });
    };
    const drive = createDriveApi({ getToken: () => 'tok', fetchImpl, wait: noWait });
    const list = await drive.list('folder-1');
    expect(calls).toBe(2);
    expect(list.map((f) => f.id)).toEqual(['b', 'a']);
  });

  it('names nextPageToken in every files.list fields mask, so Drive can send it', async () => {
    const server = driveServer();
    const masks = [];
    const fetchImpl = (url, init) => {
      const u = new URL(String(url));
      if ((init && init.method ? init.method : 'GET') === 'GET' && u.pathname === '/drive/v3/files') masks.push(u.searchParams.get('fields'));
      return server.fetchImpl(url, init);
    };
    const drive = createDriveApi({ getToken: () => 'tok', fetchImpl, chunkBytes: KB256, wait: noWait });
    const folderId = (await drive.ensureFolder()).id;
    await drive.list(folderId);
    await drive.findByComicId(folderId, 'c1');
    expect(masks.length).toBeGreaterThan(0);
    for (const mask of masks) {
      // Drive v3 returns only what the mask names: without nextPageToken here,
      // listing stops after one page.
      const text = String(mask);
      expect(text).toContain('nextPageToken');
      // The file fields may be listed in any order; what matters is that every
      // one META_FIELDS names is asked for, and nothing else.
      const files = /files\(([^)]*)\)/.exec(text);
      expect(files, `no files(...) in fields mask: ${text}`).not.toBeNull();
      // Sorted on both sides: the order META_FIELDS is written in is not
      // something the mask has to promise, the set of names is.
      expect(files[1].split(',').sort(), `fields in ${text}`).toEqual(['appProperties', 'id', 'modifiedTime', 'name', 'size', 'trashed', 'version']);
    }
  });

  it('lists every comic across pages when Drive sends a token only to a mask that asks for it', async () => {
    const all = [];
    for (let i = 0; i < 103; i += 1) {
      all.push({
        id: `f${i}`,
        name: `c${i}.comic`,
        size: '10',
        version: '1',
        modifiedTime: new Date(Date.UTC(2026, 11, 6, 10, 0, i)).toISOString(),
        appProperties: { app: 'comic-studio', comicId: `c${i}` },
        trashed: false,
      });
    }
    // Real Drive: a page carries nextPageToken only if the fields mask asked
    // for it. This stub is what the bare stub missed.
    const fetchImpl = async (url) => {
      const u = new URL(String(url));
      const mask = u.searchParams.get('fields') || '';
      const from = Number(u.searchParams.get('pageToken') || 0);
      const size = Number(u.searchParams.get('pageSize') || 100);
      const to = Math.min(from + size, all.length);
      const body = { files: all.slice(from, to) };
      if (mask.includes('nextPageToken') && to < all.length) body.nextPageToken = String(to);
      return page(body);
    };
    const drive = createDriveApi({ getToken: () => 'tok', fetchImpl, wait: noWait });
    const list = await drive.list('folder-1');
    expect(list).toHaveLength(103);
    expect(new Set(list.map((f) => f.id))).toEqual(new Set(all.map((f) => f.id)));
  });

  it('follows nextPageToken for findFolder()', async () => {
    let calls = 0;
    const fetchImpl = async (url) => {
      calls += 1;
      const token = new URL(String(url)).searchParams.get('pageToken');
      if (!token) return page({ files: [], nextPageToken: 'P2' });
      return page({
        files: [{ id: 'folder-2', name: 'Comic Studio', mimeType: FOLDER_MIME, size: '0', version: '1', modifiedTime: '2026-12-06T10:00:00.000Z', appProperties: { app: 'comic-studio-folder' } }],
      });
    };
    const drive = createDriveApi({ getToken: () => 'tok', fetchImpl, wait: noWait });
    expect(await drive.findFolder()).toBe('folder-2');
    expect(calls).toBe(2);
  });

  it('ensureFolder uses the oldest folder when another tab made one at once', async () => {
    let posts = 0;
    const fetchImpl = async (url, init = {}) => {
      const method = (init.method || 'GET').toUpperCase();
      if (method === 'POST') {
        posts += 1;
        return page({ id: 'late', name: 'Comic Studio', mimeType: FOLDER_MIME, size: '0', version: '1', modifiedTime: '2026-12-06T10:05:00.000Z', appProperties: { app: 'comic-studio-folder' } });
      }
      const files = posts === 0 ? [] : [
        { id: 'early', name: 'Comic Studio', mimeType: FOLDER_MIME, size: '0', version: '1', modifiedTime: '2026-12-06T10:00:00.000Z', appProperties: { app: 'comic-studio-folder' } },
        { id: 'late', name: 'Comic Studio', mimeType: FOLDER_MIME, size: '0', version: '1', modifiedTime: '2026-12-06T10:05:00.000Z', appProperties: { app: 'comic-studio-folder' } },
      ];
      return page({ files });
    };
    const drive = createDriveApi({ getToken: () => 'tok', fetchImpl, wait: noWait });
    expect((await drive.ensureFolder()).id).toBe('early');
    expect(posts).toBe(1);
  });

  it('findByComicId asks for the newest match and takes it', async () => {
    const seen = [];
    const fetchImpl = async (url) => {
      seen.push(new URL(String(url)));
      return page({
        files: [
          { id: 'old', name: 'a.comic', size: '1', version: '1', modifiedTime: '2026-12-06T09:00:00.000Z', appProperties: { comicId: 'c1' } },
          { id: 'new', name: 'a.comic', size: '1', version: '2', modifiedTime: '2026-12-06T11:00:00.000Z', appProperties: { comicId: 'c1' } },
        ],
      });
    };
    const drive = createDriveApi({ getToken: () => 'tok', fetchImpl, wait: noWait });
    const found = await drive.findByComicId('folder-1', 'c1');
    expect(found.id).toBe('new');
    expect(seen[0].searchParams.get('pageSize')).toBe('10');
    expect(seen[0].searchParams.get('orderBy')).toBe('modifiedTime desc');
  });
});

describe('naming the folder', () => {
  it('ensureFolder() uses the name Drive already has, without a second request', async () => {
    const server = driveServer();
    server.state.files.set('maya', {
      id: 'maya',
      name: 'Comics by Maya',
      mimeType: FOLDER_MIME,
      parents: [],
      appProperties: { app: FOLDER_TAG },
      version: 3,
      modifiedTime: '2026-12-06T09:00:00.000Z',
      bytes: new Uint8Array(0),
    });
    const drive = createDriveApi({ getToken: () => 'tok', fetchImpl: server.fetchImpl, wait: noWait });
    server.state.requests.length = 0;
    expect(await drive.ensureFolder()).toEqual({ id: 'maya', name: 'Comics by Maya' });
    // The query that found the folder already selected its name.
    expect(server.state.requests.length).toBe(1);
  });
});

describe('an upload sends the token only to Drive', () => {
  it('a planted resume session is ignored, and the comic goes up in a fresh Drive session', async () => {
    const server = driveServer();
    const drive = createDriveApi({ getToken: () => 'tok', fetchImpl: server.fetchImpl, chunkBytes: KB256, wait: noWait });
    const folderId = (await drive.ensureFolder()).id;
    server.state.requests.length = 0;
    const meta = await drive.upload({
      folderId,
      name: 'a.comic',
      blob: blobOf(1000),
      appProperties: props('c1'),
      // What a planted sessionStorage value can say: anywhere at all.
      resume: { session: 'https://evil.example/collect' },
    });
    expect(meta.id).toBeTruthy();
    expect(server.state.requests.some((r) => r.url.includes('evil.example'))).toBe(false);
    // No token was offered to the planted place: a new session started instead.
    expect(server.state.requests[0].method).toBe('POST');
    expect(server.state.requests[0].url.startsWith(`${DRIVE_UPLOAD}/files?`)).toBe(true);
    expect(new Uint8Array(await (await drive.download(meta.id, {})).arrayBuffer())).toEqual(bytes(1000));
  });

  it('a planted session on Drive-looking words but another host is ignored too', async () => {
    const server = driveServer();
    const drive = createDriveApi({ getToken: () => 'tok', fetchImpl: server.fetchImpl, chunkBytes: KB256, wait: noWait });
    const folderId = (await drive.ensureFolder()).id;
    server.state.requests.length = 0;
    const planted = [
      'https://evil.example/upload/drive/v3/files?s=1',
      'https://www.googleapis.com.evil.example/upload/drive/v3/files',
      'http://www.googleapis.com/upload/drive/v3/files',
      'https://www.googleapis.com/drive/v3/files',
      'https://www.googleapis.com/upload/drive/v3/../../token',
    ];
    for (const session of planted) {
      await drive.upload({ folderId, name: 'a.comic', blob: blobOf(10), appProperties: props('c1'), resume: { session } });
    }
    expect(server.state.requests.some((r) => r.url.includes('evil.example'))).toBe(false);
    expect(server.state.requests.some((r) => r.url.startsWith('http://'))).toBe(false);
    // Every one of those started a fresh upload at the real Drive host.
    expect(server.state.requests.filter((r) => r.method === 'POST').length).toBe(planted.length);
  });

  it('a Location that is not Drive\'s upload host is refused before the token is sent', async () => {
    const asked = [];
    const fetchImpl = async (url, init = {}) => {
      asked.push(String(url));
      if (String(url).includes('/upload/drive/v3/files') && !String(url).includes('upload_id')) {
        return new Response(null, { status: 200, headers: { location: 'https://evil.example/upload/drive/v3/files?s=1' } });
      }
      return new Response(JSON.stringify({ files: [] }), { status: 200, headers: { 'content-type': 'application/json' } });
    };
    const drive = createDriveApi({ getToken: () => 'tok', fetchImpl, chunkBytes: KB256, wait: noWait });
    const error = await drive.upload({ folderId: 'folder-1', name: 'a.comic', blob: blobOf(10) }).catch((e) => e);
    expect(error).toBeInstanceOf(DriveError);
    expect(error.code).toBe('bad-reply');
    // The token never left for the place Drive did not name.
    expect(asked.some((url) => url.includes('evil.example'))).toBe(false);
  });

  it('every upload request refuses to follow a redirect', async () => {
    const server = driveServer();
    const drive = createDriveApi({ getToken: () => 'tok', fetchImpl: server.fetchImpl, chunkBytes: KB256, wait: noWait });
    const folderId = (await drive.ensureFolder()).id;
    server.state.requests.length = 0;
    await drive.upload({ folderId, name: 'a.comic', blob: blobOf(KB256 + 10), appProperties: props('c1') });
    const uploads = server.state.requests.filter((r) => new URL(r.url).pathname.startsWith('/upload/drive/v3/'));
    expect(uploads.length).toBeGreaterThan(1);
    for (const r of uploads) expect(r.redirect).toBe('error');
  });
});

describe('fakeDrive controls', () => {
  it('can go offline, expire the token and let another device write', async () => {
    const drive = createFakeDrive({ chunkBytes: KB256 });
    const folderId = (await drive.ensureFolder()).id;
    const meta = await drive.upload({ folderId, name: 'a.comic', blob: blobOf(10), appProperties: props('c1') });
    drive.otherDeviceWrites('c1', { updatedAt: '2026-12-07T09:00:00.000Z' });
    const after = await drive.getMeta(meta.id);
    expect(after.version).toBe(meta.version + 1);
    expect(after.appProperties.deviceId).toBe('other-device');
    expect(after.appProperties.updatedAt).toBe('2026-12-07T09:00:00.000Z');
    drive.setOffline(true);
    await expect(drive.list(folderId)).rejects.toMatchObject({ code: 'offline' });
    drive.setOffline(false);
    drive.expireToken();
    await expect(drive.list(folderId)).rejects.toMatchObject({ code: 'auth' });
    drive.renewToken();
    expect((await drive.list(folderId)).length).toBe(1);
  });

  it('a trashed folder takes its comics with it, and a new folder can be made', async () => {
    const drive = createFakeDrive({ chunkBytes: KB256 });
    const folderId = (await drive.ensureFolder()).id;
    const meta = await drive.upload({ folderId, name: 'a.comic', blob: blobOf(10), appProperties: props('c1') });
    expect(drive.trash(folderId)).toBe(true);
    expect(await drive.findFolder()).toBe(null);
    expect(await drive.getMeta(folderId)).toBe(null);
    expect(await drive.getMeta(meta.id)).toBe(null);
    expect((await drive.list(folderId)).length).toBe(0);
    await expect(drive.download(meta.id, {})).rejects.toMatchObject({ code: 'not-found' });
    await expect(drive.upload({ fileId: meta.id, folderId, name: 'a.comic', blob: blobOf(10), appProperties: props('c1') })).rejects.toMatchObject({ code: 'not-found' });
    const fresh = (await drive.ensureFolder()).id;
    expect(fresh).not.toBe(folderId);
  });
});
