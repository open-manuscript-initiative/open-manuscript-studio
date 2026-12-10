import { z } from 'zod';

const positiveId = z.number().int().positive();
const digest = z.string().regex(/^[0-9a-f]{64}$/);
const destination = z.object({
  issueId: positiveId,
  contextId: positiveId,
  installationId: z.string().min(1).max(255),
  locale: z.string().min(1).max(32),
});
const base = destination.extend({ manuscriptId: z.string().min(1).max(128) });
export const issuePdfRequest = z.discriminatedUnion('action', [
  base.extend({ action: z.literal('inspect') }).strict(),
  base.extend({
    action: z.literal('transfer'), expectedState: digest, confirmed: z.literal(true),
    artifactBase64: z.string().min(1).max(44739244), fileName: z.string().min(1).max(255),
    build: z.object({ id: z.string(), output: z.object({ digest: z.object({ value: digest }).passthrough() }).passthrough() }).passthrough(),
  }).strict(),
]);
export type IssuePdfRequest = z.infer<typeof issuePdfRequest>;
const reply = destination.extend({ protocol: z.enum(['omi-issue-pdf/1', 'omi-issue-html/1']), published: z.literal(false) });
const inspection = reply.extend({ state: digest });
const receipt = reply.extend({ issueGalleyId: positiveId, issueFileId: positiveId, sha256: digest, buildId: z.string() });

export function issueGalleyResponseSchema(format: 'pdf' | 'html') {
  const protocol = z.literal(`omi-issue-${format}/1`);
  return z.union([inspection.extend({ protocol }), receipt.extend({ protocol })]);
}
export const issuePdfResponse = issueGalleyResponseSchema('pdf');
export const issueHtmlResponse = issueGalleyResponseSchema('html');

export function verifyIssuePdfResponse(input: IssuePdfRequest, raw: unknown, format: 'pdf' | 'html' = 'pdf') {
  const target = reply.parse(raw);
  if (target.protocol !== `omi-issue-${format}/1` || target.issueId !== input.issueId || target.contextId !== input.contextId ||
      target.installationId !== input.installationId || target.locale !== input.locale) {
    throw new Error('OJS returned a different issue galley destination.');
  }
  if (input.action === 'inspect') return inspection.parse(raw);
  const result = receipt.parse(raw);
  if (result.sha256 !== input.build.output.digest.value || result.buildId !== input.build.id) {
    throw new Error('OJS returned a different issue galley.');
  }
  return result;
}
export type IssuePdfResponse = ReturnType<typeof verifyIssuePdfResponse>;
