# QueueLess — Product Requirements

## Problem
Patients at small clinics and diagnostic labs wait without knowing when they will be seen. Reception manages tokens on paper or a register, appointments collide with walk-ins, and the owner has no numbers about how the day went.

## What the research says (public sources, Dec 2026)
Short desk research, not primary research. Treat vendor claims as claims.

- Indian OPD products converge on the same core: **per-doctor token series** (e.g. `S01, S02`), walk-ins get a token at the desk, **appointment holders get their token when they check in**, and a **TV shows token numbers only** (opdly.com, taptitechnology.com, algonsolutions.com).
- Live "wait anywhere" status on the patient's phone is the headline feature; competitors deliver it over **WhatsApp on paid tiers** (opdly.com lists plans from ₹499/month + GST). QueueLess delivers the same via a **free web link / QR code** instead.
- A vendor blog states median waits in Indian private OPDs of roughly 25–50 minutes (nexopd.com) — unverified vendor figure.
- A peer-reviewed study found a queue management system reduced actual and perceived waiting time and improved satisfaction in an emergency waiting room (Bidari et al. 2021, PMC8464010).
- India's DPDP Act 2023 pushes purpose limitation, consent and retention limits for personal data, including at clinics and labs. QueueLess therefore collects the minimum (optional name, optional phone) and has retention + erasure. **No legal compliance is claimed.**

## Personas
| Persona | Needs | Hates |
|---|---|---|
| **Priya, receptionist** (40–80 patients/day) | Issue a token in 2 taps, see who's next per doctor, handle "where am I?" questions less | Typing, slow screens, double bookings |
| **Dr. Rao, consultant** | One button: next patient. Know who's waiting | Being interrupted by reception |
| **Mr. Iyer, patient** | Know how long, step out for tea, not lose his turn | Standing at the desk asking |
| **Anita, owner / lab manager** | How many served, how long people waited, peak hours, which doctor is overloaded | Fake dashboards, monthly fees |

## Core journeys
1. **Walk-in at desk** — receptionist picks service → (optional name/phone) → token `A-012` → patient scans QR on the slip/screen to track.
2. **Self join by QR** — patient scans clinic QR → picks service → token + live tracking page.
3. **Appointment** — patient or receptionist books a slot (capacity enforced) → on arrival checks in → token placed in queue at slot time.
4. **Serving** — doctor's counter: Call next → Start → Complete (or No-show / Skip). TV and patient phones update instantly.
5. **End of day** — owner opens Analytics: served, waits, no-shows, peak hours, CSV / print.

## Prioritised scope
**Must (v1, built):** workspace setup, staff accounts & roles, services, counters, hours/breaks/holidays, walk-in and online tokens, concurrency-safe numbering, state machine, priority with reason, appointments with capacity/reschedule/cancel/check-in/no-show, live tracking, TV display, local QR codes, wait estimation, analytics + CSV + print, audit log, retention & erasure, backups, LAN deployment.
**Should (built, optional):** browser notifications, sound on display, local AI document assistant + read-only operations assistant via Ollama.
**Later:** SMS/WhatsApp/email adapters, printer integration for paper slips, multi-location dashboards, paid editions.
**Won't (by design):** medical records, diagnoses, payments.
