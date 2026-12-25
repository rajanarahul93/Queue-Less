# QueueLess

Self-hosted queue and appointment system for small clinics, diagnostic labs and consultation centres. It runs on a laptop, office PC or LAN server. It needs no paid services or API keys and has no recurring costs.

- **Patients** scan a QR code, join the queue or book a slot on their phone, and follow their token live. They don't need an app or an account.
- **Reception** issues walk-in tokens, manages the queue and appointments, and prints token slips.
- **Doctors/staff** call the next patient from their counter with one tap.
- **The waiting-room TV** shows now serving / up next, with a chime and a spoken announcement. It never shows names.
- **The owner** gets real analytics (waits, peaks, services, staff), CSV export, an audit log, privacy tools and backups.
- **Optional local AI** (via Ollama, on your own machine) answers questions from your SOPs and about your own numbers. Everything works without it.

## Live

- Website: https://queue-less-pearl.vercel.app (first visit after a quiet spell takes about a minute: free server waking up)
- Server: https://queueless-uncg.onrender.com, database copy kept in Supabase

How it's deployed: [DEPLOYMENT.md](DEPLOYMENT.md) · database, backups and restore: [DATABASE.md](DATABASE.md) · status: [DEPLOYMENT_CHECKLIST.md](DEPLOYMENT_CHECKLIST.md) · settings: [.env.example](.env.example)

## Quick start

You need Node.js 22 LTS (20.19+ also works).

```bash
npm install
```

```bash
npm run build
```

```bash
npm start
```

Open `http://localhost:3000`. The first visit runs the setup wizard. The server prints its LAN address (for example `http://192.168.1.12:3000`). Phones on the same Wi-Fi use that address, and so do the QR codes.

Docker alternative: `docker compose up -d --build`. Data goes in `./data`.

## Development

```bash
npm run dev:server
```

```bash
npm run dev:web
```

The web dev server runs on :5173 and proxies to :3000.

## Checks

```bash
npm run typecheck
```

```bash
npm test
```

```bash
npm run test:e2e
```

`npm test` runs the unit and integration tests: the queue engine, concurrency, appointments, security, backups and AI with a stub. `npm run test:e2e` runs the Playwright tests: patient phone, TV and counter in parallel browsers, an offline phone, a double-booking race, and receptionist permissions.

## Docs

| | |
|---|---|
| [docs/PRODUCT.md](docs/PRODUCT.md) | Problem, research, personas, journeys, scope |
| [docs/ONBOARDING.md](docs/ONBOARDING.md) | First day at a clinic, step by step |
| [docs/OPERATIONS.md](docs/OPERATIONS.md) | Install, LAN access, autostart, Docker, backup/restore, upgrades, settings |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | Design, schema, queue state machine, wait-time model, realtime, roadmap |
| [docs/SECURITY.md](docs/SECURITY.md) | Security, privacy, known limitations |
| [docs/AI.md](docs/AI.md) | Optional local AI with Ollama |
