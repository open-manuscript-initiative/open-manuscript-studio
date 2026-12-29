import { sessionStorageNames } from '../../src/services/documentScope';
import { expect, type Page, type Route } from '@playwright/test';
import { fillStudioField } from './fillStudioField';
import type { WorkflowRole } from '../../src/model/workflowRole';

const TEST_USER = {
  id: 'user:e2e-editor',
  email: 'editor@example.test',
  emailVerified: true,
  status: 'active',
  profile: {
    fullName: 'E2E Editor',
    affiliation: 'Open Manuscript Initiative',
  },
  preferences: {
    interfaceLanguage: 'en',
    workingLanguages: ['en', 'hu'],
    timeZone: 'UTC',
  },
  identities: [],
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
  lastLoginAt: '2026-01-01T00:00:00.000Z',
};

export function mockSessionStorage(page: Page) {
  const owner = { server: new URL(page.url()).origin, userId: TEST_USER.id };
  return { owner, ...sessionStorageNames(owner) };
}

const AUTH_PROVIDERS = {
  orcid: { enabled: false, label: 'ORCID' },
  omi: { enabled: false, label: 'OMI account' },
  google: { enabled: false, label: 'Google' },
  microsoft: { enabled: false, label: 'Microsoft' },
  oidc: { enabled: false, label: 'Institutional sign-in' },
};

export interface MockStudioApi {
  loginRequests: Array<Record<string, unknown>>;
  publicationRequests: string[];
  unhandledRequests: string[];
}

interface MockCollaborationOptions {
  enabled?: boolean;
  pendingInvitations?: Array<{
    id: string;
    documentId: string;
    documentTitle: string;
    role: 'EDITOR' | 'AUTHOR' | 'VIEWER';
    status: 'pending';
    createdAt: string;
    expiresAt: string;
  }>;
  sharedDocuments?: Array<{
    documentId: string;
    title: string;
    role: 'OWNER' | 'EDITOR' | 'AUTHOR' | 'VIEWER';
    packageUpdatedAt: string | null;
  }>;
  invitation?: {
    email: string;
    role: 'EDITOR' | 'AUTHOR' | 'VIEWER';
    documentId: string;
    documentTitle: string;
    status: 'pending';
  };
  packageBase64?: string;
}

// Watch both API surfaces so local-only assertions catch unexpected v1 requests.
export const publicationApiRoute = (url: URL) => /^\/api\/(?:v1\/)?publication\//i.test(url.pathname);

export async function installMockStudioApi(
  page: Page,
  options: {
    workflowRole?: WorkflowRole;
    authenticated?: boolean;
    collaboration?: MockCollaborationOptions;
    identity?: { id: string; fullName: string };
    savedDocuments?: Array<{
      id: string;
      title: string;
      connectionName: string;
      createdAt: string;
      sizeBytes: string;
      locationUrl: string | null;
      providerPath: string;
    }>;
  } = {},
): Promise<MockStudioApi> {
  // This fixture exercises the explicitly selected Studio-server transport.
  await page.addInitScript(() => {
    // Opaque preview frames must not access the Studio session.
    if (window === window.top) sessionStorage.setItem('omi.publication.processor.server', '');
  });
  const user = { ...TEST_USER, id: options.identity?.id ?? TEST_USER.id,
    profile: { ...TEST_USER.profile, fullName: options.identity?.fullName ?? TEST_USER.profile.fullName },
    preferences: { ...TEST_USER.preferences, workflowRole: options.workflowRole ?? 'general' } };
  let authenticated = options.authenticated ?? false;
  const loginRequests: Array<Record<string, unknown>> = [];
  const publicationRequests: string[] = [];
  const unhandledRequests: string[] = [];
  const pendingInvitations = [...(options.collaboration?.pendingInvitations ?? [])];

  await page.route('**/api/**', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const requestKey = `${request.method()} ${url.pathname}`;

    if (request.method() === 'GET' && ['/api/v1/publication/compute-policy', '/api/publication/compute-policy'].includes(url.pathname)) {
      await fulfillJson(route, 200, {
        protocol: 'omi-server-compute-policy/1', mode: 'shared',
        operations: { renderPdf: true, pressPdf: true, pressProof: true, inspectPdf: true, slicePdf: true, importPdf: true, validateJats: true },
      });
      return;
    }

    if (request.method() === 'GET' && ['/api/server-registry/servers', '/api/v1/server-registry/servers'].includes(url.pathname)) {
      await fulfillJson(route, 200, { servers: [] });
      return;
    }

    if (request.method() === 'GET' && ['/api/eurooffice/status', '/api/v1/eurooffice/status'].includes(url.pathname)) {
      await fulfillJson(route, 200, { enabled: false });
      return;
    }

    if (request.method() === 'GET' && url.pathname === '/api/collaboration/status') {
      await fulfillJson(route, 200, { enabled: options.collaboration?.enabled ?? false });
      return;
    }

    if (request.method() === 'GET' && url.pathname === '/api/collaboration/invitations/pending') {
      await fulfillJson(route, 200, { invitations: pendingInvitations });
      return;
    }

    if (request.method() === 'GET' && url.pathname === '/api/collaboration/documents') {
      await fulfillJson(route, 200, { documents: options.collaboration?.sharedDocuments ?? [] });
      return;
    }

    if (request.method() === 'GET' && /^\/api\/collaboration\/documents\/[^/]+\/access$/u.test(url.pathname)) {
      await fulfillJson(route, 200, { members: [], invitations: [] });
      return;
    }

    if (request.method() === 'GET' && /^\/api\/collaboration\/documents\/[^/]+\/package$/u.test(url.pathname)) {
      const packageBase64 = options.collaboration?.packageBase64;
      if (!packageBase64) {
        await fulfillJson(route, 404, { error: { message: 'Shared manuscript package not found.' } });
      } else {
        await fulfillJson(route, 200, { package: { packageBase64 } });
      }
      return;
    }

    if (request.method() === 'GET' && /^\/api\/collaboration\/invitations\/[^/]+$/u.test(url.pathname)) {
      if (options.collaboration?.invitation) {
        await fulfillJson(route, 200, { invitation: options.collaboration.invitation });
      } else {
        await fulfillJson(route, 404, { error: { message: 'Invitation not found.' } });
      }
      return;
    }

    if (request.method() === 'POST' && /^\/api\/collaboration\/invitations\/[^/]+\/accept$/u.test(url.pathname)) {
      await fulfillJson(route, 200, { membership: { role: options.collaboration?.invitation?.role ?? 'AUTHOR' } });
      return;
    }

    if (request.method() === 'POST' && /^\/api\/collaboration\/invitations\/by-id\/[^/]+\/accept$/u.test(url.pathname)) {
      const invitationId = url.pathname.match(/^\/api\/collaboration\/invitations\/by-id\/([^/]+)\/accept$/u)?.[1];
      if (invitationId) {
        const pendingIndex = pendingInvitations.findIndex((invitation) => invitation.id === decodeURIComponent(invitationId));
        if (pendingIndex >= 0) pendingInvitations.splice(pendingIndex, 1);
      }
      await fulfillJson(route, 200, { membership: { role: 'AUTHOR' } });
      return;
    }

    if (request.method() === 'POST' && /^\/api\/collaboration\/invitations\/by-id\/[^/]+\/decline$/u.test(url.pathname)) {
      const invitationId = url.pathname.match(/^\/api\/collaboration\/invitations\/by-id\/([^/]+)\/decline$/u)?.[1];
      if (invitationId) {
        const pendingIndex = pendingInvitations.findIndex((invitation) => invitation.id === decodeURIComponent(invitationId));
        if (pendingIndex >= 0) pendingInvitations.splice(pendingIndex, 1);
      }
      await fulfillJson(route, 200, { status: 'declined' });
      return;
    }

    if (request.method() === 'POST' && /^\/api\/collaboration\/invitations\/[^/]+\/decline$/u.test(url.pathname)) {
      await fulfillJson(route, 200, { status: 'declined' });
      return;
    }

    if (request.method() === 'GET' && url.pathname === '/api/v1/privacy') {
      await fulfillJson(route, 200, { configured: false });
      return;
    }

    if (request.method() === 'GET' && url.pathname === '/api/auth/providers') {
      await fulfillJson(route, 200, {
        providers: AUTH_PROVIDERS,
        deployment: { mode: 'personal', label: 'Personal' },
      });
      return;
    }

    if (request.method() === 'GET' && url.pathname === '/api/auth/me') {
      if (authenticated) {
        await fulfillJson(route, 200, { user });
      } else {
        await fulfillJson(route, 401, {
          error: { code: 'AUTHENTICATION_REQUIRED', message: 'Authentication is required.' },
        });
      }
      return;
    }

    if (request.method() === 'GET' && url.pathname === '/api/auth/me/profile-emails') {
      await fulfillJson(route, 200, { emails: [] });
      return;
    }

    if (request.method() === 'GET' && url.pathname === '/api/auth/me/publishing-credentials') {
      await fulfillJson(route, 200, { credentials: [] });
      return;
    }

    if (request.method() === 'GET' && url.pathname === '/api/auth/identities') {
      await fulfillJson(route, 200, {
        localCredential: { type: 'password', email: user.email, enabled: true },
        identities: [],
      });
      return;
    }

    if (request.method() === 'GET' && url.pathname === '/api/v1/auth/passkeys') {
      await fulfillJson(route, 200, { passkeys: [] });
      return;
    }

    if (request.method() === 'GET' && url.pathname === '/api/central-admin/context') {
      await fulfillJson(route, 200, { centralAdmin: false, role: null });
      return;
    }

    if (request.method() === 'GET' && url.pathname === '/api/integrations/catalog') {
      await fulfillJson(route, 200, { providers: [] });
      return;
    }

    if (request.method() === 'GET' && url.pathname === '/api/references/library') {
      await fulfillJson(route, 200, { records: [] });
      return;
    }

    if (request.method() === 'GET' && url.pathname === '/api/profile/saved-documents') {
      await fulfillJson(route, 200, { savedDocuments: options.savedDocuments ?? [] });
      return;
    }

    if (request.method() === 'DELETE' && /^\/api\/profile\/saved-documents\/[^/]+$/u.test(url.pathname)) {
      await route.fulfill({ status: 204 });
      return;
    }

    if (request.method() === 'POST' && url.pathname === '/api/auth/login') {
      const payload = request.postDataJSON() as Record<string, unknown>;
      loginRequests.push(payload);
      authenticated = true;
      await fulfillJson(route, 200, { user });
      return;
    }

    if (request.method() === 'POST' && url.pathname === '/api/auth/logout') {
      authenticated = false;
      await route.fulfill({ status: 204 });
      return;
    }

    if (
      request.method() === 'POST'
      && url.pathname === '/api/publication/validate/jats'
    ) {
      publicationRequests.push(requestKey);
      await fulfillJson(route, 200, {
        standard: 'NISO JATS',
        version: '1.4',
        tagSet: 'articleauthoring',
        schema: 'DTD',
        schemaVariant: 'MathML3',
        schemaPackage: '@jats4r/dtds@0.0.10',
        engine: 'libxml2-wasm@0.7.2',
        valid: true,
        diagnostics: [],
      });
      return;
    }

    if (
      request.method() === 'POST'
      && url.pathname === '/api/publication/render/pdf'
    ) {
      publicationRequests.push(requestKey);
      await route.fulfill({
        status: 200,
        contentType: 'application/pdf',
        headers: {
          'x-omi-pdf-renderer': 'e2e-vivliostyle',
          'x-omi-pdf-renderer-version': '1.0.0-test',
        },
        body: '%PDF-1.4\n% OMI E2E synthetic PDF artifact\n%%EOF\n',
      });
      return;
    }

    unhandledRequests.push(requestKey);
    await fulfillJson(route, 404, {
      error: {
        code: 'UNHANDLED_E2E_REQUEST',
        message: `No E2E response is configured for ${requestKey}.`,
      },
    });
  });

  return { loginRequests, publicationRequests, unhandledRequests };
}

export async function signInToStudio(page: Page): Promise<void> {
  await page.goto('/');
  const email = page.getByLabel('Email address', { exact: true });
  const password = page.getByLabel('Password', { exact: true });
  await expect(email).toBeEditable();
  await fillStudioField(email, TEST_USER.email);
  await fillStudioField(password, 'correct-horse-battery-staple');
  await expect(email).toHaveValue(TEST_USER.email);
  await expect(password).toHaveValue('correct-horse-battery-staple');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await page.getByRole('heading', { name: 'No document is open' }).waitFor();
}

async function fulfillJson(route: Route, status: number, payload: unknown): Promise<void> {
  await route.fulfill({
    status,
    contentType: 'application/json',
    body: JSON.stringify(payload),
  });
}
