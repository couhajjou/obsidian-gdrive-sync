import { addIcon, FileSystemAdapter, Notice, Plugin } from "obsidian";
import * as path from "path";
import {
  checkOnlineNow,
  configExists,
  DaemonState,
  formatRelativeAge,
  getDaemonInstallStatus,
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
  private cachedOnline = true;
  private lastDaemonCheckMs = 0;
  private lastOnlineCheckMs = 0;
  private isManualSyncing = false;
  private refreshing = false;

  getCurrentVaultPath(): string {
    const adapter = this.app.vault.adapter;
    return adapter instanceof FileSystemAdapter ? adapter.getBasePath() : "";
  }

  openSettingsTab(): void {
    const settingManager = (this.app as unknown as {
      setting?: { open: () => void; openTabById: (id: string) => void };
    }).setting;
    settingManager?.open();
    settingManager?.openTabById(this.manifest.id);
  }

  async onload(): Promise<void> {
    addIcon(RIBBON_ICON_ID, GDRIVE_ICON_INNER_SVG);

    // Status bar: clean color-coded Google Drive icon (compact text only for errors/conflicts)
    this.statusBarEl = this.addStatusBarItem();
    this.statusBarEl.addClass("ogds-status-bar");
    this.statusBarEl.setAttr("aria-label", "Google Drive Sync — click for status & controls");
    this.statusIconEl = createDriveIconEl(this.statusBarEl, 15);
    this.statusIconEl.classList.add("ogds-state-stopped");
    this.textEl = this.statusBarEl.createSpan({ cls: "ogds-status-label" });
    this.textEl.style.display = "none";
    this.statusBarEl.addEventListener("click", () => {
      new SyncControlModal(this.app, this).open();
    });

    // Ribbon Google Drive icon (100x100 viewport, dynamically color-coded)
    this.ribbonIconEl = this.addRibbonIcon(
      RIBBON_ICON_ID,
      "Google Drive Sync: Status & Controls",
      () => {
        new SyncControlModal(this.app, this).open();
      }
    );

    // Instant OS network change listeners
    this.registerDomEvent(window, "offline", () => {
      this.cachedOnline = false;
      this.lastOnlineCheckMs = Date.now();
      void this.refreshStatus(false);
    });
    this.registerDomEvent(window, "online", () => {
      this.lastOnlineCheckMs = 0;
      void this.refreshStatus(true);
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

    // Initial render + lightweight 3s refresh
    await this.refreshStatus(true);
    this.registerInterval(
      window.setInterval(() => {
        void this.refreshStatus(false);
      }, 3000)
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

  async refreshStatus(forceCheck: boolean): Promise<void> {
    if (!this.statusIconEl || !this.textEl || !this.statusBarEl) return;
    if (this.refreshing) return;
    this.refreshing = true;
    try {
      const openVault = this.getCurrentVaultPath();
      const cfg = readConfig(openVault);
      const installStatus = getDaemonInstallStatus();

      // If not set up yet, show neutral grey icon prompting setup
      if (installStatus === "not_installed" || !configExists()) {
        this.applyVisualState("stopped");
        this.textEl.setText("");
        this.textEl.style.display = "none";
        const tip = "Google Drive Sync — Not set up yet (click to configure)";
        this.statusBarEl.setAttr("aria-label", tip);
        this.ribbonIconEl?.setAttr("aria-label", tip);
        return;
      }

      // If daemon is syncing a DIFFERENT vault, never show green for this vault!
      if (openVault && openVault.replace(/\/+$/, "") !== cfg.VAULT_ROOT.replace(/\/+$/, "")) {
        const otherName = path.basename(cfg.VAULT_ROOT) || cfg.VAULT_ROOT;
        this.applyVisualState("stopped");
        this.textEl.setText("");
        this.textEl.style.display = "none";
        const tip = `Google Drive Sync is active for another vault ("${otherName}")`;
        this.statusBarEl.setAttr("aria-label", tip);
        this.ribbonIconEl?.setAttr("aria-label", tip);
        return;
      }

      const nowMs = Date.now();
      if (forceCheck || nowMs - this.lastOnlineCheckMs >= 3000) {
        this.lastOnlineCheckMs = nowMs;
        this.cachedOnline = await checkOnlineNow();
      }
      if (forceCheck || nowMs - this.lastDaemonCheckMs >= 10000) {
        this.lastDaemonCheckMs = nowMs;
        this.cachedDaemonState = await getDaemonState();
      }

      const status = readSyncStatus(cfg.VAULT_ROOT);
      const age = formatRelativeAge(status.lastOkEpoch);

      let visualState: StatusVisualState = "ok";
      // Icon-only by default (clean Minimal UI); compact label only for actionable errors/conflicts
      let label = "";
      let tooltip = `Google Drive Sync — Connected (${cfg.REMOTE_ROOT}, last synced ${age})`;

      if (this.isManualSyncing) {
        visualState = "syncing";
        tooltip = `Google Drive Sync — Syncing ${cfg.REMOTE_ROOT}…`;
      } else if (!this.cachedOnline || status.lastStatus === "offline") {
        visualState = "warn";
        tooltip = `Google Drive Sync — Offline (last synced ${age})`;
      } else if (status.lastStatus === "error:oauth") {
        visualState = "error";
        label = "OAuth";
        tooltip = status.lastErrorSummary || "Google Drive Sync — OAuth token expired (click for details)";
      } else if (status.lastStatus === "error:resync") {
        visualState = "error";
        label = "Resync";
        tooltip = status.lastErrorSummary || "Google Drive Sync — Needs --resync (click for details)";
      } else if (status.lastStatus.startsWith("error") || status.lastStatus === "preflight_error") {
        visualState = "error";
        label = "Error";
        tooltip = status.lastErrorSummary || "Google Drive Sync — Error (click for details)";
      } else if (this.cachedDaemonState === "stopped") {
        visualState = "stopped";
        tooltip = `Google Drive Sync — Paused (last synced ${age}; click to resume)`;
      } else if (status.conflicts.length > 0) {
        visualState = "warn";
        label = `${status.conflicts.length}`;
        tooltip = `Google Drive Sync — ${status.conflicts.length} conflict(s): ${status.conflicts.join(", ")}`;
      } else if (!status.stateFileExists) {
        visualState = "warn";
        tooltip = "Google Drive Sync — Waiting for first sync status from daemon";
      }

      this.applyVisualState(visualState);
      if (label) {
        this.textEl.setText(label);
        this.textEl.style.display = "";
      } else {
        this.textEl.setText("");
        this.textEl.style.display = "none";
      }
      this.statusBarEl.setAttr("aria-label", tooltip);
      if (this.ribbonIconEl) {
        this.ribbonIconEl.setAttr("aria-label", tooltip);
      }
    } finally {
      this.refreshing = false;
    }
  }
}
