# Operations guide

## Install (Windows, macOS, Linux)

1. Install **Node.js 22 LTS** from nodejs.org.
2. Copy the QueueLess folder to the computer that will act as the server. Pick one that stays on during clinic hours.
3. In that folder, run `npm install` and then `npm run build`. Do this once, and again after every upgrade.
4. Run `npm start`. Keep this window open, or set up autostart as described below.

If `npm install` fails while building `better-sqlite3`, the prebuilt binary could not be downloaded. Install the compiler tools and try again:
- Windows: "Desktop development with C++" from Visual Studio Build Tools
- macOS: `xcode-select --install`
- Debian/Ubuntu: `apt install python3 make g++`

## LAN access (phones, TV, other PCs)

The server listens on all network interfaces (`HOST=0.0.0.0`). On startup it prints each address, for example `http://192.168.1.12:3000`.

- **Firewall:** allow inbound TCP 3000. On Windows, accept the prompt the first time Node starts, or add a rule for port 3000 on the Private profile.
- **Fixed address:** give the server PC a DHCP reservation in the Wi-Fi router, so QR codes don't break when its IP changes. Then set `QL_PUBLIC_URL=http://192.168.1.12:3000` so that address is the one printed on QR codes. Without it, Settings → QR codes lets you pick from the detected addresses.
- **Guest Wi-Fi:** patients' phones must be able to reach the server. Many routers isolate guest networks ("AP/client isolation"). Either put patients on a network that can reach the server, or turn isolation off for that SSID.
- **TV display:** open `http://<server>:3000/display/<your-slug>` on the TV's browser or a cheap stick PC, press the fullscreen button, and tap once so sound is allowed.

### Internet access (optional)

QueueLess is built for the LAN. To let patients track tokens from outside, put it behind a reverse proxy with HTTPS: Caddy, nginx, or a free Cloudflare Tunnel. Set `QL_TRUST_PROXY=1` so rate limits see real client IPs, and set `QL_PUBLIC_URL` to the public https URL. Read [SECURITY.md](SECURITY.md) first.

## Autostart

- **Linux (systemd):** create `/etc/systemd/system/queueless.service`:
  ```ini
  [Unit]
  Description=QueueLess
  After=network-online.target
  [Service]
  WorkingDirectory=/opt/queueless
  ExecStart=/usr/bin/npm start
  Restart=always
  Environment=QL_PUBLIC_URL=http://192.168.1.12:3000
  [Install]
  WantedBy=multi-user.target
  ```
  Then run `systemctl enable --now queueless`.
- **Windows:** use Task Scheduler. Create a task that runs at log on, with program `cmd.exe` and arguments `/c cd /d C:\queueless && npm start`. Tick "Restart if the task fails". Or use NSSM to run it as a service.
- **macOS:** add a launchd agent in `~/Library/LaunchAgents`, or open it from a Login Item.
- **Docker:** put `QL_PUBLIC_URL=http://<this-PC-LAN-IP>:3000` in a `.env` file next to `docker-compose.yml` (a container cannot detect the host's LAN address), then run `docker compose up -d --build`. The compose file restarts it automatically. The image has been tested to build and serve `/api/health`. Use `OLLAMA_URL=http://host.docker.internal:11434` to reach Ollama running on the host.

## Cloud (Render server + Vercel website)

- **Render** runs the server from the Dockerfile. Set `QL_TRUST_PROXY=1`, `QL_SETUP_KEY` (asked for on the first-time setup page) and `QL_PUBLIC_URL` (the Vercel address, used in QR codes).
- **Supabase** keeps a copy of the database (`DATABASE_URL`), because Render Free wipes the disk on every restart. Details: [DATABASE.md](../DATABASE.md), [DEPLOYMENT.md](../DEPLOYMENT.md).
- **Vercel** serves the built website; `vercel.json` forwards `/api` and `/socket.io` to the Render address, so browsers only talk to Vercel and sign-in cookies stay first-party. Change that address in `vercel.json` if the Render service is renamed.
- Live updates use long-polling through Vercel (it cannot pass WebSockets), so they can lag by a second or two.
- **Render's free plan has no persistent disk**: the database is wiped on every redeploy and restart, and the server sleeps after 15 minutes idle (the first request then takes about a minute). For real use, add a Render disk mounted at `/data` (paid plan).

## Settings (environment variables)

| Variable | Default | Meaning |
|---|---|---|
| `PORT` | 3000 | HTTP port |
| `HOST` | 0.0.0.0 | Interface to bind. Set 127.0.0.1 for this-computer-only |
| `QL_DATA_DIR` | ./data | Database and backups folder |
| `QL_PUBLIC_URL` | (none) | Address printed on QR codes |
| `QL_BACKUP_KEY` | (none) | Passphrase. When set, automatic backups are encrypted (AES-256-GCM) |
| `QL_BACKUP_HOURS` | 6 | Automatic backup interval. 0 turns it off |
| `QL_ALLOW_SIGNUP` | off | `1` lets anyone create a new workspace (multi-tenant hosting). Off means only the very first setup is allowed |
| `QL_TRUST_PROXY` | off | `1` when running behind a reverse proxy |
| `OLLAMA_URL` | http://127.0.0.1:11434 | Local AI server (optional) |

## Backups

- The database is a single file, `data/queueless.db`, kept in SQLite WAL mode.
- **Automatic:** a consistent online snapshot every `QL_BACKUP_HOURS` into `data/backups/`. The newest 14 are kept, and file permissions are owner-only.
- **Manual:** Settings → Backups → "Back up now" and download. The CLI alternative is `npm run backup`.
- **Off-site:** a backup on the same disk doesn't survive a disk failure. Copy `data/backups/` to a USB drive or another PC every week. A scheduled `robocopy` or `rsync` works well.
- **Encryption:** set `QL_BACKUP_KEY`, then back up. Store the passphrase somewhere safe: without it an encrypted backup can't be restored.

## Restore

1. Stop QueueLess. The restore script refuses to run while the server answers.
2. Run `npm run restore -- data/backups/queueless-YYYYMMDD-HHMMSS.db` (or `.db.enc`, with `QL_BACKUP_KEY` set to the passphrase used when the backup was made).
3. The script checks that the file is a valid, intact QueueLess database before replacing anything. The previous database is kept as `queueless.db.before-restore-<time>`.
4. Start QueueLess.

## Upgrades

1. Take a backup (Settings → Backups).
2. Stop the server and replace the program files. Keep the `data/` folder.
3. Run `npm install` and `npm run build`, then `npm start`. Schema migrations run automatically on start.

## Daily housekeeping (automatic)

Every 5 minutes the server closes out previous days. Tokens still waiting are cancelled by the system, tokens left "serving" are completed without a duration (so they don't skew statistics), and past appointments still marked "booked" become no-shows. It also removes names and phone numbers older than each business's retention period (90 days by default), while keeping the anonymous statistics.

## Troubleshooting

- **Phone can't open the page:** check that it's on the same network, check the firewall, and check client isolation. Test with `http://<server-ip>:3000/api/health`.
- **TV says "Reconnecting":** the server is down or the network dropped. The page reconnects by itself.
- **No sound on the TV:** browsers block audio until someone taps the page once.
- **Browser notifications don't work on phones:** browsers allow them only on HTTPS. On plain-HTTP LAN, the token page uses sound and vibration instead while it stays open.
