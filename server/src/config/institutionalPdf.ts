import { createPrivateKey, sign } from 'node:crypto';
import { z } from 'zod';

const euCountries = new Set('AT BE BG HR CY CZ DK EE FI FR DE GR HU IE IT LV LT LU MT NL PL PT RO SK SI ES SE'.split(' '));
const protocol = 'omi-institutional-pdf/1';

function providerOrigin(origin: string, frontend: string): boolean {
  const url = new URL(origin);
  const host = url.hostname;
  return url.protocol === 'https:' && origin === url.origin && url.port !== '0' &&
    host !== new URL(frontend).hostname.replace(/\.$/, '') && host !== 'studio.openmanuscript.org' &&
    host.length <= 253 && /\.[a-z]{2,63}$/.test(host) &&
    !/\.(localhost|local|localdomain|internal|lan|home|arpa)$/.test(host) &&
    host.split('.').every(label => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label) && !label.startsWith('xn--'));
}

/** Only an operator-reviewed exact snapshot can be authorized. Configuration
 * and revocation apply at restart. A missing input list permits discovery only.
 * Keep the private key and the digest set out of the public policy object. */
export function readInstitutionalPdfPolicy(environment: NodeJS.ProcessEnv) {
  const {
    DEPLOYMENT_MODE: mode, FRONTEND_ORIGIN: frontend = 'http://localhost:5173',
    STUDIO_INSTITUTIONAL_PDF_INSTITUTION_ID: institutionId, STUDIO_INSTITUTIONAL_PDF_ORIGIN: origin,
    STUDIO_INSTITUTIONAL_PDF_MEMBERSHIPS: memberships,
    STUDIO_INSTITUTIONAL_PDF_REGION: region, STUDIO_INSTITUTIONAL_PDF_APPROVED_INPUTS: inputs,
    STUDIO_INSTITUTIONAL_PDF_SIGNING_KEY: key,
  } = environment;
  if (mode !== 'institutional' || !institutionId || !z.uuid().safeParse(institutionId).success ||
      !origin || !region || !euCountries.has(region) || !key || key.length !== 64) return null;

  try {
    if (!providerOrigin(origin, frontend)) return null;
    const members = memberships?.split(',');
    if (!members?.length || members.length > 256 || members.some(value => !z.uuid().safeParse(value).success)) return null;
    const approved = inputs ? inputs.split(',') : [];
    if (approved.length > 256) return null;
    const bindings = new Set<string>();
    for (const entry of approved) {
      // A bare digest is unambiguous only for a single authorized membership.
      const fields = entry.split(':');
      const [member, digest] = fields.length === 1 && members.length === 1 ? [members[0], entry] : fields;
      if (fields.length > 2 || !member || !members.includes(member) || !digest || !/^[a-f0-9]{64}$/.test(digest)) return null;
      bindings.add(member + ':' + digest);
    }
    const signingKey = createPrivateKey({ key: Buffer.from(key, 'base64'), format: 'der', type: 'pkcs8' });
    if (signingKey.asymmetricKeyType !== 'ed25519' ||
        signingKey.export({ format: 'der', type: 'pkcs8' }).toString('base64') !== key) return null;

    const destination = Object.freeze({ protocol, origin, region });
    return Object.freeze({
      institutionId, destination,
      allowsMember: (membershipId: string) => members.includes(membershipId),
      issue(memberId: string, job: string, input: string, proof: string): string | null {
        if (!bindings.has(memberId + ':' + input)) return null;
        const iat = Math.floor(Date.now() / 1000);
        const message = JSON.stringify([protocol, origin, region, job, input, proof, iat]);
        return iat + '.' + sign(null, Buffer.from(message), signingKey).toString('base64url');
      },
    });
  } catch {
    // Invalid settings disable this optional operation without exposing them.
    return null;
  }
}
