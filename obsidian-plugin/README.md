# Google Drive Sync (rclone) — Obsidian Companion Plugin

Desktop-only Obsidian companion plugin for [`obsidian-gdrive-sync`](../README.md).

It does **not** run a JavaScript sync engine or hold Google OAuth tokens. All actual syncing stays in the native OS background daemon (`systemd --user` on Linux, `launchd` on macOS), while this plugin gives you a live status indicator, one-click daemon controls, conflict navigation, and a full Settings UI inside Obsidian.

---

## Features

- **Color-coded Google Drive logo** in both the **status bar** and the **left ribbon** (updates every 2s from local `status.env` with zero Google Drive API calls).
- **Status & Control Modal:** View remote ↔ vault mapping, active adaptive poll interval, last sync age, recent daemon logs (`journalctl` / `~/Library/Logs/obsidian-gdrive-sync.log`), and clickable links to any `*.conflict*` files.
- **One-click controls:** **Sync Now**, **Pause / Start / Restart Daemon**, and **Re-sync (`--resync`)**.
- **Full Configuration UI:** Edit `~/.config/obsidian-gdrive-sync/config.env` and `filter.txt` directly from Obsidian Settings with input validation and atomic writes.

---

## Status Icon Legend

The Google Drive triangle icon changes color to reflect live connection & daemon state:

| Icon Color | Status Bar Label | Meaning |
|---|---|---|
| **Green** | `4s ago` | Connected and healthy; shows time since last successful sync |
| **Blue (pulsing)** | `Syncing…` | A manual sync is currently running |
| **Yellow / Amber** | `Offline` | No IPv4/IPv6 default route; daemon is waiting quietly for network |
| **Yellow / Amber** | `1 conflict` | One or more `*.conflict*` copies exist in the vault — click to open & review |
| **Yellow / Amber** | `Waiting` | Daemon hasn't written its first `status.env` yet |
| **Grey** | `Paused` | Background daemon is stopped — click to resume |
| **Red** | `OAuth expired` | Google Drive token expired/revoked — run `rclone config reconnect <remote>:` |
| **Red** | `Needs resync` | `rclone bisync` aborted safely — inspect logs or click **Re-sync (`--resync`)** |
| **Red** | `Sync error` | Repeated sync errors — click for error summary & daemon logs |

---

## Installation

### Recommended (via installer — no Node.js required)

From the root of `obsidian-gdrive-sync`:

```bash
./install.sh --with-plugin
```

This copies the prebuilt `manifest.json`, `main.js`, and `styles.css` into `<VAULT>/.obsidian/plugins/obsidian-gdrive-sync/` and adds `"obsidian-gdrive-sync"` to `community-plugins.json`.

### Manual installation

1. Create `<VAULT>/.obsidian/plugins/obsidian-gdrive-sync/`.
2. Copy `obsidian-plugin/manifest.json`, `obsidian-plugin/main.js`, and `obsidian-plugin/styles.css` into that folder.
3. In Obsidian, open **Settings → Community plugins**:
   - If **Restricted mode** is enabled, click **Turn on community plugins** once (this is a per-device Obsidian app setting).
   - Toggle **Google Drive Sync (rclone)** on.

> **Tip (Minimal / Hider users):** If you hide the status bar with the Hider plugin, the color-coded Google Drive **ribbon icon** and the **Command Palette** (`Ctrl+P` / `Cmd+P`) still give full access to status and controls.

---

## Command Palette Commands

| Command | Action |
|---|---|
| `Google Drive Sync (rclone): Show status & controls` | Opens the live Status & Control Modal |
| `Google Drive Sync (rclone): Sync now` | Triggers an immediate `obsidian-gdrive-sync` run |
| `Google Drive Sync (rclone): Restart background daemon` | Restarts `systemd --user` / `launchd` daemon |
| `Google Drive Sync (rclone): Pause / resume background daemon` | Toggles the background daemon off or on |

---

## Settings Reference

Open **Settings → Community plugins → Google Drive Sync (rclone)**:

- **Vault & Remote:** `REMOTE_ROOT`, `VAULT_ROOT`, `MAX_SIZE`
- **Adaptive Polling & Debounce:** `POLL_AC_OBSIDIAN`, `POLL_BAT_OBSIDIAN`, `POLL_BACKGROUND`, `DEBOUNCE_SECONDS`, `MAX_DEBOUNCE_SECONDS`
- **Resilience & Alerting:** `BISYNC_TIMEOUT`, `TRANSIENT_ALERT_THRESHOLD`
- **Filter Rules (`filter.txt`):** Full-width monospace editor for your `rclone --filter-from` allowlist/denylist rules.

### Save & Restart Daemon vs. Save & Re-sync
- Click **Save & Restart Daemon** after changing poll intervals, debounce timings, `MAX_SIZE`, timeouts, or alert thresholds.
- Click **Save & Re-sync (`--resync`)** after editing **`filter.txt`** or **`REMOTE_ROOT`**, because `rclone bisync` requires a `--resync` whenever the filter file hash or remote root changes.

---

## Troubleshooting

- **Plugin doesn't appear after `./install.sh --with-plugin`:** Reload Obsidian (Command Palette → *Reload app without saving*) and ensure **Restricted mode** is turned off under *Settings → Community plugins*.
- **`Sync binary not found`:** Run `./install.sh` from the repo root so `~/.local/bin/obsidian-gdrive-sync` and `~/.local/bin/obsidian-gdrive-watch` are installed.
- **macOS `rclone` not found inside Obsidian:** The plugin automatically prepends `~/.local/bin`, `/opt/homebrew/bin`, and `/usr/local/bin` to `PATH`. Make sure `rclone` is installed via Homebrew (`brew install rclone`).
- **Stuck on `Waiting`:** Run `./doctor.sh` in a terminal to check if the daemon is running and `rclone` is authenticated.

---

## Uninstall

```bash
./uninstall.sh --remove-plugin
```

Or delete `<VAULT>/.obsidian/plugins/obsidian-gdrive-sync/` manually.

---

## Building from Source (Developers)

```bash
cd obsidian-plugin
npm install
npm run typecheck
npm run build
```

Outputs the bundled CommonJS plugin to `obsidian-plugin/main.js`.
