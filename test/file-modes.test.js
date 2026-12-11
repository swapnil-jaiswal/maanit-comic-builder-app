/**
 * Source files are not executable. The continuity files were first added as
 * 100755; this checks the git index so they cannot come back that way.
 */
import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const listed = spawnSync('git', ['ls-files', '-s', '--', 'src/format/continuity.js', 'src/packages/aipicture/continuity', 'src/packages/images/sceneRecord.js'], {
  cwd: root,
  encoding: 'utf8',
});
const rows = listed.status === 0 ? listed.stdout.split('\n').filter(Boolean) : [];

describe('continuity source files', () => {
  it.skipIf(rows.length === 0)('are plain 100644 files in git', () => {
    const exec = rows.filter((row) => row.startsWith('100755')).map((row) => row.split('\t')[1]);
    expect(exec).toEqual([]);
  });
});
