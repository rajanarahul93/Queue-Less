# Security, privacy and known limitations

## What QueueLess stores

- **Patients:** a token or appointment with a name and phone (required by default when patients join or book online; optional at reception; each clinic can switch the requirement off in Settings → Queue rules), the service, timestamps, and an optional staff note.
- **Not stored:** diagnoses, prescriptions, medical history or any medical record. The staff note field is labelled for operational notes only, and staff should be trained not to put clinical details in it.
- **Staff:** name, email, role, and a scrypt password hash (N=32768, random salt).
- **Audit log:** who did what, and when, to which token, appointment or setting.

## Controls

- **Roles:** admin (owner), receptionist and staff/doctor, each with its own permissions. Every API checks permissions on the server, and the UI only hides what the server would refuse anyway. A test checks that a receptionist gets 403 on admin APIs.
- **Sessions:** a random 32-byte token in an `httpOnly`, `SameSite=Lax` cookie, marked `Secure` over HTTPS. Only its sha256 is stored. Sessions expire after 7 days and are revoked on password change, deactivation and reset.
- **Login:** limited to 10 attempts per 15 minutes per IP and email. Public join and booking are rate-limited per IP.
- **Validation:** every input is validated with zod at the API boundary, and SQL is always parameterised.
- **Headers:** CSP (`default-src 'self'`), `nosniff` and `no-referrer`.
- **CSV exports** neutralise spreadsheet formulas. Contact details are included only when the admin asks for them, and that export is logged.
- **Public pages and the TV** show token codes, service and counter only, never names or phone numbers. Patient links use unguessable 72-bit IDs, not sequential numbers.
- **Privacy tools:**
  - Retention: contact details are erased automatically after N days (default 90), keeping anonymous statistics.
  - Settings → Privacy: an admin can find a person by phone or name and erase their details on request. The erasure is logged.
- **Backups** are owner-only files (mode 0600), optionally encrypted with AES-256-GCM using a scrypt-derived key (`QL_BACKUP_KEY`). Only the owner of the first workspace can download them.
- **The AI never writes.** Its tools are read-only aggregate queries with validated arguments. There is no SQL and no shell. It talks only to the Ollama URL you configure, which by default is this machine. See [AI.md](AI.md).

## Legal

India's Digital Personal Data Protection Act 2023 (and its Rules) applies to clinics that collect names and phone numbers. QueueLess supports data minimisation (a clinic can make name and phone optional), purpose limitation (no medical data), retention and erasure, and an audit trail. **No legal compliance is claimed.** Each clinic is responsible for its own notice, consent and grievance process, and should take local legal advice.

## Known limitations

- **Plain HTTP on the LAN.** Anyone on the same network can see traffic. Use a staff-only network, or put HTTPS in front (see OPERATIONS.md). Browser notifications only work on HTTPS. On HTTP the token page falls back to sound and vibration, and only while it's open.
- **No push or SMS/WhatsApp** when the patient's page is closed. Those need paid gateways and are left out on purpose. They would be adapters added later.
- **Single process.** The rate limiter is in memory (it resets on restart and isn't shared). This is fine for one clinic server. Scaling out would need shared state.
- **AI search is brute force** over embeddings. This is fine up to a few thousand chunks. Document upload supports .txt, .md and .csv only; PDF and Word content must be pasted as text.
- **Not built:** two-factor login, password reset by email (an admin resets staff passwords), and offline queue *changes*. Phones show cached state offline, but staff actions need the server.
- **Server clock and timezone** drive all scheduling. Keep the server's clock synced (NTP).
- **Docker:** the image is tested to build and serve. Long-running production use in Docker has not been tested.
