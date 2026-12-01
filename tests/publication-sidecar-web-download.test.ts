import assert from 'node:assert/strict';
import test from 'node:test';

import { resolvePublicationProfile } from '../src/model/publicationProfile.ts';
import { preparePublicationArtifactWithBuildSidecar } from '../src/services/publicationBuildSidecar.ts';
import { verifyPublicationBuildArtifact } from '../src/services/publicationBuildManifest.ts';
import { ExportExchangeSession } from '../src/services/exchangeSession.ts';
import { digestBytes } from '../src/model/exchange.ts';
import { createVersionedTestManuscript } from './testManuscriptFixture.ts';

test('web export prepares matching PDF and verification sidecar without initiating downloads', async () => {
  const manuscript = createVersionedTestManuscript();
  const profile = resolvePublicationProfile(manuscript);
  const bytes = new TextEncoder().encode('%PDF-1.7\nexample pdf bytes\n');
  const artifact = new Blob([bytes], { type: 'application/pdf' });
  const ready = await preparePublicationArtifactWithBuildSidecar({
    manuscript,
    profile,
    artifact,
    fileName: 'article.pdf',
    format: 'pdf-print',
    mediaType: 'application/pdf',
    renderer: 'vivliostyle-cli',
    rendererVersion: '11.0.4',
    rendererInput: {
      value: '<html><body>Example</body></html>',
      mediaType: 'text/html;charset=utf-8',
    },
  });

  assert.equal(ready.sidecarFileName, 'article.pdf.omi-build.json');
  const manifest = JSON.parse(ready.sidecarText);
  assert.equal(ready.buildId, manifest.id);
  assert.equal(manifest.output.fileName, 'article.pdf');
  assert.equal(manifest.output.byteLength, bytes.length);
  assert.equal(verifyPublicationBuildArtifact(manifest, bytes), true);
  assert.equal(manifest.rendererInput.mediaType, 'text/html;charset=utf-8');
});


test('publication sidecar and delivery use the same inspected export candidate', async () => {
  const manuscript = createVersionedTestManuscript();
  const profile = resolvePublicationProfile(manuscript);
  const session = await ExportExchangeSession.begin('pdf', JSON.stringify(manuscript));
  const candidate = await session.inspectArtifact(new Blob(['%PDF-1.7 reviewed'], { type: 'application/pdf' }));
  const ready = await preparePublicationArtifactWithBuildSidecar({
    manuscript, profile, artifact: candidate, fileName: 'article.pdf', format: 'pdf-print',
    mediaType: 'application/pdf', renderer: 'test-renderer', rendererVersion: '1.0',
  });
  const manifest = JSON.parse(ready.sidecarText);
  const { report } = await session.deliverArtifact(async (artifact) => {
    assert.equal(artifact, candidate);
    assert.equal(verifyPublicationBuildArtifact(manifest, new Uint8Array(await artifact.arrayBuffer())), true);
    return { saved: true };
  });
  assert.equal(report.status, 'completed-with-loss');
  assert.equal(report.output?.digest, digestBytes(new Uint8Array(await candidate.arrayBuffer())));
  assert.equal(report.lossless, false);
});
