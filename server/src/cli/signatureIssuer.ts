import { prisma } from '../lib/prisma.js';
import { getSignatureIssuerDescriptor, manageIssuer } from '../signatures/publicationSignatureCrypto.js';

const [action, keyId] = process.argv.slice(2);
try {
  if ((action === 'rotate' || action === 'revoke') && keyId) {
    await manageIssuer({ action, keyId });
  } else if (action !== 'show') {
    throw Error('Use show, rotate <active-key-id> or revoke <key-id>.');
  }
  const { issuer, keyId: active, fingerprint } = await getSignatureIssuerDescriptor();
  console.log(JSON.stringify({ issuer, active, fingerprint }));
} finally { await prisma.$disconnect(); }
