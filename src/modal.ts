import { App, Modal, Notice } from "obsidian";
import {
  checkOnlineNow,
  countVaultUserFiles,
  DaemonState,
  formatRelativeAge,
  getCurrentPollInterval,
  getDaemonState,
  hasBisyncListingForPair,
  readConfig,
  readRecentLogs,
  readSyncStatus,
  restartDaemon,
  runResync,
  startDaemon,
  stopDaemon,
  triggerManualSync,
} from "./backend";
import { createDriveIconEl } from "./icons";
import type ObsidianGDriveSyncPlugin from "./main";

export class SyncControlModal extends Modal {
  private plugin: ObsidianGDriveSyncPlugin;
  private busy = false;

  constructor(app: App, plugin: ObsidianGDriveSyncPlugin) {
    super(app);
    this.plugin = plugin;
  }

  async onOpen(): Promise<void> {
    await this.render();
  }

  onClose(): void {
    this.contentEl.empty();
  }

  private async runAction(label: string, fn: () => Promise<{ ok: boolean; stderr: string; stdout: string }>) {
    if (this.busy) return;
    this.busy = true;
    const notice = new Notice(`${label}…`, 0);
    try {
      const res = await fn();
      notice.hide();
      if (res.ok) {
        new Notice(`${label} completed.`);
      } else {
        const msg = (res.stderr || res.stdout || "Unknown error").trim().slice(0, 200);
        new Notice(`${label} failed: ${msg}`, 8000);
      }
    } finally {
      this.busy = false;
      await this.plugin.refreshStatus(true);
      await this.render();
    }
  }

  private async render(): Promise<void> {
    const { contentEl } = this;
    contentEl.empty();

    const cfg = readConfig();
    const status = readSyncStatus(cfg.VAULT_ROOT);
    const [daemon, online, interval, logs] = await Promise.all([
      getDaemonState(),
      checkOnlineNow(),
      getCurrentPollInterval(),
      readRecentLogs(20),
    ]);

    const effectiveStatus = !online ? "offline" : status.lastStatus;

    const header = contentEl.createDiv({ cls: "ogds-modal-header" });
    header.createEl("h2", { text: "Google Drive Sync" });

    const badge = header.createDiv({ cls: "ogds-badge" });
    const stateClass = this.computeStateClass(daemon, effectiveStatus, status.conflicts.length);
    const badgeIcon = createDriveIconEl(badge, 14);
    badgeIcon.classList.add(stateClass);
    badge.createSpan({ text: this.computeBadgeLabel(daemon, effectiveStatus, status.conflicts.length) });

    // Metadata grid
    const grid = contentEl.createDiv({ cls: "ogds-grid" });
    const addRow = (k: string, v: string) => {
      grid.createDiv({ cls: "ogds-grid-label", text: k });
      grid.createDiv({ cls: "ogds-grid-value", text: v });
    };
    addRow("Remote", cfg.REMOTE_ROOT);
    addRow("Local Vault", cfg.VAULT_ROOT);
    addRow("Daemon", daemon === "running" ? `active (poll: ${interval})` : daemon);
    addRow("Last Sync OK", formatRelativeAge(status.lastOkEpoch));
    addRow("Filter", `${cfg.FILTER_FILE} (≤ ${cfg.MAX_SIZE})`);

    if (status.lastErrorSummary && status.lastStatus.startsWith("error")) {
      contentEl.createDiv({
        cls: "ogds-error-box",
        text: `Error (${status.lastStatus}, fails=${status.failCount}): ${status.lastErrorSummary}`,
      });
    }

    // Action buttons
    const actions = contentEl.createDiv({ cls: "ogds-actions" });

    const syncBtn = actions.createEl("button", { text: "Sync Now", cls: "mod-cta" });
    syncBtn.disabled = this.busy;
    syncBtn.addEventListener("click", () => {
      void this.runAction("Syncing DriveVault", triggerManualSync);
    });

    if (daemon === "running") {
      const pauseBtn = actions.createEl("button", { text: "Pause Daemon" });
      pauseBtn.disabled = this.busy;
      pauseBtn.addEventListener("click", () => {
        void this.runAction("Pausing daemon", stopDaemon);
      });

      const restartBtn = actions.createEl("button", { text: "Restart Daemon" });
      restartBtn.disabled = this.busy;
      restartBtn.addEventListener("click", () => {
        void this.runAction("Restarting daemon", restartDaemon);
      });
    } else {
      const startBtn = actions.createEl("button", { text: "Start Daemon" });
      startBtn.disabled = this.busy;
      startBtn.addEventListener("click", () => {
        void this.runAction("Starting daemon", startDaemon);
      });
    }

    const resyncBtn = actions.createEl("button", { text: "Re-sync (--resync)" });
    resyncBtn.disabled = this.busy;
    resyncBtn.addEventListener("click", () => {
      const existing = countVaultUserFiles(cfg.VAULT_ROOT);
      if (existing > 0 && !hasBisyncListingForPair(cfg)) {
        const ok = window.confirm(
          `Warning: '${cfg.VAULT_ROOT}' already has ${existing >= 500 ? "500+" : existing} file(s) and is not linked to '${cfg.REMOTE_ROOT}'. --resync will merge both sides and may overwrite matching filenames. Continue?`
        );
        if (!ok) return;
      }
      void this.runAction("Running bisync --resync", runResync);
    });

    const settingsBtn = actions.createEl("button", { text: "Settings" });
    settingsBtn.addEventListener("click", () => {
      this.close();
      const settingManager = (this.app as unknown as {
        setting?: { open: () => void; openTabById: (id: string) => void };
      }).setting;
      settingManager?.open();
      settingManager?.openTabById(this.plugin.manifest.id);
    });

    // Conflicts section
    if (status.conflicts.length > 0) {
      const conflictsBox = contentEl.createDiv({ cls: "ogds-conflicts" });
      conflictsBox.createEl("h4", { text: `Conflicts (${status.conflicts.length})` });
      for (const relPath of status.conflicts) {
        const row = conflictsBox.createDiv({ cls: "ogds-conflict-item" });
        row.createSpan({ text: relPath });
        const openBtn = row.createEl("button", { text: "Open" });
        openBtn.addEventListener("click", async () => {
          this.close();
          await this.app.workspace.openLinkText(relPath, "", false);
        });
      }
    }

    // Recent logs
    const logsBox = contentEl.createDiv({ cls: "ogds-logs" });
    logsBox.createEl("h4", { text: "Recent Daemon Logs" });
    logsBox.createEl("pre", { cls: "ogds-log-box", text: logs });
  }

  private computeStateClass(daemon: DaemonState, lastStatus: string, conflicts: number): string {
    if (lastStatus.startsWith("error") || lastStatus === "preflight_error") return "ogds-state-error";
    if (daemon === "stopped") return "ogds-state-stopped";
    if (lastStatus === "offline" || conflicts > 0) return "ogds-state-warn";
    return "ogds-state-ok";
  }

  private computeBadgeLabel(daemon: DaemonState, lastStatus: string, conflicts: number): string {
    if (lastStatus === "error:oauth") return "OAuth Expired";
    if (lastStatus === "error:resync") return "Needs Resync";
    if (lastStatus.startsWith("error") || lastStatus === "preflight_error") return "Sync Error";
    if (daemon === "stopped") return "Daemon Paused";
    if (lastStatus === "offline") return "Offline";
    if (conflicts > 0) return `${conflicts} Conflict${conflicts === 1 ? "" : "s"}`;
    return "Healthy";
  }
}
