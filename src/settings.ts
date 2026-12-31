import { App, FileSystemAdapter, Modal, Notice, PluginSettingTab, Setting } from "obsidian";
import {
  checkPrerequisites,
  configExists,
  countVaultUserFiles,
  getDaemonState,
  hasBisyncListingForPair,
  installDaemon,
  Prerequisites,
  readConfig,
  readFilter,
  restartDaemon,
  runDryRun,
  runResync,
  startDaemon,
  stopDaemon,
  SyncConfig,
  triggerManualSync,
  uninstallDaemon,
  validateConfig,
  writeConfig,
  writeFilter,
} from "./backend";
import type ObsidianGDriveSyncPlugin from "./main";

class ConfirmModal extends Modal {
  private titleText: string;
  private messageText: string;
  private confirmLabel: string;
  private onConfirm: () => Promise<void>;

  constructor(
    app: App,
    titleText: string,
    messageText: string,
    confirmLabel: string,
    onConfirm: () => Promise<void>
  ) {
    super(app);
    this.titleText = titleText;
    this.messageText = messageText;
    this.confirmLabel = confirmLabel;
    this.onConfirm = onConfirm;
  }

  onOpen(): void {
    const { contentEl } = this;
    contentEl.empty();
    contentEl.createEl("h2", { text: this.titleText });
    contentEl.createEl("p", { text: this.messageText });
    const row = contentEl.createDiv({ cls: "ogds-actions" });
    const cancelBtn = row.createEl("button", { text: "Cancel" });
    cancelBtn.addEventListener("click", () => this.close());
    const okBtn = row.createEl("button", { text: this.confirmLabel, cls: "mod-warning" });
    okBtn.addEventListener("click", async () => {
      this.close();
      await this.onConfirm();
    });
  }
}

class OutputModal extends Modal {
  private titleText: string;
  private outputText: string;

  constructor(app: App, titleText: string, outputText: string) {
    super(app);
    this.titleText = titleText;
    this.outputText = outputText;
  }

  onOpen(): void {
    const { contentEl } = this;
    contentEl.empty();
    contentEl.createEl("h2", { text: this.titleText });
    contentEl.createEl("pre", { cls: "ogds-log-box ogds-log-box-tall", text: this.outputText || "(no output)" });
    const row = contentEl.createDiv({ cls: "ogds-actions" });
    const closeBtn = row.createEl("button", { text: "Close", cls: "mod-cta" });
    closeBtn.addEventListener("click", () => this.close());
  }
}

export class SyncSettingTab extends PluginSettingTab {
  private plugin: ObsidianGDriveSyncPlugin;
  private draft!: SyncConfig;
  private draftFilter = "";
  private filterChanged = false;
  private setupContainer: HTMLElement | null = null;

  constructor(app: App, plugin: ObsidianGDriveSyncPlugin) {
    super(app, plugin);
    this.plugin = plugin;
  }

  private getCurrentVaultBasePath(): string | undefined {
    const adapter = this.app.vault.adapter;
    if (adapter instanceof FileSystemAdapter) {
      return adapter.getBasePath();
    }
    return undefined;
  }

  display(): void {
    const { containerEl } = this;
    containerEl.empty();

    this.draft = readConfig(this.getCurrentVaultBasePath());
    this.draftFilter = readFilter(this.draft);
    this.filterChanged = false;

    containerEl.createEl("h2", { text: "Google Drive Sync (rclone daemon)" });
    containerEl.createEl("p", {
      text: "Installs and manages the native OS background sync daemon (systemd on Linux, launchd on macOS), editing ~/.config/obsidian-gdrive-sync/config.env and filter.txt directly.",
      cls: "setting-item-description",
    });

    const currentVaultPath = this.getCurrentVaultBasePath();
    if (
      configExists() &&
      currentVaultPath &&
      currentVaultPath.replace(/\/+$/, "") !== this.draft.VAULT_ROOT.replace(/\/+$/, "")
    ) {
      containerEl.createDiv({
        cls: "ogds-warn-box",
        text: `Heads up: The background sync daemon is currently linked to '${this.draft.VAULT_ROOT}', which is different from this open vault ('${currentVaultPath}'). Saving or resyncing here would retarget your global sync daemon.`,
      });
    }

    // Dynamic Setup & Daemon Lifecycle panel
    this.setupContainer = containerEl.createDiv({ cls: "ogds-setup-card" });
    this.setupContainer.createEl("p", { text: "Checking prerequisites & daemon status…", cls: "setting-item-description" });
    void this.renderSetupCard();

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
      .setDesc("Absolute path to the local vault synced with REMOTE_ROOT (defaults to current vault).")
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

    // Filter rules (full-width vertical layout)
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
          await this.confirmResyncIfNeeded(async () => {
            await this.saveAll(true);
          });
        })
      );
  }

  private async confirmResyncIfNeeded(action: () => Promise<void>): Promise<void> {
    const existingFiles = countVaultUserFiles(this.draft.VAULT_ROOT);
    const alreadyLinked = hasBisyncListingForPair(this.draft);

    if (existingFiles > 0 && !alreadyLinked) {
      const countLabel = existingFiles >= 500 ? "500+" : String(existingFiles);
      new ConfirmModal(
        this.app,
        "Warning: Non-Empty Unlinked Vault!",
        `'${this.draft.VAULT_ROOT}' already contains ${countLabel} file(s) and has never been linked to '${this.draft.REMOTE_ROOT}'. Running --resync will MERGE local files up into Google Drive and pull remote files into this folder (overwriting matching filenames). Use an empty folder for a clean pull, or run Dry-Run Preview first.`,
        "Merge & Re-sync Anyway",
        action
      ).open();
      return;
    }

    await action();
  }

  private async renderSetupCard(): Promise<void> {
    if (!this.setupContainer) return;
    const prereqs: Prerequisites = await checkPrerequisites();
    this.setupContainer.empty();

    this.setupContainer.createEl("h3", { text: "Setup & Daemon Status", cls: "ogds-setup-title" });

    const grid = this.setupContainer.createDiv({ cls: "ogds-grid" });
    const addCheck = (label: string, text: string, state: "ok" | "warn" | "error") => {
      grid.createDiv({ cls: "ogds-grid-label", text: label });
      const val = grid.createDiv({ cls: `ogds-grid-value ogds-check-${state}` });
      val.setText(text);
    };

    if (prereqs.rcloneVersion) {
      addCheck("rclone", `✓ ${prereqs.rcloneVersion}`, "ok");
    } else {
      addCheck("rclone", `✗ Not found — run: ${prereqs.installHint}`, "error");
    }

    if (prereqs.watcherInstalled) {
      addCheck("File watcher", `✓ ${prereqs.watcherName} installed (instant local → Drive)`, "ok");
    } else {
      addCheck("File watcher", `! ${prereqs.watcherName} missing (polling-only fallback — run: ${prereqs.installHint})`, "warn");
    }

    if (prereqs.remotes.length > 0) {
      addCheck("rclone remotes", `✓ ${prereqs.remotes.join(", ")}`, "ok");
    } else {
      addCheck("rclone remotes", "✗ None configured — run 'rclone config' in terminal first", "error");
    }

    const installLabel =
      prereqs.installStatus === "up_to_date"
        ? "✓ Installed & up to date"
        : prereqs.installStatus === "outdated"
          ? "! Update available (click Update Daemon)"
          : "✗ Not installed yet";
    addCheck(
      "Daemon scripts",
      installLabel,
      prereqs.installStatus === "up_to_date" ? "ok" : prereqs.installStatus === "outdated" ? "warn" : "error"
    );

    addCheck(
      "Service state",
      prereqs.daemonState === "running"
        ? "✓ Running in background"
        : prereqs.hasBisyncListing
          ? "! Stopped / paused"
          : "! Needs initial --resync",
      prereqs.daemonState === "running" ? "ok" : "warn"
    );

    // Primary lifecycle buttons
    const actionsRow = this.setupContainer.createDiv({ cls: "ogds-settings-actions" });

    const installBtnText =
      prereqs.installStatus === "not_installed"
        ? "Install Daemon"
        : prereqs.installStatus === "outdated"
          ? "Update Daemon"
          : "Reinstall Scripts";

    const installBtn = actionsRow.createEl("button", {
      text: installBtnText,
      cls: prereqs.installStatus !== "up_to_date" ? "mod-cta" : "",
    });
    installBtn.disabled = !prereqs.rcloneVersion;
    installBtn.addEventListener("click", async () => {
      const n = new Notice(`${installBtnText}…`, 0);
      const res = await installDaemon(this.draft, this.draftFilter, false);
      n.hide();
      if (res.ok) {
        new Notice(res.stdout || "Daemon installed.", 5000);
      } else {
        new Notice(`Install failed: ${(res.stderr || res.stdout).slice(0, 200)}`, 8000);
      }
      await this.plugin.refreshStatus(true);
      await this.renderSetupCard();
    });

    const dryRunBtn = actionsRow.createEl("button", { text: "Dry-Run Preview" });
    dryRunBtn.disabled = !prereqs.rcloneVersion || prereqs.remotes.length === 0;
    dryRunBtn.addEventListener("click", async () => {
      const n = new Notice("Running rclone bisync --dry-run…", 0);
      const res = await runDryRun(this.draft, this.draftFilter);
      n.hide();
      const combined = [res.stdout, res.stderr].filter(Boolean).join("\n").trim();
      new OutputModal(
        this.app,
        res.ok ? "Dry-Run Preview (No Changes Made)" : "Dry-Run Failed",
        combined
      ).open();
    });

    const initResyncBtn = actionsRow.createEl("button", {
      text: prereqs.hasBisyncListing ? "Install & Re-sync" : "Install & Initial Sync (--resync)",
      cls: !prereqs.hasBisyncListing && prereqs.remotes.length > 0 ? "mod-cta" : "",
    });
    initResyncBtn.disabled = !prereqs.rcloneVersion || prereqs.remotes.length === 0;
    initResyncBtn.addEventListener("click", async () => {
      await this.confirmResyncIfNeeded(async () => {
        const n = new Notice("Installing daemon & running bisync --resync…", 0);
        const res = await installDaemon(this.draft, this.draftFilter, true);
        n.hide();
        if (res.ok) {
          new Notice(res.stdout || "Installed, synced, and started daemon.", 5000);
        } else {
          new Notice(`Failed: ${(res.stderr || res.stdout).slice(0, 200)}`, 8000);
        }
        await this.plugin.refreshStatus(true);
        await this.renderSetupCard();
      });
    });

    if (prereqs.installStatus !== "not_installed") {
      const syncNowBtn = actionsRow.createEl("button", {
        text: "Sync Now",
        cls: prereqs.installStatus === "up_to_date" && prereqs.hasBisyncListing ? "mod-cta" : "",
      });
      syncNowBtn.addEventListener("click", async () => {
        const n = new Notice("Syncing with Google Drive…", 0);
        const res = await triggerManualSync();
        n.hide();
        new Notice(res.ok ? "Sync completed." : `Sync failed: ${res.stderr.slice(0, 180)}`, res.ok ? 3000 : 8000);
        await this.plugin.refreshStatus(true);
        await this.renderSetupCard();
      });

      const toggleBtn = actionsRow.createEl("button", {
        text: prereqs.daemonState === "running" ? "Pause Daemon" : "Start Daemon",
      });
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
        await this.renderSetupCard();
      });

      const uninstallBtn = actionsRow.createEl("button", { text: "Uninstall Daemon", cls: "mod-warning" });
      uninstallBtn.addEventListener("click", () => {
        new ConfirmModal(
          this.app,
          "Uninstall Background Daemon?",
          "This stops and removes the OS service and ~/.local/bin/obsidian-gdrive-{sync,watch}. Your Google Drive data, local vault, and config.env will NOT be deleted.",
          "Uninstall Daemon",
          async () => {
            const res = await uninstallDaemon();
            new Notice(res.ok ? res.stdout : `Uninstall failed: ${res.stderr}`, 6000);
            await this.plugin.refreshStatus(true);
            await this.renderSetupCard();
          }
        ).open();
      });
    }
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
    await this.renderSetupCard();
  }
}
