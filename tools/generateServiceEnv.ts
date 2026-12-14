/**
 * Generates infra/service-env.txt from the lists in server/serviceEnv.ts.
 *
 * Usage:
 *   npx tsx tools/generateServiceEnv.ts
 */

import fs from 'fs';
import path from 'path';

import { serviceEnvFile } from '../server/serviceEnv';

fs.writeFileSync(path.join(__dirname, '..', 'infra', 'service-env.txt'), serviceEnvFile());
