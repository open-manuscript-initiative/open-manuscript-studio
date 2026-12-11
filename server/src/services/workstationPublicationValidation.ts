import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { workstationCancellationCheckpoint } from '../security/workstationCancellation.js';

const MAX_JATS_BYTES = 6 * 1024 * 1024;
let versions: Promise<void> | undefined;

// Resolve from the installed modules adjacent to the downloadable workstation.
// Never claim the server's pinned engine/version for a different local package.
async function assertPackageVersion(specifier: string, name: string, expected: string): Promise<void> {
  let directory = dirname(fileURLToPath(import.meta.resolve(specifier)));
  for (let depth = 0; depth < 12; depth++) {
    const manifest = await readFile(join(directory, 'package.json'), 'utf8').catch(() => undefined);
    if (manifest) {
      const pkg = JSON.parse(manifest) as { name?: string; version?: string };
      if (pkg.name === name) {
        if (pkg.version !== expected) throw new Error('Unsupported local ' + name + ' version.');
        return;
      }
    }
    const parent = dirname(directory);
    if (parent === directory) break;
    directory = parent;
  }
  throw new Error('Cannot verify installed version of ' + name + '.');
}

export async function verifyWorkstationJatsDependencies(): Promise<void> {
  versions ??= Promise.all([
    assertPackageVersion('libxml2-wasm', 'libxml2-wasm', '0.7.2'),
    assertPackageVersion('@jats4r/dtds/package.json', '@jats4r/dtds', '0.0.10'),
  ]).then(() => undefined);
  try { await versions; } catch (error) { versions = undefined; throw error; }
}

export async function executeWorkstationJatsValidation(bytes: Buffer): Promise<Buffer> {
  if (!Buffer.isBuffer(bytes) || bytes.byteLength < 1 || bytes.byteLength > MAX_JATS_BYTES) {
    throw new Error('Invalid local JATS validation input.');
  }
  const xml = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  await verifyWorkstationJatsDependencies();
  workstationCancellationCheckpoint();
  const { validateJats14ArticleAuthoring } = await import('./jatsValidator.js');
  workstationCancellationCheckpoint();
  const result = await validateJats14ArticleAuthoring(xml);
  workstationCancellationCheckpoint();
  return Buffer.from(JSON.stringify({ ...result, xmlSha256: createHash('sha256').update(bytes).digest('hex') }), 'utf8');
}
