import { Notice, Plugin } from "obsidian";
import {
  DaemonState,
  formatRelativeAge,
  getDaemonState,
  readConfig,
  readSyncStatus,
  restartDaemon,
  startDaemon,
  stopDaemon,
  triggerManualSync,
} from "./backend";
import { SyncControlModal } from "./modal";
import { SyncSettingTab } from "./settings";

export default class ObsidianGDriveSyncPlugin extends Plugin {
  private statusBarEl: HTMLElement | null = null;
  private dotEl: HTMLElement | null = null;
  private textEl: HTMLElement | null = null;
  private cachedDaemonState: DaemonState = "unknown";
  private lastDaemonCheckMs = 0;
  private isManualSyncing = false;

  async onload(): Promise<void> {
    // Status bar pill
    this.statusBarEl = this.addStatusBarItem();
    this.statusBarEl.addClass("ogds-status-bar");
    this.statusBarEl.setAttr("aria-label", "Google Drive Sync — click for status & controls");
    this.dotEl = this.statusBarEl.createSpan({ cls: "ogds-dot ogds-dot-stopped" });
    this.textEl = this.statusBarEl.createSpan({ text: "Drive: …" });
    this.statusBarEl.addEventListener("click", () => {
      new SyncControlModal(this.app, this).open();
    });

    // Ribbon icon (works even if user hides the status bar)
    this.addRibbonIcon("refresh-cw", "Google Drive Sync: Status & Controls", () => {
      new SyncControlModal(this.app, this).open();
    });

    // Commands
    this.addCommand({
      id: "open-status-modal",
      name: "Show status & controls",
      callback: () => {
        new SyncControlModal(this.app, this).open();
      },
    });

    this.addCommand({
      id: "sync-now",
      name: "Sync now",
      callback: async () => {
        await this.runSyncNow();
      },
    });

    this.addCommand({
      id: "restart-daemon",
      name: "Restart background daemon",
      callback: async () => {
        const res = await restartDaemon();
        new Notice(res.ok ? "Google Drive sync daemon restarted." : `Restart failed: ${res.stderr.slice(0, 160)}`);
        await this.refreshStatus(true);
      },
    });

    this.addCommand({
      id: "toggle-daemon",
      name: "Pause / resume background daemon",
      callback: async () => {
        const state = await getDaemonState();
        const res = state === "running" ? await stopDaemon() : await startDaemon();
        new Notice(
          res.ok
            ? state === "running"
              ? "Google Drive sync daemon paused."
              : "Google Drive sync daemon started."
            : `Failed: ${res.stderr.slice(0, 160)}`
        );
        await this.refreshStatus(true);
      },
    });

    // Settings tab
    this.addSettingTab(new SyncSettingTab(this.app, this));

    // Initial render + lightweight 2s status file refresh
    await this.refreshStatus(true);
    this.registerInterval(
      window.setInterval(() => {
        void this.refreshStatus(false);
      }, 2000)
    );
  }

  private async runSyncNow(): Promise<void> {
    if (this.isManualSyncing) {
      new Notice("Google Drive sync already in progress.");
      return;
    }
    this.isManualSyncing = true;
    await this.refreshStatus(false);
    const notice = new Notice("Syncing with Google Drive…", 0);
    try {
      const res = await triggerManualSync();
      notice.hide();
      if (res.ok) {
        new Notice("Google Drive sync complete.");
      } else {
        new Notice(`Sync failed: ${(res.stderr || res.stdout).slice(0, 180)}`, 8000);
      }
    } finally {
      this.isManualSyncing = false;
      await this.refreshStatus(true);
    }
  }

  async refreshStatus(forceDaemonCheck: boolean): Promise<void> {
    if (!this.dotEl || !this.textEl || !this.statusBarEl) return;

    const nowMs = Date.now();
    if (forceDaemonCheck || nowMs - this.lastDaemonCheckMs >= 10000) {
      this.lastDaemonCheckMs = nowMs;
      this.cachedDaemonState = await getDaemonState();
    }

    const cfg = readConfig();
    const status = readSyncStatus(cfg.VAULT_ROOT);

    let dot = "ogds-dot-ok";
    let label = `Drive: ${formatRelativeAge(status.lastOkEpoch)}`;
    let tooltip = `Synced ${formatRelativeAge(status.lastOkEpoch)} (${cfg.REMOTE_ROOT})`;

    if (this.isManualSyncing) {
      dot = "ogds-dot-syncing";
      label = "Drive: Syncing…";
      tooltip = `Syncing ${cfg.REMOTE_ROOT}…`;
    } else if (status.lastStatus === "error:oauth") {
      dot = "ogds-dot-error";
      label = "Drive: OAuth expired";
      tooltip = status.lastErrorSummary || "OAuth token expired — click for details";
    } else if (status.lastStatus === "error:resync") {
      dot = "ogds-dot-error";
      label = "Drive: Needs resync";
      tooltip = status.lastErrorSummary || "Bisync needs --resync — click for details";
    } else if (status.lastStatus.startsWith("error") || status.lastStatus === "preflight_error") {
      dot = "ogds-dot-error";
      label = "Drive: Sync error";
      tooltip = status.lastErrorSummary || "Sync error — click for details";
    } else if (this.cachedDaemonState === "stopped") {
      dot = "ogds-dot-stopped";
      label = "Drive: Paused";
      tooltip = "Background sync daemon is paused — click to start";
    } else if (status.lastStatus === "offline") {
      dot = "ogds-dot-warn";
      label = "Drive: Offline";
      tooltip = `Offline (last synced ${formatRelativeAge(status.lastOkEpoch)})`;
    } else if (status.conflicts.length > 0) {
      dot = "ogds-dot-warn";
      label = `Drive: ${status.conflicts.length} conflict${status.conflicts.length === 1 ? "" : "s"}`;
      tooltip = `Conflicts: ${status.conflicts.join(", ")}`;
    } else if (!status.stateFileExists) {
      dot = "ogds-dot-warn";
      label = "Drive: Waiting";
      tooltip = "Waiting for first sync status from daemon";
    }

    this.dotEl.className = `ogds-dot ${dot}`;
    this.textEl.setText(label);
    this.statusBarEl.setAttr("aria-label", tooltip);
  }
}
