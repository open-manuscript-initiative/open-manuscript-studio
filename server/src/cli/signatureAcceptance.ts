import { signatureAcceptance } from '../signatures/providerAcceptance.js';

try {
  const { output, code } = await signatureAcceptance(process.argv.slice(2));
  process.stdout.write(output);
  process.exitCode = code;
} catch {
  // Avoid printing exceptions which may contain a private path or service URL.
  console.error('Signature acceptance check failed.');
  process.exitCode = 1;
}
