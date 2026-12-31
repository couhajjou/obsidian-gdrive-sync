import { addIcon, Notice, Plugin } from "obsidian";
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
import { createDriveIconEl, GDRIVE_ICON_INNER_SVG, StatusVisualState } from "./icons";
import { SyncControlModal } from "./modal";
import { SyncSettingTab } from "./settings";

const RIBBON_ICON_ID = "ogds-gdrive-logo";
const STATE_CLASSES = [
  "ogds-state-ok",
  "ogds-state-syncing",
  "ogds-state-warn",
  "ogds-state-error",
  "ogds-state-stopped",
];

export default class ObsidianGDriveSyncPlugin extends Plugin {
  private statusBarEl: HTMLElement | null = null;
  private statusIconEl: SVGSVGElement | null = null;
  private textEl: HTMLElement | null = null;
  private ribbonIconEl: HTMLElement | null = null;
  private cachedDaemonState: DaemonState = "unknown";
  private lastDaemonCheckMs = 0;
  private isManualSyncing = false;

  async onload(): Promise<void> {
    addIcon(RIBBON_ICON_ID, GDRIVE_ICON_INNER_SVG);

    // Status bar pill with color-coded Google Drive logo
    this.statusBarEl = this.addStatusBarItem();
    this.statusBarEl.addClass("ogds-status-bar");
    this.statusBarEl.setAttr("aria-label", "Google Drive Sync — click for status & controls");
    this.statusIconEl = createDriveIconEl(this.statusBarEl, 14);
    this.statusIconEl.classList.add("ogds-state-stopped");
    this.textEl = this.statusBarEl.createSpan({ text: "…" });
    this.statusBarEl.addEventListener("click", () => {
      new SyncControlModal(this.app, this).open();
    });

    // Ribbon Google Drive icon (also color-coded, works even if status bar is hidden)
    this.ribbonIconEl = this.addRibbonIcon(
      RIBBON_ICON_ID,
      "Google Drive Sync: Status & Controls",
      () => {
        new SyncControlModal(this.app, this).open();
      }
    );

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

  private applyVisualState(state: StatusVisualState): void {
    const cls = `ogds-state-${state}`;
    if (this.statusIconEl) {
      for (const c of STATE_CLASSES) this.statusIconEl.classList.remove(c);
      this.statusIconEl.classList.add(cls);
    }
    if (this.ribbonIconEl) {
      for (const c of STATE_CLASSES) this.ribbonIconEl.removeClass(c);
      this.ribbonIconEl.addClass(cls);
    }
  }

  async refreshStatus(forceDaemonCheck: boolean): Promise<void> {
    if (!this.statusIconEl || !this.textEl || !this.statusBarEl) return;

    const nowMs = Date.now();
    if (forceDaemonCheck || nowMs - this.lastDaemonCheckMs >= 10000) {
      this.lastDaemonCheckMs = nowMs;
      this.cachedDaemonState = await getDaemonState();
    }

    const cfg = readConfig();
    const status = readSyncStatus(cfg.VAULT_ROOT);

    let visualState: StatusVisualState = "ok";
    let label = formatRelativeAge(status.lastOkEpoch);
    let tooltip = `Google Drive Sync — synced ${formatRelativeAge(status.lastOkEpoch)} (${cfg.REMOTE_ROOT})`;

    if (this.isManualSyncing) {
      visualState = "syncing";
      label = "Syncing…";
      tooltip = `Syncing ${cfg.REMOTE_ROOT}…`;
    } else if (status.lastStatus === "error:oauth") {
      visualState = "error";
      label = "OAuth expired";
      tooltip = status.lastErrorSummary || "OAuth token expired — click for details";
    } else if (status.lastStatus === "error:resync") {
      visualState = "error";
      label = "Needs resync";
      tooltip = status.lastErrorSummary || "Bisync needs --resync — click for details";
    } else if (status.lastStatus.startsWith("error") || status.lastStatus === "preflight_error") {
      visualState = "error";
      label = "Sync error";
      tooltip = status.lastErrorSummary || "Sync error — click for details";
    } else if (this.cachedDaemonState === "stopped") {
      visualState = "stopped";
      label = "Paused";
      tooltip = "Google Drive sync daemon is paused — click to resume";
    } else if (status.lastStatus === "offline") {
      visualState = "warn";
      label = "Offline";
      tooltip = `Offline (last synced ${formatRelativeAge(status.lastOkEpoch)})`;
    } else if (status.conflicts.length > 0) {
      visualState = "warn";
      label = `${status.conflicts.length} conflict${status.conflicts.length === 1 ? "" : "s"}`;
      tooltip = `Conflicts: ${status.conflicts.join(", ")}`;
    } else if (!status.stateFileExists) {
      visualState = "warn";
      label = "Waiting";
      tooltip = "Waiting for first sync status from daemon";
    }

    this.applyVisualState(visualState);
    this.textEl.setText(label);
    this.statusBarEl.setAttr("aria-label", tooltip);
    if (this.ribbonIconEl) {
      this.ribbonIconEl.setAttr("aria-label", tooltip);
    }
  }
}
