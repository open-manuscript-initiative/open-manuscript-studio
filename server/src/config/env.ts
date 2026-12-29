import 'dotenv/config';

import { z } from 'zod';
import { apiBindHostSchema } from './apiBindHost.js';
import { serverComputeEnvironmentSchema } from './serverComputePolicy.js';

import {
  resolveOrcidCredentialProfile,
} from '../integrations/orcidCredentialProfile.js';
import {
  resolveOrcidRuntimeConfig,
  validateOrcidDeployment,
} from '../integrations/orcidEnvironment.js';
import {
  resolveManuscriptCollaborationEnabled,
} from './collaborationAvailability.js';

const environmentSchema = z.object({
  // Absolute path to a reviewed JSON notice; all its contents are public.
  OMI_PRIVACY_CONFIG_PATH: z.string().trim().min(1).optional(),
  NODE_ENV: z
    .enum([
      'development',
      'test',
      'production',
    ])
    .default('development'),

  PORT: z.coerce
    .number()
    .int()
    .positive()
    .max(65535)
    .default(3001),

  API_BIND_HOST: apiBindHostSchema,

  DATABASE_URL: z
    .string()
    .min(1, 'DATABASE_URL is required.'),

  FRONTEND_ORIGIN: z
    .string()
    .url()
    .default('http://localhost:5173'),

  DEPLOYMENT_MODE: z.enum(['personal', 'institutional']).default('personal'),

  ...serverComputeEnvironmentSchema.shape,

  // Diagnostics only on explicitly opted-in hosted instances. No enforcement mode.
  OMI_INSTITUTION_SUBSCRIPTION_SHADOW: z.enum(['true', 'false']).default('false').transform(value => value === 'true'),
  // Separate opt-in for aggregate hosted usage diagnostics; no billing or limits enforced.
  OMI_INSTITUTION_USAGE_METERING: z.enum(['true', 'false']).default('false').transform(value => value === 'true'),
  // Synthetic payments only. The API never contacts a payment provider.
  OMI_PAYMENT_SANDBOX_ENABLED: z.enum(['true', 'false']).default('false').transform(value => value === 'true'),
  // Opt-in comparison only; private Central Services must run on this host.
  OMI_CENTRAL_SUBSCRIPTION_ADMIN_ENABLED: z.enum(['true', 'false']).default('false').transform(value => value === 'true'),
  OMI_CENTRAL_ENTITLEMENT_SHADOW_ENABLED: z.enum(['true', 'false']).default('false').transform(value => value === 'true'),
  OMI_CENTRAL_ENTITLEMENT_ORIGIN: z.string().default('http://127.0.0.1:3100'),
  OMI_CENTRAL_ENTITLEMENT_DEPLOYMENT_ID: z.string().uuid().optional(),
  OMI_CENTRAL_ENTITLEMENT_KEY_PATH: z.string().min(1).optional(),
  OMI_SUBSCRIPTION_EXPIRY_EMAIL_ENABLED: z.enum(['true', 'false']).default('false').transform(value => value === 'true'),

  // Explicitly opt in only on central Studio; never enable on institutional clones by default.
  OMI_ANDROID_TEST_SIGNUPS_ENABLED: z.enum(['true', 'false']).default('false').transform(value => value === 'true'),
  OMI_ANDROID_TEST_ORIGIN: z.string().url().default('https://studio.openmanuscript.org'),

  // Send feedback only to an explicitly configured recipient on this instance.
  OMI_FEEDBACK_RECIPIENT: z.email().trim().max(320).optional(),

  // Registry audit credentials exist only on the registry host. Per-instance Studio servers never receive this token.
  OMI_SERVER_REGISTRY_GITHUB_APP_ID: z.string().trim().min(1).optional(),
  OMI_SERVER_REGISTRY_GITHUB_INSTALLATION_ID: z.string().trim().min(1).optional(),
  OMI_SERVER_REGISTRY_GITHUB_PRIVATE_KEY: z.string().trim().min(1).optional(),
  OMI_SERVER_REGISTRY_GITHUB_REPOSITORY: z.string().trim().regex(/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/).default('open-manuscript-initiative/open-manuscript-studio'),
  OMI_SERVER_REGISTRY_INSTANCE_ID: z.string().trim().max(64).optional(),
  OMI_SERVER_REGISTRY_HEARTBEAT_TOKEN: z.string().trim().min(40).optional(),
  OMI_SERVER_REGISTRY_ORIGIN: z.string().url().default('https://studio.openmanuscript.org'),
  OMI_SERVER_REGISTRY_SOFTWARE_VERSION: z.string().trim().max(80).optional(),
  OMI_SERVER_REGISTRY_CAPABILITIES: z.string().trim().default('web,api'),
  // Public production installations announce themselves automatically; private installations may opt out.
  OMI_SERVER_REGISTRY_AUTOMATIC_DISCOVERY: z.enum(['true', 'false']).default('true').transform(value => value === 'true'),

  TRANSKRIBUS_API_ORIGIN: z.enum([
    'https://api.transkribus.org',
    'https://api-staging.transkribus.org',
  ]).default('https://api.transkribus.org'),

  // Optional organization metadata used only by managed institutional
  // deployments. Admin e-mail addresses are a bootstrap allow-list, but an
  // OIDC/SAML identity must also be linked before OWNER access is provisioned.
  INSTITUTIONAL_NAME: z.string().trim().max(300).optional(),
  INSTITUTIONAL_ROR_ID: z.string().trim().max(128).optional(),
  INSTITUTIONAL_ADMIN_EMAILS: z.string().trim().default(''),

  // Central OMI administration is a separate privilege plane. Bootstrap
  // e-mails are promoted to central OWNER only after an OIDC/SAML identity is
  // linked to the Studio account.
  CENTRAL_ADMIN_EMAILS: z.string().trim().default(''),
  INSTITUTION_API_TOKEN_TTL_DAYS: z.coerce
    .number()
    .int()
    .positive()
    .max(3650)
    .default(365),

  INTEGRATION_MASTER_KEY: z
    .string()
    .regex(
      /^[0-9a-fA-F]{64}$/,
      'INTEGRATION_MASTER_KEY must be exactly 64 hexadecimal characters.',
    ),

  MAIL_FROM: z
    .string()
    .min(3)
    .default('Open Manuscript Studio <no-reply@openmanuscript.org>'),

  SENDMAIL_PATH: z
    .string()
    .min(1)
    .default('/usr/sbin/sendmail'),

  INVITATION_TTL_HOURS: z.coerce
    .number()
    .int()
    .positive()
    .max(720)
    .default(168),

  MANUSCRIPT_COLLABORATION_ENABLED: z
    .enum(['true', 'false'])
    .optional()
    .transform((value) => resolveManuscriptCollaborationEnabled(value, process.env.NODE_ENV)),

  COLLABORATION_WS_HOST: z.string().trim().min(1).default('127.0.0.1'),
  COLLABORATION_WS_PORT: z.coerce.number().int().positive().max(65535).default(3022),

  PASSWORD_RESET_TTL_MINUTES: z.coerce
    .number()
    .int()
    .positive()
    .max(1440)
    .default(60),

  ORCID_ENVIRONMENT: z.enum(['sandbox', 'production']).optional(),

  // Personal mode ORCID client. These values are ignored when
  // DEPLOYMENT_MODE=institutional.
  ORCID_CLIENT_ID: z.string().trim().optional(),
  ORCID_CLIENT_SECRET: z.string().trim().optional(),
  ORCID_REDIRECT_URI: z.string().url().optional(),

  // Institutional credentials are deliberately separate: switching a Studio
  // instance to institutional mode never silently reuses personal/OMI-owned
  // ORCID credentials.
  INSTITUTIONAL_ORCID_CLIENT_ID: z.string().trim().optional(),
  INSTITUTIONAL_ORCID_CLIENT_SECRET: z.string().trim().optional(),
  INSTITUTIONAL_ORCID_REDIRECT_URI: z.string().url().optional(),
  INSTITUTIONAL_ORCID_API_TYPE: z.enum(['public', 'member']).default('public'),

  ORCID_BASE_URL: z.string().url().optional(),

  // Optional external OpenID Connect identity providers. A provider is exposed
  // only when client id, client secret and redirect URI are all configured.
  GITHUB_OAUTH_CLIENT_ID: z.string().trim().optional(),
  GITHUB_OAUTH_CLIENT_SECRET: z.string().trim().optional(),
  GITHUB_OAUTH_REDIRECT_URI: z.string().trim().optional(),

  // Each personal provider is opt-in. Invalid or partial credentials leave it disabled.
  APPLE_OAUTH_CLIENT_ID: z.string().trim().optional(),
  APPLE_OAUTH_CLIENT_SECRET: z.string().trim().optional(),
  APPLE_OAUTH_REDIRECT_URI: z.string().trim().optional(),
  FACEBOOK_OAUTH_CLIENT_ID: z.string().trim().optional(),
  FACEBOOK_OAUTH_CLIENT_SECRET: z.string().trim().optional(),
  FACEBOOK_OAUTH_REDIRECT_URI: z.string().trim().optional(),
  LINKEDIN_OAUTH_CLIENT_ID: z.string().trim().optional(),
  LINKEDIN_OAUTH_CLIENT_SECRET: z.string().trim().optional(),
  LINKEDIN_OAUTH_REDIRECT_URI: z.string().trim().optional(),
  DISCORD_OAUTH_CLIENT_ID: z.string().trim().optional(),
  DISCORD_OAUTH_CLIENT_SECRET: z.string().trim().optional(),
  DISCORD_OAUTH_REDIRECT_URI: z.string().trim().optional(),
  GITLAB_OAUTH_CLIENT_ID: z.string().trim().optional(),
  GITLAB_OAUTH_CLIENT_SECRET: z.string().trim().optional(),
  GITLAB_OAUTH_REDIRECT_URI: z.string().trim().optional(),
  X_OAUTH_CLIENT_ID: z.string().trim().optional(),
  X_OAUTH_CLIENT_SECRET: z.string().trim().optional(),
  X_OAUTH_REDIRECT_URI: z.string().trim().optional(),

  GOOGLE_OIDC_CLIENT_ID: z.string().trim().optional(),
  GOOGLE_OIDC_CLIENT_SECRET: z.string().trim().optional(),
  GOOGLE_OIDC_REDIRECT_URI: z.string().url().optional(),

  MICROSOFT_OIDC_CLIENT_ID: z.string().trim().optional(),
  MICROSOFT_OIDC_CLIENT_SECRET: z.string().trim().optional(),
  MICROSOFT_OIDC_REDIRECT_URI: z.string().url().optional(),
  MICROSOFT_OIDC_TENANT: z.string().trim().default('common'),

  OIDC_ISSUER: z.string().url().optional(),
  OIDC_CLIENT_ID: z.string().trim().optional(),
  OIDC_CLIENT_SECRET: z.string().trim().optional(),
  OIDC_REDIRECT_URI: z.string().url().optional(),
  OIDC_LABEL: z.string().trim().max(80).default('Institutional sign-in'),

  OMI_IDENTITY_ISSUER: z.string().url().optional(),
  OMI_IDENTITY_CLIENT_ID: z.string().trim().optional(),
  OMI_IDENTITY_CLIENT_SECRET: z.string().trim().optional(),
  OMI_IDENTITY_REDIRECT_URI: z.string().url().optional(),

  // Direct cloud-storage OAuth applications. These are intentionally separate
  // from Google/Microsoft OIDC sign-in clients because storage permissions are
  // materially broader than identity-only OpenID Connect scopes.
  GOOGLE_DRIVE_OAUTH_CLIENT_ID: z.string().trim().optional(),
  GOOGLE_DRIVE_OAUTH_CLIENT_SECRET: z.string().trim().optional(),
  GOOGLE_DRIVE_OAUTH_REDIRECT_URI: z.string().url().optional(),

  MICROSOFT_STORAGE_OAUTH_CLIENT_ID: z.string().trim().optional(),
  MICROSOFT_STORAGE_OAUTH_CLIENT_SECRET: z.string().trim().optional(),
  MICROSOFT_STORAGE_OAUTH_REDIRECT_URI: z.string().url().optional(),
  MICROSOFT_STORAGE_OAUTH_TENANT: z.string().trim().default('common'),

  DROPBOX_OAUTH_CLIENT_ID: z.string().trim().optional(),
  DROPBOX_OAUTH_CLIENT_SECRET: z.string().trim().optional(),
  DROPBOX_OAUTH_REDIRECT_URI: z.string().url().optional(),

  // Reference-manager OAuth applications. Zotero initially uses a dedicated
  // personal API key; Mendeley uses the server-side authorization-code flow.
  MENDELEY_CLIENT_ID: z.string().trim().optional(),
  MENDELEY_CLIENT_SECRET: z.string().trim().optional(),
  MENDELEY_REDIRECT_URI: z.string().url().optional(),
  READCUBE_ENTERPRISE_PROFILE: z.string().trim().optional(),

  // Comma-separated built-in module IDs available on this installation.
  STUDIO_ENABLED_MODULES: z.string().default('org.omi.genealogy,org.omi.relationship-networks,org.omi.history-archives,org.omi.religious-texts,org.omi.critical-text-edition,org.omi.palaeography,org.omi.literary-studies,org.omi.corpus-linguistics,org.omi.musicology,org.omi.social-research-methods,org.omi.legal-sources,org.omi.research-reproducibility,org.omi.spatial-research,org.omi.archaeology,org.omi.experimental-laboratory,org.omi.statistical-analysis,org.omi.mechanics,org.omi.mathematics,org.omi.psychology,org.omi.medical-sciences')
    .transform((value) => [...new Set(value.split(',').map((item) => item.trim()).filter(Boolean).map((id) => id === 'org.omi.cultural-heritage' ? 'org.omi.archaeology' : id))]),

  // Europeana API access key. Keep it server-side; the search UI calls this API through Studio.
  EUROPEANA_API_KEY: z.string().trim().optional(),

  // Read-only National Archives Catalog key. Keep it server-side; search is proxied through Studio.
  NARA_CATALOG_API_KEY: z.string().trim().optional(),

  // Optional EuroOffice Docs API integration for ordinary DOCX documents.
  // The JWT secret is only used by the Studio API and is never exposed to the browser.
  EUROOFFICE_URL: z.preprocess(
    (value) => typeof value === 'string' && !value.trim() ? undefined : value,
    z.string().url().optional(),
  ).transform((value) => value?.replace(/\/+$/, '')),
  EUROOFFICE_JWT_SECRET: z.preprocess(
    (value) => typeof value === 'string' && !value.trim() ? undefined : value,
    z.string().trim().min(32).optional(),
  ),

  // Vivliostyle is an external, separately installed renderer. Keeping the
  // executable outside the Studio dependency graph lets deployments pin and
  // audit the paged-media engine independently.
  VIVLIOSTYLE_BIN: z.string().trim().min(1).default('vivliostyle'),
  VIVLIOSTYLE_EXECUTABLE_BROWSER: z.string().trim().min(1).optional(),
  VIVLIOSTYLE_TIMEOUT_SECONDS: z.coerce
    .number()
    .int()
    .min(15)
    .max(600)
    .default(180),
});

const result = environmentSchema.safeParse(
  process.env,
);

if (!result.success) {
  console.error(
    'Invalid server environment configuration:',
    result.error.flatten().fieldErrors,
  );

  throw new Error(
    'The server environment configuration is invalid.',
  );
}

const orcid = resolveOrcidRuntimeConfig({
  environment: result.data.ORCID_ENVIRONMENT,
  legacyBaseUrl: result.data.ORCID_BASE_URL,
});

const orcidCredentials = resolveOrcidCredentialProfile({
  deploymentMode: result.data.DEPLOYMENT_MODE,
  personalClientId: result.data.ORCID_CLIENT_ID,
  personalClientSecret: result.data.ORCID_CLIENT_SECRET,
  personalRedirectUri: result.data.ORCID_REDIRECT_URI,
  institutionalClientId: result.data.INSTITUTIONAL_ORCID_CLIENT_ID,
  institutionalClientSecret: result.data.INSTITUTIONAL_ORCID_CLIENT_SECRET,
  institutionalRedirectUri: result.data.INSTITUTIONAL_ORCID_REDIRECT_URI,
  institutionalApiType: result.data.INSTITUTIONAL_ORCID_API_TYPE,
});

validateOrcidDeployment({
  environment: orcid.environment,
  nodeEnv: result.data.NODE_ENV,
  clientId: orcidCredentials.clientId,
  clientSecret: orcidCredentials.clientSecret,
  redirectUri: orcidCredentials.redirectUri,
  frontendOrigin: result.data.FRONTEND_ORIGIN,
});

export const env = {
  ...result.data,
  EUROOFFICE_ENABLED: Boolean(result.data.EUROOFFICE_URL && result.data.EUROOFFICE_JWT_SECRET),
  ORCID_ENVIRONMENT: orcid.environment,
  ORCID_BASE_URL: orcid.baseUrl,
  ORCID_CLIENT_ID: orcidCredentials.clientId,
  ORCID_CLIENT_SECRET: orcidCredentials.clientSecret,
  ORCID_REDIRECT_URI: orcidCredentials.redirectUri,
  ORCID_CREDENTIAL_SOURCE: orcidCredentials.source,
  ORCID_API_TYPE: orcidCredentials.apiType,
};
