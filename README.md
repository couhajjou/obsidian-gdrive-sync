# Google Drive Sync (rclone) for Obsidian

Lightweight, resilient, filtered two-way Google Drive sync for **Obsidian** on **Omarchy / Linux** and **macOS** — combining a native OS `rclone bisync` daemon with a built-in Obsidian plugin for one-click setup, live connection status, daemon controls, conflict navigation, and configuration.

## Why this architecture?

- **Best of both worlds:** The native OS daemon (`systemd --user` on Linux, `launchd` on macOS) does 100% of syncing in the background (~1.5 MB idle RAM, works even when Obsidian is closed, zero OAuth tokens inside JS), while the Obsidian plugin handles **installing, updating, monitoring, configuring, and uninstalling** the daemon from inside Obsidian.
- **Live reload for external Drive edits:** Edits made directly on Google Drive (by AI agents, mobile apps, or other machines) write real local files to disk so Obsidian live-reloads open notes automatically.
- **Fast & power-aware:**
  - **Local → Drive:** Instant push via `inotifywait` (Linux) or `fswatch` (macOS) with a 3-second debounce.
  - **Drive → Local:** Adaptive polling (`--fast-list` bisync, ~1.5–2s/run) — **10s** when Obsidian is open on AC/desktop (Mac mini), **20s** on laptop battery, **60s** when Obsidian is closed, and skips cleanly when offline (even with Tailscale up).
- **Strict allowlist safety:** Only syncs plain-text notes, data files, and PDFs (`.md`, `.pdf`, `.jsonl`, `.yaml`, `.yml`, `.json` ≤ `20M`), scoped strictly to one Drive folder (`REMOTE_ROOT`), excluding `.obsidian/**`, `.git/**`, `recordings/**`, and `_TO_TRASH/**` at any depth.
- **Resilient & observable:** Uses `--resilient --recover --max-lock 2m`, retries, timeouts, `flock`/atomic locking, safe conflict preservation (`--conflict-resolve newer --conflict-loser num` → `*.conflict1`), and deduplicated desktop notifications (`notify-send` / `osascript`).

---

## Quick Start (3 Steps)

### Step 1 — Install `rclone` & file watcher

**Omarchy / Arch Linux:**
```bash
sudo pacman -S --needed rclone inotify-tools
```
*(Debian/Ubuntu: `sudo apt install rclone inotify-tools` · Fedora: `sudo dnf install rclone inotify-tools`)*

**macOS (Mac mini / MacBook):**
```bash
brew install rclone fswatch
```

### Step 2 — Configure your personal Google Drive `rclone` remote (~2 min)

> `rclone`'s shared Google Drive `client_id` is rate-limited and retiring. Create your own free Google Cloud Desktop OAuth client for a dedicated 12,000 queries/min quota and non-expiring Production tokens.

1. Open [Google Cloud Console](https://console.cloud.google.com/) and create a project (e.g. `rclone-obsidian`).
2. Enable the **Google Drive API**: [drive.googleapis.com](https://console.cloud.google.com/apis/library/drive.googleapis.com) → **Enable**.
3. Configure **Google Auth Platform**:
   - [Auth Overview](https://console.cloud.google.com/auth/overview) → **Get Started** → App name `rclone`, Audience **External**, enter your email → **Create**.
   - [Branding](https://console.cloud.google.com/auth/branding) → add an **Application home page**, **Privacy policy link**, and matching **Authorized domain** (e.g. `https://<you>.github.io`, `https://<you>.github.io/privacy`, authorized domain `<you>.github.io`) → **Save**.
   - [Audience](https://console.cloud.google.com/auth/audience) → click **Publish app** (do **not** submit for public Google verification; publishing avoids Google's 7-day Testing refresh-token expiry).
4. Create a **Desktop app** OAuth client: [Clients](https://console.cloud.google.com/auth/clients) → **Create Client** → **Desktop app** → copy **Client ID** and **Client secret**.
5. Run `rclone config`:
   ```bash
   rclone config
   # New remote: name = gdrive, Storage = drive, paste client_id & client_secret,
   # scope = 1 (Full access — so files created externally in Drive are visible).
   # Complete browser sign-in ("Advanced -> Go to rclone (unsafe)" -> Allow).
   ```
   Verify your Drive vault folder is reachable:
   ```bash
   rclone lsd gdrive:Vault
   ```

### Step 3 — Install the Obsidian Plugin & click **Install Daemon**

#### Option A — Install inside Obsidian via **BRAT** (recommended — works on Mac mini & Linux)
1. Install the **BRAT** community plugin in Obsidian.
2. Open **BRAT → Add Beta Plugin** and enter:
   ```text
   couhajjou/obsidian-gdrive-sync
   ```
3. Enable **Google Drive Sync (rclone)** in **Settings → Community plugins** *(turn off Restricted mode once if prompted)*.
4. Open **Settings → Google Drive Sync (rclone)** — a guided 3-step setup card walks you through:
   - **1. Check Requirements:** Verifies `rclone`, the instant file watcher, and your Google Drive login (with one-click copy buttons if anything is missing).
   - **2. Choose Google Drive Folder:** Type a dedicated folder name on Google Drive (e.g. `Vault`) — your open Obsidian vault is selected automatically so you can never mistype a local path, and syncing the entire root of Google Drive is blocked for safety.
   - **3. Start Syncing:** Click **Connect & Start Sync** (or **Preview Files First**). First-time setup strictly requires **at least one side to be empty** (if *both* folders already contain files, it blocks connecting so two vaults can never mix or overwrite notes—to combine files intentionally, connect one first and copy extra files in afterward so conflict protection preserves both copies).

> **Privacy & consent:** The plugin never installs scripts or services automatically on load — it only installs, updates, or uninstalls the background daemon when you click the buttons in Settings.

#### Option B — Install from CLI (headless or scripted)
```bash
git clone https://github.com/couhajjou/obsidian-gdrive-sync.git
cd obsidian-gdrive-sync

./install.sh --remote "gdrive:Vault" --vault "~/Documents/Obsidian/DriveVault" --dry-run
./install.sh --remote "gdrive:Vault" --vault "~/Documents/Obsidian/DriveVault" --resync --with-plugin
./doctor.sh
```

---

## Status Icon Legend

The color-coded Google Drive triangle icon appears in both the **status bar** and the **left ribbon** (stays **icon-only** during normal operation — hover for last-synced time in the tooltip, click to open the Control Modal):

| Icon Color | Badge | Meaning (shown in hover tooltip) |
|---|---|---|
| **Green** | *(icon only)* | Connected and healthy; hover shows time since last sync |
| **Blue (pulsing)** | *(icon only)* | Manual sync currently running |
| **Yellow / Amber** | *(icon only)* | Offline (no active default route; detected within ~3s) or waiting for first sync |
| **Yellow / Amber** | `1` *(count)* | Unresolved `*.conflict*` copy in vault — click to open & review |
| **Grey** | *(icon only)* | Background daemon paused — click to resume |
| **Red** | `OAuth` | Token expired/revoked — run `rclone config reconnect <remote>:` |
| **Red** | `Resync` | `rclone bisync` aborted safely — inspect logs or click **Re-sync** |
| **Red** | `Error` | Repeated sync errors — click for details & recent daemon logs |

> **Tip (Minimal / Hider users):** Even if you hide the status bar with Hider, the color-coded Google Drive **ribbon icon** and the **Command Palette** still give full access.

---

## Command Palette Commands

- `Google Drive Sync (rclone): Show status and controls` — Open status, Sync Now, Pause/Resume, conflict files, and recent activity log
- `Google Drive Sync (rclone): Sync now` — Start an immediate sync
- `Google Drive Sync (rclone): Restart sync service` — Restart the OS sync service (`systemd --user` or `launchd`)
- `Google Drive Sync (rclone): Pause or resume sync service` — Stop or start the OS sync service

---

## Safety Guardrails & Everyday Preferences

Once connected, **Settings → Google Drive Sync** switches to a clean dashboard:

- **One vault at a time (no accidental vault mixing):** If you open another vault while sync is active elsewhere, Settings shows a protective lock card (`Already Syncing "…"`) instead of overwriting or retargeting your sync.
- **Root-Drive protection:** Syncing the bare root of Google Drive (`gdrive:`) is blocked in both the UI and CLI—a dedicated Drive subfolder is always required.
- **Two simple everyday controls:** **Sync speed** (*Fast*, *Balanced*, *Battery Saver* — each explicitly showing AC power, battery, and Obsidian-closed intervals) and **Maximum file size** (*10 MB – 100 MB*), applied immediately on change.
- **Advanced section (collapsed by default):** Edit file rules (`filter.txt`), repair the sync service, or view the activity log—saving file rules automatically updates the sync state with zero `rclone` jargon.
- **One-click updates:** When you update the plugin via BRAT, Settings detects newer sync service scripts and shows **Update Sync Service**.

---

## Day-to-Day CLI Commands

| Action | Omarchy / Linux (`systemd --user`) | macOS (`launchd`) |
|---|---|---|
| Health & safety audit | `./doctor.sh` | `./doctor.sh` |
| Trigger manual sync | `systemctl --user start obsidian-gdrive-sync.service` | `~/.local/bin/obsidian-gdrive-sync` |
| Watch live logs | `journalctl --user -fu obsidian-gdrive-sync-watch.service` | `tail -f ~/Library/Logs/obsidian-gdrive-sync.log` |
| Restart daemon | `systemctl --user restart obsidian-gdrive-sync-watch.service` | `launchctl kickstart -k gui/$(id -u)/com.obsidian-gdrive-sync.watch` |
| Refresh OAuth token | `rclone config reconnect gdrive:` | `rclone config reconnect gdrive:` |

---

## Uninstall

- **From inside Obsidian:** Open **Settings → Google Drive Sync (rclone)** and click **Uninstall Daemon** (leaves Google Drive, your vault, and `config.env` untouched), then disable/remove the plugin in Community plugins.
- **From CLI:**
  ```bash
  ./uninstall.sh                                         # Keep config, vault, Drive
  ./uninstall.sh --purge-config --purge-cache --remove-plugin
  ```

---

## Troubleshooting

- **Plugin doesn't appear after CLI `--with-plugin`:** Reload Obsidian (*Command Palette → Reload app without saving*) and ensure **Restricted mode** is off under *Settings → Community plugins*.
- **`rclone` not found on macOS:** Install via Homebrew (`brew install rclone fswatch`); the plugin and LaunchAgent automatically prepend `/opt/homebrew/bin` and `~/.local/bin` to `PATH`.
- **Stuck on `Waiting`:** Run `./doctor.sh` in a terminal or open the Control Modal to inspect recent daemon logs.

---

## Development & Tests

```bash
npm install
npm run typecheck
npm run build   # Bundles src/ + raw bin/ & templates/ into main.js
./test.sh       # 30 isolated offline tests (bash 3.2, filters, flock, alerts, Linux/macOS)
```

## License

MIT — see [LICENSE](LICENSE).
