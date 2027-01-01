import { androidTestSignupRouter } from './routes/androidTestSignupRoutes.js';
import { studioFeedbackRouter } from './routes/studioFeedbackRoutes.js';
import { extensionRegistryRouter } from './routes/extensionRegistryRoutes.js';
import {apiCors} from './middleware/apiCors.js';
import express from 'express';
import helmet from 'helmet';

import { env } from './config/env.js';
import { cookieOriginGuard } from './middleware/cookieOriginGuard.js';
import {
  apiRateLimit,
  authRateLimit,
  integrationRateLimit,
} from './middleware/rateLimits.js';
import { createPrivacyRouter } from './routes/privacyRoutes.js';
import { createAccountDataService } from './services/accountDataService.js';
import { accountDataRepository } from './repositories/accountDataRepository.js';
import { loadPrivacyNotice } from './config/privacyNotice.js';
import { accountDeletionRouter } from './routes/accountDeletionRoutes.js';
import { agentReviewRouter } from './routes/agentReviewRoutes.js';
import { authRouter } from './routes/authRoutes.js';
import { passkeyRouter } from './routes/passkeyRoutes.js';
import { authorSignatureRouter } from './routes/authorSignatureRoutes.js';
import { centralAdminRouter } from './routes/centralAdminRoutes.js';
import { subscriptionRouter } from './routes/subscriptionRoutes.js';
import { cloudOAuthRouter } from './routes/cloudOAuthRoutes.js';
import { cloudRouter } from './routes/cloudRoutes.js';
import { collaborationPublicationRouter, collaborationRouter } from './routes/collaborationRoutes.js';
import { collaborationMessageRouter } from './routes/collaborationMessageRoutes.js';
import { editorReviewOverviewRouter } from './routes/editorReviewOverviewRoutes.js';
import { federatedAuthRouter } from './routes/federatedAuthRoutes.js';
import { healthRouter } from './routes/healthRoutes.js';
import { serverRegistryRouter } from './routes/serverRegistryRoutes.js';
import { historyArchivesRouter } from './routes/historyArchivesRoutes.js';
import { healthResearchRouter } from './routes/healthResearchRoutes.js';
import { researchDatabaseRouter } from './routes/researchDatabaseRoutes.js';
import { religiousTextsRouter } from './routes/religiousTextsRoutes.js';
import { studioModuleRouter } from './routes/studioModuleRoutes.js';
import { institutionAdminApiRouter } from './routes/institutionAdminApiRoutes.js';
import { institutionAdminAuthRouter } from './routes/institutionAdminAuthRoutes.js';
import { institutionalProfileRouter } from './routes/institutionalProfileRoutes.js';
import { integrationExecutionRouter } from './routes/integrationExecutionRoutes.js';
import { integrationRouter } from './routes/integrationRoutes.js';
import { linkedIdentityRouter } from './routes/linkedIdentityRoutes.js';
import { editorialProductionRouter } from './routes/editorialProductionRoutes.js';
import { nativeEditorialWorkflowRouter } from './routes/nativeEditorialWorkflowRoutes.js';
import {
  newsletterPublishingRouter,
  webPublicationV1Router,
} from './routes/newsletterPublishingRoutes.js';
import { ojsAssignmentRouter, ompAssignmentRouter } from './routes/ojsAssignmentRoutes.js';
import { ojsReviewRouter } from './routes/ojsReviewRoutes.js';
import { ompReviewRouter } from './routes/ompReviewRoutes.js';
import { ompNativeRouter } from './routes/ompNativeRoutes.js';
import { socialKeys } from './integrations/socialOAuth.js';
import { personalAuthRouter } from './routes/personalAuthRoutes.js';
import { githubAuthRouter } from './routes/githubAuthRoutes.js';
import { oidcProviderRouter } from './routes/oidcProviderRoutes.js';
import { orcidLinkStartRouter } from './routes/orcidLinkStartRoutes.js';
import { orcidOidcRouter } from './routes/orcidOidcRoutes.js';
import { pdfImportRouter } from './routes/pdfImportRoutes.js';
import { personalReferenceLibraryRouter } from './routes/personalReferenceLibraryRoutes.js';
import {
  peerReviewRouter,
  peerReviewV1Router,
} from './routes/peerReviewRoutes.js';
import { proofreadingRouter } from './routes/proofreadingRoutes.js';
import { publishingConnectionRouter } from './routes/publishingConnectionRoutes.js';
import { publicationVenueRouter } from './routes/publicationVenueRoutes.js';
import { pressValidationConnectionRouter, publicationPdfRouter } from './routes/publicationPdfRoutes.js';
import { publicationValidationRouter } from './routes/publicationValidationRoutes.js';
import { referenceManagerRouter } from './routes/referenceManagerRoutes.js';
import { readCubeRouter } from './routes/readCubeRoutes.js';
import { reviewManuscriptRouter } from './routes/reviewManuscriptRoutes.js';
import { editorialConnectorRouter } from './routes/editorialConnectorRoutes.js';
import { directSubmissionRouter, publicationArtifactRouter } from './routes/directSubmissionRoutes.js';
import { userIntegrationRouter } from './routes/userIntegrationRoutes.js';
import { transkribusRouter } from './routes/transkribusRoutes.js';
import { requireSession } from './middleware/requireSession.js';
import { createServerComputePolicyRouter } from './routes/serverComputePolicyRoutes.js';
import { createInstitutionalPdfRouter } from './routes/institutionalPdfRoutes.js';
import { createPersonalPdfRouter } from './routes/personalPdfRoutes.js';

export const app = express();

const allowedOrigins = new Set([
  new URL(env.FRONTEND_ORIGIN).origin,
  'tauri://localhost',
  'http://tauri.localhost',
  'https://tauri.localhost',
]);

app.disable('x-powered-by');
app.set('trust proxy', 1);
app.use(helmet());

app.use(apiCors(allowedOrigins));

// Apply controls before body parsing: unauthenticated large JSON requests
// must not consume the 25–140 MiB parser allocations before rate limiting.
app.use('/api/health', healthRouter);
app.use(apiRateLimit);
app.use('/api/auth', authRateLimit);
app.use('/api/v1/auth', authRateLimit);
app.use('/integrations', integrationRateLimit);
app.use(cookieOriginGuard(allowedOrigins));

app.use(createPersonalPdfRouter());
app.use(createInstitutionalPdfRouter());
// Do not pass the signing key to subprocesses launched later by the API.
delete process.env.STUDIO_INSTITUTIONAL_PDF_SIGNING_KEY;

// Policy refusal precedes every JSON/raw parser, even when a caller sends the
// wrong media type to a binary endpoint. Authentication still runs first.
app.use(createServerComputePolicyRouter(undefined, (successor) => {
  console.info('publication-compute-legacy-route', { successor });
}));

// Large document-parsing endpoints all require an authenticated session
// before allocating/parsing request bodies. The PKP service-authorized OMP
// revision callback below uses its own authentication and is intentionally
// excluded from this browser-session gate.
app.use('/api/integrations/connections/:connectionId/direct-submission', requireSession, express.json({ limit: '25mb' }));
app.use(['/api/v1/integrations/connections/:connectionId/issue-pdf', '/api/integrations/connections/:connectionId/issue-pdf'], requireSession, express.json({ limit: '48mb' }));
app.use(['/api/v1/integrations/connections/:connectionId/issue-html', '/api/integrations/connections/:connectionId/issue-html'], requireSession, express.json({ limit: '12mb' }));
app.use(['/api/v1/integrations/connections/:connectionId/publication-artifact', '/api/integrations/connections/:connectionId/publication-artifact'], requireSession, express.json({ limit: '48mb' }));
app.use(['/api/v1/native-editorial/production', '/api/native-editorial/production'], requireSession, express.json({ limit: '68mb' }));
app.use('/api/native-editorial/submissions', requireSession, express.json({ limit: '68mb' }));
app.use('/integrations/omp/native/author/:contextId/revision', express.json({ limit: '36mb' }));
app.use('/api/publication/render/pdf', requireSession, express.json({ limit: '64mb' }));
app.use('/api/publication/render/press', requireSession, express.json({ limit: '64mb' }));
app.use('/api/publication/newsletter', requireSession, express.json({ limit: '12mb' }));
app.use('/api/v1/publications/web', requireSession, express.json({ limit: '12mb' }));
app.use('/api/publication/validate/jats', requireSession, express.json({ limit: '7mb' }));
app.use('/api/references/library', requireSession, express.json({ limit: '8mb' }));
app.use('/api/collaboration/documents', requireSession, express.json({ limit: '140mb' }));
app.use(['/api/v1/modules/critical-text-edition/transkribus/jobs', '/api/modules/critical-text-edition/transkribus/jobs'], requireSession, express.json({ limit: '28mb' }));
app.use(['/api/reviews/assigned', '/api/reviews/assignments', '/api/reviews/ojs/assignments'], requireSession, express.json({ limit: '36mb' }));
app.use(express.json({ limit: '1mb' }));

app.get('/api', (_request, response) => {
  response.status(200).json({
    name: 'Open Manuscript Studio API',
    version: '0.1.0-alpha.1',
  });
});

// Central OMI's optional tester application endpoint (no Studio session required).
app.use('/api/public/android-test', express.urlencoded({extended: false, limit: '2kb'}), androidTestSignupRouter);
app.use('/api/v1/server-registry', serverRegistryRouter);
app.use('/api/server-registry', serverRegistryRouter); // Compatibility facade; identical policy and limits.
app.use('/api/v1', studioModuleRouter);
app.use('/api/v1', historyArchivesRouter);
app.use('/api/v1', religiousTextsRouter);
app.use('/api/v1', healthResearchRouter);
app.use('/api/v1', researchDatabaseRouter);
app.use('/api/auth', orcidOidcRouter);
app.use('/api/auth', oidcProviderRouter);
app.use(['/api/v1/auth/github', '/api/auth/github'], githubAuthRouter); // Shared legacy facade, state and rate limits.
for (const key of socialKeys) app.use('/api/v1/auth/social/' + key, personalAuthRouter(key));
app.use('/api/auth', federatedAuthRouter);
app.use('/api/auth', linkedIdentityRouter);
app.use('/api/auth', institutionAdminAuthRouter);
app.use('/api/auth', institutionalProfileRouter);
app.use('/api/auth', publicationVenueRouter);
app.use('/api/v1/auth', passkeyRouter);
app.use('/api/auth', passkeyRouter); // Compatibility facade; identical application handlers.
app.use('/api/auth', authRouter);
app.use('/api/central-admin', centralAdminRouter);
app.use('/api/subscriptions', subscriptionRouter);
app.use('/api/institution-admin', institutionAdminApiRouter);
const privacyRouter = createPrivacyRouter({
  notice: loadPrivacyNotice(env.OMI_PRIVACY_CONFIG_PATH),
  exportAccountOverview: createAccountDataService(accountDataRepository),
  onLegacyRequest: (route) => console.info('privacy-api-legacy-route', { route }),
});
app.use(['/api/v1', '/api'], privacyRouter); // Additive v1 and shared legacy facade.
app.use('/api/v1', studioFeedbackRouter);
app.use('/api', accountDeletionRouter);
app.use('/api', orcidLinkStartRouter);
app.use(['/api/v1', '/api'], authorSignatureRouter); // Canonical v1 and legacy routes share authorization and rate limits.
app.use('/api', cloudOAuthRouter);
app.use('/api', cloudRouter);
app.get('/api/collaboration/status', (_request, response) => {
  response.setHeader('Cache-Control', 'no-store');
  response.status(200).json({ enabled: env.MANUSCRIPT_COLLABORATION_ENABLED });
});
if (env.MANUSCRIPT_COLLABORATION_ENABLED) {
  app.use('/api/v1/collaboration', collaborationPublicationRouter);
  app.use('/api/collaboration', collaborationRouter);
  app.use('/api/collaboration/documents', collaborationMessageRouter);
}
app.use('/api', userIntegrationRouter);
app.use('/api', referenceManagerRouter);
app.use(['/api/v1', '/api'], readCubeRouter); // Shared handlers, including grant enforcement.
app.use('/api/v1', transkribusRouter);
app.use('/api', transkribusRouter); // Legacy compatibility facade.
app.use('/api', personalReferenceLibraryRouter);
app.use('/api/v1', editorialConnectorRouter, publicationArtifactRouter);
app.use('/api', directSubmissionRouter);
app.use('/api', agentReviewRouter);
app.use(['/api/v1', '/api'], extensionRegistryRouter); // Shared extension contract and legacy facade.
app.use('/api', integrationExecutionRouter); // Extension compatibility facade; shared handlers.
app.use(['/api/v1/native-editorial/production', '/api/native-editorial/production'], editorialProductionRouter);
app.use('/api/native-editorial', nativeEditorialWorkflowRouter);
app.use('/api', proofreadingRouter);
app.use('/api', publishingConnectionRouter);
app.use('/api/v1/publication', pressValidationConnectionRouter);
app.use('/api/publication', publicationPdfRouter);
app.use('/api/publication', newsletterPublishingRouter);
app.use('/api/v1/publications', webPublicationV1Router);
app.use('/api/publication', publicationValidationRouter);
app.use('/api/import', pdfImportRouter);
app.use('/api/reviews', peerReviewRouter);
app.use('/api/v1/reviews', peerReviewV1Router);
app.use('/api/reviews', reviewManuscriptRouter);
app.use('/api/reviews', editorReviewOverviewRouter);
app.use('/api/reviews', ojsAssignmentRouter);
app.use('/api/reviews', ompAssignmentRouter);
app.use('/integrations/ojs/review', ojsReviewRouter);
app.use('/integrations/omp/review', ompReviewRouter);
app.use('/integrations/omp/native', ompNativeRouter);
app.use('/integrations', integrationRouter);

app.use((_request, response) => {
  response.status(404).json({
    error: {
      code: 'NOT_FOUND',
      message: 'The requested API endpoint was not found.',
    },
  });
});
