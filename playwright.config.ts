import { defineConfig } from '@playwright/test';
import os from 'node:os';
import path from 'node:path';

const dataDir = path.join(os.tmpdir(), `ql-e2e-${Date.now()}`);

export default defineConfig({
  testDir: 'e2e',
  timeout: 60_000,
  workers: 1,
  use: { baseURL: 'http://localhost:3100', trace: 'retain-on-failure' },
  webServer: {
    command: 'npx vite build && npx tsx server/index.ts',
    url: 'http://localhost:3100/api/health',
    env: { PORT: '3100', QL_DATA_DIR: dataDir, QL_BACKUP_HOURS: '0', QL_ALLOW_SIGNUP: '1' },
    reuseExistingServer: !!process.env.E2E_EXISTING, // set to test an already-running deployment on :3100
    timeout: 120_000,
  },
});
