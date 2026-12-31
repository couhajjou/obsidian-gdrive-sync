# obsidian-gdrive-sync

Lightweight, resilient, filtered two-way Google Drive sync for **Obsidian** on **Omarchy / Linux** and **macOS** — built on `rclone bisync` with a single adaptive background daemon.

## Why this instead of plugins or heavy sync apps?

- **Real local files → live Obsidian reload:** Unlike FUSE mounts or Google Drive streaming, edits made directly in Google Drive (by AI agents, mobile apps, or other machines) write to local disk and trigger native filesystem events so Obsidian refreshes open notes automatically.
- **Fast & power-aware:**
  - **Local → Drive:** Instant push via `inotifywait` (Linux) or `fswatch` (macOS) with a 3-second debounce.
  - **Drive → Local:** Adaptive polling (`--fast-list` bisync, ~1.5–2s/run) — **10s** when Obsidian is open on AC/desktop (Mac mini), **20s** on laptop battery, **60s** when Obsidian is closed, and skips silently when offline.
- **Strict allowlist safety:** Only syncs plain-text notes, data files, and PDFs (`.md`, `.pdf`, `.jsonl`, `.yaml`, `.yml`, `.json` ≤ `20M`), scoped strictly to one Drive folder (`REMOTE_ROOT`), and excludes `.obsidian/**`, `.git/**`, `recordings/**`, and `_TO_TRASH/**` at any depth.
- **Resilient & observable:** Uses `--resilient --recover --max-lock 2m`, retries, timeouts, `flock`/atomic locking, safe conflict preservation (`--conflict-resolve newer --conflict-loser num` → `*.conflict1`), and deduplicated desktop alerts (`notify-send` on Linux, native notifications via `osascript` on macOS).
- **Tiny footprint & zero lock-in:** ~1.5 MB idle RAM, pure bash 3.2+ (no Python/Node/Qt runtime), MIT licensed, zero secrets in git.

---

## 1. Prerequisites

### Omarchy / Arch Linux
```bash
sudo pacman -S --needed rclone inotify-tools
```
*(Debian/Ubuntu: `sudo apt install rclone inotify-tools` · Fedora: `sudo dnf install rclone inotify-tools`)*

### macOS (Mac mini / MacBook)
```bash
brew install rclone fswatch
```

---

## 2. Create Your Personal Google Drive OAuth Client (~2 minutes)

> `rclone`'s shared Google Drive `client_id` is rate-limited and retiring. Creating your own free Google Cloud Desktop OAuth client gives you a dedicated 12,000 queries/min quota and non-expiring tokens.

1. Open [Google Cloud Console](https://console.cloud.google.com/) and create a project (e.g. `rclone-obsidian`).
2. Enable the **Google Drive API**: [drive.googleapis.com](https://console.cloud.google.com/apis/library/drive.googleapis.com) → **Enable**.
3. Configure **Google Auth Platform**:
   - Open [Auth Overview](https://console.cloud.google.com/auth/overview) → **Get Started** → App name `rclone`, Audience **External**, enter your email → **Create**.
   - Open [Branding](https://console.cloud.google.com/auth/branding) → add an **Application home page**, **Privacy policy link**, and matching **Authorized domain** (e.g. `https://<you>.github.io`, `https://<you>.github.io/privacy`, authorized domain `<you>.github.io`) → **Save**.
   - Open [Audience](https://console.cloud.google.com/auth/audience) → click **Publish app** (do **not** submit for Google verification; publishing avoids Google's 7-day Testing refresh-token expiry).
4. Create the **Desktop app** OAuth client:
   - Open [Clients](https://console.cloud.google.com/auth/clients) → **Create Client** → Application type **Desktop app** → **Create** → copy the **Client ID** and **Client secret**.
5. Configure `rclone`:
   ```bash
   rclone config
   # New remote:
   #   name: gdrive
   #   Storage: drive (Google Drive)
   #   client_id: <paste yours>
   #   client_secret: <paste yours>
   #   scope: 1 (Full access — required so files created externally in Drive are visible)
   #   Complete browser sign-in (click "Advanced -> Go to rclone (unsafe)" -> Allow)
   ```
   Verify your Drive vault folder is reachable:
   ```bash
   rclone lsd gdrive:Vault
   ```

---

## 3. Install

Clone the repo and run `install.sh`:

```bash
git clone https://github.com/couhajjou/obsidian-gdrive-sync.git
cd obsidian-gdrive-sync

# 1. Preview what will sync (dry-run — makes zero changes)
./install.sh --remote "gdrive:Vault" --vault "~/Documents/Obsidian/DriveVault" --dry-run

# 2. Initialize two-way sync, start the background daemon, and install the Obsidian companion plugin
./install.sh --remote "gdrive:Vault" --vault "~/Documents/Obsidian/DriveVault" --resync --with-plugin
```

Verify everything is healthy:

```bash
./doctor.sh
```

Then open `~/Documents/Obsidian/DriveVault` in Obsidian. Keep `.obsidian/` local-only (it's excluded by `filter.txt` so devices never clash over open tabs or plugin caches).

### Obsidian Companion Plugin (`Google Drive Sync (rclone)`)

Passing `--with-plugin` installs a lightweight desktop-only companion plugin into `<VAULT>/.obsidian/plugins/obsidian-gdrive-sync/` (pre-built—no Node.js required on the target machine):

- **Status bar & ribbon indicator:** Shows live daemon health (`Drive: 4s ago`, `Syncing…`, `Offline`, `Paused`, `OAuth expired`, or conflict count) by reading `status.env` locally with zero Drive API calls.
- **Control Modal** *(click status bar, ribbon icon, or Command Palette → `Google Drive Sync: Show status & controls`)*: Trigger **Sync Now**, **Pause / Start / Restart Daemon**, **Re-sync (`--resync`)**, click to open any `*.conflict1` file directly in Obsidian, and inspect recent daemon logs.
- **Settings Tab** *(Settings → Google Drive Sync)*: Edit `config.env` (remote, vault path, max size, adaptive poll intervals, debounce, timeouts) and `filter.txt` directly inside Obsidian, then click **Save & Restart Daemon** (or **Save & Re-sync** after filter edits).

*(Developers modifying `obsidian-plugin/src/` can rebuild `main.js` with `cd obsidian-plugin && npm install && npm run build`.)*

### Upgrading later
Re-running `./install.sh` safely upgrades the installed scripts and service templates **without** overwriting your `~/.config/obsidian-gdrive-sync/config.env` or `filter.txt`.

---

## 4. Configuration

All settings live in **`~/.config/obsidian-gdrive-sync/config.env`**:

```bash
REMOTE_ROOT="gdrive:Vault"
VAULT_ROOT="${HOME}/Documents/Obsidian/DriveVault"
FILTER_FILE="${HOME}/.config/obsidian-gdrive-sync/filter.txt"
MAX_SIZE="20M"

POLL_AC_OBSIDIAN=10       # Obsidian open + AC power (or desktop / Mac mini)
POLL_BAT_OBSIDIAN=20      # Obsidian open + laptop battery
POLL_BACKGROUND=60        # Obsidian closed

DEBOUNCE_SECONDS=3
MAX_DEBOUNCE_SECONDS=15
BISYNC_TIMEOUT="120s"
TRANSIENT_ALERT_THRESHOLD=3
```

Edit **`~/.config/obsidian-gdrive-sync/filter.txt`** to customize synced file types. *(If you modify `filter.txt`, re-run `./install.sh --resync` once so `rclone bisync` records the new filter hash.)*

---

## 5. Day-to-Day Commands

| Action | Omarchy / Linux (`systemd --user`) | macOS (`launchd`) |
|---|---|---|
| Health & safety audit | `./doctor.sh` | `./doctor.sh` |
| Trigger manual sync | `systemctl --user start obsidian-gdrive-sync.service` | `~/.local/bin/obsidian-gdrive-sync` |
| Watch live logs | `journalctl --user -fu obsidian-gdrive-sync-watch.service` | `tail -f ~/Library/Logs/obsidian-gdrive-sync.log` |
| Restart daemon | `systemctl --user restart obsidian-gdrive-sync-watch.service` | `launchctl kickstart -k gui/$(id -u)/com.obsidian-gdrive-sync.watch` |
| Refresh OAuth token | `rclone config reconnect gdrive:` | `rclone config reconnect gdrive:` |
| Re-sync baseline | `./install.sh --resync` | `./install.sh --resync` |

---

## 6. Uninstall

Cleanly stops and removes the background daemon, installed binaries, and runtime state **without deleting any files on Google Drive or in your local Obsidian vault**:

```bash
# Standard uninstall (preserves config.env, filter.txt, rclone.conf, and your vault)
./uninstall.sh

# Also remove config.env, filter.txt, rclone bisync cache, and the Obsidian companion plugin
./uninstall.sh --purge-config --purge-cache --remove-plugin

# Also delete the configured rclone remote from rclone.conf
./uninstall.sh --purge-config --purge-cache --delete-remote
```

---

## 7. Automated Tests

Run the isolated offline test suite (zero network calls, zero mutation of your real vault):

```bash
./test.sh
```

Covers bash 3.2 portability, filter allowlist/denylist + 20 MB enforcement, `config.env` loading, preflight safety guards, OAuth/bisync/transient alert deduplication & recovery, conflict detection, concurrency locking, adaptive Linux/macOS poll intervals, live watcher filtering, and Linux + macOS install/uninstall round-trips.

## License

MIT — see [LICENSE](LICENSE).
