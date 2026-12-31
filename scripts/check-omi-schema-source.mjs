import { createHash } from 'node:crypto';
import { appendFileSync, readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const manifest = JSON.parse(readFileSync(resolve(root, 'src/schemas/omi-schema-source.json'), 'utf8'));
const requiredSources = new Map([
  ['src/schemas/graph-review-checkpoint-0.1.schema.json', 'static/schemas/graph-review-checkpoint-0.1.schema.json'],
  ['src/schemas/omi-manuscript-0.3.schema.json', 'static/schemas/omi-manuscript-0.3.schema.json'],
  ['src/schemas/text-box-content-0.1.schema.json', 'static/schemas/text-box-content-0.1.schema.json'],
  ['src/schemas/fixtures/text-box-content-0.1.json', 'static/examples/text-box-content/0.1.json'],
  ['src/schemas/research-project-0.1.schema.json', 'static/schemas/research-project-0.1.schema.json'],
  ['src/schemas/fixtures/research-project-0.1.json', 'static/examples/research-project/0.1.json'],
  ['src/schemas/studio-image-authoring-1.schema.json', 'static/schemas/studio-image-authoring-1.schema.json'],
  ['src/schemas/studio-image-authoring-2.schema.json', 'static/schemas/studio-image-authoring-2.schema.json'],
  ['src/schemas/studio-image-authoring-3.schema.json', 'static/schemas/studio-image-authoring-3.schema.json'],
  ['server/src/contracts/omi-jats-images-1.schema.json', 'static/schemas/omi-jats-images-1.schema.json'],
  ['server/src/contracts/omi-svg-static-v1.json', 'static/profiles/omi-svg-static-v1.json'],
  ['tests/fixtures/omi-svg-static-v1.json', 'static/examples/omi-svg-static-v1.json'],
  ['tests/fixtures/omi-jats-images-1.json', 'static/examples/omi-jats-images-1.json'],
  ['src/schemas/studio-latex-authoring-1.schema.json', 'static/schemas/studio-latex-authoring-1.schema.json'],
  ['src/schemas/fixtures/studio-latex-authoring-1.json', 'static/examples/studio-latex-authoring/1.json'],
  ['src/schemas/studio-latex-authoring-2.schema.json', 'static/schemas/studio-latex-authoring-2.schema.json'],
  ['src/schemas/fixtures/studio-latex-authoring-2.json', 'static/examples/studio-latex-authoring/2.json'],
  ['src/schemas/studio-pending-proofing-1.schema.json', 'static/schemas/studio-pending-proofing-1.schema.json'],
  ['src/schemas/fixtures/studio-pending-proofing-1.json', 'static/examples/studio-pending-proofing/1.json'],
  ['src/schemas/studio-code-authoring-1.schema.json', 'static/schemas/studio-code-authoring-1.schema.json'],
  ['src/schemas/fixtures/studio-code-authoring-1.json', 'static/examples/studio-code-authoring/1.json'],
]);
if (manifest.repository !== 'open-manuscript-initiative/omi' || !/^[a-f0-9]{40}$/.test(manifest.revision)
  || !Array.isArray(manifest.schemas) || manifest.schemas.length !== requiredSources.size
  || new Set(manifest.schemas.map(schema => schema.path)).size !== requiredSources.size
  || !manifest.schemas.every(schema => requiredSources.get(schema.path) === schema.sourcePath
    && /^[a-f0-9]{64}$/.test(schema.sha256))) throw new Error('Invalid immutable OMI schema source manifest.');
const sourceArgument = process.argv.find(arg => arg.startsWith('--source='));
const sourceRoot = sourceArgument ? resolve(sourceArgument.slice('--source='.length)) : null;
if (sourceRoot && execFileSync('git', ['-C', sourceRoot, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim() !== manifest.revision) {
  throw new Error('OMI source checkout is not the pinned commit.');
}
for (const schema of manifest.schemas) {
  const bytes = readFileSync(resolve(root, schema.path));
  if (createHash('sha256').update(bytes).digest('hex') !== schema.sha256) throw new Error(`Vendored OMI bytes changed: ${schema.path}`);
  if (sourceRoot && !bytes.equals(readFileSync(resolve(sourceRoot, schema.sourcePath)))) {
    throw new Error(`Vendored schema differs from pinned canonical source: ${schema.path}`);
  }
}
if (process.argv.includes('--github-output')) {
  if (!process.env.GITHUB_OUTPUT) throw new Error('Missing GitHub output path.');
  appendFileSync(process.env.GITHUB_OUTPUT, `revision=${manifest.revision}\n`);
}
console.log(`OMI schema source: PASS (${manifest.revision}; ${sourceRoot ? 'canonical byte parity and ' : ''}SHA-256 verified).`);
