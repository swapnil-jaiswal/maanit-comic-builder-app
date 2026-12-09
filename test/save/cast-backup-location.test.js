/**
 * The place a picture was taken must never ride along in a My cast backup
 * (src/save/castBackup.js and src/save/castFile.js).
 *
 * A photo from a phone carries EXIF or XMP in its first bytes, and that data
 * often holds the GPS spot where it was shot. A backup is a file that leaves
 * the device — it is mailed, dropped in a folder, put on a stick — so every
 * picture must be clean on the way out (when the backup is written) and on the
 * way in (when a backup, or any `.cast` file, is read and stored).
 *
 * The stores are real: CastStore on fake-indexeddb and an in-memory picture
 * store, so the bytes that end up in My cast are the bytes the app would keep.
 */
import { IDBFactory } from 'fake-indexeddb';
import { describe, it, expect } from 'vitest';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { CastStore } from '../../src/core/castStore.js';
import { createCastItem } from '../../src/format/cast.js';
import { hasLocation } from '../../src/core/stripLocation.js';
import {
  CAST_BACKUP_APP,
  CAST_BACKUP_VERSION,
  readCastBackup,
  writeCastBackup,
} from '../../src/save/castBackup.js';
import { writeCastFile } from '../../src/save/castFile.js';
import {
  DQT, EXIF, JFIF, SCAN, exifChunk, jpeg, jpegSegment, memoryAssets, png,
} from '../cast/helpers.js';

/** A fresh My cast and a fresh picture store: nothing is shared between them. */
async function device() {
  return { castStore: await CastStore.open(new IDBFactory()), assets: memoryAssets() };
}

/**
 * The start-of-frame header every JPEG needs before its size can be read:
 * one component, one pixel tall and one pixel wide.
 */
function SOF0() {
  return jpegSegment(0xc0, Uint8Array.from([8, 0, 1, 0, 1, 1, 1, 0x11, 0]));
}

/** A 1 x 1 JPEG that carries the place it was taken, as a phone's photo does. */
function gpsPhoto() {
  return jpeg(JFIF(), EXIF(), SOF0(), DQT(), SCAN());
}

/** A 1 x 1 PNG that carries an Exif block, as a photo saved as PNG can. */
function exifPhoto(note) {
  return png({ note, before: [exifChunk()] });
}

/** The bytes a stored picture really holds. */
async function bytesOf(assets, hash) {
  return new Uint8Array(await (await assets.get(hash)).arrayBuffer());
}

/**
 * A device holding two pictures that still carry a place, and one clean one:
 * what My cast looks like before anything took the place out.
 */
async function deviceWithPlaces() {
  const { castStore, assets } = await device();
  const tree = await assets.put(new Blob([exifPhoto('Tree')], { type: 'image/png' }), { width: 1, height: 1 });
  const hills = await assets.put(new Blob([gpsPhoto()], { type: 'image/jpeg' }), { width: 1, height: 1 });
  const star = await assets.put(new Blob([png({ note: 'Star' })], { type: 'image/png' }), { width: 1, height: 1 });
  const itemTree = createCastItem({
    kind: 'object',
    name: 'Tree',
    hash: tree.hash,
    assets: { [tree.hash]: { mime: 'image/png', width: 1, height: 1 } },
  });
  const itemHills = createCastItem({
    kind: 'character',
    name: 'Hills',
    poses: [{ name: 'standing', hash: hills.hash }],
    assets: { [hills.hash]: { mime: 'image/jpeg', width: 1, height: 1 } },
  });
  const itemStar = createCastItem({
    kind: 'background',
    name: 'Star',
    hash: star.hash,
    assets: { [star.hash]: { mime: 'image/png', width: 1, height: 1 } },
  });
  for (const item of [itemTree, itemHills, itemStar]) await castStore.put(item, { bytes: 300 });
  return {
    castStore, assets, items: [itemTree, itemHills, itemStar],
    place: { png: tree.hash, jpeg: hills.hash }, clean: star.hash,
  };
}

/**
 * A backup made the way an older version made one: the `.cast` files hold the
 * pictures exactly as they were stored, place and all.
 */
async function backupHoldingPlaces() {
  const from = await deviceWithPlaces();
  const entries = {};
  for (const item of from.items) {
    const file = await writeCastFile(item, from.assets);
    entries[`items/${item.castId}.cast`] = [new Uint8Array(await file.arrayBuffer()), { level: 0 }];
  }
  const manifest = { app: CAST_BACKUP_APP, version: CAST_BACKUP_VERSION, count: from.items.length };
  entries['manifest.json'] = [strToU8(JSON.stringify(manifest)), { level: 0 }];
  return { ...from, blob: new Blob([zipSync(entries, { level: 0 })], { type: 'application/zip' }) };
}

describe('a My cast backup never keeps a place', () => {
  it('a restored backup with a GPS-tagged JPEG and an EXIF PNG ends up clean', async () => {
    const from = await backupHoldingPlaces();
    // The file really does hold the places, or this test proves nothing.
    expect(hasLocation(exifPhoto('Tree'), 'image/png')).toBe(true);
    expect(hasLocation(gpsPhoto(), 'image/jpeg')).toBe(true);

    const to = await device();
    const report = await readCastBackup(from.blob, { castStore: to.castStore, assets: to.assets });

    expect(report).toEqual({ added: 3, same: 0, keptBoth: 0, failed: 0 });
    const restored = await to.castStore.list();
    expect(restored.length).toBe(3);

    for (const item of restored) {
      const hashes = Object.keys(item.assets);
      expect(hashes.length).toBe(1);
      const hash = hashes[0];
      // The bytes that landed in the store carry no place...
      const row = to.assets.rows.get(hash);
      expect(row).toBeTruthy();
      expect(hasLocation(await bytesOf(to.assets, hash), row.mime)).toBe(false);
      // ...and the item names them, in its own field and in every pose.
      expect(hash).not.toBe(from.place.png);
      expect(hash).not.toBe(from.place.jpeg);
      if (item.kind === 'character') expect(item.poses[0].hash).toBe(hash);
      else expect(item.hash).toBe(hash);
    }
    // Nothing was stored under the names the place-carrying bytes had.
    const kept = await to.assets.keys();
    expect(kept).not.toContain(from.place.png);
    expect(kept).not.toContain(from.place.jpeg);
    // A picture with no place in it is kept exactly as the file named it.
    expect(kept).toContain(from.clean);
    const character = restored.find((item) => item.kind === 'character');
    expect(character.assets[character.poses[0].hash].width).toBe(1);
    expect(character.assets[character.poses[0].hash].mime).toBe('image/jpeg');
  });

  it('a written backup is clean, and names the pictures it holds', async () => {
    const from = await deviceWithPlaces();
    const blob = await writeCastBackup({ castStore: from.castStore, assets: from.assets });
    const entries = unzipSync(new Uint8Array(await blob.arrayBuffer()));
    const itemNames = Object.keys(entries).filter((name) => /^items\/[^/]+\.cast$/.test(name));
    expect(itemNames.length).toBe(3);

    for (const name of itemNames) {
      const inside = unzipSync(entries[name]);
      const item = JSON.parse(strFromU8(inside['cast.json']));
      const pictures = Object.keys(inside).filter((entry) => entry.startsWith('images/'));
      expect(pictures.length).toBe(1);
      const [entry] = pictures;
      // Every picture in the file is clean...
      expect(hasLocation(inside[entry], item.assets && Object.values(item.assets)[0].mime)).toBe(false);
      // ...and the item inside calls it by the name its bytes have.
      const hash = Object.keys(item.assets)[0];
      expect(entry).toBe(`images/${hash}.${Object.values(item.assets)[0].mime === 'image/jpeg' ? 'jpg' : 'png'}`);
      if (item.kind === 'character') expect(item.poses[0].hash).toBe(hash);
      else expect(item.hash).toBe(hash);
      expect([from.place.png, from.place.jpeg]).not.toContain(hash);
    }
    // The clean picture keeps its own name on the way out.
    const star = from.items.find((item) => item.name === 'Star');
    const starInside = unzipSync(entries[`items/${star.castId}.cast`]);
    expect(Object.keys(starInside)).toContain(`images/${from.clean}.png`);
    expect(JSON.parse(strFromU8(starInside['cast.json'])).hash).toBe(from.clean);
  });

  it('writing a backup does not change the pictures My cast already holds', async () => {
    const from = await deviceWithPlaces();
    await writeCastBackup({ castStore: from.castStore, assets: from.assets });
    // The device's own store is left alone: making a file reads My cast, it
    // does not rewrite it.
    expect(await from.assets.keys()).toEqual(
      expect.arrayContaining([from.place.png, from.place.jpeg, from.clean]),
    );
    expect(hasLocation(await bytesOf(from.assets, from.place.jpeg), 'image/jpeg')).toBe(true);
    const rows = await from.castStore.list();
    expect(rows.map((row) => row.name).sort()).toEqual(['Hills', 'Star', 'Tree']);
  });

  it('a single .cast file read on its own is clean too', async () => {
    const from = await deviceWithPlaces();
    const tree = from.items.find((item) => item.name === 'Tree');
    const file = await writeCastFile(tree, from.assets);
    const to = await device();
    const { readCastFile } = await import('../../src/save/castFile.js');
    const item = await readCastFile(file, to.assets);
    expect(hasLocation(await bytesOf(to.assets, item.hash), 'image/png')).toBe(false);
    expect(item.hash).not.toBe(from.place.png);
    expect(item.assets[item.hash]).toBeTruthy();
  });
});
