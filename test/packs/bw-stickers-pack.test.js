import { describe, it, expect } from 'vitest';
import { readFileSync, existsSync, readdirSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { validatePackIndex } from '../../src/assets/packIndex.js';

const repoRoot = fileURLToPath(new URL('../..', import.meta.url));
const packDir = new URL('../../public/packs/blockworld-stickers/', import.meta.url);
const packFile = new URL('pack.json', packDir);
const buildScript = fileURLToPath(new URL('../../scripts/bw-stickers/build-pack.mjs', import.meta.url));
const sheetScript = fileURLToPath(new URL('../../scripts/bw-stickers/contact-sheet.mjs', import.meta.url));
const sheetFile = new URL('../../scripts/bw-stickers/contact-sheet.svg', import.meta.url);

const readPack = () => JSON.parse(readFileSync(packFile, 'utf8'));
const runScript = (script) => execFileSync(process.execPath, [script], { cwd: repoRoot, stdio: 'ignore' });

/** Category counts fixed by the plan: 48 stickers in six groups. */
const CATEGORIES = { blocks: 8, ores: 6, tools: 8, critters: 8, food: 8, effects: 10 };

/** Same word list as the other block-world pieces keep the pack free of. */
const FORBIDDEN = /minecraft|creeper|mojang|enderman|steve|notch|zombie|skeleton|slime|ghast|villager|herobrine|netherite|redstone|diamond-pick/i;

const categoryOf = (item) => item.tags[1];

describe('block-world sticker pack', () => {
  it('is a valid pack index: 48 unique stickers, every file on disk', () => {
    const pack = readPack();
    // The base of this wave is meant to carry the block-world merge, which adds
    // 'blockworld' to PACK_STYLES (src/assets/packIndex.js). Without it this one
    // assertion fails and every other check below still has to hold.
    expect(validatePackIndex(pack), "PACK_STYLES must list 'blockworld' (block-world merge)").toEqual({ ok: true, errors: [] });
    expect(pack.formatVersion).toBe(1);
    expect(pack.id).toBe('blockworld-stickers');
    expect(pack.name).toBe('Block stickers');
    expect(pack.style).toBe('blockworld');
    expect(pack.licence.id).toBe('CC0-1.0');

    expect(pack.items).toHaveLength(48);
    const ids = pack.items.map((item) => item.id);
    expect(new Set(ids).size).toBe(48);

    const onDisk = readdirSync(packDir).filter((file) => file.endsWith('.svg'));
    expect(onDisk.sort()).toEqual(pack.items.map((item) => item.file).sort());

    for (const item of pack.items) {
      expect(item.kind, item.id).toBe('sticker');
      expect(item.file, item.id).toBe(`${item.id}.svg`);
      expect(existsSync(new URL(item.file, packDir)), item.id).toBe(true);
      expect(item.recolourable, item.id).toBe(false);
      expect(item.width, item.id).toBeGreaterThan(0);
      expect(item.height, item.id).toBeGreaterThan(0);
      expect(item.tags[0], item.id).toBe('blockworld');
    }
  });

  it('groups the stickers 8 blocks, 6 ores, 8 tools, 8 critters, 8 foods, 10 effects', () => {
    const counts = {};
    for (const item of readPack().items) counts[categoryOf(item)] = (counts[categoryOf(item)] || 0) + 1;
    expect(counts).toEqual(CATEGORIES);
  });

  it('gives every sticker a plain label of at most 18 letters', () => {
    for (const item of readPack().items) {
      expect(typeof item.label, item.id).toBe('string');
      expect(item.label, item.id).toMatch(/^[A-Z][A-Za-z]*( [A-Za-z]+)*$/);
      expect(item.label.length, item.id).toBeLessThanOrEqual(18);
      expect(item.label, item.id).not.toMatch(FORBIDDEN);
      expect(item.id, item.id).not.toMatch(FORBIDDEN);
    }
  });

  it('builds the same pack.json every time', () => {
    runScript(buildScript);
    const first = readFileSync(packFile, 'utf8');
    runScript(buildScript);
    expect(readFileSync(packFile, 'utf8')).toBe(first);
  });

  it('writes a contact sheet the parent can look at', () => {
    runScript(sheetScript);
    expect(existsSync(sheetFile)).toBe(true);
    const sheet = readFileSync(sheetFile, 'utf8');
    expect(Buffer.byteLength(sheet, 'utf8')).toBeGreaterThan(1000);
  });
});
