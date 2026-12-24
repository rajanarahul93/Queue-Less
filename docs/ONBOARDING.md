# Onboarding a clinic (about 30 minutes)

## 1. Set up (owner, once)

1. Start QueueLess on the front-desk or back-office PC (see [OPERATIONS.md](OPERATIONS.md)) and open `http://localhost:3000`.
2. The setup wizard asks for the clinic name, time zone, and your owner login. It creates a starting setup:
   - hours Mon–Sat 09:00–18:00 with a 13:00–14:00 break
   - one service, "General consultation" (tokens A-001…), with appointments on
   - one counter, "Room 1"
3. Go through **Settings**:
   - **Business:** address, phone, logo, and a short note shown to patients (e.g. "Fasting samples 8–10 am").
   - **Hours:** your real hours and breaks per day, plus holidays.
   - **Services:** one per queue (e.g. Consultation "A", Blood test "L", X-ray "X"). For each, set the typical minutes per patient, whether patients may join online, whether it takes appointments (slot length and patients per slot), and a daily cap.
   - **Counters:** one per room or desk, with the services each one handles.
   - **Staff:** add receptionists and doctors/technicians. Each person gets their own login, so the audit log shows who did what.
   - **Policies:** whether name or phone is required, priority categories (senior citizen, pregnant, urgent), appointment check-in windows, how far ahead booking is allowed, the cancellation cutoff, the TV layout, and the retention period.
   - **QR codes:** check the address is the server's LAN address (not localhost), then print the poster for the entrance and the waiting area.
   - **Backups:** set `QL_BACKUP_KEY` if you want encrypted backups, and plan a weekly copy to USB.

## 2. Devices

- **Reception PC:** log in, then use **Queue** to issue walk-in tokens. Each new token shows a QR code the patient can scan, and you can print a slip.
- **Doctor/room PC or tablet:** log in, open **Counter**, choose the room, and tap **Open counter**. Use **Call next** to call the next patient, and **Complete & call next** when you finish one. The choice of room is remembered on that device.
- **TV:** open `/display/<slug>` (the link is in Settings → QR codes), go fullscreen, and tap once to allow sound.
- **Patients:** scan the poster, pick a service, join or book, and keep the page open to see their position, wait and "It's your turn".

## 3. First day

- Run a five-minute rehearsal before opening. Issue two test tokens, call them, complete one, and cancel the other.
- Patients without smartphones get a printed slip and watch the TV.
- If the system goes down, keep serving in paper order and restart the server. Tokens and appointments are saved as each change happens.
- Look at **Dashboard** during the day and **Analytics** after a week. Estimates get more accurate as real service times build up.

## 4. Roles at a glance

| | Owner/admin | Receptionist | Doctor/staff |
|---|---|---|---|
| Issue tokens, manage the queue and appointments | ✓ | ✓ | |
| Call / serve / complete at a counter | ✓ | ✓ | ✓ |
| Prioritise (with a reason) | ✓ | ✓ | |
| Analytics, audit log, settings, privacy erase | ✓ | | |
| Backups | server owner | | |
