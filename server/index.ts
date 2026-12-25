import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildApp } from './app.ts';
import { cloudPool, loadSnapshot, startSaving } from './cloudsave.ts';
import { applyRetention, backup, closeStaleDays } from './maintenance.ts';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dataDir = path.resolve(process.env.QL_DATA_DIR ?? path.join(root, 'data'));
const port = Number(process.env.PORT ?? 3000);
const host = process.env.HOST ?? '0.0.0.0'; // all interfaces so phones on the clinic Wi-Fi can connect
const backupKey = process.env.QL_BACKUP_KEY || undefined;
const backupHours = Number(process.env.QL_BACKUP_HOURS ?? 6);

const dbFile = path.join(dataDir, 'queueless.db');
const pool = process.env.DATABASE_URL ? cloudPool(process.env.DATABASE_URL) : null;
// No local file means a fresh disk (Render restart): load the saved copy. If that fails, stop here,
// because starting empty and then saving would overwrite the clinic's data.
const restored = pool && !fs.existsSync(dbFile) ? await loadSnapshot(pool, dbFile) : false;

const { app, db } = await buildApp({
  dbFile,
  dataDir,
  webDist: path.join(root, 'dist'),
  allowSignup: process.env.QL_ALLOW_SIGNUP === '1',
  backupKey,
  logger: true,
});

if (pool) app.log.info({ restored }, 'database is saved to Postgres');
const cloud = pool ? startSaving(db, pool, app.log) : null;

const housekeeping = () => {
  try {
    const closed = closeStaleDays(db);
    const anonymised = applyRetention(db);
    if (closed || anonymised) app.log.info({ closed, anonymised }, 'housekeeping');
  } catch (e) { app.log.error(e, 'housekeeping failed'); }
};
housekeeping();
setInterval(housekeeping, 5 * 60_000).unref();

const doBackup = () => backup(db, path.join(dataDir, 'backups'), backupKey)
  .then((f) => app.log.info({ file: f }, 'backup written'))
  .catch((e) => app.log.error(e, 'backup failed'));
if (backupHours > 0) {
  setTimeout(doBackup, 60_000).unref();
  setInterval(doBackup, backupHours * 3600_000).unref();
}

for (const sig of ['SIGINT', 'SIGTERM'] as const) process.on(sig, async () => { await app.close(); await cloud?.flush(); process.exit(0); });

await app.listen({ port, host });
const { networkInterfaces } = await import('node:os');
const lan = Object.values(networkInterfaces()).flat().filter((n) => n && n.family === 'IPv4' && !n.internal).map((n) => `http://${n!.address}:${port}`);
app.log.info(`QueueLess is running. On this computer: http://localhost:${port}  On the local network: ${lan.join('  ') || '(no network found)'}`);
