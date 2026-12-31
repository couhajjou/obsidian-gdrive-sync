import { App, FileSystemAdapter, Modal, Notice, PluginSettingTab, Setting } from "obsidian";
import * as fs from "fs";
import * as path from "path";
import {
  checkPrerequisites,
  configExists,
  countVaultUserFiles,
  formatRelativeAge,
  getDaemonState,
  hasBisyncListingForPair,
  inspectRemoteFolder,
  installDaemon,
  Prerequisites,
  readConfig,
  readFilter,
  readRecentLogs,
  readSyncStatus,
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
import { createDriveIconEl } from "./icons";
import type ObsidianGDriveSyncPlugin from "./main";

class ConfirmModal extends Modal {
  private titleText: string;
  private bodyParagraphs: string[];
  private confirmLabel: string;
  private dangerous: boolean;
  private onConfirm: () => Promise<void>;

  constructor(
    app: App,
    titleText: string,
    bodyParagraphs: string[],
    confirmLabel: string,
    dangerous: boolean,
    onConfirm: () => Promise<void>
  ) {
    super(app);
    this.titleText = titleText;
    this.bodyParagraphs = bodyParagraphs;
    this.confirmLabel = confirmLabel;
    this.dangerous = dangerous;
    this.onConfirm = onConfirm;
  }

  onOpen(): void {
    const { contentEl } = this;
    contentEl.empty();
    contentEl.createEl("h2", { text: this.titleText });
    for (const p of this.bodyParagraphs) {
      contentEl.createEl("p", { text: p });
    }
    const row = contentEl.createDiv({ cls: "ogds-actions" });
    const cancelBtn = row.createEl("button", { text: "Cancel" });
    cancelBtn.addEventListener("click", () => this.close());
    const okBtn = row.createEl("button", {
      text: this.confirmLabel,
      cls: this.dangerous ? "mod-warning" : "mod-cta",
    });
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
    contentEl.createEl("pre", {
      cls: "ogds-log-box ogds-log-box-tall",
      text: this.outputText || "(no output)",
    });
    const row = contentEl.createDiv({ cls: "ogds-actions" });
    const closeBtn = row.createEl("button", { text: "Close", cls: "mod-cta" });
    closeBtn.addEventListener("click", () => this.close());
  }
}

type SpeedPreset = "fast" | "balanced" | "saver";

function detectSpeedPreset(cfg: SyncConfig): SpeedPreset {
  if (cfg.POLL_AC_OBSIDIAN <= 15) return "fast";
  if (cfg.POLL_AC_OBSIDIAN <= 35) return "balanced";
  return "saver";
}

function applySpeedPreset(cfg: SyncConfig, preset: SpeedPreset): void {
  if (preset === "fast") {
    cfg.POLL_AC_OBSIDIAN = 10;
    cfg.POLL_BAT_OBSIDIAN = 20;
    cfg.POLL_BACKGROUND = 60;
    cfg.DEBOUNCE_SECONDS = 3;
  } else if (preset === "balanced") {
    cfg.POLL_AC_OBSIDIAN = 30;
    cfg.POLL_BAT_OBSIDIAN = 60;
    cfg.POLL_BACKGROUND = 120;
    cfg.DEBOUNCE_SECONDS = 5;
  } else {
    cfg.POLL_AC_OBSIDIAN = 60;
    cfg.POLL_BAT_OBSIDIAN = 120;
    cfg.POLL_BACKGROUND = 300;
    cfg.DEBOUNCE_SECONDS = 5;
  }
}

function splitRemoteRoot(remoteRoot: string): { remote: string; folder: string } {
  const idx = remoteRoot.indexOf(":");
  if (idx <= 0) {
    return { remote: "gdrive:", folder: remoteRoot.replace(/^\/+|\/+$/g, "") || "Vault" };
  }
  return {
    remote: remoteRoot.slice(0, idx + 1),
    folder: remoteRoot.slice(idx + 1).replace(/^\/+|\/+$/g, ""),
  };
}

export class SyncSettingTab extends PluginSettingTab {
  private plugin: ObsidianGDriveSyncPlugin;
  private busy = false;

  constructor(app: App, plugin: ObsidianGDriveSyncPlugin) {
    super(app, plugin);
    this.plugin = plugin;
  }

  private async runGuarded(fn: () => Promise<void>): Promise<void> {
    if (this.busy) {
      new Notice("Another sync action is already running…");
      return;
    }
    this.busy = true;
    try {
      await fn();
    } finally {
      this.busy = false;
    }
  }

  private getCurrentVaultPath(): string {
    const adapter = this.app.vault.adapter;
    if (adapter instanceof FileSystemAdapter) {
      return adapter.getBasePath();
    }
    return "";
  }

  display(): void {
    const { containerEl } = this;
    containerEl.empty();
    containerEl.createEl("h2", { text: "Google Drive Sync" });
    const loading = containerEl.createEl("p", {
      text: "Checking connection…",
      cls: "setting-item-description",
    });

    void this.renderContent(loading);
  }

  private async renderContent(loadingEl: HTMLElement): Promise<void> {
    const { containerEl } = this;
    const openVaultPath = this.getCurrentVaultPath();
    const prereqs = await checkPrerequisites();
    loadingEl.remove();

    const hasSavedConfig = configExists();
    const savedCfg = readConfig(openVaultPath);

    // SAFETY LOCK: Another vault is already actively configured on this machine
    const isLinkedElsewhere =
      hasSavedConfig &&
      prereqs.installStatus !== "not_installed" &&
      Boolean(openVaultPath) &&
      openVaultPath.replace(/\/+$/, "") !== savedCfg.VAULT_ROOT.replace(/\/+$/, "");

    if (isLinkedElsewhere) {
      this.renderLockedOtherVault(containerEl, savedCfg);
      return;
    }

    const isConnected =
      hasSavedConfig &&
      prereqs.installStatus !== "not_installed" &&
      hasBisyncListingForPair(savedCfg);

    if (!isConnected) {
      this.renderSetupWizard(containerEl, prereqs, savedCfg, openVaultPath);
    } else {
      await this.renderConnectedDashboard(containerEl, prereqs, savedCfg);
    }
  }

  // --- View 1: Protective Lock when opened inside a different vault ---
  private renderLockedOtherVault(containerEl: HTMLElement, savedCfg: SyncConfig): void {
    const otherName = path.basename(savedCfg.VAULT_ROOT) || savedCfg.VAULT_ROOT;
    const card = containerEl.createDiv({ cls: "ogds-setup-card" });
    card.createEl("h3", { text: `Already Syncing "${otherName}"`, cls: "ogds-setup-title" });
    card.createEl("p", {
      text: `Google Drive Sync is currently active for "${otherName}" (${savedCfg.VAULT_ROOT} ↔ ${savedCfg.REMOTE_ROOT}). Only one vault is synced at a time so two vaults can never accidentally mix.`,
    });
    card.createEl("p", {
      text: `Open "${otherName}" in Obsidian to manage its sync settings—or disconnect it first if you want to switch to this vault instead.`,
      cls: "setting-item-description",
    });

    const row = card.createDiv({ cls: "ogds-settings-actions" });
    const disconnectBtn = row.createEl("button", {
      text: `Disconnect "${otherName}"`,
      cls: "mod-warning",
    });
    disconnectBtn.addEventListener("click", () => {
      new ConfirmModal(
        this.app,
        `Disconnect "${otherName}"?`,
        [
          `This stops background syncing for "${otherName}".`,
          "No files on Google Drive or on your computer will be deleted.",
        ],
        "Disconnect",
        true,
        async () => {
          const { configFile } = await import("./backend").then((m) => m.getPaths());
          await uninstallDaemon();
          try {
            fs.rmSync(configFile, { force: true });
          } catch {
            // ignore
          }
          new Notice(`Disconnected "${otherName}". You can now set up this vault.`);
          await this.plugin.refreshStatus(true);
          this.display();
        }
      ).open();
    });
  }

  // --- View 2: Guided 3-Step First-Time Setup Wizard ---
  private renderSetupWizard(
    containerEl: HTMLElement,
    prereqs: Prerequisites,
    initialCfg: SyncConfig,
    openVaultPath: string
  ): void {
    const vaultPath = openVaultPath || initialCfg.VAULT_ROOT;
    const vaultName = path.basename(vaultPath) || "Vault";
    const parsed = splitRemoteRoot(initialCfg.REMOTE_ROOT);

    let selectedRemote =
      prereqs.remotes.includes(parsed.remote)
        ? parsed.remote
        : prereqs.remotes[0] || "gdrive:";
    let folderName = parsed.folder || vaultName;

    containerEl.createEl("p", {
      text: "Sync this vault two-ways with a folder on your Google Drive.",
      cls: "setting-item-description",
    });

    // Step 1: Check Tools & Account
    const step1 = containerEl.createDiv({ cls: "ogds-setup-card" });
    step1.createEl("h3", { text: "1. Check Requirements", cls: "ogds-setup-title" });

    const grid = step1.createDiv({ cls: "ogds-grid" });
    const addRow = (k: string, v: string, state: "ok" | "warn" | "error") => {
      grid.createDiv({ cls: "ogds-grid-label", text: k });
      grid.createDiv({ cls: `ogds-grid-value ogds-check-${state}`, text: v });
    };

    addRow(
      "rclone",
      prereqs.rcloneVersion ? "✓ Installed" : `✗ Missing — install with: ${prereqs.installHint}`,
      prereqs.rcloneVersion ? "ok" : "error"
    );
    addRow(
      "Instant file watcher",
      prereqs.watcherInstalled
        ? `✓ Installed (${prereqs.watcherName})`
        : `! Optional — install with: ${prereqs.installHint}`,
      prereqs.watcherInstalled ? "ok" : "warn"
    );
    addRow(
      "Google Drive login",
      prereqs.remotes.length > 0
        ? `✓ Connected (${prereqs.remotes.join(", ")})`
        : "✗ Not signed in yet — run 'rclone config' in your terminal",
      prereqs.remotes.length > 0 ? "ok" : "error"
    );

    if (!prereqs.rcloneVersion || prereqs.remotes.length === 0) {
      const helpActions = step1.createDiv({ cls: "ogds-settings-actions" });
      if (!prereqs.rcloneVersion) {
        const copyInstall = helpActions.createEl("button", { text: "Copy Install Command" });
        copyInstall.addEventListener("click", async () => {
          await navigator.clipboard.writeText(prereqs.installHint.replace(/\s+\(or.*\)$/, ""));
          new Notice("Copied install command to clipboard.");
        });
      } else if (prereqs.remotes.length === 0) {
        const copyCfg = helpActions.createEl("button", { text: "Copy 'rclone config' Command" });
        copyCfg.addEventListener("click", async () => {
          await navigator.clipboard.writeText("rclone config");
          new Notice("Copied 'rclone config' to clipboard.");
        });
      }
      const recheckBtn = helpActions.createEl("button", { text: "Check Again", cls: "mod-cta" });
      recheckBtn.addEventListener("click", () => this.display());
      return;
    }

    // Step 2: Choose Google Drive Folder (vault path is locked automatically!)
    const step2 = containerEl.createDiv({ cls: "ogds-setup-card" });
    step2.createEl("h3", { text: "2. Choose Google Drive Folder", cls: "ogds-setup-title" });

    if (prereqs.remotes.length > 1) {
      new Setting(step2)
        .setName("Google Drive account")
        .setDesc("Choose which configured rclone remote to use.")
        .addDropdown((dd) => {
          for (const r of prereqs.remotes) {
            dd.addOption(r, r);
          }
          dd.setValue(selectedRemote);
          dd.onChange((val) => {
            selectedRemote = val;
            updatePreview();
          });
        });
    }

    let previewEl: HTMLElement | null = null;
    const updatePreview = () => {
      if (!previewEl) return;
      const cleanFolder = folderName.trim().replace(/^\/+|\/+$/g, "");
      previewEl.setText(
        cleanFolder
          ? `Will sync: ${selectedRemote}${cleanFolder}  ↔  ${vaultPath}`
          : "Enter a folder name on Google Drive (syncing the entire root Drive is disabled for safety)."
      );
    };

    new Setting(step2)
      .setName("Folder name on Google Drive")
      .setDesc("Dedicated folder for this vault (created automatically if it doesn't exist yet).")
      .addText((text) =>
        text
          .setPlaceholder(vaultName)
          .setValue(folderName)
          .onChange((val) => {
            folderName = val;
            updatePreview();
          })
      );

    previewEl = step2.createEl("p", { cls: "setting-item-description ogds-preview-line" });
    updatePreview();

    // Step 3: Safe Start
    const step3 = containerEl.createDiv({ cls: "ogds-setup-card" });
    step3.createEl("h3", { text: "3. Start Syncing", cls: "ogds-setup-title" });
    step3.createEl("p", {
      text: "Syncs Markdown notes, JSON/YAML data, and PDFs (up to 20 MB). Keeps .obsidian settings local so devices never clash.",
      cls: "setting-item-description",
    });

    const actions = step3.createDiv({ cls: "ogds-settings-actions" });

    const buildDraftConfig = (): SyncConfig => {
      const cleanFolder = folderName.trim().replace(/^\/+|\/+$/g, "");
      return {
        ...initialCfg,
        REMOTE_ROOT: `${selectedRemote}${cleanFolder}`,
        VAULT_ROOT: vaultPath,
      };
    };

    const startBtn = actions.createEl("button", {
      text: "Connect & Start Sync",
      cls: "mod-cta",
    });

    const previewBtn = actions.createEl("button", { text: "Preview Files First" });

    previewBtn.addEventListener("click", async () => {
      const cfg = buildDraftConfig();
      const err = validateConfig(cfg);
      if (err) {
        new Notice(err, 6000);
        return;
      }
      const n = new Notice("Checking files on Google Drive…", 0);
      const res = await runDryRun(cfg, readFilter(cfg));
      n.hide();
      new OutputModal(
        this.app,
        res.ok ? "Sync Preview (No Changes Made)" : "Preview Error",
        [res.stdout, res.stderr].filter(Boolean).join("\n").trim()
      ).open();
    });

    startBtn.addEventListener("click", async () => {
      const cfg = buildDraftConfig();
      const err = validateConfig(cfg);
      if (err) {
        new Notice(err, 6000);
        return;
      }

      startBtn.disabled = true;
      const checkNotice = new Notice("Checking local and Google Drive folders…", 0);
      const localCount = countVaultUserFiles(cfg.VAULT_ROOT);
      const alreadyLinked = hasBisyncListingForPair(cfg);
      const remoteInfo = await inspectRemoteFolder(cfg, readFilter(cfg));
      checkNotice.hide();
      startBtn.disabled = false;

      if (remoteInfo.state === "auth_error") {
        new Notice(
          `Could not reach ${cfg.REMOTE_ROOT}: ${remoteInfo.error?.slice(0, 160) || "Check rclone login"}`,
          8000
        );
        return;
      }

      const doInstallAndStart = async (mode: "path1" | "newer") => {
        const n = new Notice("Setting up background sync & syncing files…", 0);
        const res = await installDaemon(cfg, readFilter(cfg), true, mode);
        n.hide();
        if (res.ok) {
          new Notice("Google Drive Sync is live!");
        } else {
          new Notice(`Setup failed: ${(res.stderr || res.stdout).slice(0, 200)}`, 8000);
        }
        await this.plugin.refreshStatus(true);
        this.display();
      };

      // HARD BLOCK when BOTH local and remote already contain unlinked files (no merge override!)
      if (!alreadyLinked && localCount > 0 && remoteInfo.state === "has_files") {
        const localLabel = localCount >= 500 ? "500+" : String(localCount);
        const modal = new Modal(this.app);
        modal.onOpen = () => {
          const { contentEl } = modal;
          contentEl.empty();
          contentEl.createEl("h2", { text: "Cannot Connect — Both Folders Have Files" });
          contentEl.createEl("p", {
            text: `This Obsidian vault already contains ${localLabel} file(s), and "${cfg.REMOTE_ROOT}" on Google Drive also contains ${remoteInfo.fileCount} file(s).`,
          });
          contentEl.createEl("p", {
            text: "To guarantee no notes are overwritten or mixed by mistake, first-time setup requires one side to be empty:",
          });
          const list = contentEl.createEl("ul");
          list.createEl("li", {
            text: "Downloading an existing Google Drive vault? Open a new empty Obsidian vault and connect from there.",
          });
          list.createEl("li", {
            text: "Uploading this vault to Google Drive? Enter a new folder name on Google Drive in Step 2.",
          });
          contentEl.createEl("p", {
            text: "If you want to combine files from two places, connect one first, then copy the extra files in afterward so normal conflict protection preserves both versions.",
            cls: "setting-item-description",
          });
          const row = contentEl.createDiv({ cls: "ogds-actions" });
          const okBtn = row.createEl("button", { text: "Got It", cls: "mod-cta" });
          okBtn.addEventListener("click", () => modal.close());
        };
        modal.open();
        return;
      }

      await doInstallAndStart("newer");
    });
  }

  // --- View 3: Clean Connected Dashboard ---
  private async renderConnectedDashboard(
    containerEl: HTMLElement,
    prereqs: Prerequisites,
    cfg: SyncConfig
  ): Promise<void> {
    const status = readSyncStatus(cfg.VAULT_ROOT);
    const parsed = splitRemoteRoot(cfg.REMOTE_ROOT);
    const vaultName = path.basename(cfg.VAULT_ROOT) || cfg.VAULT_ROOT;

    // 1. Status & Quick Actions Card
    const card = containerEl.createDiv({ cls: "ogds-setup-card" });
    const header = card.createDiv({ cls: "ogds-modal-header" });
    const titleWrap = header.createDiv({ cls: "ogds-title-inline" });
    const icon = createDriveIconEl(titleWrap, 18);
    icon.classList.add(
      status.lastStatus.startsWith("error")
        ? "ogds-state-error"
        : prereqs.daemonState !== "running"
          ? "ogds-state-stopped"
          : status.lastStatus === "offline" || status.conflicts.length > 0
            ? "ogds-state-warn"
            : "ogds-state-ok"
    );
    titleWrap.createEl("h3", {
      text:
        prereqs.daemonState === "running"
          ? `Connected to "${parsed.folder}"`
          : `Paused ("${parsed.folder}")`,
      cls: "ogds-setup-title",
    });

    const grid = card.createDiv({ cls: "ogds-grid" });
    const addRow = (k: string, v: string) => {
      grid.createDiv({ cls: "ogds-grid-label", text: k });
      grid.createDiv({ cls: "ogds-grid-value", text: v });
    };
    addRow("Google Drive folder", cfg.REMOTE_ROOT);
    addRow("Obsidian vault", `${vaultName} (${cfg.VAULT_ROOT})`);
    addRow("Last synced", formatRelativeAge(status.lastOkEpoch));

    if (status.lastErrorSummary && status.lastStatus.startsWith("error")) {
      card.createDiv({
        cls: "ogds-error-box",
        text: status.lastErrorSummary,
      });
    }

    if (prereqs.installStatus === "outdated") {
      card.createDiv({
        cls: "ogds-warn-box",
        text: "A newer version of the background sync helper is bundled with this plugin update.",
      });
    }

    const actions = card.createDiv({ cls: "ogds-settings-actions" });

    if (prereqs.installStatus === "outdated") {
      const updateBtn = actions.createEl("button", {
        text: "Update Background Helper",
        cls: "mod-cta",
      });
      updateBtn.addEventListener("click", () => {
        void this.runGuarded(async () => {
          const n = new Notice("Updating background helper…", 0);
          const res = await installDaemon(cfg, readFilter(cfg), false);
          n.hide();
          new Notice(res.ok ? "Background helper updated!" : `Update failed: ${res.stderr}`, 5000);
          await this.plugin.refreshStatus(true);
          this.display();
        });
      });
    }

    const syncBtn = actions.createEl("button", {
      text: "Sync Now",
      cls: prereqs.installStatus === "up_to_date" ? "mod-cta" : "",
    });
    syncBtn.addEventListener("click", () => {
      void this.runGuarded(async () => {
        const n = new Notice("Syncing with Google Drive…", 0);
        const res = await triggerManualSync();
        n.hide();
        new Notice(res.ok ? "All changes synced." : `Sync failed: ${res.stderr.slice(0, 160)}`, res.ok ? 3000 : 8000);
        await this.plugin.refreshStatus(true);
        this.display();
      });
    });

    const pauseResumeBtn = actions.createEl("button", {
      text: prereqs.daemonState === "running" ? "Pause Sync" : "Resume Sync",
    });
    pauseResumeBtn.addEventListener("click", () => {
      void this.runGuarded(async () => {
        const state = await getDaemonState();
        const res = state === "running" ? await stopDaemon() : await startDaemon();
        new Notice(
          res.ok
            ? state === "running"
              ? "Sync paused."
              : "Sync resumed."
            : `Failed: ${res.stderr.slice(0, 160)}`
        );
        await this.plugin.refreshStatus(true);
        this.display();
      });
    });

    const disconnectBtn = actions.createEl("button", {
      text: "Disconnect",
      cls: "mod-warning",
    });
    disconnectBtn.addEventListener("click", () => {
      new ConfirmModal(
        this.app,
        "Disconnect Google Drive Sync?",
        [
          "This stops and removes the background sync service.",
          "Your notes in Obsidian and on Google Drive stay completely untouched.",
        ],
        "Disconnect",
        true,
        async () => {
          const res = await uninstallDaemon();
          new Notice(res.ok ? "Disconnected Google Drive Sync." : `Failed: ${res.stderr}`, 5000);
          await this.plugin.refreshStatus(true);
          this.display();
        }
      ).open();
    });

    // 2. Simple Everyday Preferences (auto-save on change!)
    containerEl.createEl("h3", { text: "Preferences" });

    new Setting(containerEl)
      .setName("Sync speed")
      .setDesc("How often Google Drive is checked while Obsidian is open vs. closed (your own edits always push within a few seconds).")
      .addDropdown((dd) => {
        dd.addOption("fast", "Fast — 10s on power, 20s on battery, 1m when closed (Recommended)");
        dd.addOption("balanced", "Balanced — 30s on power, 1m on battery, 2m when closed");
        dd.addOption("saver", "Battery Saver — 1m on power, 2m on battery, 5m when closed");
        dd.setValue(detectSpeedPreset(cfg));
        dd.onChange(async (val) => {
          applySpeedPreset(cfg, val as SpeedPreset);
          writeConfig(cfg);
          await restartDaemon();
          new Notice("Sync speed updated.");
          await this.plugin.refreshStatus(true);
        });
      });

    new Setting(containerEl)
      .setName("Maximum file size")
      .setDesc("Larger files (such as videos or big archives) are skipped automatically.")
      .addDropdown((dd) => {
        const choices = ["10M", "20M", "50M", "100M"];
        if (!choices.includes(cfg.MAX_SIZE)) {
          dd.addOption(cfg.MAX_SIZE, `${cfg.MAX_SIZE} (Custom)`);
        }
        dd.addOption("10M", "10 MB");
        dd.addOption("20M", "20 MB (Recommended)");
        dd.addOption("50M", "50 MB");
        dd.addOption("100M", "100 MB");
        dd.setValue(cfg.MAX_SIZE);
        dd.onChange(async (val) => {
          cfg.MAX_SIZE = val;
          writeConfig(cfg);
          const n = new Notice("Updating max file size…", 0);
          await runResync("newer");
          n.hide();
          new Notice("Maximum file size updated.");
          await this.plugin.refreshStatus(true);
        });
      });

    // 3. Collapsed Advanced Section (out of the way for most users)
    const details = containerEl.createEl("details", { cls: "ogds-advanced-details" });
    details.createEl("summary", { text: "Advanced (Synced File Types & Diagnostics)" });

    let draftFilter = readFilter(cfg);
    const filterSetting = new Setting(details)
      .setName("Synced file rules (filter.txt)")
      .setDesc("Controls which file types and folders are included or ignored.")
      .addTextArea((area) => {
        area.inputEl.addClass("ogds-filter-textarea");
        area.setValue(draftFilter).onChange((val) => {
          draftFilter = val;
        });
      });
    filterSetting.settingEl.addClass("ogds-setting-vertical");

    const advActions = details.createDiv({ cls: "ogds-settings-actions" });

    const saveFilterBtn = advActions.createEl("button", {
      text: "Save File Rules",
      cls: "mod-cta",
    });
    saveFilterBtn.addEventListener("click", () => {
      void this.runGuarded(async () => {
        try {
          writeFilter(draftFilter, cfg);
        } catch (e) {
          new Notice((e as Error).message, 6000);
          return;
        }
        const n = new Notice("Applying new file rules…", 0);
        const res = await runResync("newer");
        n.hide();
        new Notice(
          res.ok ? "File rules saved and applied." : `Saved, but apply failed: ${res.stderr.slice(0, 160)}`,
          res.ok ? 4000 : 8000
        );
        await this.plugin.refreshStatus(true);
      });
    });

    const repairBtn = advActions.createEl("button", { text: "Repair Connection" });
    repairBtn.addEventListener("click", () => {
      void this.runGuarded(async () => {
        const n = new Notice("Repairing sync baseline…", 0);
        const res = await installDaemon(cfg, draftFilter, true, "newer");
        n.hide();
        new Notice(
          res.ok ? "Connection repaired and synced." : `Repair failed: ${(res.stderr || res.stdout).slice(0, 180)}`,
          res.ok ? 4000 : 8000
        );
        await this.plugin.refreshStatus(true);
        this.display();
      });
    });

    const logsBtn = advActions.createEl("button", { text: "View Recent Logs" });
    logsBtn.addEventListener("click", async () => {
      const logs = await readRecentLogs(40);
      new OutputModal(this.app, "Recent Sync Activity", logs).open();
    });
  }
}
