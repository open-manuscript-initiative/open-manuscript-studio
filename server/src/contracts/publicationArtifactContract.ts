import { z } from 'zod';

const publicationArtifactFormatSchema = z.enum([
  'html',
  'jats',
  'pdf-print',
  'pdf-interactive',
  'epub',
]);
const request = z.object({
  manuscriptId: z.string().min(1).max(128),
  submissionId: z.number().int().positive(),
  publicationId: z.number().int().positive().optional(),
  locale: z.string().min(2).max(32).optional(),
  genreId: z.number().int().positive().optional(),
  format: publicationArtifactFormatSchema.optional(),
  mediaType: z.string().trim().min(1).max(128).optional(),
  fileName: z.string().trim().min(1).max(255).optional(),
  artifactBase64: z.string().min(1).max(46 * 1024 * 1024).optional(),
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

const completeArtifact = request.required({
  publicationId: true, genreId: true, locale: true, format: true, mediaType: true,
  fileName: true, artifactBase64: true, build: true,
});
export const publicationArtifactSchema = z.discriminatedUnion('action', [
  request.extend({ action: z.literal('inspect') }),
  completeArtifact.required({
    expectedContextId: true, expectedInstallationId: true, expectedWorkflowToken: true,
  }).extend({ action: z.literal('validate') }),
  completeArtifact.extend({ action: z.literal('transfer'), confirmed: z.literal(true) }),
]);

const id = z.number().int().positive();
const digest = z.string().regex(/^[a-f0-9]{64}$/);
const identity = {
  submissionId: id, publicationId: id, published: z.literal(false),
  installationId: z.string().optional(), contextId: id.optional(), issueId: id.nullable().optional(),
  chapterId: id.optional(), sourceChapterId: id.nullable().optional(), chapterPublicationFormatId: id.optional(),
};
const protocol = z.literal('omi-publication-artifact/1');
// A peer may omit the extension or speak a newer dialect. Only the bounded
// readJatsImageTransferCapability parser can enable native SVG for a write.
const imageTransfer = z.unknown().meta({ $ref: '#/components/schemas/JatsImageTransferCapability' }).optional();
const target = z.looseObject({
  ...identity, protocol, workflowToken: digest.optional(),
  locales: z.array(z.string()), genres: z.array(z.looseObject({ id })),
  formats: z.array(z.looseObject({ id: z.string(), available: z.boolean() })),
  nativeJats: z.looseObject({
    locale: z.string(), genreIds: z.array(id), imageUrlTemplate: z.string().optional(), imageTransfer,
  }).optional(),
  jatsImages: z.looseObject({ imageSet: digest, imageUrlTemplate: z.string(), imageTransfer }).optional(),
});
const output = {
  ...identity, format: publicationArtifactFormatSchema, mediaType: z.string(),
  artifactFileName: z.string(), buildId: z.string(), sha256: digest,
  jatsImageDigests: z.array(digest).max(100).optional(), jatsImageSet: digest.optional(),
};
const receipt = z.looseObject({
  ...output, protocol, provenanceVerified: z.literal(true), submissionFileId: id,
  nativeJatsFileId: id.optional(), galleyId: id.optional(), publicationFormatId: id.optional(),
});
const validation = z.looseObject({
  ...output, protocol: z.literal('omi-publication-artifact-validation/1'), validated: z.literal(true),
  installationId: z.string(), contextId: id, workflowToken: digest,
});
export const publicationArtifactResponse = z.union([
  z.strictObject({ target }), z.strictObject({ receipt }), z.strictObject({ validation }),
]);
export const publicationArtifactError = z.object({
  error: z.looseObject({ message: z.string(), code: z.string().optional() }),
});
