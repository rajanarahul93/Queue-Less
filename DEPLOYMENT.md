# Deployment

Live: **https://queue-less-pearl.vercel.app** (website) → **https://queueless-uncg.onrender.com** (server) → **Supabase Postgres** (saved copy of the database). Everything is on free plans.

```
phone / TV / reception ──► Vercel (React build, security headers)
                             │  /api and /socket.io forwarded, same address, so sign-in cookies stay first-party
                             ▼
                           Render Free (Docker: Fastify + Socket.IO + SQLite file)
                             │  loads on start, saves 5 s after changes
                             ▼
                           Supabase Postgres (table queueless.snapshots)
```

Why not GitHub Pages and MySQL: Pages can't forward `/api`, so staff sign-in would need third-party cookies, which Safari blocks. Free MySQL hosting has mostly ended (Aiven retired it in Dec 2026, PlanetScale has no free plan), and moving the app's 111 SQLite queries to a network database would be a rewrite. See [DATABASE.md](DATABASE.md).

## 1. Database: Supabase

1. Create a project on the Free plan. Pick the region closest to your Render service.
2. **Connect → Direct → Session pooler**: copy the string. Render's free servers can't reach Supabase's plain "direct" address (it is IPv6 only).
3. Put your database password in place of `[YOUR-PASSWORD]`. URL-encode characters like `@` (→ `%40`), `#` (→ `%23`), `/` (→ `%2F`).

The server creates its table itself on first start. Nothing else is needed.

## 2. Server: Render

Web Service from this GitHub repo, **Docker** runtime, Free plan, auto-deploy from `main`. Health check path: `/api/health`.

Environment (Render → Environment; see [.env.example](.env.example)):

| Variable | Value |
|---|---|
| `DATABASE_URL` | The Session pooler string from step 1 |
| `QL_SETUP_KEY` | Long random string (Render's Generate button) |
| `QL_PUBLIC_URL` | `https://queue-less-pearl.vercel.app` |
| `QL_TRUST_PROXY` | `1` |
| `QL_BACKUP_HOURS` | `0` (the container disk is wiped on restart; Supabase holds the copies) |

Start command is the Dockerfile's `npx tsx server/index.ts`. Secrets live only in Render; the website build contains none.

## 3. Website: Vercel

Import the repo, no framework preset. [vercel.json](vercel.json) sets the build (`npx vite build` → `dist`), forwards `/api` and `/socket.io` to the Render address, sends every other path to `index.html` (so refreshing `/t/...` works), caches `/assets` for a year and adds the security headers (CSP, nosniff, frame and referrer rules). If the Render address changes, update it in `vercel.json`.

Because browsers only ever talk to the Vercel address, no CORS is needed: the server's Socket.IO allows no other origins.

## 4. First-time setup

Open the website: it goes to `/setup`. Enter the clinic, the owner account and the `QL_SETUP_KEY` value.

## Free-plan behaviour

- **Render sleeps after 15 minutes** without visitors; the first visit after that takes about a minute while it wakes and loads the database from Supabase. Pages show the last saved copy meanwhile, and live updates fall back to polling.
- **Supabase pauses** a free project after about a week with no activity. The server then can't start; resume the project in the Supabase dashboard. Data is kept.
- One Render free service uses the whole monthly free allowance (750 hours) if kept awake.
- The server must stay at **one instance**: two would overwrite each other's saved copy.

## Updating

Every change goes branch → pull request → merge to `main`. Render and Vercel deploy `main` automatically. The old container saves once more when Render stops it, but deploy at a quiet time: a change made in the seconds while the old and new containers overlap can be lost.

## Self-hosting instead

`docker compose up -d` on any always-on computer keeps the database in `./data` with no Supabase needed. See [docs/OPERATIONS.md](docs/OPERATIONS.md).
