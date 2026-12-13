/** Offline inventory. Run as the dedicated PDF worker, with its font and ICC settings. */
import { execFileSync } from 'node:child_process';
import { constants } from 'node:fs';
import { open } from 'node:fs/promises';
import { isAbsolute } from 'node:path';
import {
  parsePdfEnvironment, PDF_ENVIRONMENT_MAX_FAMILIES, PDF_ENVIRONMENT_PROTOCOL,
} from '../src/services/pdfEnvironmentProtocol.ts';

const usage = `Usage: node scripts/inspect-pdf-environment.mjs "Font Family" ["Another Family" ...]
       node scripts/inspect-pdf-environment.mjs --no-fonts
Run in the worker environment after compiling the PDF modules. Supply up to
${PDF_ENVIRONMENT_MAX_FAMILIES} exact family names. Only configured, SHA-256-pinned PRINT_ICC profiles
are included. Review the JSON on stdout before sharing it.`;

async function inspectFonts(families) {
  if (!families.length) return [];
  const requested = new Map(families.map(family => [family, new Set()]));
  if (requested.size !== families.length) throw new Error();
  const { buildPdfWorkerEnvironment } = await import('../server/dist/security/pdfWorkerEnvironment.js');
  // Iterate family aliases separately. No pattern matching, fallback lookup,
  // file names or user-supplied arguments reach the fontconfig command.
  const bytes = execFileSync('fc-list', ['--format=%{[]family{%{family}\t%{fontversion}\n}}'], {
    env: buildPdfWorkerEnvironment('vivliostyle'), stdio: ['ignore', 'pipe', 'pipe'],
    timeout: 10_000, killSignal: 'SIGKILL', maxBuffer: 2 * 1024 * 1024,
  });
  const rows = new TextDecoder('utf-8', { fatal: true }).decode(bytes).split('\n');
  if (rows.pop() !== '') throw new Error();
  for (const row of rows) {
    const [family, revision, extra] = row.split('\t');
    if (!family || revision === undefined || extra !== undefined) throw new Error();
    const versions = requested.get(family);
    if (!versions) continue;
    if (!/^\d{0,10}$/.test(revision)) throw new Error();
    versions.add(revision === '' ? 0 : Number(revision));
    if (versions.size > 32) throw new Error();
  }
  return Array.from(requested, ([family, versions]) => {
    if (!versions.size) throw new Error();
    return { family, versions: [...versions].sort((a, b) => a - b) };
  });
}

async function inspectProfiles() {
  const profiles = [];
  for (const condition of ['fogra51', 'fogra52', 'fogra39', 'printer-cmyk']) {
    const key = 'PRINT_ICC_' + condition.toUpperCase().replaceAll('-', '_');
    const path = process.env[key], pin = process.env[key + '_SHA256'];
    if (!path && !pin) continue;
    if (!path || !isAbsolute(path) || !pin) throw new Error();
    // The small renderer-only build needs no press dependencies when there
    // are no profiles. Configured profiles must pass the real press checks.
    const { validatePressIcc } = await import('../server/dist/services/pressPdf.js');
    const file = await open(path, constants.O_RDONLY | constants.O_NONBLOCK);
    try {
      const stat = await file.stat();
      if (!stat.isFile() || stat.size < 132 || stat.size > 8 * 1024 * 1024) throw new Error();
      const bytes = Buffer.alloc(stat.size + 1);
      const { bytesRead } = await file.read(bytes, 0, bytes.length, 0);
      if (bytesRead !== stat.size) throw new Error();
      const sha256 = validatePressIcc(bytes.subarray(0, bytesRead), pin);
      // ICC stores the minor and bug-fix numbers in the two nibbles of byte 9.
      if (bytes.readUInt16BE(10) !== 0) throw new Error();
      const version = [bytes[8], bytes[9] >> 4, bytes[9] & 15].join('.');
      profiles.push({ condition, version, sha256 });
    } finally { await file.close(); }
  }
  return profiles;
}

async function main(args) {
  if (args.length === 1 && args[0] === '--help') return console.log(usage);
  const families = args.length === 1 && args[0] === '--no-fonts' ? [] : args;
  if (!args.length || families.length > PDF_ENVIRONMENT_MAX_FAMILIES ||
      families.some(name => !name || name.length > 128 || name.startsWith('--'))) {
    console.error(usage);
    process.exitCode = 2;
    return;
  }
  const { resolveRendererVersion, VIVLIOSTYLE_PDF_RENDERER } = await import('../server/dist/services/vivliostylePdfRenderer.js');
  const output = Buffer.from(JSON.stringify({
    protocol: PDF_ENVIRONMENT_PROTOCOL, renderer: VIVLIOSTYLE_PDF_RENDERER,
    rendererVersion: await resolveRendererVersion(), fonts: await inspectFonts(families),
    iccProfiles: await inspectProfiles(),
  }) + '\n');
  parsePdfEnvironment(output);
  process.stdout.write(output);
}

main(process.argv.slice(2)).catch(() => {
  // Native diagnostics and exceptions may contain private paths or settings.
  console.error('PDF environment check failed. Verify the renderer, selected font families and pinned printer profiles.');
  process.exitCode = 1;
});
