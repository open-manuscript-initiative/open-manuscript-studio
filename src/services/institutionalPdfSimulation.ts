import { INSTITUTIONAL_FILE, institutionalCapabilities } from './institutionalPdfProtocol';
import { sample } from './institutionalPdfSample';
import { PdfComputeError, verifiedPdfProvider } from './pdfComputeProvider';

export const scenarios = ['success', 'membership', 'permission', 'corrupt'] as const;
export type Scenario = typeof scenarios[number];

// This local transport has no URL, authentication, session, or document input.
// The pre-rendered fixture goes through the same job and byte checks as live PDFs.
export function simulateInstitutionalPdf(scenario: Scenario, signal: AbortSignal) {
  signal.throwIfAborted();
  if (!scenarios.includes(scenario) || scenario === 'membership') throw new PdfComputeError('authorization');
  const capabilities = institutionalCapabilities('HU');
  const expiresAt = Date.now() + 120_000;
  let used = false;
  return Object.freeze({
    capabilities, expiresAt, input: sample.input,
    async approve(input: string) {
      signal.throwIfAborted();
      if (used || input !== sample.input || Date.now() >= expiresAt) throw new PdfComputeError('authorization');
      used = true;
      const provider = verifiedPdfProvider(capabilities.profile, () => signal.throwIfAborted(), async (body, binding) => {
        if (scenario === 'permission' || binding.input !== input || Date.now() >= expiresAt ||
            new TextEncoder().encode(body).length > capabilities.maxInputBytes) throw new PdfComputeError('authorization');
        const bytes = Uint8Array.from(atob(sample.pdf), char => char.charCodeAt(0));
        if (bytes.length > capabilities.maxOutputBytes) throw new PdfComputeError('size');
        if (scenario === 'corrupt') bytes[Math.floor(bytes.length / 2)] ^= 1;
        return new Response(bytes, { headers: {
          'Content-Type': capabilities.output, 'Content-Length': String(bytes.length),
          'X-OMI-Compute-Profile': capabilities.profile, 'X-OMI-Compute-Job': binding.job,
          'X-OMI-Compute-Input': binding.input, 'X-OMI-Compute-Output': sample.output,
          'X-OMI-PDF-Renderer': sample.renderer, 'X-OMI-PDF-Renderer-Version': sample.rendererVersion,
        } });
      });
      const { blob } = await provider.renderPdf(sample.html, INSTITUTIONAL_FILE, signal);
      signal.throwIfAborted();
      return Object.freeze({ blob, sha256: sample.output });
    },
  });
}
