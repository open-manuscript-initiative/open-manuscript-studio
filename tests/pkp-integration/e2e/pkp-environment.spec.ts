import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import {
  expect,
  test,
  type APIRequestContext,
  type APIResponse,
  type Page,
} from '@playwright/test';

interface FixtureUser {
  id: string;
  username: string;
  password: string;
  email: string;
  fullName: string;
}

interface WorkflowFixture {
  platform: 'ojs' | 'omp';
  publicBaseUrl: string;
  studioBaseUrl: string;
  installationId: string;
  context: { id: string; path: string; name: string };
  submission: { id: string; title: string };
  component: null | {
    assignedId: string;
    assignedTitle: string;
    unassignedId: string;
    unassignedTitle: string;
  };
  epubTarget: null | { submissionId: number; publicationId: number; expectedIssueId: number };
  reviewAssignmentId: string;
  reviewForm: { elementId: string; response: string };
  sourceFileId: string;
  forbiddenFileId: string;
  users: {
    editor: FixtureUser;
    author: FixtureUser;
    reviewer: FixtureUser;
  };
  authorIdentitySentinels: string[];
  contentSentinels: { assigned: string; forbidden: string };
}

interface LaunchClaims {
  protocol: string;
  profile: string;
  installationId: string;
  context?: { externalId?: string; type?: string; path?: string };
  submission?: { externalId?: string };
  component?: { externalId?: string; type?: string; title?: string };
  reviewAssignment?: { externalId?: string; round?: number };
  actor?: { externalId?: string };
  actorMode?: 'editor' | 'author' | 'review';
  scope?: string[];
  apiBaseUrl?: string;
  externalBaseUrl?: string;
}

interface LaunchAssertion {
  launchUrl: string;
  payload: string;
  signature: string;
  claims: LaunchClaims;
}

const fixturePath = process.env.PKP_FIXTURE_FILE;
if (!fixturePath) {
  throw new Error('PKP_FIXTURE_FILE is required. Run pkp:up before pkp:test.');
}

const fixture = JSON.parse(readFileSync(fixturePath, 'utf8')) as WorkflowFixture;
const pkpBaseUrl = process.env.PKP_BASE_URL ?? fixture.publicBaseUrl;
const studioApiBaseUrl = process.env.STUDIO_API_BASE_URL ?? fixture.studioBaseUrl;
// Playwright's APIRequestContext is not a browser: it does not synthesize the
// Origin header required for authenticated session-cookie mutations.
// This origin matches FRONTEND_ORIGIN in the PKP integration Docker fixture.
const studioBrowserOrigin = process.env.STUDIO_FRONTEND_ORIGIN ?? 'http://127.0.0.1:5173';
const studioMutationHeaders = { Origin: studioBrowserOrigin };

const platform = process.env.PKP_PLATFORM ?? fixture.platform;
const contextBaseUrl = `${pkpBaseUrl}/index.php/${fixture.context.path}`;

test('Studio API and the installed PKP context are healthy', async ({ page, request }) => {
  const studioResponse = await request.get(`${studioApiBaseUrl}/api/health`);
  await expectApiStatus(studioResponse, 200);
  await expect(studioResponse.json()).resolves.toMatchObject({
    status: 'ok',
    service: 'open-manuscript-studio-server',
    database: 'connected',
  });

  const pkpResponse = await page.goto(contextBaseUrl, { waitUntil: 'domcontentloaded' });
  expect(pkpResponse?.status()).toBeLessThan(500);
  expect(page.url()).not.toContain('/install');
  await expect(page.locator('html')).toBeVisible();

  const capabilities = await browserJson(page, `${contextBaseUrl}/api/v1/omi-integration`);
  expect(capabilities.status).toBe(200);
  expect(capabilities.json).toMatchObject({
    protocol: 'omi-integration/1',
    profile: `omi-integration/1/${platform}`,
    capabilities: expect.arrayContaining(['publication.jats.write', 'publication.jats.svg.write']),
    publicationArtifacts: {
      protocol: 'omi-publication-artifact/1',
      jatsImageTransfer: JSON.parse(readFileSync(new URL('../../fixtures/omi-jats-images-1.json', import.meta.url), 'utf8')),
    },
    context: {
      externalId: fixture.context.id,
      path: fixture.context.path,
    },
  });
});

test('journal reader follows printed-page and reciprocal scholarly note links', async ({ page }) => {
  test.skip(platform !== 'ojs', 'Journal reader fixture');
  const dir = mkdtempSync(join(tmpdir(), 'omi-journal-reader-'));
  try {
    execFileSync('unzip', ['-q', fileURLToPath(new URL('../runtime/journal-epub.json.epub', import.meta.url)), '-d', dir]);
    await page.goto(pathToFileURL(join(dir, 'EPUB/nav.xhtml')).href);
    await expect(page.getByRole('heading', { name: 'Tartalom' })).toBeVisible();
    await page.getByRole('link', { name: '21', exact: true }).click();
    await expect(page.locator('[role="doc-pagebreak"]')).toHaveAttribute('aria-label', '21');
    await expect(page.getByText('Deutsche Zusammenfassung')).toHaveAttribute('xml:lang', 'de');
    await expect(page.getByRole('columnheader', { name: 'Year' })).toBeVisible();
    await expect(page.getByRole('img', { name: 'Journal figure' })).toBeVisible();
    const reference = page.locator('[role="doc-noteref"]').first();
    await reference.click();
    await expect(page.locator(':target')).toContainText('Scholarly reader note');
    await page.locator(':target a[href*="#noteref-"]').click();
    await expect(page.locator(':target')).toHaveAttribute('role', 'doc-noteref');
    await page.locator('[role="doc-biblioref"]').click();
    await expect(page.locator(':target')).toContainText('Journal source');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('OJS accepts a checked EPUB article in its planned issue, rejects changed targets and reuses the galley on retry', async ({ page }) => {
  test.skip(platform !== 'ojs', 'Journal article acceptance');
  const artifact = JSON.parse(readFileSync(new URL('../runtime/journal-epub.json', import.meta.url), 'utf8'));
  expect(fixture.epubTarget).toBeTruthy();
  await loginToPkp(page, fixture.users.editor);
  await page.goto(contextBaseUrl + '/submissions');
  const post = (body: Record<string, unknown>, expectedStatus = 200) =>
    page.evaluate(async ({ url, body }) => {
      const csrf = (window as unknown as { pkp: { currentUser: { csrfToken: string } } }).pkp.currentUser.csrfToken;
      const response = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json',
        Accept: 'application/json', 'X-Csrf-Token': csrf }, body: JSON.stringify(body) });
      return { status: response.status, text: await response.text() };
    }, { url: contextBaseUrl + '/api/v1/omi-integration/publication-artifact', body }).then(result => {
      expect(result.status, result.text).toBe(expectedStatus);
      return JSON.parse(result.text);
    });
  const bound = { ...fixture.epubTarget!, manuscriptId: artifact.manuscriptId, expectedInstallationId: fixture.installationId };
  const target = await post({ ...bound, action: 'inspect' });
  expect(target).toMatchObject({ contextId: Number(fixture.context.id), issueId: bound.expectedIssueId, published: false });
  expect(target.formats).toContainEqual(expect.objectContaining({ id: 'epub', available: true, mediaType: 'application/epub+zip' }));
  const proof = { ...artifact, ...bound, action: 'transfer', expectedWorkflowToken: target.workflowToken,
    confirmed: true, genreId: target.genres[0].id, locale: target.locales[0] };
  await post({ ...proof, expectedInstallationId: 'other-journal' }, 422);
  await post({ ...proof, expectedWorkflowToken: '0'.repeat(64) }, 409);
  await post({ ...proof, publicationId: bound.publicationId + 1000 }, 409);
  const receipt = await post(proof);
  expect(receipt).toMatchObject({ published: false, provenanceVerified: true, unchanged: false, format: 'epub',
    publicationId: bound.publicationId, issueId: bound.expectedIssueId, sha256: artifact.build.output.digest.value });
  const fresh = await post({ ...bound, action: 'inspect' });
  const retry = await post({ ...proof, expectedWorkflowToken: fresh.workflowToken });
  expect(retry).toMatchObject({ unchanged: true, published: false, galleyId: receipt.galleyId, submissionFileId: receipt.submissionFileId });
});

test('editor and author launches enforce their signed role boundaries', async ({ page, request }) => {
  await loginToPkp(page, fixture.users.editor);
  const editor = await getLaunchAssertion(page, 'editor');
  expect(editor.claims).toMatchObject({
    protocol: 'omi-integration/1',
    profile: `omi-integration/1/${platform}`,
    installationId: fixture.installationId,
    actorMode: 'editor',
    actor: { externalId: fixture.users.editor.id },
    submission: { externalId: fixture.submission.id },
  });
  expect(editor.claims.scope).toEqual(expect.arrayContaining([
    'metadata.read',
    'contributors.read',
    'files.read',
  ]));

  const editorHandoff = await consumeStandardLaunch(request, editor);
  expect(editorHandoff).toMatchObject({
    protocol: 'omi-integration/1',
    profile: `omi-integration/1/${platform}`,
    actorMode: 'editor',
    submission: { externalId: fixture.submission.id },
  });
  expect(JSON.stringify(editorHandoff)).toContain('Hidden');

  await logoutFromPkp(page);
  await loginToPkp(page, fixture.users.author);
  const author = await getLaunchAssertion(page, 'author');
  expect(author.claims).toMatchObject({
    actorMode: 'author',
    actor: { externalId: fixture.users.author.id },
  });
  expect(author.claims.scope).toEqual(expect.arrayContaining([
    'metadata.read',
    'contributors.read',
    'files.read',
  ]));
  // OMP imports manuscript content through its scoped file API. The
  // manuscript.read capability is part of the OJS integration contract.
  if (platform === 'ojs') {
    expect(author.claims.scope).toContain('manuscript.read');
  }
  for (const forbiddenScope of [
    'metadata.write',
    'contributors.write',
    'files.write',
    'manuscript.write',
    'review.identity.read',
  ]) {
    expect(author.claims.scope).not.toContain(forbiddenScope);
  }

  const contributors = await signedBrowserRequest(
    page,
    `${requiredApiBase(author.claims)}/contributors`,
    author,
  );
  expect(contributors.status).toBe(200);
});

test('reviewer receives one anonymous article and can return corrections', async ({ page, request }) => {
  await loginToPkp(page, fixture.users.reviewer);
  const launch = await getLaunchAssertion(page, 'review');

  expect(launch.claims).toMatchObject({
    protocol: 'omi-integration/1',
    profile: `omi-integration/1/${platform}`,
    installationId: fixture.installationId,
    actorMode: 'review',
    actor: { externalId: fixture.users.reviewer.id },
    submission: { externalId: fixture.submission.id },
    reviewAssignment: { externalId: fixture.reviewAssignmentId },
  });
  expect(launch.claims.scope).toEqual(expect.arrayContaining([
    'review.metadata.read',
    'review.files.read',
    'review.manuscript.read',
    'review.revision.write',
    'review.response.write',
  ]));
  for (const forbiddenScope of [
    'contributors.read',
    'review.identity.read',
    'metadata.write',
  ]) {
    expect(launch.claims.scope).not.toContain(forbiddenScope);
  }

  if (platform === 'omp') {
    expect(launch.claims.component).toEqual({
      externalId: fixture.component?.assignedId,
      type: 'article',
      title: fixture.component?.assignedTitle,
    });
  } else {
    expect(launch.claims.component).toBeUndefined();
  }

  const apiBaseUrl = requiredApiBase(launch.claims);
  const ojsRecommendationResponse = platform === 'ojs'
    ? await signedBrowserRequest(page, `${apiBaseUrl}/review-recommendations`, launch)
    : null;
  let directOjsRecommendation: { externalId: string; label: string } | undefined;
  if (platform === 'ojs') {
    if (ojsRecommendationResponse?.status !== 200) {
      throw new Error(
        `OJS reviewer recommendation endpoint returned ${ojsRecommendationResponse?.status ?? 'no response'}: ${JSON.stringify(ojsRecommendationResponse?.json)}`,
      );
    }
    const recommendationBody = ojsRecommendationResponse.json as {
      options?: Array<{ externalId: string; label: string }>;
    };
    expect(recommendationBody.options).toEqual(expect.arrayContaining([
      expect.objectContaining({
        externalId: expect.any(String),
        label: expect.any(String),
      }),
    ]));
    directOjsRecommendation = recommendationBody.options?.[0];
  }

  const submission = await signedBrowserRequest(page, `${apiBaseUrl}/submission`, launch);
  expect(submission.status).toBe(200);
  assertNoAuthorIdentity(submission.json);
  if (platform === 'omp') {
    const serialized = JSON.stringify(submission.json);
    expect(serialized).toContain(fixture.component?.assignedTitle ?? 'Assigned OMP study');
    expect(serialized).not.toContain(fixture.submission.title);
    expect(serialized).not.toContain('PARENT METADATA SENTINEL');
    expect(serialized).not.toContain(fixture.component?.unassignedTitle ?? 'Unassigned OMP study');
  }

  const contributors = await signedBrowserRequest(page, `${apiBaseUrl}/contributors`, launch);
  expect(contributors.status).toBe(403);

  const files = await signedBrowserRequest(page, `${apiBaseUrl}/files`, launch);
  expect(files.status).toBe(200);
  expect(files.json).toMatchObject({
    files: [expect.objectContaining({ externalId: fixture.sourceFileId })],
  });
  const visibleFiles = (files.json as { files: Array<{ externalId?: string }> }).files;
  expect(visibleFiles).toHaveLength(1);
  expect(visibleFiles.map((file) => file.externalId)).not.toContain(fixture.forbiddenFileId);

  const forbiddenFile = await signedBrowserRequest(
    page,
    `${apiBaseUrl}/files/${fixture.forbiddenFileId}/content`,
    launch,
  );
  expect(forbiddenFile.status).toBe(403);

  await authenticateStudioReviewer(request);
  const reviewLaunch = await request.post(
    `${studioApiBaseUrl}/integrations/${platform}/review/launch`,
    { data: { payload: launch.payload, signature: launch.signature } },
  );
  await expectApiStatus(reviewLaunch, 200);
  const reviewLaunchBody = await reviewLaunch.json() as {
    assignmentId: string;
    reviewForm: null | { externalId: string; elementCount: number };
  };
  const { assignmentId } = reviewLaunchBody;
  expect(assignmentId).toBeTruthy();
  expect(reviewLaunchBody.reviewForm).toMatchObject({ elementCount: 1 });

  const replay = await request.post(
    `${studioApiBaseUrl}/integrations/${platform}/review/launch`,
    { data: { payload: launch.payload, signature: launch.signature } },
  );
  await expectApiStatus(replay, 401);
  await expect(replay.json()).resolves.toMatchObject({
    error: { code: expect.stringContaining('INVALID') },
  });

  const assignmentResponse = await request.get(
    `${studioApiBaseUrl}/api/reviews/assigned/${assignmentId}`,
  );
  await expectApiStatus(assignmentResponse, 200);
  const assignment = await assignmentResponse.json() as {
    review: {
      id: string;
      anonymityMode: string;
      status: string;
      recommendationStorage?: 'native' | 'legacy' | 'unavailable';
      recommendationOptions?: Array<{ externalId: string; label: string }>;
    };
  };
  expect(assignment).toMatchObject({
    review: {
      id: assignmentId,
      anonymityMode: 'double_blind',
      status: 'invited',
    },
  });
  assertNoAuthorIdentity(assignment);

  const manuscriptResponse = await request.get(
    `${studioApiBaseUrl}/api/reviews/assigned/${assignmentId}/manuscript`,
  );
  await expectApiStatus(manuscriptResponse, 200);
  const manuscriptEnvelope = await manuscriptResponse.json() as {
    manuscript: {
      documentKind: string;
      authorIdentity: string;
      title: string;
      keywords: string[];
      blocks: Array<{ type: string; text?: string }>;
    };
  };
  expect(manuscriptEnvelope.manuscript).toMatchObject({
    documentKind: 'article',
    authorIdentity: 'hidden',
    title: platform === 'omp'
      ? fixture.component?.assignedTitle
      : fixture.submission.title,
  });
  const manuscriptText = JSON.stringify(manuscriptEnvelope);
  expect(manuscriptText).toContain(fixture.contentSentinels.assigned);
  expect(manuscriptText).not.toContain(fixture.contentSentinels.forbidden);
  if (platform === 'omp') {
    // OMP reviewers receive one assigned study and must not see metadata from
    // the parent monograph. In OJS, the submission is the reviewed article
    // itself, so its reviewer-visible metadata is expected here.
    expect(manuscriptText).not.toContain('PARENT METADATA SENTINEL');
  }
  assertNoAuthorIdentity(manuscriptEnvelope);

  const accepted = await request.post(
    `${studioApiBaseUrl}/api/reviews/assigned/${assignmentId}/accept`,
    { headers: studioMutationHeaders },
  );
  await expectApiStatus(accepted, 200);

  const reviewFormResponse = await request.get(
    `${studioApiBaseUrl}/api/reviews/assigned/${assignmentId}/review-form`,
  );
  await expectApiStatus(reviewFormResponse, 200);
  const reviewForm = await reviewFormResponse.json();
  expect(reviewForm).toMatchObject({
    reviewForm: {
      definition: {
        elements: [expect.objectContaining({
          externalId: fixture.reviewForm.elementId,
          type: 'textarea',
          required: true,
          authorVisible: true,
        })],
      },
    },
  });

  const incompleteSubmit = await request.post(
    `${studioApiBaseUrl}/api/reviews/assigned/${assignmentId}/submit`,
    { data: {}, headers: studioMutationHeaders },
  );
  await expectApiStatus(incompleteSubmit, 400);
  await expect(incompleteSubmit.json()).resolves.toMatchObject({
    error: { code: 'REVIEW_SUBMIT_FAILED' },
  });

  const savedReviewForm = await request.put(
    `${studioApiBaseUrl}/api/reviews/assigned/${assignmentId}/review-form`,
    {
      headers: studioMutationHeaders,
      data: {
        responses: [{
          elementExternalId: fixture.reviewForm.elementId,
          value: fixture.reviewForm.response,
        }],
      },
    },
  );
  await expectApiStatus(savedReviewForm, 200);
  await expect(savedReviewForm.json()).resolves.toMatchObject({
    reviewForm: {
      responses: [{
        elementExternalId: fixture.reviewForm.elementId,
        value: fixture.reviewForm.response,
      }],
    },
  });

  const corrected = {
    ...manuscriptEnvelope.manuscript,
    blocks: manuscriptEnvelope.manuscript.blocks.map((block, index) =>
      index === manuscriptEnvelope.manuscript.blocks.length - 1 && block.text
        ? { ...block, text: `${block.text} Corrected line break and hyphenation.` }
        : block,
    ),
  };
  const revision = await request.put(
    `${studioApiBaseUrl}/api/reviews/assigned/${assignmentId}/revision`,
    { data: corrected, headers: studioMutationHeaders },
  );
  await expectApiStatus(revision, 200);
  expect(JSON.stringify(await revision.json())).toContain('Corrected line break and hyphenation.');

  for (const feedback of [
    { visibility: 'AUTHOR_AND_EDITOR', body: 'Author-visible E2E review comment.' },
    { visibility: 'EDITOR_ONLY', body: 'Editor-only E2E review comment.' },
  ]) {
    const response = await request.post(
      `${studioApiBaseUrl}/api/reviews/assigned/${assignmentId}/feedback`,
      { data: feedback, headers: studioMutationHeaders },
    );
    await expectApiStatus(response, 201);
  }

  const usesExternalRecommendation =
    assignment.review.recommendationStorage === 'native' ||
    assignment.review.recommendationStorage === 'legacy';
  const reviewerRecommendation = directOjsRecommendation
    ?? (usesExternalRecommendation
      ? assignment.review.recommendationOptions?.[0]
      : undefined);
  if (usesExternalRecommendation && !reviewerRecommendation) {
    throw new Error('The external fixture did not return an assignment-scoped reviewer recommendation option.');
  }

  const submitted = await request.post(
    `${studioApiBaseUrl}/api/reviews/assigned/${assignmentId}/submit`,
    {
      headers: studioMutationHeaders,
      // Native external recommendations use the identifier offered by PKP.
      // OMP hosts without customizable recommendations submit no invented value.
      data: reviewerRecommendation
        ? { recommendationExternalId: reviewerRecommendation.externalId }
        : assignment.review.requiresRecommendation
          ? { recommendation: 'MINOR_REVISION' }
          : {},
    },
  );
  await expectApiStatus(submitted, 200);
  const returned = await submitted.json();
  expect(returned, JSON.stringify(returned)).toMatchObject({
    review: { status: 'submitted' },
    ojsWriteback: { status: 'synced' },
  });
  // Scientific submission closes content access while the receipt stays retryable.
  for (const endpoint of ['manuscript', 'revision', 'review-form']) {
    const closed = await request.get(`${studioApiBaseUrl}/api/reviews/assigned/${assignmentId}/${endpoint}`);
    await expectApiStatus(closed, 403);
  }
  const retry = await request.post(`${studioApiBaseUrl}/api/reviews/assigned/${assignmentId}/writeback`, { data: {}, headers: studioMutationHeaders });
  await expectApiStatus(retry, 200);
  const retried = await retry.json();
  expect(retried, JSON.stringify(retried)).toMatchObject({ externalWriteback: { status: 'synced' } });
  const closedNative = await signedBrowserRequest(page, `${apiBaseUrl}/files`, launch);
  expect(closedNative.status).toBe(403);
});

async function loginToPkp(page: Page, user: FixtureUser): Promise<void> {
  await page.goto(`${contextBaseUrl}/login`, { waitUntil: 'domcontentloaded' });
  await page.locator('input[name="username"]').fill(user.username);
  await page.locator('input[name="password"]').fill(user.password);
  const submit = page.locator('button[type="submit"], input[type="submit"]').first();
  await Promise.all([
    page.waitForNavigation({ waitUntil: 'domcontentloaded' }),
    submit.click(),
  ]);
  expect(page.url()).not.toContain('/login/signIn');
}

async function logoutFromPkp(page: Page): Promise<void> {
  await page.goto(`${contextBaseUrl}/login/signOut`, { waitUntil: 'domcontentloaded' });
}

async function getLaunchAssertion(page: Page, mode: 'editor' | 'author' | 'review'): Promise<LaunchAssertion> {
  const result = await browserJson(
    page,
    `${contextBaseUrl}/omiIntegration/launch?submissionId=${encodeURIComponent(fixture.submission.id)}&mode=${mode}&redirect=0`,
  );
  expect(result.status).toBe(200);
  const launchUrl = findStringProperty(result.json, 'launchUrl');
  if (!launchUrl) throw new Error(`PKP did not return a launchUrl: ${JSON.stringify(result.json)}`);
  const url = new URL(launchUrl);
  const payload = url.searchParams.get('payload');
  const signature = url.searchParams.get('signature');
  if (!payload || !signature) throw new Error('PKP returned an incomplete signed launch URL.');
  const claims = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as LaunchClaims;
  return { launchUrl, payload, signature, claims };
}

async function consumeStandardLaunch(
  request: APIRequestContext,
  launch: LaunchAssertion,
): Promise<unknown> {
  const launchEndpoint = `${studioApiBaseUrl}/integrations/${platform}/launch`;
  const response = await request.get(launchEndpoint, {
    params: { payload: launch.payload, signature: launch.signature },
    maxRedirects: 0,
  });
  await expectApiStatus(response, 302);
  const location = response.headers().location;
  if (!location) throw new Error('Studio did not return a handoff redirect.');
  const handoffQuery = platform === 'ojs' ? 'omiOjsLaunch' : 'omiOmpLaunch';
  const token = new URL(location, studioApiBaseUrl).searchParams.get(handoffQuery);
  if (!token) throw new Error('Studio handoff redirect did not contain a token.');
  const handoff = await request.get(
    `${studioApiBaseUrl}/integrations/${platform}/handoff/${encodeURIComponent(token)}`,
  );
  await expectApiStatus(handoff, 200);
  return handoff.json();
}

async function authenticateStudioReviewer(request: APIRequestContext): Promise<void> {
  const credentials = {
    email: `pkp-${platform}-reviewer@studio.test`,
    password: 'omi-studio-reviewer-1',
  };
  const registered = await request.post(`${studioApiBaseUrl}/api/auth/register`, {
    data: {
      ...credentials,
      fullName: 'Studio Integration Reviewer',
      interfaceLanguage: 'en',
    },
  });
  if (registered.status() === 201) return;

  const login = await request.post(`${studioApiBaseUrl}/api/auth/login`, {
    data: credentials,
  });
  await expectApiStatus(login, 200);
}

async function browserJson(
  page: Page,
  url: string,
): Promise<{ status: number; json: unknown }> {
  const response = await page.goto(url, { waitUntil: 'domcontentloaded' });
  if (!response) throw new Error(`No browser response for ${url}`);
  const body = await page.locator('body').innerText();
  let json: unknown;
  try {
    json = JSON.parse(body);
  } catch {
    throw new Error(`Expected JSON from ${url}, received: ${body.slice(0, 500)}`);
  }
  return { status: response.status(), json };
}

async function signedBrowserRequest(
  page: Page,
  url: string,
  launch: LaunchAssertion,
): Promise<{ status: number; json: unknown }> {
  return page.evaluate(async ({ target, authorization }) => {
    const response = await fetch(target, {
      headers: { Accept: 'application/json', Authorization: authorization },
      credentials: 'same-origin',
    });
    const responseText = await response.text();
    let json: unknown;
    try {
      json = JSON.parse(responseText);
    } catch {
      json = { body: responseText.slice(0, 500) };
    }
    return { status: response.status, json };
  }, {
    target: url,
    authorization: `OMI ${launch.payload}.${launch.signature}`,
  });
}

async function expectApiStatus(response: APIResponse, expected: number): Promise<void> {
  if (response.status() === expected) return;
  const body = await response.text().catch(() => '<unreadable response>');
  throw new Error(
    `Expected HTTP ${expected} from ${response.url()}, received ${response.status()}: ${body.slice(0, 1_000)}`,
  );
}

function requiredApiBase(claims: LaunchClaims): string {
  if (!claims.apiBaseUrl) throw new Error('The launch assertion has no API base URL.');
  return claims.apiBaseUrl.replace(/\/$/, '');
}

function findStringProperty(value: unknown, property: string): string | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const record = value as Record<string, unknown>;
  if (typeof record[property] === 'string') return record[property];
  for (const nested of Object.values(record)) {
    const match = findStringProperty(nested, property);
    if (match) return match;
  }
  return undefined;
}

function assertNoAuthorIdentity(value: unknown): void {
  const serialized = JSON.stringify(value);
  for (const sentinel of fixture.authorIdentitySentinels) {
    expect(serialized).not.toContain(sentinel);
  }
}
