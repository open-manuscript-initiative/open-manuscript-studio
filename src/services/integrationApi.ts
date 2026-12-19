import { studioApiFetch } from '../platform/studioApiTransport';
import type { ReadCubeConnection, ReadCubeGrant, ReadCubeSync } from '../../server/src/contracts/readCubeContract';
export type { ReadCubeConnection } from '../../server/src/contracts/readCubeContract';
import { getStudioApiBaseUrl, getStudioIntegrationApiBaseUrl } from './studioServer';
import { isTauri } from '@tauri-apps/api/core';

import type {
  IntegrationAuthenticationMode,
  IntegrationProviderStatus,
} from '../integrations/contracts';
import type {
  EditorialAcceptanceRequest,
  EditorialDecisionEvidence,
  WebPublicationApprovalRequest,
  WebPublicationApprovalResult,
  WebPublicationAssuranceEvidence,
  WebPublicationReceipt,
} from '../integrations/webPublicationContract';

const NATIVE_SESSION_KEY = 'omi_native_session_token';
const IS_TAURI = detectTauriRuntime();
const API_BASE_URL = getStudioIntegrationApiBaseUrl();

export interface IntegrationConnection {
  id: string;
  providerId: string;
  connectionKey: string;
  displayName: string | null;
  authenticationMode: IntegrationAuthenticationMode;
  enabled: boolean;
  status: string;
  config: Record<string, unknown> | null;
  hasSecret: boolean;
  lastCheckedAt: string | null;
  lastError: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface IntegrationCatalogProvider {
  id: string;
  kind: string;
  displayName: string;
  description: string;
  authenticationModes: IntegrationAuthenticationMode[];
  preferredAuthenticationMode: IntegrationAuthenticationMode;
  supportsPerUserAuthentication: boolean;
  supportsMultipleConnections: boolean;
  configurable: boolean;
  server: {
    enabled: boolean;
    configured: boolean;
    status: string;
    lastCheckedAt: string | null;
    lastError: string | null;
  };
  connections: IntegrationConnection[];
}

export interface PublishingConnectionCredentials {
  installationId: string;
  sharedSecret: string;
}

async function readErrorMessage(response: Response): Promise<string | undefined> {
  const contentType = response.headers.get('content-type') ?? '';
  if (!contentType.includes('application/json')) {
    return undefined;
  }

  const body = await response.json().catch(() => null) as
    | { error?: { message?: string } }
    | null;
  return body?.error?.message;
}

export async function getIntegrationStatus(
  providerId: string,
): Promise<IntegrationProviderStatus> {
  const response = await fetch(
    `${API_BASE_URL}/integrations/${encodeURIComponent(providerId)}/status`,
    {
      method: 'GET',
      credentials: 'include',
      headers: integrationHeaders({ Accept: 'application/json' }),
    },
  );

  if (!response.ok) {
    if (response.status === 404) {
      return {
        providerId,
        enabled: false,
        configured: false,
        healthy: false,
        message: 'Integration endpoint is not configured on this Studio server.',
      };
    }
    throw new Error(
      (await readErrorMessage(response)) ??
      `Integration status request failed with HTTP ${response.status}.`,
    );
  }

  return parseJsonResponse<IntegrationProviderStatus>(response);
}

export async function getIntegrationCatalog(): Promise<IntegrationCatalogProvider[]> {
  const response = await studioApiFetch('/api/integrations/catalog', {
    credentials: 'include',
    headers: integrationHeaders({ Accept: 'application/json' }),
  });
  if (!response.ok) {
    throw new Error(
      (await readErrorMessage(response)) ??
      `Integration catalog request failed with HTTP ${response.status}.`,
    );
  }
  const payload = await parseJsonResponse<{ providers: IntegrationCatalogProvider[] }>(response);
  return payload.providers;
}

export async function saveIntegrationConnection(
  providerId: string,
  input: {
    connectionKey?: string;
    displayName?: string;
    authenticationMode: IntegrationAuthenticationMode;
    secret?: string;
    clearSecret?: boolean;
    config?: Record<string, unknown>;
    enabled?: boolean;
  },
): Promise<IntegrationConnection> {
  const response = await fetch(
    `${API_BASE_URL}/integrations/${encodeURIComponent(providerId)}/connections`,
    {
      method: 'POST',
      credentials: 'include',
      headers: integrationHeaders({
        Accept: 'application/json',
        'Content-Type': 'application/json',
      }),
      body: JSON.stringify(input),
    },
  );
  if (!response.ok) {
    throw new Error(
      (await readErrorMessage(response)) ??
      `Integration configuration failed with HTTP ${response.status}.`,
    );
  }
  const payload = await parseJsonResponse<{ connection: IntegrationConnection }>(response);
  return payload.connection;
}

export async function createPublishingConnection(
  providerId: string,
  input: { displayName: string; baseUrl: string },
): Promise<{
  connection: IntegrationConnection;
  credentials: PublishingConnectionCredentials;
}> {
  const response = await fetch(
    `${API_BASE_URL}/integrations/${encodeURIComponent(providerId)}/publishing-connections`,
    {
      method: 'POST',
      credentials: 'include',
      headers: integrationHeaders({
        Accept: 'application/json',
        'Content-Type': 'application/json',
      }),
      body: JSON.stringify(input),
    },
  );
  if (!response.ok) {
    throw new Error(
      (await readErrorMessage(response)) ??
      `Publishing connection registration failed with HTTP ${response.status}.`,
    );
  }
  return parseJsonResponse<{
    connection: IntegrationConnection;
    credentials: PublishingConnectionCredentials;
  }>(response);
}

export async function updatePublishingConnection(
  connectionId: string,
  input: { displayName: string; baseUrl: string },
): Promise<IntegrationConnection> {
  const response = await fetch(
    `${API_BASE_URL}/integrations/connections/${encodeURIComponent(connectionId)}/publishing`,
    {
      method: 'PUT',
      credentials: 'include',
      headers: integrationHeaders({
        Accept: 'application/json',
        'Content-Type': 'application/json',
      }),
      body: JSON.stringify(input),
    },
  );
  if (!response.ok) {
    throw new Error(
      (await readErrorMessage(response)) ??
      `Publishing connection update failed with HTTP ${response.status}.`,
    );
  }
  const payload = await parseJsonResponse<{ connection: IntegrationConnection }>(response);
  return payload.connection;
}

export async function testIntegrationConnection(
  providerId: string,
): Promise<IntegrationProviderStatus> {
  const response = await fetch(
    `${API_BASE_URL}/integrations/${encodeURIComponent(providerId)}/test`,
    {
      method: 'POST',
      credentials: 'include',
      headers: integrationHeaders({
        Accept: 'application/json',
        'Content-Type': 'application/json',
      }),
      body: '{}',
    },
  );

  if (!response.ok && response.status !== 409) {
    throw new Error(
      (await readErrorMessage(response)) ??
      `Integration connection test failed with HTTP ${response.status}.`,
    );
  }

  const payload = await parseJsonResponse<{
    status?: { healthy: boolean; configured: boolean; message: string };
    providerId?: string;
    enabled?: boolean;
    configured?: boolean;
    healthy?: boolean;
    message?: string;
  }>(response);

  if (payload.status) {
    return {
      providerId,
      enabled: true,
      configured: payload.status.configured,
      healthy: payload.status.healthy,
      message: payload.status.message,
    };
  }
  return payload as IntegrationProviderStatus;
}

export async function testIntegrationConnectionById(
  connectionId: string,
): Promise<IntegrationConnection> {
  const response = await fetch(
    `${API_BASE_URL}/integrations/connections/${encodeURIComponent(connectionId)}/test`,
    {
      method: 'POST',
      credentials: 'include',
      headers: integrationHeaders({
        Accept: 'application/json',
        'Content-Type': 'application/json',
      }),
      body: '{}',
    },
  );
  if (!response.ok && response.status !== 409) {
    throw new Error(
      (await readErrorMessage(response)) ??
      `Integration connection test failed with HTTP ${response.status}.`,
    );
  }
  const payload = await parseJsonResponse<{ connection: IntegrationConnection }>(response);
  return payload.connection;
}

export async function deleteIntegrationConnection(connectionId: string): Promise<void> {
  const response = await fetch(
    `${API_BASE_URL}/integrations/connections/${encodeURIComponent(connectionId)}`,
    {
      method: 'DELETE',
      credentials: 'include',
      headers: integrationHeaders({ Accept: 'application/json' }),
    },
  );
  if (!response.ok && response.status !== 204) {
    throw new Error(
      (await readErrorMessage(response)) ??
      `Integration deletion failed with HTTP ${response.status}.`,
    );
  }
}

async function parseJsonResponse<T>(response: Response): Promise<T> {
  const contentType = response.headers.get('content-type') ?? '';
  if (!contentType.includes('application/json')) {
    const preview = (await response.text()).trim().slice(0, 120);
    throw new Error(
      `Integration API returned ${contentType || 'an unknown content type'} from ${response.url || 'the requested endpoint'} instead of JSON${preview ? `: ${preview}` : '.'}`,
    );
  }

  return (await response.json()) as T;
}

function integrationHeaders(input: HeadersInit = {}): Headers {
  const headers = new Headers(input);
  if (!IS_TAURI) return headers;

  headers.set('X-OMI-Native-Client', '1');
  const token = globalThis.localStorage?.getItem(NATIVE_SESSION_KEY);
  if (token) headers.set('Authorization', `Bearer ${token}`);
  return headers;
}

function detectTauriRuntime(): boolean {
  if (isTauri()) return true;

  const location = globalThis.location;
  if (!location) return false;

  return location.protocol === 'tauri:' || location.hostname === 'tauri.localhost';
}

export async function requestDirectSubmission(
  connectionId: string,
  input: import('./directSubmissionTypes').DirectSubmissionRequest,
): Promise<import('./directSubmissionTypes').DirectSubmissionResponse> {
  const response = await fetch(`${API_BASE_URL}/integrations/connections/${encodeURIComponent(connectionId)}/direct-submission`, {
    method: 'POST', credentials: 'include', cache: 'no-store',
    headers: integrationHeaders({ Accept: 'application/json', 'Content-Type': 'application/json' }),
    body: JSON.stringify(input),
  });
  const result = await parseJsonResponse<import('./directSubmissionTypes').DirectSubmissionResponse>(response);
  if (!response.ok && !result.error) throw new Error(`Submission request failed: HTTP ${response.status}.`);
  return result;
}

export async function requestPublicationArtifact(
  connectionId: string,
  input: import('./publicationArtifact').PublicationArtifactRequest,
): Promise<{
  target?: import('./publicationArtifact').PublicationArtifactTarget;
  receipt?: import('./publicationArtifact').PublicationArtifactReceipt;
    validation?: import('./publicationArtifact').PublicationArtifactValidation;
}> {
  const response = await studioApiFetch(
    `/api/v1/integrations/connections/${encodeURIComponent(connectionId)}/publication-artifact`,
    {
      method: 'POST',
      credentials: 'include',
      cache: 'no-store',
      headers: integrationHeaders({
        Accept: 'application/json',
        'Content-Type': 'application/json',
      }),
      body: JSON.stringify(input),
    },
  );
  const result = await parseJsonResponse<{
    target?: import('./publicationArtifact').PublicationArtifactTarget;
    receipt?: import('./publicationArtifact').PublicationArtifactReceipt;
    validation?: import('./publicationArtifact').PublicationArtifactValidation;
    error?: { message: string };
  }>(response);
  if (!response.ok || result.error) {
    throw new Error(
      result.error?.message ??
        `Publication artifact transfer failed: HTTP ${response.status}.`,
    );
  }
  return result;
}


export async function requestWebPublicationApproval(
  input: WebPublicationApprovalRequest,
): Promise<WebPublicationApprovalResult> {
  const response = await fetch(`${API_BASE_URL}/v1/publications/web/approval-grants`, {
    method: 'POST',
    credentials: 'include',
    cache: 'no-store',
    headers: integrationHeaders({
      Accept: 'application/json',
      'Content-Type': 'application/json',
    }),
    body: JSON.stringify(input),
  });
  const payload = await parseJsonResponse<{
    grant?: WebPublicationApprovalResult['grant'];
    receipt?: WebPublicationReceipt;
    error?: { message?: string };
  }>(response);
  if (!response.ok || (!payload.grant && !payload.receipt)) {
    throw new Error(
      payload.error?.message ??
        `Website publication approval failed with HTTP ${response.status}.`,
    );
  }
  return payload.receipt
    ? { receipt: payload.receipt }
    : { grant: payload.grant! };
}

export async function getWebPublicationAssuranceEvidence(input: {
  manuscriptId: string;
  revisionId: string;
  stateDigest: string;
}): Promise<WebPublicationAssuranceEvidence> {
  const query = new URLSearchParams({
    manuscriptId: input.manuscriptId,
    revisionId: input.revisionId,
    stateDigest: input.stateDigest,
  });
  const response = await fetch(
    `${API_BASE_URL}/v1/publications/web/assurance-evidence?${query.toString()}`,
    {
      method: 'GET',
      credentials: 'include',
      cache: 'no-store',
      headers: integrationHeaders({ Accept: 'application/json' }),
    },
  );
  const payload = await parseJsonResponse<
    WebPublicationAssuranceEvidence & { error?: { message?: string } }
  >(response);
  if (!response.ok) {
    throw new Error(
      payload.error?.message ??
        `Publication-assurance lookup failed with HTTP ${response.status}.`,
    );
  }
  return {
    decisions: payload.decisions ?? [],
    eligibleReviewRounds: payload.eligibleReviewRounds ?? [],
  };
}

export async function recordStudioEditorialAcceptance(
  workspaceId: string,
  input: EditorialAcceptanceRequest,
): Promise<EditorialDecisionEvidence> {
  const response = await fetch(
    `${API_BASE_URL}/v1/reviews/workspaces/${encodeURIComponent(workspaceId)}/editorial-decisions`,
    {
      method: 'POST',
      credentials: 'include',
      cache: 'no-store',
      headers: integrationHeaders({
        Accept: 'application/json',
        'Content-Type': 'application/json',
      }),
      body: JSON.stringify(input),
    },
  );
  const payload = await parseJsonResponse<{
    evidence?: EditorialDecisionEvidence;
    error?: { message?: string };
  }>(response);
  if (!response.ok || !payload.evidence) {
    throw new Error(
      payload.error?.message ??
        `Editorial acceptance failed with HTTP ${response.status}.`,
    );
  }
  return payload.evidence;
}

export async function executeWebPublication(
  deliveryId: string,
  executionToken: string,
): Promise<WebPublicationReceipt> {
  const response = await fetch(
    `${API_BASE_URL}/v1/publications/web/deliveries/${encodeURIComponent(deliveryId)}/execute`,
    {
      method: 'POST',
      credentials: 'include',
      cache: 'no-store',
      headers: integrationHeaders({
        Accept: 'application/json',
        'Content-Type': 'application/json',
      }),
      body: JSON.stringify({ executionToken }),
    },
  );
  const payload = await parseJsonResponse<{
    receipt?: WebPublicationReceipt;
    error?: { message?: string };
  }>(response);
  if (!response.ok || !payload.receipt) {
    throw new Error(
      payload.error?.message ??
        `Website publication delivery failed with HTTP ${response.status}.`,
    );
  }
  return payload.receipt;
}

/** Per-installation native credentials stay on the Studio server. */
export async function requestOjsMetadata(connectionId: string, input: import('./ojsMetadataTypes').OjsMetadataRequest): Promise<import('./ojsMetadataTypes').OjsMetadataResponse> {
  const response = await studioApiFetch(`/api/v1/integrations/connections/${encodeURIComponent(connectionId)}/metadata`, {
    method: 'POST', credentials: 'include', cache: 'no-store',
    headers: integrationHeaders({ Accept: 'application/json', 'Content-Type': 'application/json' }),
    body: JSON.stringify(input),
  });
  const result = await parseJsonResponse<import('./ojsMetadataTypes').OjsMetadataResponse & { error?: { message?: string } }>(response);
  if (!response.ok || result.error) throw new Error(result.error?.message ?? `OJS metadata request failed: HTTP ${response.status}.`);
  return result;
}

/** Common capability projection; each provider uses its own typed editorial routes. */
export async function getEditorialConnectorCapabilities(connectionId: string): Promise<import('../../server/src/contracts/editorialConnectorContract').EditorialConnectorCapabilities> {
  const response = await studioApiFetch(`/api/v1/integrations/connections/${encodeURIComponent(connectionId)}/editorial-capabilities`);
  const result = await response.json();
  if (!response.ok) throw new Error(result.error?.message ?? 'Editorial capability lookup failed.');
  return result;
}


export async function requestOjsIssuePages(
  connectionId: string, input: import('../model/ojsIssuePrintedPages').OjsIssuePageRequest,
): Promise<import('../model/ojsIssuePrintedPages').OjsIssuePageResponse> {
  const response = await studioApiFetch(
    `/api/v1/integrations/connections/${encodeURIComponent(connectionId)}/issue-page-range`, {
      method: 'POST', credentials: 'include', cache: 'no-store',
      headers: integrationHeaders({ Accept: 'application/json', 'Content-Type': 'application/json' }),
      body: JSON.stringify(input),
    },
  );
  if (!response.ok) throw new Error((await readErrorMessage(response)) ?? `OJS page range request failed: HTTP ${response.status}.`);
  return parseJsonResponse<import('../model/ojsIssuePrintedPages').OjsIssuePageResponse>(response);
}

export async function requestOmpChapterPages(
  connectionId: string, input: import('../model/ompChapterPrintedPages').OmpChapterPageRequest,
): Promise<import('../model/ompChapterPrintedPages').OmpChapterPageResponse> {
  const response = await studioApiFetch(
    `/api/v1/integrations/connections/${encodeURIComponent(connectionId)}/chapter-page-range`, {
      method: 'POST', credentials: 'include', cache: 'no-store',
      headers: integrationHeaders({ Accept: 'application/json', 'Content-Type': 'application/json' }),
      body: JSON.stringify(input),
    },
  );
  if (!response.ok) throw new Error((await readErrorMessage(response)) ?? `OMP page range request failed: HTTP ${response.status}.`);
  return parseJsonResponse<import('../model/ompChapterPrintedPages').OmpChapterPageResponse>(response);
}

export async function requestOmpVolumeMetadata(connectionId: string, input: import('../../server/src/contracts/ompMetadataContract').OmpMetadataRequest): Promise<import('../../server/src/contracts/ompMetadataContract').OmpMetadataResponse> {
  const response = await studioApiFetch(`/api/v1/integrations/connections/${encodeURIComponent(connectionId)}/omp-metadata`, {
    method: 'POST', credentials: 'include', cache: 'no-store',
    headers: integrationHeaders({ Accept: 'application/json', 'Content-Type': 'application/json' }),
    body: JSON.stringify(input),
  });
  if (!response.ok) throw new Error((await readErrorMessage(response)) ?? `OMP metadata request failed: HTTP ${response.status}.`);
  return parseJsonResponse<import('../../server/src/contracts/ompMetadataContract').OmpMetadataResponse>(response);
}

export async function requestOmpEditorialWorkflow(connectionId: string, input: { submissionId: number }): Promise<import('../../server/src/contracts/ompWorkflowContract').OmpWorkflowInspectionResponse> {
  const response = await studioApiFetch(`/api/v1/integrations/connections/${encodeURIComponent(connectionId)}/omp-workflow-status`, {
    method: 'POST', credentials: 'include', cache: 'no-store',
    headers: integrationHeaders({ Accept: 'application/json', 'Content-Type': 'application/json' }),
    body: JSON.stringify(input),
  });
  if (!response.ok) throw new Error((await readErrorMessage(response)) ?? `OMP workflow request failed: HTTP ${response.status}.`);
  return parseJsonResponse<import('../../server/src/contracts/ompWorkflowContract').OmpWorkflowInspectionResponse>(response);
}

export async function requestIssueGalley(connectionId: string, input: import('../../server/src/contracts/ojsIssuePdfContract').IssuePdfRequest, format: 'pdf' | 'html') {
  const response = await studioApiFetch(
    `/api/v1/integrations/connections/${encodeURIComponent(connectionId)}/issue-${format}`, {
      method: 'POST', credentials: 'include', cache: 'no-store',
      headers: integrationHeaders({ Accept: 'application/json', 'Content-Type': 'application/json' }),
      body: JSON.stringify(input),
    },
  );
  if (!response.ok) throw new Error((await readErrorMessage(response)) ?? `OJS issue galley: HTTP ${response.status}.`);
  return parseJsonResponse<import('../../server/src/contracts/ojsIssuePdfContract').IssuePdfResponse>(response);
}

export function readCubeServerOrigin(): string { return getStudioApiBaseUrl(); }

const readCubePath = '/api/v1/integrations/readcube/enterprise';

export async function readCubeConnection(): Promise<ReadCubeConnection> {
  const response = await studioApiFetch(readCubePath, { redirect: 'error' });
  if (!response.ok) throw new Error('unavailable');
  return parseJsonResponse<ReadCubeConnection>(response);
}

export async function syncReadCube(binding: string, key?: string, server = getStudioApiBaseUrl()): Promise<ReadCubeSync> {
  if (server !== getStudioApiBaseUrl()) throw new Error('reconnect');
  const init = { method: 'POST', redirect: 'error' as const, headers: { 'Content-Type': 'application/json' } };
  const authorization = await studioApiFetch(readCubePath + '/grant', {
    ...init, body: JSON.stringify({ binding, mode: key ? 'connect' : 'refresh' }),
  });
  if (!authorization.ok) throw new Error([403, 409].includes(authorization.status) ? 'reconnect' : 'failed');
  const { grant } = await parseJsonResponse<ReadCubeGrant>(authorization);
  if (server !== getStudioApiBaseUrl()) throw new Error('reconnect');
  const response = await studioApiFetch(readCubePath + '/sync', {
    ...init, body: JSON.stringify({ binding, grant, key }),
  });
  if (!response.ok) throw new Error([403, 409].includes(response.status) ? 'reconnect' : 'failed');
  return parseJsonResponse<ReadCubeSync>(response);
}
