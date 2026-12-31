import { App, Notice, PluginSettingTab, Setting } from "obsidian";
import {
  getDaemonState,
  readConfig,
  readFilter,
  restartDaemon,
  runResync,
  startDaemon,
  stopDaemon,
  SyncConfig,
  triggerManualSync,
  validateConfig,
  writeConfig,
  writeFilter,
} from "./backend";
import type ObsidianGDriveSyncPlugin from "./main";

export class SyncSettingTab extends PluginSettingTab {
  private plugin: ObsidianGDriveSyncPlugin;
  private draft!: SyncConfig;
  private draftFilter = "";
  private filterChanged = false;

  constructor(app: App, plugin: ObsidianGDriveSyncPlugin) {
    super(app, plugin);
    this.plugin = plugin;
  }

  display(): void {
    const { containerEl } = this;
    containerEl.empty();

    this.draft = readConfig();
    this.draftFilter = readFilter(this.draft);
    this.filterChanged = false;

    containerEl.createEl("h2", { text: "Google Drive Sync (rclone daemon)" });
    containerEl.createEl("p", {
      text: "Edits ~/.config/obsidian-gdrive-sync/config.env and filter.txt directly, then reloads the background daemon.",
      cls: "setting-item-description",
    });

    // Quick service controls
    const actionsRow = containerEl.createDiv({ cls: "ogds-settings-actions" });

    const syncNowBtn = actionsRow.createEl("button", { text: "Sync Now", cls: "mod-cta" });
    syncNowBtn.addEventListener("click", async () => {
      const n = new Notice("Syncing DriveVault…", 0);
      const res = await triggerManualSync();
      n.hide();
      new Notice(res.ok ? "Sync completed." : `Sync failed: ${res.stderr.slice(0, 160)}`, res.ok ? 3000 : 8000);
      await this.plugin.refreshStatus(true);
    });

    const restartBtn = actionsRow.createEl("button", { text: "Restart Daemon" });
    restartBtn.addEventListener("click", async () => {
      const res = await restartDaemon();
      new Notice(res.ok ? "Daemon restarted." : `Restart failed: ${res.stderr.slice(0, 160)}`);
      await this.plugin.refreshStatus(true);
    });

    const toggleBtn = actionsRow.createEl("button", { text: "Pause / Resume Daemon" });
    toggleBtn.addEventListener("click", async () => {
      const state = await getDaemonState();
      const res = state === "running" ? await stopDaemon() : await startDaemon();
      new Notice(
        res.ok
          ? state === "running"
            ? "Daemon paused."
            : "Daemon started."
          : `Failed: ${res.stderr.slice(0, 160)}`
      );
      await this.plugin.refreshStatus(true);
    });

    // Core paths
    containerEl.createEl("h3", { text: "Vault & Remote" });

    new Setting(containerEl)
      .setName("Google Drive remote folder")
      .setDesc("rclone remote and folder path (e.g. gdrive:Vault). Changing this requires Re-sync.")
      .addText((text) =>
        text
          .setPlaceholder("gdrive:Vault")
          .setValue(this.draft.REMOTE_ROOT)
          .onChange((val) => {
            this.draft.REMOTE_ROOT = val;
          })
      );

    new Setting(containerEl)
      .setName("Local Obsidian vault path")
      .setDesc("Absolute path to the local vault synced with REMOTE_ROOT.")
      .addText((text) =>
        text
          .setPlaceholder("~/Documents/Obsidian/DriveVault")
          .setValue(this.draft.VAULT_ROOT)
          .onChange((val) => {
            this.draft.VAULT_ROOT = val;
          })
      );

    new Setting(containerEl)
      .setName("Maximum file size")
      .setDesc("Files larger than this are skipped (rclone size syntax, e.g. 20M).")
      .addText((text) =>
        text
          .setPlaceholder("20M")
          .setValue(this.draft.MAX_SIZE)
          .onChange((val) => {
            this.draft.MAX_SIZE = val;
          })
      );

    // Adaptive polling & debounce
    containerEl.createEl("h3", { text: "Adaptive Polling & Debounce" });

    new Setting(containerEl)
      .setName("Poll interval — Obsidian open + AC / Desktop (seconds)")
      .setDesc("How often Drive -> Local syncs while Obsidian is open on AC power or Mac mini.")
      .addText((text) =>
        text.setValue(String(this.draft.POLL_AC_OBSIDIAN)).onChange((val) => {
          this.draft.POLL_AC_OBSIDIAN = Number(val);
        })
      );

    new Setting(containerEl)
      .setName("Poll interval — Obsidian open + Battery (seconds)")
      .setDesc("How often Drive -> Local syncs while Obsidian is open on laptop battery.")
      .addText((text) =>
        text.setValue(String(this.draft.POLL_BAT_OBSIDIAN)).onChange((val) => {
          this.draft.POLL_BAT_OBSIDIAN = Number(val);
        })
      );

    new Setting(containerEl)
      .setName("Poll interval — Background / Obsidian closed (seconds)")
      .setDesc("How often Drive -> Local syncs when Obsidian is not running.")
      .addText((text) =>
        text.setValue(String(this.draft.POLL_BACKGROUND)).onChange((val) => {
          this.draft.POLL_BACKGROUND = Number(val);
        })
      );

    new Setting(containerEl)
      .setName("Local edit debounce (seconds)")
      .setDesc("Wait this many quiet seconds after saving a note before pushing to Drive.")
      .addText((text) =>
        text.setValue(String(this.draft.DEBOUNCE_SECONDS)).onChange((val) => {
          this.draft.DEBOUNCE_SECONDS = Number(val);
        })
      );

    new Setting(containerEl)
      .setName("Max debounce cap (seconds)")
      .setDesc("Force a sync even during continuous typing after this many seconds.")
      .addText((text) =>
        text.setValue(String(this.draft.MAX_DEBOUNCE_SECONDS)).onChange((val) => {
          this.draft.MAX_DEBOUNCE_SECONDS = Number(val);
        })
      );

    // Resilience
    containerEl.createEl("h3", { text: "Resilience & Alerting" });

    new Setting(containerEl)
      .setName("Bisync timeout")
      .setDesc("Kill a hung rclone process after this duration (e.g. 120s).")
      .addText((text) =>
        text.setValue(this.draft.BISYNC_TIMEOUT).onChange((val) => {
          this.draft.BISYNC_TIMEOUT = val;
        })
      );

    new Setting(containerEl)
      .setName("Transient failure alert threshold")
      .setDesc("Consecutive network/API errors before sending a desktop notification.")
      .addText((text) =>
        text.setValue(String(this.draft.TRANSIENT_ALERT_THRESHOLD)).onChange((val) => {
          this.draft.TRANSIENT_ALERT_THRESHOLD = Number(val);
        })
      );

    // Filter rules
    containerEl.createEl("h3", { text: "Filter Rules (filter.txt)" });
    const filterSetting = new Setting(containerEl)
      .setName("rclone --filter-from rules")
      .setDesc("Note: changing filter rules requires clicking 'Save & Re-sync' so rclone bisync updates its filter hash.")
      .addTextArea((area) => {
        area.inputEl.addClass("ogds-filter-textarea");
        area.setValue(this.draftFilter).onChange((val) => {
          this.draftFilter = val;
          this.filterChanged = true;
        });
      });
    filterSetting.settingEl.addClass("ogds-setting-vertical");

    // Save buttons
    new Setting(containerEl)
      .addButton((btn) =>
        btn
          .setButtonText("Save & Restart Daemon")
          .setCta()
          .onClick(async () => {
            await this.saveAll(false);
          })
      )
      .addButton((btn) =>
        btn.setButtonText("Save & Re-sync (--resync)").onClick(async () => {
          await this.saveAll(true);
        })
      );
  }

  private async saveAll(withResync: boolean): Promise<void> {
    const err = validateConfig(this.draft);
    if (err) {
      new Notice(`Invalid setting: ${err}`, 6000);
      return;
    }

    try {
      writeConfig(this.draft);
      if (this.filterChanged) {
        writeFilter(this.draftFilter, this.draft);
      }
    } catch (e) {
      new Notice(`Failed to save config: ${(e as Error).message}`, 8000);
      return;
    }

    if (withResync) {
      const n = new Notice("Saved config. Running bisync --resync…", 0);
      const res = await runResync();
      n.hide();
      if (res.ok) {
        new Notice("Config saved and bisync --resync completed.");
      } else {
        new Notice(`Config saved, but --resync failed: ${(res.stderr || res.stdout).slice(0, 180)}`, 8000);
      }
    } else {
      const res = await restartDaemon();
      if (res.ok) {
        new Notice(
          this.filterChanged
            ? "Saved & restarted daemon. Tip: you edited filter.txt — click 'Save & Re-sync' if bisync reports a filter change."
            : "Configuration saved and daemon restarted."
        );
      } else {
        new Notice(`Saved config, but daemon restart failed: ${res.stderr.slice(0, 160)}`, 8000);
      }
    }

    this.filterChanged = false;
    await this.plugin.refreshStatus(true);
  }
}
