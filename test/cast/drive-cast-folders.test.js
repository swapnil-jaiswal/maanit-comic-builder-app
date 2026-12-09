/**
 * My cast on Drive, part one: the metadata-only patch and the three folders
 * (src/save/drive/api.js patchMeta, src/save/drive/castFolders.js). Node
 * environment, no network: the fake Drive stands in for the real one, and the
 * one wire-level test uses a stub fetch that records every request.
 */
import { describe, it, expect } from 'vitest';
import { createDriveApi, DRIVE_API, FOLDER_MIME, FOLDER_TAG } from '../../src/save/drive/api.js';
import { createFakeDrive } from '../../src/save/drive/fakeDrive.js';
import { CAST_FOLDER_TAGS, CAST_FOLDER_NAMES, ensureCastFolders, folderForKind } from '../../src/save/drive/castFolders.js';
import { CAST_APP } from '../../src/save/drive/castPlan.js';

/** Every folder in the fake, by its tag. */
function foldersByTag(drive) {
  const out = {};
  for (const f of drive.files.values()) {
    if (f.mimeType !== FOLDER_MIME) continue;
    out[f.appProperties.app] = (out[f.appProperties.app] || []).concat(f.id);
  }
  return out;
}

const folder = (drive, id) => drive.files.get(id);

describe('patchMeta on the fake Drive', () => {
  const fileOf = (castId = 'cast-1') => ({
    appProperties: { app: CAST_APP, castId, kind: 'character', updatedAt: '2026-12-08T10:00:00.000Z', deviceId: 'laptop-a' },
  });

  it('patchMeta changes appProperties without uploading bytes', async () => {
    const drive = createFakeDrive();
    const folderId = (await drive.ensureFolder()).id;
    const blob = new Blob([new Uint8Array(900).fill(7)], { type: 'application/zip' });
    const file = await drive.upload({ folderId, name: 'zap.cast', blob, appProperties: fileOf().appProperties });
    let uploads = 0;
    const realUpload = drive.upload;
    drive.upload = (...args) => { uploads += 1; return realUpload(...args); };

    const patched = await drive.patchMeta(file.id, { appProperties: { removedAt: '2026-12-08T11:00:00.000Z' } });

    expect(uploads).toBe(0);
    expect(patched.size).toBe(900);
    expect(patched.appProperties).toMatchObject({
      app: CAST_APP,
      castId: 'cast-1',
      kind: 'character',
      updatedAt: '2026-12-08T10:00:00.000Z',
      deviceId: 'laptop-a',
      removedAt: '2026-12-08T11:00:00.000Z',
    });
    // The bytes are the ones that were there: a mark is a metadata change.
    const back = await drive.download(file.id, {});
    expect(back.size).toBe(900);
    expect(new Uint8Array(await back.arrayBuffer())[0]).toBe(7);
  });

  it('patchMeta changes the name too, and says not-found for a missing or binned file', async () => {
    const drive = createFakeDrive();
    const folderId = (await drive.ensureFolder()).id;
    const file = await drive.upload({ folderId, name: 'zap.cast', blob: new Blob([new Uint8Array(4)]), appProperties: fileOf().appProperties });
    const renamed = await drive.patchMeta(file.id, { name: 'Zap (this laptop).cast' });
    expect(renamed.name).toBe('Zap (this laptop).cast');
    expect(renamed.version).toBeGreaterThan(file.version);
    await expect(drive.patchMeta('nope', { appProperties: { removedAt: 'x' } })).rejects.toMatchObject({ code: 'not-found' });
    drive.trash(file.id);
    await expect(drive.patchMeta(file.id, { appProperties: { removedAt: 'x' } })).rejects.toMatchObject({ code: 'not-found' });
  });
});

describe('patchMeta on the real client', () => {
  /** A Drive that answers one file and records every request it is sent. */
  function stubDrive() {
    const requests = [];
    const file = {
      id: 'f1',
      name: 'zap.cast',
      mimeType: 'application/zip',
      parents: ['folder-1'],
      appProperties: { app: CAST_APP, castId: 'cast-1', kind: 'character', updatedAt: '2026-12-08T10:00:00.000Z', deviceId: 'laptop-a' },
      version: 3,
      modifiedTime: '2026-12-08T10:00:00.000Z',
      size: '1234',
    };
    const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
    const fetchImpl = async (url, init = {}) => {
      const method = (init.method || 'GET').toUpperCase();
      requests.push({ url: String(url), method, body: init.body });
      const u = new URL(String(url));
      if (method === 'PATCH' && u.pathname === '/drive/v3/files/f1') {
        const patch = JSON.parse(String(init.body));
        file.appProperties = { ...file.appProperties, ...(patch.appProperties || {}) };
        if (patch.name) file.name = patch.name;
        file.version += 1;
        file.modifiedTime = '2026-12-08T11:00:00.000Z';
        return json(200, file);
      }
      return json(400, { error: { code: 400, message: `unexpected ${method} ${u.pathname}` } });
    };
    return { requests, file, fetchImpl };
  }

  it('sends only the metadata, never an upload and never the picture', async () => {
    const server = stubDrive();
    const drive = createDriveApi({ getToken: () => 'tok', fetchImpl: server.fetchImpl, wait: () => Promise.resolve() });
    const meta = await drive.patchMeta('f1', { appProperties: { removedAt: '2026-12-08T11:00:00.000Z' } });

    expect(server.requests).toHaveLength(1);
    expect(server.requests[0].method).toBe('PATCH');
    expect(server.requests[0].url.startsWith(`${DRIVE_API}/files/f1?`)).toBe(true);
    expect(server.requests[0].url).not.toContain('alt=media');
    expect(server.requests[0].url).not.toContain('/upload/');
    expect(JSON.parse(String(server.requests[0].body))).toEqual({ appProperties: { removedAt: '2026-12-08T11:00:00.000Z' } });
    // Drive merges: the mark is added, the item keeps who and what it is.
    expect(meta.appProperties).toMatchObject({ app: CAST_APP, castId: 'cast-1', removedAt: '2026-12-08T11:00:00.000Z' });
    expect(meta.size).toBe(1234);
  });

  it('a 404 answer becomes DriveError "not-found"', async () => {
    const drive = createDriveApi({
      getToken: () => 'tok',
      wait: () => Promise.resolve(),
      fetchImpl: async () => new Response(JSON.stringify({ error: { code: 404 } }), { status: 404, headers: { 'content-type': 'application/json' } }),
    });
    await expect(drive.patchMeta('gone', { appProperties: { removedAt: 'x' } })).rejects.toMatchObject({ code: 'not-found' });
  });
});

describe('ensureCastFolders', () => {
  it('ensureCastFolders makes the four folders once', async () => {
    const drive = createFakeDrive();
    const first = await ensureCastFolders(drive);
    expect(Object.keys(first).sort()).toEqual(['background', 'character', 'object', 'root', 'sticker']);
    expect(new Set(Object.values(first)).size).toBe(5);

    // One "Comic Studio", one "My cast" inside it, and the four kinds inside that.
    const comicsId = await drive.findFolder();
    expect(folder(drive, first.root)).toMatchObject({ name: CAST_FOLDER_NAMES.root, parents: [comicsId] });
    expect(folder(drive, first.root).appProperties).toEqual({ app: CAST_FOLDER_TAGS.root });
    for (const kind of ['character', 'object', 'background', 'sticker']) {
      expect(folder(drive, first[kind])).toMatchObject({ name: CAST_FOLDER_NAMES[kind], parents: [first.root] });
      expect(folder(drive, first[kind]).appProperties).toEqual({ app: CAST_FOLDER_TAGS[kind] });
    }
    // Stickers get a folder of their own, called the word a grown-up reads.
    expect(folder(drive, first.sticker).name).toBe('Stickers');
    const before = [...drive.files.values()].filter((f) => f.mimeType === FOLDER_MIME).length;
    expect(before).toBe(6);

    const second = await ensureCastFolders(drive);
    expect(second).toEqual(first);
    const after = [...drive.files.values()].filter((f) => f.mimeType === FOLDER_MIME).length;
    expect(after).toBe(before);
    expect(foldersByTag(drive)[CAST_FOLDER_TAGS.root]).toHaveLength(1);
    expect(foldersByTag(drive)[FOLDER_TAG]).toHaveLength(1);
  });

  it('ensureCastFolders keeps the oldest of two duplicate folders', async () => {
    const drive = createFakeDrive();
    const ids = await ensureCastFolders(drive);
    // Another laptop made a second Characters folder a moment later.
    const twin = await drive.createFolder({ name: CAST_FOLDER_NAMES.character, parentId: ids.root, appProperties: { app: CAST_FOLDER_TAGS.character } });
    expect(foldersByTag(drive)[CAST_FOLDER_TAGS.character].length).toBe(2);

    const again = await ensureCastFolders(drive);
    expect(again.character).toBe(ids.character);
    expect(again.character).not.toBe(twin.id);
    expect(folder(drive, again.character).appProperties.app).toBe(CAST_FOLDER_TAGS.character);
  });

  it('ensureCastFolders recreates a trashed folder', async () => {
    const drive = createFakeDrive();
    const ids = await ensureCastFolders(drive);
    expect(drive.trash(ids.object)).toBe(true);
    expect(await drive.getMeta(ids.object)).toBe(null);

    const again = await ensureCastFolders(drive);
    expect(again.object).not.toBe(ids.object);
    // The rest of the tree is left where it was: only the binned folder is remade.
    expect(again.root).toBe(ids.root);
    expect(again.character).toBe(ids.character);
    expect(again.background).toBe(ids.background);
    expect(folder(drive, again.object)).toMatchObject({ name: CAST_FOLDER_NAMES.object, parents: [ids.root] });
    expect(folder(drive, again.object).appProperties).toEqual({ app: CAST_FOLDER_TAGS.object });
  });

  it('a trashed "My cast" folder is remade inside the same Comic Studio folder', async () => {
    const drive = createFakeDrive();
    const ids = await ensureCastFolders(drive);
    const comicsId = await drive.findFolder();
    drive.trash(ids.root);
    const again = await ensureCastFolders(drive);
    expect(again.root).not.toBe(ids.root);
    expect(folder(drive, again.root).parents).toEqual([comicsId]);
    // The three kind folders that went into the bin with it are remade under the new one.
    for (const kind of ['character', 'object', 'background']) {
      expect(again[kind]).not.toBe(ids[kind]);
      expect(folder(drive, again[kind]).parents).toEqual([again.root]);
    }
  });

  it('folderForKind gives the folder for a kind, and the root for anything else', async () => {
    const drive = createFakeDrive();
    const ids = await ensureCastFolders(drive);
    expect(folderForKind(ids, 'character')).toBe(ids.character);
    expect(folderForKind(ids, 'object')).toBe(ids.object);
    expect(folderForKind(ids, 'background')).toBe(ids.background);
    expect(folderForKind(ids, 'nonsense')).toBe(ids.root);
  });
});
