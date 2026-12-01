// Optional offline Studio evidence review. The caller supplies real raw
// files; do not generate or infer evidence from a local conversion receipt.
import { openSync, readSync, closeSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { reviewTransformation } from '../tests/fixtures/spec-340-contract/scripts/review-transformation-contract.mjs';

export { reviewTransformation as reviewStudioCanonicalExchange };

function readBounded(path, max) {
  const fd = openSync(path, 'r');
  try {
    const data = Buffer.alloc(max + 1);
    let offset = 0;
    while (offset < data.length) {
      const n = readSync(fd, data, offset, data.length - offset, null);
      if (!n) break;
      offset += n;
    }
    if (offset > max) throw new Error('RESOURCE_OR_INPUT_LIMIT');
    return data.subarray(0, offset);
  } finally { closeSync(fd); }
}

export function main(args) {
  if (args.length < 5 || args.length > 7 || args.slice(0, 5).includes('-')) {
    console.error('Usage: node scripts/review-studio-canonical-exchange.mjs PROFILE REQUEST RESULT SOURCE OPTIONS [OUTPUT|-] [LOSS_REPORT|-]');
    return 2;
  }
  try {
    const [profile, request, result, source, options, output, loss] = args;
    const jsonMax = 1024 * 1024, artifactMax = 4 * 1024 * 1024;
    const reviewed = reviewTransformation({
      profileBytes: readBounded(profile, jsonMax),
      requestBytes: readBounded(request, jsonMax),
      resultBytes: readBounded(result, jsonMax),
      sourceBytes: readBounded(source, artifactMax),
      optionsBytes: readBounded(options, jsonMax),
      ...(output && output !== '-' ? { outputBytes: readBounded(output, artifactMax) } : {}),
      ...(loss && loss !== '-' ? { lossReportBytes: readBounded(loss, jsonMax) } : {}),
    });
    console.log(JSON.stringify({ ...reviewed, commitAuthorized: false, certified: false }));
    return reviewed.outcome === 'invalid' ? 1 : 3;
  } catch {
    console.error('CANONICAL_REVIEW_INPUT_UNAVAILABLE_OR_LIMIT');
    return 2;
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) process.exitCode = main(process.argv.slice(2));
