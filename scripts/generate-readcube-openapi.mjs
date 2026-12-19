import { writeFileSync } from 'node:fs';
import { readCubeOpenApi } from '../server/dist/contracts/readCubeOpenApi.js';

writeFileSync(new URL('../docs/api/readcube-v1.openapi.json', import.meta.url),
  JSON.stringify(readCubeOpenApi(), null, 2) + '\n');
