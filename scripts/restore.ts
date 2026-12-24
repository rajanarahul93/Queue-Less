// Usage (server stopped):  npm run restore -- data/backups/queueless-20260101-120000.db[.enc]
// Encrypted backups need QL_BACKUP_KEY set to the passphrase used when they were made.
import path from 'node:path';
import { restoreBackup } from '../server/maintenance.ts';

const file = process.argv[2];
if (!file) { console.error('Usage: npm run restore -- <backup file>'); process.exit(1); }
const dataDir = path.resolve(process.env.QL_DATA_DIR ?? 'data');
try {
  const r = await fetch(`http://localhost:${process.env.PORT ?? 3000}/api/health`, { signal: AbortSignal.timeout(1000) }).catch(() => null);
  if (r?.ok) { console.error('QueueLess is still running. Stop it first, then restore.'); process.exit(1); }
  const res = restoreBackup(path.resolve(file), path.join(dataDir, 'queueless.db'), process.env.QL_BACKUP_KEY || undefined);
  console.log(`Restored ${file} -> ${res.restored}`);
  if (res.previous) console.log(`The previous database was kept as ${res.previous}`);
} catch (e) {
  console.error(`Restore failed: ${(e as Error).message}`);
  process.exit(1);
}
