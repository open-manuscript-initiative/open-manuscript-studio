import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/** Exercise the installed distribution on the same bytes whose rendition is being asserted. */
export function checkScholarlyEpub(bytes: Uint8Array): void {
  if (!process.env.EPUBCHECK_JAR) return;
  const dir = mkdtempSync(join(tmpdir(), 'omi-epubcheck-'));
  const file = join(dir, 'proof.epub');
  try {
    writeFileSync(file, bytes);
    const args = ['-jar', process.env.EPUBCHECK_JAR, '--failonwarnings', file];
    execFileSync('java', args);
    const invalid = Buffer.from(bytes);
    const index = invalid.indexOf('application/epub+zip');
    assert.ok(index >= 0);
    invalid[index] = 0x7a;
    writeFileSync(file, invalid);
    assert.equal(spawnSync('java', args).status, 1);
  } finally { rmSync(dir, { recursive: true, force: true }); }
}
