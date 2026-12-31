# Roadmap

Current status: **v1.0.0 — Early Beta (BRAT / GitHub)** for Linux and macOS.

## Next Milestone: Official Obsidian Community Plugins Store

Complete these 4 gates before submitting a pull request to `obsidianmd/obsidian-releases`:

- [ ] **1. Live macOS hardware verification (Mac mini M4)**
  - Test `launchd` LaunchAgent, `fswatch`, Homebrew `PATH`, macOS folder permissions, and `Obsidian` process detection on real hardware.
  - Verify sleep/wake recovery and `~/Library/Caches/obsidian-gdrive-sync` state handling.
- [ ] **2. Real-world dogfooding (1–2 weeks)**
  - Run daily across Linux (ThinkPad) and macOS (Mac mini) through lid close/open, offline edits, multi-device conflict resolution, and OS reboots.
- [ ] **3. Non-technical onboarding & Windows handling**
  - Add a short, screenshot-guided Google Cloud OAuth setup walkthrough (to prevent users stalling on `rclone`'s shared OAuth `Error 403: rate_limit_exceeded`).
  - Show a clear, friendly "Linux and macOS only" notice on Windows instead of failing on shell commands.
- [ ] **4. Obsidian Community Store compliance pass**
  - Rename plugin `id` in `manifest.json` to remove the word `obsidian` (e.g., `gdrive-rclone-sync`) before wider adoption.
  - Remove `Obsidian` and `(Omarchy)` from `manifest.json` `description`.
  - Replace raw `<h2>`/`<h3>` settings headings with `Setting.setHeading()` and standardize sentence case across UI labels and buttons.
  - Add an explicit README disclosure noting that the plugin installs an OS background service (`systemd --user` or `launchd`) and executes `rclone`.
