/**
 * The brakes on Drive list paging (src/save/drive/api.js, queryPages). A Drive
 * that repeats a page token, or that keeps handing out new ones for ever, must
 * not keep the app asking: the listing stops and returns what it has.
 */
import { describe, it, expect } from 'vitest';
import { createDriveApi, MAX_LIST_PAGES } from '../../src/save/drive/api.js';

const page = (body) => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
const noWait = async () => {};
const file = (id) => ({ id, name: `${id}.comic`, size: '10', version: '1', modifiedTime: '2026-12-06T10:00:00.000Z', appProperties: { app: 'comic-studio', comicId: id } });

describe('Drive list paging stops', () => {
  it('stops when Drive hands back a token it has already sent', async () => {
    const asked = [];
    const fetchImpl = async (url) => {
      const token = new URL(String(url)).searchParams.get('pageToken') || '';
      asked.push(token);
      // The stub is a wall at three requests, so a listing with no brake fails
      // here in a moment instead of running for ever.
      if (asked.length > 2) throw new Error(`asked for page ${asked.length}: a repeated token was followed again`);
      // Drive at its worst: the same token back every time, and a file each time.
      return page({ files: [file(`f${asked.length}`)], nextPageToken: 'SAME' });
    };
    const drive = createDriveApi({ getToken: () => 'tok', fetchImpl, wait: noWait });
    const list = await drive.list('folder-1');
    // Page one has no token, page two is asked with SAME, and SAME coming back
    // again is where it stops: two requests, not a loop that never ends.
    expect(asked).toEqual(['', 'SAME']);
    expect(list.map((f) => f.id)).toEqual(['f1', 'f2']);
  });

  it('stops when Drive keeps making up a new token, at the page cap', async () => {
    let calls = 0;
    const fetchImpl = async () => {
      calls += 1;
      // One request past the cap is a wall: a listing with no cap fails here.
      if (calls > 200) throw new Error(`asked for page ${calls}: the page cap did not stop the listing`);
      // A fresh token every time: nothing repeats, so only the cap can stop it.
      return page({ files: [file(`f${calls}`)], nextPageToken: `T${calls}` });
    };
    const drive = createDriveApi({ getToken: () => 'tok', fetchImpl, wait: noWait });
    const list = await drive.list('folder-1');
    expect(calls).toBe(MAX_LIST_PAGES);
    expect(list).toHaveLength(MAX_LIST_PAGES);
  });

  it('still follows a healthy listing to its last page', async () => {
    let calls = 0;
    const fetchImpl = async (url) => {
      calls += 1;
      const token = new URL(String(url)).searchParams.get('pageToken');
      if (!token) return page({ files: [file('a')], nextPageToken: 'P2' });
      if (token === 'P2') return page({ files: [file('b')], nextPageToken: 'P3' });
      return page({ files: [file('c')] });
    };
    const drive = createDriveApi({ getToken: () => 'tok', fetchImpl, wait: noWait });
    const list = await drive.list('folder-1');
    expect(calls).toBe(3);
    expect(list.map((f) => f.id).sort()).toEqual(['a', 'b', 'c']);
  });
});
