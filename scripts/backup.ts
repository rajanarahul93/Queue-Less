// Usage: npm run backup   (works while the server is running; SQLite online backup)
import path from 'node:path';
import { openDb } from '../server/db.ts';
import { backup } from '../server/maintenance.ts';

const dataDir = path.resolve(process.env.QL_DATA_DIR ?? 'data');
const db = openDb(path.join(dataDir, 'queueless.db'));
console.log(`Backup written: ${await backup(db, path.join(dataDir, 'backups'), process.env.QL_BACKUP_KEY || undefined)}`);
db.close();
