# Deployment checklist

Status on 25 Dec 2026. ✅ done and tested · ⏳ waiting on the owner · ❌ not done

## Hosting
- ✅ Website on Vercel, auto-deploy from `main`: https://queue-less-pearl.vercel.app
- ✅ Server on Render Free (Docker), auto-deploy from `main`: https://queueless-uncg.onrender.com
- ✅ Same-address forwarding for `/api` and `/socket.io`; deep-link refresh works; no localhost in the build
- ✅ Hashed assets cached a year, Brotli, security headers (CSP, nosniff, frame, referrer)
- ✅ Live updates over Socket.IO (long-polling through Vercel)
- ✅ `/api/health` endpoint; JSON errors; 30 s request timeout
- ✅ Supabase save/restore code, tested against local Postgres (round trip, restart with wiped disk, refuses to start when Postgres is down)
- ⏳ Supabase database password reset (the old one was shared in a chat)
- ⏳ `DATABASE_URL` (Session pooler string) set in Render by the owner
- ❌ Live restart test with Supabase (after the step above)
- ❌ Render health check path set to `/api/health`

## Security
- ✅ Staff roles enforced on the server (owner/admin/receptionist); receptionist blocked from admin pages
- ✅ Patients only see their own token through an unguessable link; public data has no names or phones
- ✅ Input validated with Zod; all SQL parameterised
- ✅ scrypt password hashes; httpOnly, SameSite, Secure cookies
- ✅ Rate limits on sign-in and public joins/bookings
- ✅ Setup protected by `QL_SETUP_KEY`; no demo accounts or debug endpoints
- ✅ Supabase copy in a private schema with row-level security (publishable key can't read it)
- ⚠️ Supabase TLS is encrypted but the certificate isn't checked until `QL_DB_CA` is set
- ⚠️ Rate-limit IPs come from forwarded headers, which a client calling Render directly could fake
- No healthcare-regulation compliance is claimed; none has been assessed.

## Tested on the live site (earlier, before Supabase)
- ✅ Setup, staff sign-in, services, counters, opening hours
- ✅ Walk-in tokens, priority, multiple counters, call/serve/complete/no-show
- ✅ Online join (name and phone required), live position and wait, turn alert
- ✅ Booking, check-in, same-slot race (one 200, one 409), cancel
- ✅ Waiting-room TV (numbers only), QR codes pointing at the Vercel address
- ✅ Analytics, CSV export, audit log, privacy search and erase
- ✅ Phone-size layouts
- ✅ Stale data cleared when the server has lost a clinic
- ❌ Data surviving a Render restart (needs `DATABASE_URL`)

## Not available on free plans
- Always-on server (Render Free sleeps after 15 min; about 1 min to wake)
- Local AI assistant (needs Ollama and more memory than Render Free gives)
- More than one server instance
