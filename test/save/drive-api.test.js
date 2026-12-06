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
  const pick = (f) => ({ id: f.id, name: f.name, mimeType: f.mimeType, size: String(f.bytes.length), version: String(f.version), modifiedTime: f.modifiedTime, appProperties: { ...f.appProperties } });
  const stamp = () => new Date(Date.UTC(2026, 11, 6, 10, 0, next)).toISOString();
  const state = { files, failNextChunk: 0, expired: false, requests: [] };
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
    state.requests.push({ url: String(url), method, headers, body: init.body });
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
        const part = new Uint8Array(await init.body.arrayBuffer());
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
    it('finds no folder at first, then makes exactly one', async () => {
      const { drive } = make();
      expect(await drive.findFolder()).toBe(null);
      const id = await drive.ensureFolder();
      expect(typeof id).toBe('string');
      expect(await drive.ensureFolder()).toBe(id);
      expect(await drive.findFolder()).toBe(id);
    });

    it('uploads in chunks, then lists, finds by comic id and downloads the same bytes', async () => {
      const { drive } = make();
      const folderId = await drive.ensureFolder();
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
      const folderId = await drive.ensureFolder();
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
      const folderId = await drive.ensureFolder();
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
    const folderId = await drive.ensureFolder();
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
    for (const r of puts.slice(0, -1)) expect(r.body.size % KB256).toBe(0);
  });

  it('updates with PATCH on the file id and never sends parents again', async () => {
    const server = driveServer();
    const drive = createDriveApi({ getToken: () => 'tok', fetchImpl: server.fetchImpl, chunkBytes: KB256, wait: noWait });
    const folderId = await drive.ensureFolder();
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
    const folderId = await drive.ensureFolder();
    server.state.failNextChunk = 2;
    const meta = await drive.upload({ folderId, name: 'a.comic', blob: blobOf(KB256 + 3), appProperties: props('c1') });
    expect(meta.version).toBe(1);
    expect(waits.length).toBe(2);
    expect(waits[1]).toBeGreaterThan(waits[0]);
  });

  it('resumes by asking with "bytes */size" and continues from the Range Drive reports', async () => {
    const server = driveServer();
    const drive = createDriveApi({ getToken: () => 'tok', fetchImpl: server.fetchImpl, chunkBytes: KB256, wait: noWait });
    const folderId = await drive.ensureFolder();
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
    const folderId = await drive.ensureFolder();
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
    const folderId = await drive.ensureFolder();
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

describe('fakeDrive controls', () => {
  it('can go offline, expire the token and let another device write', async () => {
    const drive = createFakeDrive({ chunkBytes: KB256 });
    const folderId = await drive.ensureFolder();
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
});
