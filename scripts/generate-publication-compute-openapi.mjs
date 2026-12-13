import { writeFileSync } from 'node:fs';
import { publicationComputeOpenApi } from '../server/dist/contracts/publicationComputeOpenApi.js';

writeFileSync(new URL('../docs/api/publication-compute-v1.openapi.json', import.meta.url),
  JSON.stringify(publicationComputeOpenApi(), null, 2) + '\n');
