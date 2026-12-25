# Database

QueueLess stores everything in one **SQLite** file (`queueless.db`), opened by the server with WAL mode, foreign keys on and a 5 s busy timeout ([server/db.ts](server/db.ts)).

## Schema

| Table | Holds |
|---|---|
| `businesses` | One row per clinic: name, slug, timezone, logo, settings (JSON) |
| `users`, `sessions` | Staff accounts (scrypt password hashes) and sign-in sessions |
| `services`, `counters`, `counter_services` | What is offered, the rooms/desks, and which room serves what |
| `operating_hours`, `holidays` | Opening times and closed days |
| `tokens`, `token_sequences` | Queue tokens and the per-service, per-day number counter |
| `appointments` | Booked slots |
| `events` | Audit log of every change |
| `documents`, `doc_chunks` | Files for the optional local AI assistant |

Indexes cover the queue (`tokens_queue`), appointment slots (`appt_slot`) and the audit log. `tokens_one_active_per_counter` is a unique index: a counter can never have two patients called at once. Full definitions: [server/db.ts](server/db.ts) and [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

**Concurrent token numbers:** every token is created inside an `IMMEDIATE` transaction, which takes SQLite's write lock first. Two joins at the same instant are handled one after the other, so numbers never repeat. Tested in `tests/` (concurrency) and the e2e double-booking race.

## Migrations

Migrations are a list in `server/db.ts`, applied in order on start-up and tracked with `PRAGMA user_version`. There is no separate command: starting the server migrates. Add new migrations at the end; never edit old ones. No demo data is seeded; the first clinic is created on the setup page.

## Where the file lives

| Host | Location | Survives a restart |
|---|---|---|
| Your own computer / Docker | `data/queueless.db` (Docker: the `./data` folder) | Yes |
| Render Free (live site) | Container disk, wiped on every restart, **plus** a copy in Supabase Postgres | Yes, via Supabase |

### The Supabase copy

When `DATABASE_URL` is set, the server ([server/cloudsave.ts](server/cloudsave.ts)):
- on start-up, if it has no local file, loads the latest copy from Supabase. If Supabase can't be reached it **refuses to start** rather than start empty and overwrite your data;
- checks every 5 s and, if anything changed, saves a gzip copy as row `latest` plus one row per day (kept 14 days);
- saves once more when Render stops it.

The copy is in table `queueless.snapshots`, in its own schema with row-level security on and no policies, so Supabase's public data API (the publishable key) cannot read it. A crash, as opposed to a normal stop, can lose up to the last 5 seconds.

## Looking at the data

Do it on a copy, read-only. Change data through the app so the audit log records it.

- Local or Docker: `sqlite3 -readonly data/queueless.db`, or open the file in DB Browser for SQLite.
- Live site: download a copy from Supabase (below) and open that.

Never put a database admin panel (phpMyAdmin, Adminer) on the internet: the tables hold patient names and phone numbers.

## Backup and restore

**Local / Docker:** Settings → Backups in the app (owner only), or automatic every `QL_BACKUP_HOURS`. Restore with `npm run restore -- <file>` while the server is stopped; see [docs/OPERATIONS.md](docs/OPERATIONS.md).

**Live site (Supabase):** the daily rows are your restore points. Supabase's free plan keeps no backups of its own.

Download a copy (needs `psql`; use the same connection string as Render):
```bash
psql "$DATABASE_URL" -Atc "select encode(data,'base64') from queueless.snapshots where name='latest'" | base64 -d | gunzip > queueless.db
```

Restore a day's copy on the live site, at a quiet time:
1. In Supabase → SQL Editor, run (use the date you want):
   ```sql
   update queueless.snapshots set data = d.data, bytes = d.bytes, saved_at = now()
   from (select data, bytes from queueless.snapshots where name = '2026-12-24') d where name = 'latest';
   ```
2. In Render, **Restart service**. The new container has no local file, so it loads `latest`.

Tested: a clinic was created, the server stopped, its disk deleted, the server restarted, and the clinic was back (`tests/cloudsave.test.ts` covers the same round trip).
