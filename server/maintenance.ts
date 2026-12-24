import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import type { DB } from './db.ts';
import { parseSettings } from './settings.ts';
import { localParts } from './time.ts';
import { logEvent, type Business } from './queue.ts';

/**
 * Close yesterday's leftovers so counters are never blocked by a stale token and
 * today's queue starts clean. Runs at startup and every few minutes.
 * - waiting / called / skipped  -> cancelled (by system)
 * - serving                     -> completed with completed_at NULL (duration unknown, excluded from averages)
 * - booked appointments in the past -> no_show
 */
export function closeStaleDays(db: DB, now = Date.now()) {
  const businesses = db.prepare('SELECT * FROM businesses').all() as Business[];
  let closed = 0;
  for (const biz of businesses) {
    const today = localParts(now, biz.timezone).date;
    db.transaction(() => {
      const stale = db.prepare(`SELECT id, status, code FROM tokens WHERE business_id = ? AND date < ? AND status IN ('waiting','called','serving','skipped')`).all(biz.id, today) as { id: number; status: string; code: string }[];
      for (const t of stale) {
        const to = t.status === 'serving' ? 'completed' : 'cancelled';
        db.prepare(`UPDATE tokens SET status = ?, counter_id = NULL, closed_at = ?, cancelled_by = CASE WHEN ? = 'cancelled' THEN 'system' ELSE cancelled_by END WHERE id = ?`)
          .run(to, now, to, t.id);
        logEvent(db, { businessId: biz.id, actor: { type: 'system' }, action: 'token.auto_close', tokenId: t.id, from: t.status, to, detail: { code: t.code } });
        closed++;
      }
      const appts = db.prepare(`UPDATE appointments SET status = 'no_show', updated_at = ? WHERE business_id = ? AND date < ? AND status = 'booked'`).run(now, biz.id, today);
      closed += appts.changes;
    })();
  }
  return closed;
}

/** Anonymise contact details older than each business's retention window. Statistics are kept. */
export function applyRetention(db: DB, now = Date.now()) {
  let n = 0;
  for (const biz of db.prepare('SELECT id, settings FROM businesses').all() as { id: number; settings: string }[]) {
    const cutoff = now - parseSettings(biz.settings).retentionDays * 864e5;
    n += db.prepare(`UPDATE tokens SET customer_name = NULL, customer_phone = NULL, notes = NULL
      WHERE business_id = ? AND created_at < ? AND (customer_name IS NOT NULL OR customer_phone IS NOT NULL OR notes IS NOT NULL)`).run(biz.id, cutoff).changes;
    n += db.prepare(`UPDATE appointments SET customer_name = NULL, customer_phone = NULL, note = NULL
      WHERE business_id = ? AND slot_at < ? AND (customer_name IS NOT NULL OR customer_phone IS NOT NULL OR note IS NOT NULL)`).run(biz.id, cutoff).changes;
  }
  return n;
}

// ---- Backups -----------------------------------------------------------------
// Files: queueless-YYYYMMDD-HHMMSS.db (plain) or .db.enc (AES-256-GCM when QL_BACKUP_KEY is set).
// Encrypted layout: "QLB1" | salt(16) | iv(12) | tag(16) | ciphertext

const MAGIC = Buffer.from('QLB1');
const keyFrom = (pass: string, salt: Buffer) => crypto.scryptSync(pass, salt, 32);

export async function backup(db: DB, dir: string, passphrase?: string, keep = 14) {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15);
  const plain = path.join(dir, `queueless-${stamp}.db`);
  await db.backup(plain); // SQLite online backup: consistent even while the app is writing
  let file = plain;
  if (passphrase) {
    const salt = crypto.randomBytes(16), iv = crypto.randomBytes(12);
    const c = crypto.createCipheriv('aes-256-gcm', keyFrom(passphrase, salt), iv);
    const body = Buffer.concat([c.update(fs.readFileSync(plain)), c.final()]);
    file = plain + '.enc';
    fs.writeFileSync(file, Buffer.concat([MAGIC, salt, iv, c.getAuthTag(), body]), { mode: 0o600 });
    fs.rmSync(plain);
  } else {
    fs.chmodSync(plain, 0o600);
  }
  const all = listBackups(dir);
  for (const old of all.slice(keep)) fs.rmSync(path.join(dir, old.name));
  return file;
}

export function listBackups(dir: string) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).filter((f) => /^queueless-.*\.db(\.enc)?$/.test(f))
    .map((name) => ({ name, size: fs.statSync(path.join(dir, name)).size, mtime: fs.statSync(path.join(dir, name)).mtimeMs }))
    .sort((a, b) => b.name.localeCompare(a.name));
}

/** Returns plain SQLite bytes from a backup file (decrypting if needed). */
export function readBackup(file: string, passphrase?: string): Buffer {
  const buf = fs.readFileSync(file);
  if (!file.endsWith('.enc')) return buf;
  if (!passphrase) throw new Error('This backup is encrypted. Set QL_BACKUP_KEY to the passphrase used when it was made.');
  if (!buf.subarray(0, 4).equals(MAGIC)) throw new Error('Not a QueueLess encrypted backup');
  const salt = buf.subarray(4, 20), iv = buf.subarray(20, 32), tag = buf.subarray(32, 48);
  const d = crypto.createDecipheriv('aes-256-gcm', keyFrom(passphrase, salt), iv);
  d.setAuthTag(tag);
  return Buffer.concat([d.update(buf.subarray(48)), d.final()]);
}

/**
 * Replace the live database with a backup. Run only while the server is stopped.
 * The current database is kept next to it as queueless.db.before-restore-<time>.
 */
export function restoreBackup(backupFile: string, dbFile: string, passphrase?: string) {
  const bytes = readBackup(backupFile, passphrase);
  if (bytes.subarray(0, 16).toString('latin1') !== 'SQLite format 3\0') throw new Error('Not a SQLite database');
  const tmp = `${dbFile}.restore-tmp`;
  fs.writeFileSync(tmp, bytes, { mode: 0o600 });
  const Database = createRequire(import.meta.url)('better-sqlite3');
  const check = new Database(tmp, { readonly: true });
  try {
    if (check.pragma('integrity_check', { simple: true }) !== 'ok') throw new Error('Backup failed the integrity check');
    check.prepare('SELECT COUNT(*) FROM businesses').get();
  } finally { check.close(); }
  let kept: string | null = null;
  if (fs.existsSync(dbFile)) {
    kept = `${dbFile}.before-restore-${Date.now()}`;
    fs.renameSync(dbFile, kept);
  }
  for (const ext of ['-wal', '-shm']) fs.rmSync(dbFile + ext, { force: true });
  fs.renameSync(tmp, dbFile);
  return { restored: dbFile, previous: kept };
}
