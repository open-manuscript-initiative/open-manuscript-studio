import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { createManuscriptFromOmpLaunch } from '../src/integrations/omp/importOmpLaunch.ts';

function source(path: string): string {
  return readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
}

test('OMP native client keeps API endpoints and shared-secret writes server-side', () => {
  const integrationRoutes = source('server/src/routes/integrationRoutes.ts');
  const nativeContext = source('server/src/integrations/omp/nativeContext.ts');
  const nativeWriteback = source('server/src/integrations/omp/nativeWriteback.ts');

  assert.match(integrationRoutes, /loadOmpPlatformCapabilities/);
  assert.match(integrationRoutes, /createPendingAuthorOmpNativeContext/);
  assert.match(integrationRoutes, /nativeAuthorWriteAvailable/);

  const launchDataStart = integrationRoutes.indexOf('const launchData = {');
  const launchDataEnd = integrationRoutes.indexOf('const handoffToken', launchDataStart);
  const launchData = integrationRoutes.slice(launchDataStart, launchDataEnd);
  assert.doesNotMatch(launchData, /apiBaseUrl:/);
  assert.doesNotMatch(launchData, /externalBaseUrl:/);

  assert.match(nativeContext, /api_base_url/);
  assert.match(nativeContext, /claimAuthorOmpNativeContext/);
  assert.match(nativeWriteback, /getActiveInstallationWithSecret/);
  assert.match(nativeWriteback, /X-OMI-Installation/);
  assert.match(nativeWriteback, /X-OMI-Timestamp/);
  assert.match(nativeWriteback, /X-OMI-Signature/);
  assert.match(nativeWriteback, /review-result-v2/);
  assert.match(nativeWriteback, /review-attachments/);
  assert.match(nativeWriteback, /author-revisions/);
});

test('reviewer bootstrap preserves native OMP assignment and recommendation authority', () => {
  const route = source('server/src/routes/ompReviewRoutes.ts');
  const peerReview = source('server/src/services/peerReviewService.ts');

  for (const required of [
    'loadOmpReviewContext',
    'loadOmpReviewAttachments',
    'persistReviewerOmpNativeContext',
    'reviewRoundExternalId',
    "recommendationStorage: recommendationSupported ? 'native' : 'unavailable'",
  ]) {
    assert.ok(route.includes(required), `Missing reviewer native OMP contract: ${required}`);
  }

  assert.match(peerReview, /externalStorage === 'unavailable'/);
  assert.match(peerReview, /does not support reviewer recommendation values/);
  assert.match(
    peerReview,
    /normalizeRecommendationStorage\(assignment\.externalRecommendationStorage\) === 'unavailable'/,
  );
});

test('author revision action remains bound to the imported OMP manuscript context', () => {
  const app = source('src/App.tsx');
  const menu = source('src/components/StudioMenuWithHelp.tsx');
  const api = source('src/services/ompNativeApi.ts');

  assert.match(app, /ompAuthorAssignment\?\.manuscriptId === activeManuscriptId/);
  assert.match(menu, /sendAuthorRevisionToOmp/);
  assert.match(menu, /context=\{ompAuthorContext\}/);
  assert.match(menu, /disabled=\{!context\.writable \|\| busy\}/);
  assert.match(menu, /if \(!context\.writable \|\| busy \|\| !userId \|\| !current\.hasOpenDocument/);
  assert.match(menu, /manuscript\.id !== manuscriptId/);
  assert.match(menu, /getCurrentUser\(useAuthStore\.getState\(\)\)\?\.id !== userId/);
  assert.match(api, /buildDocxExport/);
  assert.match(api, /\/integrations\/omp\/native\/author\//);
});

test('OMP editable import shows publisher source without private source filename', () => {
  const manuscript = createManuscriptFromOmpLaunch({
    protocol: 'omi-integration/1',
    profile: 'omi-integration/1/omp',
    installation: { displayName: 'Synthetic Press' },
    submission: { externalId: 'synthetic-1', title: { en: 'Synthetic Book' }, primaryLocale: 'en' },
    sourceDocument: { kind: 'docx', fileName: 'PRIVATE-SYNTHETIC-AUTHOR.docx', paragraphs: [{ text: 'Public passage.' }] },
  });
  assert.ok(manuscript);
  const content = manuscript.sections.flatMap((section) => section.blocks.map((block) => block.content)).join(' ');
  assert.match(content, /Synthetic Press/);
  assert.doesNotMatch(content, /PRIVATE-SYNTHETIC-AUTHOR/);
});
