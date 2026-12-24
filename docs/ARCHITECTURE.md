# Architecture

## Shape

One Node.js process serves everything. It runs Fastify for the HTTP API and the built React app, Socket.IO for realtime, and SQLite as a single file. There is no external service, queue or cache. This shape is deliberate: a clinic PC can run it, back it up by copying one file, and recover it by restarting one program.

```
phones / reception PC / doctor PC / TV  ──HTTP + WebSocket──▶  Node (Fastify + Socket.IO)
                                                                 │
                                                                 ├─ SQLite (data/queueless.db, WAL)
                                                                 └─ optional: Ollama on localhost
```

| Path | Contents |
|---|---|
| `server/db.ts` | Schema and migrations (`PRAGMA user_version`) |
| `server/queue.ts` | Queue engine: token creation, state machine, call-next, estimates |
| `server/estimate.ts` | Pure wait-time model |
| `server/appointments.ts` | Slots, booking, reschedule, check-in |
| `server/analytics.ts` | Reports computed from real timestamps, plus CSV |
| `server/maintenance.ts` | Day close-out, retention, backup/restore |
| `server/ai.ts` | Optional Ollama RAG and read-only operations tools |
| `server/auth.ts` | scrypt passwords, sessions, role permissions |
| `server/routes.ts` | Every endpoint, validated with zod |
| `server/views.ts` | Response shapes, including the PII-free public views |
| `web/src/public` | Patient pages and the TV display |
| `web/src/staff` | Staff app |

## Data model (main tables)

- `businesses` (slug, timezone, settings JSON), plus `users`, `sessions` (sha256 of token), `services` (prefix, avg minutes, walk-in/online/appointment flags, slot length and capacity, max queue), `counters` and `counter_services`, `operating_hours` (per weekday, with an optional break), `holidays`.
- `token_sequences (business, service, date) → last_number` gives daily numbering per service (A-001, A-002…).
- `tokens`:
  - identity: `public_id` (unguessable, used in patient URLs), `code`, `status`, `source` (walkin/online/appointment)
  - ordering: `priority` with `priority_reason`, `queue_at` (the ordering time)
  - service: `counter_id`, `served_by`, `call_count`
  - contact: an optional name and phone, deleted by retention/erase
  - timestamps: created, called, started, completed
- `appointments`: date, slot, `slot_at`, status booked/checked_in/completed/cancelled/no_show, linked `token_id`.
- `events` is an append-only audit and queue log: actor, action, from/to status, detail.
- `documents` and `doc_chunks` (with embedding BLOBs) are used only by the optional AI.

Every query is scoped by `business_id`. Several businesses can share one server (`QL_ALLOW_SIGNUP=1`).

## Queue state machine

```
waiting ──call──▶ called ──start──▶ serving ──complete──▶ completed
   │  ▲             │ recall↺           │
   │  └─requeue─ skipped ◀──skip────────┘(from waiting/called)
   └──── cancel / no_show (from waiting, called, skipped)
transfer: change service/counter (a serving token goes back to called)
prioritize: waiting only, needs a reason, staff only
```

- Every transition is an optimistic `UPDATE … WHERE id=? AND status=?` inside a transaction. If two staff act on the same token, exactly one wins and the other gets a 409 and a fresh view.
- A partial unique index `tokens(counter_id) WHERE status IN ('called','serving')` makes it impossible in the database for a counter to hold two patients. "Call next" runs under `BEGIN IMMEDIATE`, so two counters can never take the same token.
- Token numbers come from `INSERT … ON CONFLICT DO UPDATE SET last_number = last_number + 1 RETURNING`, backed by `UNIQUE(business, service, date, number)`. This is tested with 4 separate OS processes joining at once.

**Ordering** is `priority DESC, queue_at ASC, id ASC`, so prioritised patients go first and everyone else is first-in-first-out. For appointment check-ins, `queue_at` is the slot time if the patient arrives early or within the grace period, so they keep their place. A patient who arrives later than the grace period is queued from arrival.

## Wait-time estimate

`estimateWait` in `server/estimate.ts` is a pure function and is unit-tested.

- It simulates list scheduling across the open counters that serve the service.
- Each counter is busy for the remaining time of its current patient. That is the average minus elapsed time, floored at 15% of the average, so an overrunning patient doesn't produce "0 min".
- Each patient ahead takes one average duration on whichever counter frees up first.
- Booked appointment slots due before the patient are added in. Breaks and closing time push the estimate forward. If the patient's turn would fall after closing, the estimate is flagged `beyondClose`.
- The **average duration** is a Bayesian blend of the configured minutes (weight 5) and the trimmed mean of the last 30 days' real service times. A new clinic starts on its own setting and the estimate drifts towards reality as data comes in.
- No counter open means "not started yet", not a made-up number.

## Realtime

- Socket.IO rooms are `pub:<business>` (public: patients, TV) and `staff:<business>` (joined using the session cookie).
- The server emits a small `changed` signal, plus `called {code, counter}` for the TV chime. Clients then refetch over HTTP. This keeps one source of truth and means a reconnecting client is never out of date.
- Clients also poll slowly as a fallback, show a "Reconnecting"/"Last updated" state, and cache the last view in localStorage so a phone that loses Wi-Fi still shows its token.

## Front end

The front end uses React 19, React Router 7, Tailwind 4, Recharts (the analytics chunk only) and lucide icons. QR codes are generated in the browser with `qrcode`. A small service worker caches the app shell (never API data) so pages open on a flaky network.

## Roadmap

Near term:
- HTTPS helper (local CA or Caddy recipe) so browser notifications work on phones.
- SMS/WhatsApp adapters behind a provider interface, as optional and paid by the clinic directly.
- Kiosk mode for a self-service token tablet, multi-language UI (Hindi, Tamil, Kannada…), and Bluetooth/ESC-POS thermal printing.

Later:
- Vertical templates (salon, auto service, government counters, repair shops). The engine is already domain-neutral: services, counters, priorities.
- Patient feedback after service, and staff rostering.
- Postgres option for very large multi-site deployments, and federation for chains.
