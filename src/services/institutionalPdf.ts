import {
  INSTITUTIONAL_FILE, INSTITUTIONAL_INPUT_BYTES, INSTITUTIONAL_PROTOCOL,
  institutionalCapabilities, validInstitutionalRegion,
} from './institutionalPdfProtocol';
import { pdfAccess, privatePdfContext, privatePdfSnapshot, type PdfApproval } from './privatePdfSnapshot';
import {
  checkPdfCapabilities, providerOrigin, readPdfEnvironment, RemotePdfError, renderRemotePdf, type RemotePdfProgress,
} from './remotePdfJob';
import { validationSha256 } from './validationResponse';

export type InstitutionalPdfSession = Awaited<ReturnType<typeof prepareInstitutionalPdf>>;

async function inspectDestination(signal: AbortSignal, userId: string, current: () => void) {
  const policy = await pdfAccess(signal, { kind: 'institutional' });
  current();
  const { origin, region } = policy;
  if (Object.keys(policy).length !== 4 || policy.protocol !== INSTITUTIONAL_PROTOCOL || policy.userId !== userId ||
      typeof origin !== 'string' || providerOrigin(origin) !== origin || !validInstitutionalRegion(region)) {
    throw new RemotePdfError('authorization');
  }
  const capabilities = institutionalCapabilities(region);
  const digest = await checkPdfCapabilities(origin, capabilities, signal);
  current();
  const environment = await readPdfEnvironment(origin, capabilities, digest, signal);
  current();
  return Object.freeze({ origin, capabilities, environment });
}

// Destination and region come exclusively from the current institutional policy.
// No input, permit, approval or export handle can be produced by this check.
export async function inspectInstitutionalPdf(signal: AbortSignal) {
  const { userId, current } = privatePdfContext(signal, () => {});
  return inspectDestination(signal, userId, current);
}

export type InstitutionalPdfOffer = Awaited<ReturnType<typeof inspectInstitutionalPdf>>;

/** One immutable snapshot, one explicit opt-in, one attempt. Discovery does
 * not send the digest. The client never accepts a user-supplied destination. */
export async function prepareInstitutionalPdf(html: string, signal: AbortSignal, assertDocument: () => void) {
  const { userId, current, review, input, bytes } =
    await privatePdfSnapshot(html, INSTITUTIONAL_FILE, INSTITUTIONAL_INPUT_BYTES, signal, assertDocument);
  const { origin, capabilities, environment } = await inspectDestination(signal, userId, current);
  const { region } = capabilities;
  const { expiresAt, fresh, reviewCopy, consume } = review(origin, environment?.digest);
  return Object.freeze({
    origin, capabilities, input, bytes, expiresAt, reviewCopy, environment,
    async run(consent: PdfApproval, onProgress: (state: RemotePdfProgress) => void) {
      consume(consent);
      return renderRemotePdf({
        kind: 'institutional', html, region, approvedInput: input, expiresAt, environment,
        async authorize({ job }, active) {
          const nonce = crypto.getRandomValues(new Uint8Array(32));
          const proof = await validationSha256(nonce);
          fresh();
          const response = await pdfAccess(active, { kind: 'institutional', approval: { userId, origin, region, job, input, proof, approved: true } });
          fresh();
          const { permit } = response;
          if (Object.keys(response).length !== 1 || typeof permit !== 'string' ||
              !/^[1-9]\d{9}\.[A-Za-z0-9_-]{86}$/.test(permit)) throw new RemotePdfError('authorization');
          const age = Math.floor(Date.now() / 1000) - Number(permit.split('.')[0]);
          if (age < -5 || age >= 30) throw new RemotePdfError('authorization');
          return 'omipdf2_' + permit + '.' + Array.from(nonce, byte => byte.toString(16).padStart(2, '0')).join('');
        },
      }, origin, { signal, onProgress }, current);
    },
  });
}
