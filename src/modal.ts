import { App, Modal, Notice } from "obsidian";
import * as path from "path";
import {
  checkOnlineNow,
  configExists,
  DaemonState,
  formatRelativeAge,
  getCurrentPollInterval,
  getDaemonInstallStatus,
  getDaemonState,
  readConfig,
  readRecentLogs,
  readSyncStatus,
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

  private async runAction(
    label: string,
    fn: () => Promise<{ ok: boolean; stderr: string; stdout: string }>
  ) {
    if (this.busy) return;
    this.busy = true;
    const notice = new Notice(`${label}…`, 0);
    try {
      const res = await fn();
      notice.hide();
      if (res.ok) {
        new Notice(`${label} done.`);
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

    const openVault = this.plugin.getCurrentVaultPath();
    const cfg = readConfig(openVault);
    const installStatus = getDaemonInstallStatus();

    if (installStatus === "not_installed" || !configExists()) {
      contentEl.createEl("h2", { text: "Google Drive Sync" });
      contentEl.createEl("p", {
        text: "The sync service is not installed on this computer. Open Settings to connect this Obsidian vault in 3 steps.",
      });
      const row = contentEl.createDiv({ cls: "ogds-actions" });
      const setupBtn = row.createEl("button", { text: "Open Setup", cls: "mod-cta" });
      setupBtn.addEventListener("click", () => {
        this.close();
        this.plugin.openSettingsTab();
      });
      return;
    }

    if (openVault && openVault.replace(/\/+$/, "") !== cfg.VAULT_ROOT.replace(/\/+$/, "")) {
      const otherName = path.basename(cfg.VAULT_ROOT) || cfg.VAULT_ROOT;
      contentEl.createEl("h2", { text: "Google Drive Sync" });
      contentEl.createEl("p", {
        text: `The sync service is connected to the Obsidian vault "${otherName}" (${cfg.REMOTE_ROOT}), not this Obsidian vault.`,
      });
      const row = contentEl.createDiv({ cls: "ogds-actions" });
      const settingsBtn = row.createEl("button", { text: "Open Settings", cls: "mod-cta" });
      settingsBtn.addEventListener("click", () => {
        this.close();
        this.plugin.openSettingsTab();
      });
      return;
    }

    const status = readSyncStatus(cfg.VAULT_ROOT);
    const [daemon, online, interval, logs] = await Promise.all([
      getDaemonState(),
      checkOnlineNow(),
      getCurrentPollInterval(),
      readRecentLogs(15),
    ]);

    const effectiveStatus = !online ? "offline" : status.lastStatus;

    const header = contentEl.createDiv({ cls: "ogds-modal-header" });
    header.createEl("h2", { text: "Google Drive Sync" });

    const badge = header.createDiv({ cls: "ogds-badge" });
    const stateClass = this.computeStateClass(daemon, effectiveStatus, status.conflicts.length);
    const badgeIcon = createDriveIconEl(badge, 14);
    badgeIcon.classList.add(stateClass);
    badge.createSpan({
      text: this.computeBadgeLabel(daemon, effectiveStatus, status.conflicts.length),
    });

    const grid = contentEl.createDiv({ cls: "ogds-grid" });
    const addRow = (k: string, v: string) => {
      grid.createDiv({ cls: "ogds-grid-label", text: k });
      grid.createDiv({ cls: "ogds-grid-value", text: v });
    };
    addRow("Google Drive folder", cfg.REMOTE_ROOT);
    addRow("Last sync", formatRelativeAge(status.lastOkEpoch));
    addRow("Sync service", daemon === "running" ? `Active (checks Google Drive every ${interval})` : "Paused");

    if (status.lastErrorSummary && status.lastStatus.startsWith("error")) {
      contentEl.createDiv({
        cls: "ogds-error-box",
        text: status.lastErrorSummary,
      });
    }

    const actions = contentEl.createDiv({ cls: "ogds-actions" });

    const syncBtn = actions.createEl("button", { text: "Sync Now", cls: "mod-cta" });
    syncBtn.disabled = this.busy;
    syncBtn.addEventListener("click", () => {
      void this.runAction("Syncing", triggerManualSync);
    });

    if (daemon === "running") {
      const pauseBtn = actions.createEl("button", { text: "Pause Sync" });
      pauseBtn.disabled = this.busy;
      pauseBtn.addEventListener("click", () => {
        void this.runAction("Pausing sync", stopDaemon);
      });
    } else {
      const startBtn = actions.createEl("button", { text: "Resume Sync" });
      startBtn.disabled = this.busy;
      startBtn.addEventListener("click", () => {
        void this.runAction("Resuming sync", startDaemon);
      });
    }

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
      conflictsBox.createEl("h4", { text: `Conflict Files (${status.conflicts.length})` });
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

    // Collapsed recent logs
    const details = contentEl.createEl("details", { cls: "ogds-advanced-details" });
    details.createEl("summary", { text: "Recent activity log" });
    details.createEl("pre", { cls: "ogds-log-box", text: logs });
  }

  private computeStateClass(daemon: DaemonState, lastStatus: string, conflicts: number): string {
    if (lastStatus.startsWith("error") || lastStatus === "preflight_error") return "ogds-state-error";
    if (daemon === "stopped") return "ogds-state-stopped";
    if (lastStatus === "offline" || conflicts > 0) return "ogds-state-warn";
    return "ogds-state-ok";
  }

  private computeBadgeLabel(daemon: DaemonState, lastStatus: string, conflicts: number): string {
    if (lastStatus === "error:oauth") return "Sign-in Expired";
    if (lastStatus === "error:resync") return "Needs Repair";
    if (lastStatus.startsWith("error") || lastStatus === "preflight_error") return "Sync Error";
    if (daemon === "stopped") return "Paused";
    if (lastStatus === "offline") return "Offline";
    if (conflicts > 0) return `${conflicts} Conflict${conflicts === 1 ? "" : "s"}`;
    return "Connected";
  }
}
