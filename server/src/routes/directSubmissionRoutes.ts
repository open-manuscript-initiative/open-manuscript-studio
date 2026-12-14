import { MAX_JATS_VALIDATION_BYTES, validateJats14ArticleAuthoring } from '../services/jatsValidator.js';
import { createHash } from 'node:crypto';
import { JatsImageTransferError, verifyNativeJatsImageTransfer } from '../services/jatsImageTransfer.js';
import { nativeClient, RemoteError } from '../integrations/publishing/nativePublishingClient.js';
import { decodeEpubCheckInput, validateEpubForPublication } from '../services/epubCheckGate.js';
import { editorialConnectorRouter } from './editorialConnectorRoutes.js';
import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../lib/prisma.js';
import { requireSession, type AuthenticatedRequest } from '../middleware/requireSession.js';
import { assertTrustedIntegrationUrl } from '../integrations/security/trustedRemoteUrl.js';
import { createRemoteSubmission, directSubmissionInput, finalizeRemoteSubmission, prepareRemoteSubmission, record, submissionDigest } from '../integrations/publishing/directSubmission.js';
import {
  resolvePersonalOjsCredential,
  resolvePersonalOmpCredential,
} from '../services/personalPublishingCredentialService.js';

export const directSubmissionRouter = Router();
directSubmissionRouter.use(editorialConnectorRouter);
const requestSchema = z.object({
  action: z.enum(['options', 'status', 'prepare', 'submit']),
  manuscriptId: z.string().min(1).max(128),
  apiKey: z.string().trim().min(1).max(4096).optional(),
  input: directSubmissionInput.optional(),
  digest: z.string().length(64).optional(),
  confirmed: z.literal(true).optional(),
});
function publicReceipt(row: { id: string; status: string; externalId: number | null; digest: string; baseUrl: string }) {
  return { id: row.id, status: row.status, externalId: row.externalId, digest: row.digest,
    url: row.externalId ? `${row.baseUrl}/authorDashboard/submission/${row.externalId}` : null };
}

const publicationArtifactFormatSchema = z.enum([
  'html',
  'jats',
  'pdf-print',
  'pdf-interactive',
  'epub',
]);
const publicationArtifactSchema = z.object({
  action: z.enum(['inspect', 'validate', 'transfer']),
  manuscriptId: z.string().min(1).max(128),
  submissionId: z.number().int().positive(),
  publicationId: z.number().int().positive().optional(),
  locale: z.string().min(2).max(32).optional(),
  genreId: z.number().int().positive().optional(),
  format: publicationArtifactFormatSchema.optional(),
  mediaType: z.string().trim().min(1).max(128).optional(),
  fileName: z.string().trim().min(1).max(255).optional(),
  artifactBase64: z.string().max(46 * 1024 * 1024).optional(),
  build: z.record(z.string(), z.unknown()).optional(),
  confirmed: z.literal(true).optional(),
  nativeJats: z.literal(true).optional(),
  jatsImageSet: z.string().regex(/^[a-f0-9]{64}$/).optional(),
  jatsImages: z.array(z.object({
    sha256: z.string().regex(/^[a-f0-9]{64}$/), fileName: z.string().min(1).max(180),
    mediaType: z.enum(['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/tiff', 'image/bmp', 'image/svg+xml']),
    contentBase64: z.string().min(4).max(32 * 1024 * 1024),
  })).min(1).max(100).optional(),
  expectedWorkflowToken: z.string().regex(/^[0-9a-f]{64}$/).optional(),
  expectedJournalId: z.number().int().positive().optional(),
  expectedIssueId: z.number().int().positive().optional(),
  expectedInstallationId: z.string().min(1).max(255).optional(),
  expectedContextId: z.number().int().positive().optional(),
  chapterId: z.number().int().positive().optional(),
  expectedSourceChapterId: z.number().int().positive().nullable().optional(),
  chapterPublicationFormatId: z.number().int().positive().optional(),
});

directSubmissionRouter.post('/integrations/connections/:connectionId/publication-artifact', requireSession, async (request: AuthenticatedRequest, response) => {
  response.setHeader('Cache-Control', 'no-store');
  const body = publicationArtifactSchema.safeParse(request.body);
  const id = z.string().uuid().safeParse(request.params.connectionId);
  if (!body.success || !id.success) {
    response.status(400).json({ error: { message: 'Invalid publication artifact request.' } });
    return;
  }

  const data = body.data;
  if ((data.jatsImageSet && (data.nativeJats || data.expectedContextId === undefined ||
      (data.action !== 'inspect' && data.format !== 'jats'))) ||
      (data.jatsImages && data.expectedContextId !== undefined && !data.jatsImageSet)) {
    response.status(400).json({ error: { message: 'OMP JATS images require an exact proof image set and scoped publication.' } }); return;
  }
  if (data.nativeJats && (data.action !== 'transfer' || data.format !== 'jats' || !data.expectedIssueId)) {
    response.status(400).json({ error: { message: 'A native JATS source requires an inspected article in a planned issue.' } }); return;
  }
  if (data.jatsImages && (data.action === 'inspect' || data.format !== 'jats' ||
      (!data.nativeJats && data.expectedContextId === undefined) ||
      data.jatsImages.reduce((n, image) => n + image.contentBase64.length, 0) > 32 * 1024 * 1024 + 400)) {
    response.status(400).json({ error: { message: 'Invalid native JATS image transfer.' } }); return;
  }
  const chapterScoped = data.chapterId !== undefined;
  if (chapterScoped ? (!data.expectedContextId || !data.expectedInstallationId || !data.publicationId ||
      data.expectedSourceChapterId === undefined || !data.chapterPublicationFormatId ||
      (data.action !== 'inspect' && (!data.expectedWorkflowToken || !['pdf-print', 'html', 'jats'].includes(data.format ?? '')))) :
      (data.expectedSourceChapterId !== undefined || data.chapterPublicationFormatId !== undefined)) {
    response.status(400).json({ error: { message: 'Exact chapter and native digital format identity required.' } }); return;
  }
  const matchesChapter = (value: Record<string, unknown>) => chapterScoped ?
    value.chapterId === data.chapterId && value.sourceChapterId === data.expectedSourceChapterId &&
    value.chapterPublicationFormatId === data.chapterPublicationFormatId : value.chapterId === undefined;
  if (data.action === 'validate' && data.expectedContextId === undefined) {
    response.status(400).json({ error: { message: 'Proof validation requires a bound OMP volume.' } });
    return;
  }
  if (data.expectedContextId !== undefined && (!data.expectedInstallationId || !data.publicationId ||
      (data.action !== 'inspect' && !data.expectedWorkflowToken))) {
    response.status(400).json({ error: { message: 'An exact OMP installation, press, publication and inspected workflow token are required.' } });
    return;
  }
  if (data.expectedIssueId !== undefined && (!data.expectedInstallationId || !data.publicationId ||
      (data.action === 'transfer' && !data.expectedWorkflowToken))) {
    response.status(400).json({ error: { message: 'An exact installation, issue, publication and inspected workflow token are required for issue transfer.' } });
    return;
  }
  if (
    data.action !== 'inspect' &&
    (
      (data.action === 'transfer' && !data.confirmed) ||
      !data.publicationId ||
      !data.genreId ||
      !data.locale ||
      !data.format ||
      !data.mediaType ||
      !data.fileName ||
      !data.artifactBase64 ||
      !data.build
    )
  ) {
    response.status(400).json({
      error: {
        message:
          'Confirm an inspected destination and provide a complete publication artifact with provenance.',
      },
    });
    return;
  }

  try {
    const connection = await prisma.userIntegration.findFirst({
      where: {
        id: id.data,
        userId: request.authUserId!,
        enabled: true,
        providerId: { in: ['ojs', 'omp'] },
      },
    });
    const configuredBase = record(connection?.config).baseUrl;
    if (!connection || typeof configuredBase !== 'string') {
      response.status(404).json({
        error: { message: 'Enabled OJS/OMP connection not found.' },
      });
      return;
    }

    if ((data.expectedContextId !== undefined && (connection.providerId !== 'omp' || data.expectedIssueId !== undefined)) ||
        (connection.providerId === 'omp' && data.expectedInstallationId !== undefined && data.expectedContextId === undefined)) {
      response.status(400).json({ error: { message: 'Exact volume transfer requires an OMP connection and press identity.' } });
      return;
    }
    if (data.expectedIssueId !== undefined && connection.providerId !== 'ojs') {
      response.status(400).json({ error: { message: 'Planned issue transfer requires an OJS connection.' } });
      return;
    }
    const journalEpub = connection.providerId === 'ojs' && data.format === 'epub';
    if ((journalEpub && (data.action !== 'transfer' || !data.expectedJournalId || !data.expectedInstallationId ||
        !data.expectedWorkflowToken || !data.publicationId)) || (data.expectedJournalId !== undefined && !journalEpub)) {
      response.status(400).json({ error: { message: 'Journal EPUB requires the inspected journal, installation, publication and workflow token.' } });
      return;
    }
    if (data.action !== 'inspect' && data.format === 'epub' &&
        (data.mediaType !== 'application/epub+zip' || !data.fileName?.toLowerCase().endsWith('.epub'))) {
      response.status(400).json({ error: { message: 'Invalid EPUB artifact media type or filename.' } });
      return;
    }
    const platform = connection.providerId === 'omp' ? 'OMP' : 'OJS';
    const baseUrl = (
      await assertTrustedIntegrationUrl(configuredBase, configuredBase)
    ).toString().replace(/\/+$/, '');
    const credential =
      connection.providerId === 'omp'
        ? await resolvePersonalOmpCredential(request.authUserId!, baseUrl)
        : await resolvePersonalOjsCredential(request.authUserId!, baseUrl);
    if (!credential) {
      response.status(400).json({
        error: {
          message:
            `Save a personal ${platform} API key for this installation in Account → Personal profile first.`,
        },
      });
      return;
    }

    if (data.action !== 'inspect' && data.format === 'epub') {
      let bytes: Buffer;
      try {
        const output = record(data.build?.output);
        bytes = decodeEpubCheckInput(data.artifactBase64!, record(output.digest).value);
        if (output.byteLength !== bytes.byteLength || output.format !== 'epub' ||
            output.mediaType !== data.mediaType || output.fileName !== data.fileName) throw new Error('Unbound output.');
      } catch {
        response.status(422).json({ error: { message: 'EPUB bytes do not match the publication build.' } });
        return;
      }
      try {
        const checked = await validateEpubForPublication(bytes, request.authUserId!);
        if (!checked.valid) {
          response.status(422).json({ error: { message: 'EPUBCheck rejected the publication. Correct errors/warnings before transfer.', codes: checked.codes } });
          return;
        }
      } catch {
        response.status(503).json({ error: { message: 'The isolated EPUBCheck validator is unavailable. No EPUB was transferred.' } });
        return;
      }
    }
    const ompJats = connection.providerId === 'omp' && data.action !== 'inspect' && data.format === 'jats' && data.expectedContextId !== undefined;
    if (data.nativeJats || ompJats) {
      const encoded = data.artifactBase64!;
      if (encoded.length > Math.ceil(MAX_JATS_VALIDATION_BYTES / 3) * 4) {
        response.status(422).json({ error: { message: 'JATS XML exceeds the validation size limit.' } }); return;
      }
      const bytes = Buffer.from(encoded, 'base64');
      const xml = bytes.toString('utf8');
      const output = record(data.build?.output);
      if (bytes.toString('base64') !== encoded || !Buffer.from(xml, 'utf8').equals(bytes) ||
          output.byteLength !== bytes.byteLength || output.format !== 'jats' || output.mediaType !== 'application/xml' ||
          data.mediaType !== 'application/xml' || output.fileName !== data.fileName ||
          record(output.digest).algorithm !== 'sha256' || record(output.digest).value !== createHash('sha256').update(bytes).digest('hex') ||
          !(await validateJats14ArticleAuthoring(xml)).valid) {
        response.status(422).json({ error: { message: 'The native JATS source must match its build and contain valid UTF-8 JATS 1.4 Article Authoring XML.' } }); return;
      }
    }
    if (journalEpub || data.nativeJats) {
      const inspected = record(await nativeClient(baseUrl, credential.apiKey)('POST', 'omi-integration/publication-artifact', {
        action: 'inspect', manuscriptId: data.manuscriptId, submissionId: data.submissionId, publicationId: data.publicationId,
        expectedInstallationId: data.expectedInstallationId, expectedIssueId: data.expectedIssueId,
      }));
      const size = record(data.build?.output).byteLength;
      const native = record(inspected.nativeJats);
      if (inspected.protocol !== 'omi-publication-artifact/1' || inspected.published !== false ||
          (journalEpub && inspected.contextId !== data.expectedJournalId) || inspected.installationId !== data.expectedInstallationId ||
          inspected.submissionId !== data.submissionId || inspected.publicationId !== data.publicationId ||
          inspected.issueId !== (data.expectedIssueId ?? null) || inspected.workflowToken !== data.expectedWorkflowToken ||
          (data.jatsImages && typeof native.imageUrlTemplate !== 'string') ||
          (data.nativeJats && (native.locale !== data.locale ||
            !Array.isArray(native.genreIds) || !native.genreIds.includes(data.genreId))) ||
          !Array.isArray(inspected.formats) || !inspected.formats.some(value => {
            const cap = record(value);
            return cap.id === data.format && cap.mediaType === (journalEpub ? 'application/epub+zip' : 'application/xml') && cap.available === true &&
              typeof cap.maxBytes === 'number' && typeof size === 'number' && cap.maxBytes >= size;
          })) {
        response.status(409).json({ error: { message: 'OJS journal, publication, workflow or file capability changed. Inspect again.' } });
        return;
      }
      if (data.nativeJats && (data.jatsImages || typeof native.imageUrlTemplate === 'string')) {
        try {
          verifyNativeJatsImageTransfer(data.jatsImages ?? [], Buffer.from(data.artifactBase64!, 'base64').toString('utf8'),
            native.imageUrlTemplate, baseUrl, native.imageTransfer);
        } catch (error) {
          if (!(error instanceof JatsImageTransferError)) throw error;
          response.status(error.status).json({ error: { message: error.message } });
          return;
        }
      }
    }
    // Older OMP plugins ignore unknown request fields. Never send a proof to
    // them before an independently verified, matching native inspection.
    if (data.action !== 'inspect' && data.expectedContextId !== undefined) {
      const inspected = record(await nativeClient(baseUrl, credential.apiKey)(
        'POST', 'omi-integration/publication-artifact', {
          action: 'inspect', manuscriptId: data.manuscriptId,
          submissionId: data.submissionId, publicationId: data.publicationId,
          expectedInstallationId: data.expectedInstallationId, expectedContextId: data.expectedContextId,
          ...(data.jatsImageSet ? { jatsImageSet: data.jatsImageSet } : {}),
          ...(chapterScoped ? { chapterId: data.chapterId, expectedSourceChapterId: data.expectedSourceChapterId, chapterPublicationFormatId: data.chapterPublicationFormatId } : {}),
        },
      ));
      if (inspected.protocol !== 'omi-publication-artifact/1' || inspected.published !== false ||
          inspected.submissionId !== data.submissionId || inspected.publicationId !== data.publicationId ||
          inspected.installationId !== data.expectedInstallationId || inspected.contextId !== data.expectedContextId ||
          inspected.workflowToken !== data.expectedWorkflowToken || !matchesChapter(inspected)) {
        response.status(409).json({ error: { message: 'The native OMP publication target changed or does not support bound transfer. No proof was sent.' } });
        return;
      }
      if (ompJats) {
        const size = record(data.build?.output).byteLength;
        const images = record(inspected.jatsImages);
        if (!Array.isArray(inspected.locales) || !inspected.locales.includes(data.locale) ||
            !Array.isArray(inspected.genres) || !inspected.genres.some(value => record(value).id === data.genreId) ||
            !Array.isArray(inspected.formats) || !inspected.formats.some(value => {
              const cap = record(value);
              return cap.id === 'jats' && cap.mediaType === 'application/xml' && cap.available === true &&
                typeof cap.maxBytes === 'number' && typeof size === 'number' && cap.maxBytes >= size;
            }) || (data.jatsImages && (typeof images.imageUrlTemplate !== 'string' || images.imageSet !== data.jatsImageSet))) {
          response.status(409).json({ error: { message: 'OMP JATS proof or image capability changed. Prepare the proof again.' } });
          return;
        }
        if (data.jatsImages || typeof images.imageUrlTemplate === 'string') {
          try {
            verifyNativeJatsImageTransfer(data.jatsImages ?? [], Buffer.from(data.artifactBase64!, 'base64').toString('utf8'),
              images.imageUrlTemplate, baseUrl, images.imageTransfer);
          } catch (error) {
            if (!(error instanceof JatsImageTransferError)) throw error;
            response.status(error.status).json({ error: { message: error.message } });
            return;
          }
        }
      }
    }
    const result = record(
      await nativeClient(baseUrl, credential.apiKey)(
        'POST',
        'omi-integration/publication-artifact',
        data,
      ),
    );
    if (data.jatsImages && JSON.stringify(result.jatsImageDigests) !== JSON.stringify(data.jatsImages.map(image => image.sha256))) {
      throw new Error(platform + ' did not confirm the expected JATS images.');
    }
    if (data.jatsImageSet && ((data.jatsImages && result.jatsImageSet !== data.jatsImageSet) ||
        (data.action === 'inspect' && result.jatsImages && record(result.jatsImages).imageSet !== data.jatsImageSet))) {
      throw new Error('OMP did not confirm the exact JATS proof image set. Inspect before retrying.');
    }
    if (data.nativeJats && (!Number.isSafeInteger(result.nativeJatsFileId) || Number(result.nativeJatsFileId) < 1 ||
        result.publicationId !== data.publicationId || result.format !== 'jats' || result.mediaType !== 'application/xml' ||
        result.artifactFileName !== data.fileName || result.buildId !== data.build?.id ||
        result.sha256 !== record(record(data.build?.output).digest).value || result.provenanceVerified !== true || result.published !== false)) {
      throw new Error('OJS did not confirm the exact native JATS source and build. Inspect the publication before retrying.');
    }
    if (!matchesChapter(result) || (chapterScoped && data.action === 'transfer' && result.publicationFormatId !== data.chapterPublicationFormatId)) {
      throw new Error('OMP returned an incompatible chapter proof destination. Inspect before retrying.');
    }
    if (data.action === 'validate') {
      if (result.protocol !== 'omi-publication-artifact-validation/1' || result.validated !== true || result.published !== false ||
          result.installationId !== data.expectedInstallationId || result.contextId !== data.expectedContextId ||
          result.submissionId !== data.submissionId || result.publicationId !== data.publicationId ||
          result.workflowToken !== data.expectedWorkflowToken || result.format !== data.format ||
          result.artifactFileName !== data.fileName || result.buildId !== data.build?.id ||
          result.sha256 !== record(record(data.build?.output).digest).value) {
        throw new Error('OMP returned an incompatible proof validation result. No transfer was requested.');
      }
      response.json({ validation: result });
      return;
    }
    if (
      result.protocol !== 'omi-publication-artifact/1' ||
      result.submissionId !== data.submissionId
    ) {
      throw new Error(
        connection.providerId === 'omp'
          ? 'Update the OMP Studio Integration plugin to version 1.4.0.0 or newer.'
          : 'Update the OJS Studio Integration plugin to version 1.5.0.0 or newer.',
      );
    }

    if (data.expectedContextId !== undefined && (result.contextId !== data.expectedContextId ||
        result.installationId !== data.expectedInstallationId || result.publicationId !== data.publicationId ||
        result.published !== false ||
        (data.action === 'inspect' && (typeof result.workflowToken !== 'string' || !/^[a-f0-9]{64}$/.test(result.workflowToken))) ||
        (data.action === 'transfer' && (result.format !== data.format || result.provenanceVerified !== true ||
          result.buildId !== data.build?.id || result.sha256 !== record(record(data.build?.output).digest).value ||
          result.artifactFileName !== data.fileName || !Number.isSafeInteger(result.publicationFormatId) ||
          Number(result.publicationFormatId) < 1 || !Number.isSafeInteger(result.submissionFileId) || Number(result.submissionFileId) < 1 ||
          (result.unchanged !== true && (result.formatApproved !== false || result.formatAvailable !== false || result.proofViewable !== false)))))) {
      throw new Error('OMP returned a different or unsupported volume transfer result. Inspect the destination before retrying.');
    }
    if (data.expectedIssueId !== undefined && (result.issueId !== data.expectedIssueId ||
        result.publicationId !== data.publicationId ||
        (data.action === 'inspect' && result.installationId !== data.expectedInstallationId))) {
      throw new Error('OJS returned a different or unsupported issue transfer target. Update the OJS integration plugin and inspect again.');
    }
    if (data.action !== 'inspect' && data.format === 'epub' &&
        (result.publicationId !== data.publicationId || result.format !== 'epub' ||
          (journalEpub && (result.issueId !== (data.expectedIssueId ?? null) || !Number.isSafeInteger(result.galleyId) ||
            Number(result.galleyId) < 1 || result.artifactFileName !== data.fileName)) ||
          result.mediaType !== 'application/epub+zip' || result.provenanceVerified !== true ||
          result.published !== false || result.buildId !== data.build?.id ||
          result.sha256 !== record(record(data.build?.output).digest).value)) {
      throw new Error(platform + ' returned an incompatible EPUB proof receipt; inspect the destination before retrying.');
    }
    response.json(
      data.action === 'inspect' ? { target: result } : { receipt: result },
    );
  } catch (error) {
    const status =
      error instanceof RemoteError &&
      [403, 404, 409, 422].includes(error.status)
        ? error.status
        : 502;
    const message =
      error instanceof Error
        ? error.message
        : 'Publication artifact transfer failed.';
    response.status(status).json({ error: { message } });
  }
});

directSubmissionRouter.post('/integrations/connections/:connectionId/direct-submission', requireSession, async (request: AuthenticatedRequest, response) => {
  response.setHeader('Cache-Control', 'no-store');
  const body = requestSchema.safeParse(request.body);
  const connectionId = z.string().uuid().safeParse(request.params.connectionId);
  if (!body.success || !connectionId.success) {
    response.status(400).json({ error: { message: 'Invalid submission request.' } }); return;
  }
  const data = body.data;
  const connection = await prisma.userIntegration.findFirst({ where: {
    id: connectionId.data, userId: request.authUserId!, enabled: true, providerId: { in: ['ojs', 'omp'] },
  } });
  const configuredBase = record(connection?.config).baseUrl;
  if (!connection || typeof configuredBase !== 'string') {
    response.status(404).json({ error: { message: 'Publishing connection not found or disabled.' } }); return;
  }
  let baseUrl: string;
  try { baseUrl = (await assertTrustedIntegrationUrl(configuredBase, configuredBase)).toString().replace(/\/+$/, ''); }
  catch { response.status(400).json({ error: { message: 'The publishing connection must use an allowed public HTTPS URL.' } }); return; }
  const key = { userId: request.authUserId!, connectionId: connection.id, manuscriptId: data.manuscriptId };
  const where = { userId_connectionId_manuscriptId: key };
  let row = await prisma.directSubmission.findUnique({ where });
  if (data.action === 'status') {
    if (row?.status === 'SUBMITTING' && row.externalId && data.apiKey && row.baseUrl === baseUrl && row.updatedAt.getTime() < Date.now() - 2 * 60000) {
      try {
        const current = record(await nativeClient(baseUrl, data.apiKey)('GET', `submissions/${row.externalId}`));
        if (typeof current.submissionProgress === 'string') {
          await prisma.directSubmission.updateMany({ where: { id: row.id, status: 'SUBMITTING', updatedAt: row.updatedAt }, data: { status: current.submissionProgress === '' ? 'SUBMITTED' : 'READY' } });
          row = await prisma.directSubmission.findUnique({ where });
        }
      } catch { /* Keep the uncertain state until the destination can be checked. */ }
    }
    response.json({ receipt: row ? publicReceipt(row) : null }); return;
  }
  if (data.action === 'options') {
    try {
      const options = record(await nativeClient(baseUrl)('GET', 'omi-integration/submission-options'));
      if (options.protocol !== 'omi-direct-submission/1' || options.platform !== connection.providerId) throw new Error('Update the matching OMI publishing plugin to enable direct submissions.');
      response.json({ options });
    } catch (error) { response.status(502).json({ error: { message: error instanceof Error ? error.message : 'Unable to read submission requirements.' } }); }
    return;
  }
  if (!data.apiKey) { response.status(400).json({ error: { message: 'An author API key from the publishing system is required.' } }); return; }
  if (row && row.baseUrl !== baseUrl) { response.status(409).json({ error: { message: 'The destination URL has changed. Restore the original connection before continuing this submission.' } }); return; }
  const remote = nativeClient(baseUrl, data.apiKey);
  let acquired = false;
  try {
    if (data.action === 'prepare') {
      const input = data.input;
      if (!input || input.manuscriptId !== data.manuscriptId) throw new Error('A matching manuscript snapshot is required.');
      const omi = record(JSON.parse(input.omi));
      if (omi.id !== input.manuscriptId || !Array.isArray(omi.sections) || Buffer.from(input.docx, 'base64').subarray(0,4).toString('hex') !== '504b0304') throw new Error('Invalid OMI or DOCX manuscript file.');
      const options = record(await remote('GET', 'omi-integration/submission-options'));
      if (options.protocol !== 'omi-direct-submission/1' || options.platform !== connection.providerId || options.acceptingSubmissions !== true) throw new Error('The destination is not accepting direct submissions.');
      if (!Array.isArray(options.locales) || !options.locales.includes(input.locale)) throw new Error('Choose a supported submission language.');
      if (!Array.isArray(options.genres) || !options.genres.some((g) => record(g).id === input.genreId)) throw new Error('Choose a supported file component.');
      if (connection.providerId === 'ojs' && input.sectionId === null) throw new Error('Choose a journal section.');
      if (input.sectionId !== null && (!Array.isArray(options.sections) || !options.sections.some((s) => record(s).id === input.sectionId))) throw new Error('Choose an available section or series.');
      const digest = submissionDigest(input);
      row = await prisma.directSubmission.upsert({ where, update: {}, create: { ...key, baseUrl, digest } });
      const lock = await prisma.directSubmission.updateMany({ where: { id: row.id, OR: [
        { status: { in: ['NEW', 'REJECTED', 'FAILED', 'READY'] } },
        { status: 'PREPARING', externalId: { not: null }, updatedAt: { lt: new Date(Date.now() - 10 * 60000) } },
      ] }, data: { status: 'PREPARING' } });
      if (!lock.count) throw new Error('This submission is complete, busy, or has an uncertain creation result. Check its status before creating another submission.');
      acquired = true;
      row = await prisma.directSubmission.findUniqueOrThrow({ where: { id: row.id } });
      if (row.externalId === null) {
        await prisma.directSubmission.update({ where: { id: row.id }, data: { status: 'CREATING' } });
        try {
          const ids = await createRemoteSubmission(remote, connection.providerId, input);
          row = await prisma.directSubmission.update({ where: { id: row.id }, data: { ...ids, status: 'PREPARING' } });
        } catch (error) {
          await prisma.directSubmission.update({ where: { id: row.id }, data: { status: error instanceof RemoteError && error.status >= 400 && error.status < 500 ? 'REJECTED' : 'UNKNOWN' } });
          acquired = false;
          throw error;
        }
      }
      if (!row.externalId || !row.publicationId) throw new Error('The destination draft identifiers are unavailable.');
      await prepareRemoteSubmission(remote, { externalId: row.externalId, publicationId: row.publicationId }, input, row.digest !== digest);
      row = await prisma.directSubmission.update({ where: { id: row.id }, data: { status: 'READY', digest } });
    } else {
      if (!row || !row.externalId || !data.confirmed || row.digest !== data.digest) throw new Error('Prepare and confirm this manuscript snapshot before submitting.');
      if (row.status === 'SUBMITTED') { response.json({ receipt: publicReceipt(row) }); return; }
      const lock = await prisma.directSubmission.updateMany({ where: { id: row.id, digest: data.digest, OR: [
        { status: 'READY' }, { status: 'SUBMITTING', updatedAt: { lt: new Date(Date.now() - 2 * 60000) } },
      ] }, data: { status: 'SUBMITTING' } });
      if (!lock.count) throw new Error('The submission is not ready or is already being submitted.');
      await finalizeRemoteSubmission(remote, row.externalId);
      row = await prisma.directSubmission.update({ where: { id: row.id }, data: { status: 'SUBMITTED' } });
    }
    response.json({ receipt: publicReceipt(row) });
  } catch (error) {
    if (row && acquired) await prisma.directSubmission.updateMany({ where: { id: row.id, status: 'PREPARING' }, data: { status: 'FAILED' } });
    const latest = await prisma.directSubmission.findUnique({ where });
    response.status(409).json({ error: { message: error instanceof Error ? error.message : 'The submission could not be completed.' }, receipt: latest ? publicReceipt(latest) : null });
  }
});
