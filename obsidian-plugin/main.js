"use strict";
var __create = Object.create;
var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __getProtoOf = Object.getPrototypeOf;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __export = (target, all) => {
  for (var name in all)
    __defProp(target, name, { get: all[name], enumerable: true });
};
var __copyProps = (to, from, except, desc) => {
  if (from && typeof from === "object" || typeof from === "function") {
    for (let key of __getOwnPropNames(from))
      if (!__hasOwnProp.call(to, key) && key !== except)
        __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
  }
  return to;
};
var __toESM = (mod, isNodeMode, target) => (target = mod != null ? __create(__getProtoOf(mod)) : {}, __copyProps(
  // If the importer is in node compatibility mode or this is not an ESM
  // file that has been converted to a CommonJS file using a Babel-
  // compatible transform (i.e. "__esModule" has not been set), then set
  // "default" to the CommonJS "module.exports" for node compatibility.
  isNodeMode || !mod || !mod.__esModule ? __defProp(target, "default", { value: mod, enumerable: true }) : target,
  mod
));
var __toCommonJS = (mod) => __copyProps(__defProp({}, "__esModule", { value: true }), mod);

// src/main.ts
var main_exports = {};
__export(main_exports, {
  default: () => ObsidianGDriveSyncPlugin
});
module.exports = __toCommonJS(main_exports);
var import_obsidian3 = require("obsidian");

// src/backend.ts
var import_child_process = require("child_process");
var fs = __toESM(require("fs"));
var os = __toESM(require("os"));
var path = __toESM(require("path"));
var DEFAULT_CONFIG = {
  REMOTE_ROOT: "gdrive:Vault",
  VAULT_ROOT: path.join(os.homedir(), "Documents", "Obsidian", "DriveVault"),
  FILTER_FILE: path.join(os.homedir(), ".config", "obsidian-gdrive-sync", "filter.txt"),
  MAX_SIZE: "20M",
  POLL_AC_OBSIDIAN: 10,
  POLL_BAT_OBSIDIAN: 20,
  POLL_BACKGROUND: 60,
  DEBOUNCE_SECONDS: 3,
  MAX_DEBOUNCE_SECONDS: 15,
  BISYNC_TIMEOUT: "120s",
  TRANSIENT_ALERT_THRESHOLD: 3
};
function isMacOS() {
  return process.platform === "darwin";
}
function getPaths() {
  const home = os.homedir();
  const uid = typeof process.getuid === "function" ? process.getuid() : 0;
  const runtimeBase = (process.env.XDG_RUNTIME_DIR || os.tmpdir()).replace(/\/+$/, "");
  const configDir = path.join(home, ".config", "obsidian-gdrive-sync");
  const stateDir = path.join(runtimeBase, `obsidian-gdrive-sync-${uid}`);
  const binDir = path.join(home, ".local", "bin");
  return {
    home,
    uid,
    configDir,
    configFile: path.join(configDir, "config.env"),
    defaultFilterFile: path.join(configDir, "filter.txt"),
    stateDir,
    statusFile: path.join(stateDir, "status.env"),
    conflictsFile: path.join(stateDir, "conflicts.seen"),
    syncBin: path.join(binDir, "obsidian-gdrive-sync"),
    watchBin: path.join(binDir, "obsidian-gdrive-watch"),
    macosPlist: path.join(home, "Library", "LaunchAgents", "com.obsidian-gdrive-sync.watch.plist"),
    macosLog: path.join(home, "Library", "Logs", "obsidian-gdrive-sync.log")
  };
}
function buildChildEnv() {
  const home = os.homedir();
  const extraPaths = [
    path.join(home, ".local", "bin"),
    "/opt/homebrew/bin",
    "/usr/local/bin",
    "/usr/bin",
    "/bin"
  ];
  const currentPath = process.env.PATH || "";
  const mergedPath = [...extraPaths, currentPath].filter(Boolean).join(":");
  return {
    ...process.env,
    HOME: home,
    PATH: mergedPath
  };
}
function runFile(file, args, timeoutMs = 12e4) {
  return new Promise((resolve) => {
    (0, import_child_process.execFile)(
      file,
      args,
      {
        env: buildChildEnv(),
        timeout: timeoutMs,
        maxBuffer: 2 * 1024 * 1024
      },
      (err, stdout, stderr) => {
        if (!err) {
          resolve({ ok: true, code: 0, stdout: stdout || "", stderr: stderr || "" });
          return;
        }
        const code = typeof err.code === "number" ? err.code : 1;
        resolve({
          ok: false,
          code,
          stdout: stdout || "",
          stderr: stderr || err.message || ""
        });
      }
    );
  });
}
function expandHome(val) {
  const home = os.homedir();
  return val.replace(/^\$\{HOME\}/, home).replace(/^\$HOME/, home).replace(/^~/, home);
}
function stripQuotes(val) {
  const trimmed = val.trim();
  if (trimmed.startsWith('"') && trimmed.endsWith('"') || trimmed.startsWith("'") && trimmed.endsWith("'")) {
    return trimmed.slice(1, -1);
  }
  return trimmed;
}
function readConfig() {
  const { configFile } = getPaths();
  const cfg = { ...DEFAULT_CONFIG };
  if (!fs.existsSync(configFile)) {
    return cfg;
  }
  const raw = fs.readFileSync(configFile, "utf8");
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eq = trimmed.indexOf("=");
    if (eq <= 0) continue;
    const key = trimmed.slice(0, eq).trim();
    const val = expandHome(stripQuotes(trimmed.slice(eq + 1)));
    switch (key) {
      case "REMOTE_ROOT":
        cfg.REMOTE_ROOT = val;
        break;
      case "VAULT_ROOT":
        cfg.VAULT_ROOT = val;
        break;
      case "FILTER_FILE":
        cfg.FILTER_FILE = val;
        break;
      case "MAX_SIZE":
        cfg.MAX_SIZE = val;
        break;
      case "POLL_AC_OBSIDIAN":
        if (/^\d+$/.test(val)) cfg.POLL_AC_OBSIDIAN = Number(val);
        break;
      case "POLL_BAT_OBSIDIAN":
        if (/^\d+$/.test(val)) cfg.POLL_BAT_OBSIDIAN = Number(val);
        break;
      case "POLL_BACKGROUND":
        if (/^\d+$/.test(val)) cfg.POLL_BACKGROUND = Number(val);
        break;
      case "DEBOUNCE_SECONDS":
        if (/^\d+$/.test(val)) cfg.DEBOUNCE_SECONDS = Number(val);
        break;
      case "MAX_DEBOUNCE_SECONDS":
        if (/^\d+$/.test(val)) cfg.MAX_DEBOUNCE_SECONDS = Number(val);
        break;
      case "BISYNC_TIMEOUT":
        cfg.BISYNC_TIMEOUT = val;
        break;
      case "TRANSIENT_ALERT_THRESHOLD":
        if (/^\d+$/.test(val)) cfg.TRANSIENT_ALERT_THRESHOLD = Number(val);
        break;
    }
  }
  return cfg;
}
function validateConfig(cfg) {
  if (!cfg.REMOTE_ROOT.trim() || !cfg.REMOTE_ROOT.includes(":")) {
    return "Remote folder must look like 'gdrive:Vault' (remote name followed by ':').";
  }
  if (/[\n\r"$`\\]/.test(cfg.REMOTE_ROOT) || /[\n\r"$`\\]/.test(cfg.VAULT_ROOT) || /[\n\r"$`\\]/.test(cfg.FILTER_FILE)) {
    return "Paths and remote names must not contain quotes, newlines, backticks, or '$'.";
  }
  if (!cfg.VAULT_ROOT.trim()) {
    return "Local vault path cannot be empty.";
  }
  if (!/^\d+[KMGkmg]?$/.test(cfg.MAX_SIZE.trim())) {
    return "Max file size must be a number with optional K/M/G suffix (e.g. 20M).";
  }
  if (!/^\d+[smh]?$/.test(cfg.BISYNC_TIMEOUT.trim())) {
    return "Bisync timeout must be a duration like 120s or 2m.";
  }
  const intFields = [
    ["AC + Obsidian poll", cfg.POLL_AC_OBSIDIAN, 5],
    ["Battery + Obsidian poll", cfg.POLL_BAT_OBSIDIAN, 5],
    ["Background poll", cfg.POLL_BACKGROUND, 10],
    ["Debounce seconds", cfg.DEBOUNCE_SECONDS, 1],
    ["Max debounce seconds", cfg.MAX_DEBOUNCE_SECONDS, 2],
    ["Transient alert threshold", cfg.TRANSIENT_ALERT_THRESHOLD, 1]
  ];
  for (const [label, value, min] of intFields) {
    if (!Number.isInteger(value) || value < min) {
      return `${label} must be an integer >= ${min}.`;
    }
  }
  if (cfg.MAX_DEBOUNCE_SECONDS < cfg.DEBOUNCE_SECONDS) {
    return "Max debounce seconds must be >= debounce seconds.";
  }
  return null;
}
function atomicWrite(targetPath, content) {
  const dir = path.dirname(targetPath);
  fs.mkdirSync(dir, { recursive: true });
  const tmp = `${targetPath}.tmp.${process.pid}`;
  fs.writeFileSync(tmp, content, "utf8");
  fs.renameSync(tmp, targetPath);
}
function writeConfig(cfg) {
  const err = validateConfig(cfg);
  if (err) {
    throw new Error(err);
  }
  const { configFile } = getPaths();
  const content = [
    "# obsidian-gdrive-sync configuration",
    "# Managed by obsidian-gdrive-sync (CLI & Obsidian companion plugin)",
    "",
    `REMOTE_ROOT="${cfg.REMOTE_ROOT.trim()}"`,
    `VAULT_ROOT="${expandHome(cfg.VAULT_ROOT.trim())}"`,
    `FILTER_FILE="${expandHome(cfg.FILTER_FILE.trim())}"`,
    `MAX_SIZE="${cfg.MAX_SIZE.trim()}"`,
    "",
    `POLL_AC_OBSIDIAN=${cfg.POLL_AC_OBSIDIAN}`,
    `POLL_BAT_OBSIDIAN=${cfg.POLL_BAT_OBSIDIAN}`,
    `POLL_BACKGROUND=${cfg.POLL_BACKGROUND}`,
    "",
    `DEBOUNCE_SECONDS=${cfg.DEBOUNCE_SECONDS}`,
    `MAX_DEBOUNCE_SECONDS=${cfg.MAX_DEBOUNCE_SECONDS}`,
    `BISYNC_TIMEOUT="${cfg.BISYNC_TIMEOUT.trim()}"`,
    `TRANSIENT_ALERT_THRESHOLD=${cfg.TRANSIENT_ALERT_THRESHOLD}`,
    ""
  ].join("\n");
  atomicWrite(configFile, content);
}
function readFilter(cfg) {
  const filterPath = cfg ? cfg.FILTER_FILE : readConfig().FILTER_FILE;
  if (!fs.existsSync(filterPath)) {
    return "";
  }
  return fs.readFileSync(filterPath, "utf8");
}
function writeFilter(content, cfg) {
  const trimmed = content.trim();
  if (!trimmed) {
    throw new Error("Filter rules cannot be empty (safety guard against unfiltered sync).");
  }
  const filterPath = cfg ? cfg.FILTER_FILE : readConfig().FILTER_FILE;
  atomicWrite(filterPath, `${trimmed}
`);
}
function readSyncStatus(vaultRoot) {
  const { statusFile, conflictsFile } = getPaths();
  const status = {
    lastStatus: "unknown",
    lastRunEpoch: 0,
    lastOkEpoch: 0,
    failCount: 0,
    alertedKind: "",
    lastErrorSummary: "",
    conflicts: [],
    stateFileExists: false
  };
  if (fs.existsSync(statusFile)) {
    status.stateFileExists = true;
    const raw = fs.readFileSync(statusFile, "utf8");
    for (const line of raw.split(/\r?\n/)) {
      const eq = line.indexOf("=");
      if (eq <= 0) continue;
      const k = line.slice(0, eq).trim();
      const v = line.slice(eq + 1).trim();
      switch (k) {
        case "LAST_STATUS":
          status.lastStatus = v;
          break;
        case "LAST_RUN_EPOCH":
          status.lastRunEpoch = Number(v) || 0;
          break;
        case "LAST_OK_EPOCH":
          status.lastOkEpoch = Number(v) || 0;
          break;
        case "FAIL_COUNT":
          status.failCount = Number(v) || 0;
          break;
        case "ALERTED_KIND":
          status.alertedKind = v;
          break;
        case "LAST_ERROR_SUMMARY":
          status.lastErrorSummary = v;
          break;
      }
    }
  }
  if (fs.existsSync(conflictsFile)) {
    const rootPrefix = (vaultRoot || readConfig().VAULT_ROOT).replace(/\/+$/, "") + "/";
    const lines = fs.readFileSync(conflictsFile, "utf8").split(/\r?\n/).filter(Boolean);
    status.conflicts = lines.filter((p) => fs.existsSync(p)).map((p) => p.startsWith(rootPrefix) ? p.slice(rootPrefix.length) : p);
  }
  return status;
}
async function checkOnlineNow() {
  if (typeof navigator !== "undefined" && navigator.onLine === false) {
    return false;
  }
  if (isMacOS()) {
    const v42 = await runFile("route", ["-n", "get", "default"], 2e3);
    if (v42.ok) return true;
    const v62 = await runFile("route", ["-n", "get", "-inet6", "default"], 2e3);
    return v62.ok;
  }
  const v4 = await runFile("ip", ["route", "show", "default"], 2e3);
  if (v4.ok && v4.stdout.split(/\r?\n/).some((l) => l.trim() && !l.includes("linkdown"))) {
    return true;
  }
  const v6 = await runFile("ip", ["-6", "route", "show", "default"], 2e3);
  if (v6.ok && v6.stdout.split(/\r?\n/).some((l) => l.trim() && !l.includes("linkdown"))) {
    return true;
  }
  return false;
}
async function getDaemonState() {
  if (isMacOS()) {
    const { uid } = getPaths();
    const res2 = await runFile("launchctl", ["print", `gui/${uid}/com.obsidian-gdrive-sync.watch`], 5e3);
    if (res2.ok && res2.stdout.includes("state = running")) {
      return "running";
    }
    return res2.ok ? "running" : "stopped";
  }
  const res = await runFile("systemctl", ["--user", "is-active", "obsidian-gdrive-sync-watch.service"], 5e3);
  const out = res.stdout.trim();
  if (out === "active") return "running";
  if (out === "inactive" || out === "failed" || out === "deactivating") return "stopped";
  return "unknown";
}
async function getCurrentPollInterval() {
  const { watchBin } = getPaths();
  if (!fs.existsSync(watchBin)) return "?";
  const res = await runFile(watchBin, ["--print-interval"], 5e3);
  return res.ok ? `${res.stdout.trim()}s` : "?";
}
async function triggerManualSync() {
  const { syncBin } = getPaths();
  if (!fs.existsSync(syncBin)) {
    return {
      ok: false,
      code: 127,
      stdout: "",
      stderr: `Sync binary not found at ${syncBin}. Run install.sh from obsidian-gdrive-sync first.`
    };
  }
  return runFile(syncBin, [], 15e4);
}
async function startDaemon() {
  const { uid, macosPlist } = getPaths();
  if (isMacOS()) {
    if (!fs.existsSync(macosPlist)) {
      return { ok: false, code: 1, stdout: "", stderr: `LaunchAgent not found: ${macosPlist}` };
    }
    const boot = await runFile("launchctl", ["bootstrap", `gui/${uid}`, macosPlist], 1e4);
    if (boot.ok) return boot;
    return runFile("launchctl", ["kickstart", "-k", `gui/${uid}/com.obsidian-gdrive-sync.watch`], 1e4);
  }
  return runFile("systemctl", ["--user", "start", "obsidian-gdrive-sync-watch.service"], 1e4);
}
async function stopDaemon() {
  const { uid } = getPaths();
  if (isMacOS()) {
    return runFile("launchctl", ["bootout", `gui/${uid}/com.obsidian-gdrive-sync.watch`], 1e4);
  }
  return runFile("systemctl", ["--user", "stop", "obsidian-gdrive-sync-watch.service"], 1e4);
}
async function restartDaemon() {
  const { uid, macosPlist } = getPaths();
  if (isMacOS()) {
    await runFile("launchctl", ["bootout", `gui/${uid}/com.obsidian-gdrive-sync.watch`], 1e4);
    return runFile("launchctl", ["bootstrap", `gui/${uid}`, macosPlist], 1e4);
  }
  return runFile("systemctl", ["--user", "restart", "obsidian-gdrive-sync-watch.service"], 1e4);
}
async function runResync() {
  const cfg = readConfig();
  if (!fs.existsSync(cfg.FILTER_FILE)) {
    return { ok: false, code: 2, stdout: "", stderr: `Filter file not found: ${cfg.FILTER_FILE}` };
  }
  const wasRunning = await getDaemonState() === "running";
  if (wasRunning) {
    await stopDaemon();
  }
  const res = await runFile(
    "rclone",
    [
      "bisync",
      cfg.REMOTE_ROOT,
      cfg.VAULT_ROOT,
      "--resync",
      "--fast-list",
      "--filter-from",
      cfg.FILTER_FILE,
      "--max-size",
      cfg.MAX_SIZE,
      "--conflict-resolve",
      "newer",
      "--conflict-loser",
      "num",
      "--stats",
      "0"
    ],
    3e5
  );
  if (wasRunning) {
    await startDaemon();
  }
  return res;
}
async function readRecentLogs(lines = 25) {
  if (isMacOS()) {
    const { macosLog } = getPaths();
    if (!fs.existsSync(macosLog)) return "(no log file yet)";
    const raw = fs.readFileSync(macosLog, "utf8").split(/\r?\n/);
    return raw.slice(-lines).join("\n").trim() || "(empty)";
  }
  const res = await runFile(
    "journalctl",
    ["--user", "-u", "obsidian-gdrive-sync-watch.service", "-n", String(lines), "--no-pager"],
    5e3
  );
  return (res.stdout || res.stderr || "(no logs)").trim();
}
function formatRelativeAge(epochSeconds) {
  if (!epochSeconds || epochSeconds <= 0) return "never";
  const diff = Math.max(0, Math.floor(Date.now() / 1e3) - epochSeconds);
  if (diff < 60) return `${diff}s ago`;
  if (diff < 3600) return `${Math.floor(diff / 60)}m ago`;
  if (diff < 86400) return `${Math.floor(diff / 3600)}h ago`;
  return `${Math.floor(diff / 86400)}d ago`;
}

// src/icons.ts
var GDRIVE_ICON_INNER_SVG = [
  '<path d="M37.5 16.7h25l25 43.7-12.5 20.8h-50L12.5 60.4 37.5 16.7z" fill="none" stroke="currentColor" stroke-width="7.5" stroke-linecap="round" stroke-linejoin="round"/>',
  '<path d="M37.5 16.7l25 43.7" fill="none" stroke="currentColor" stroke-width="7.5" stroke-linecap="round" stroke-linejoin="round"/>',
  '<path d="M37.5 60.4h50" fill="none" stroke="currentColor" stroke-width="7.5" stroke-linecap="round" stroke-linejoin="round"/>',
  '<path d="M50 38.5L25 81.2" fill="none" stroke="currentColor" stroke-width="7.5" stroke-linecap="round" stroke-linejoin="round"/>'
].join("");
function createDriveIconEl(container, size = 15) {
  const svgNS = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(svgNS, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("width", String(size));
  svg.setAttribute("height", String(size));
  svg.setAttribute("aria-hidden", "true");
  svg.classList.add("ogds-drive-icon");
  const paths = [
    "M9 4h6l6 10.5-3 5H6l-3-5L9 4z",
    "M9 4l6 10.5",
    "M9 14.5h12",
    "M12 9.25L6 19.5"
  ];
  for (const d of paths) {
    const p = document.createElementNS(svgNS, "path");
    p.setAttribute("d", d);
    p.setAttribute("fill", "none");
    p.setAttribute("stroke", "currentColor");
    p.setAttribute("stroke-width", "1.9");
    p.setAttribute("stroke-linecap", "round");
    p.setAttribute("stroke-linejoin", "round");
    svg.appendChild(p);
  }
  container.appendChild(svg);
  return svg;
}

// src/modal.ts
var import_obsidian = require("obsidian");
var SyncControlModal = class extends import_obsidian.Modal {
  constructor(app, plugin) {
    super(app);
    this.busy = false;
    this.plugin = plugin;
  }
  async onOpen() {
    await this.render();
  }
  onClose() {
    this.contentEl.empty();
  }
  async runAction(label, fn) {
    if (this.busy) return;
    this.busy = true;
    const notice = new import_obsidian.Notice(`${label}\u2026`, 0);
    try {
      const res = await fn();
      notice.hide();
      if (res.ok) {
        new import_obsidian.Notice(`${label} completed.`);
      } else {
        const msg = (res.stderr || res.stdout || "Unknown error").trim().slice(0, 200);
        new import_obsidian.Notice(`${label} failed: ${msg}`, 8e3);
      }
    } finally {
      this.busy = false;
      await this.plugin.refreshStatus(true);
      await this.render();
    }
  }
  async render() {
    const { contentEl } = this;
    contentEl.empty();
    const cfg = readConfig();
    const status = readSyncStatus(cfg.VAULT_ROOT);
    const [daemon, online, interval, logs] = await Promise.all([
      getDaemonState(),
      checkOnlineNow(),
      getCurrentPollInterval(),
      readRecentLogs(20)
    ]);
    const effectiveStatus = !online ? "offline" : status.lastStatus;
    const header = contentEl.createDiv({ cls: "ogds-modal-header" });
    header.createEl("h2", { text: "Google Drive Sync" });
    const badge = header.createDiv({ cls: "ogds-badge" });
    const stateClass = this.computeStateClass(daemon, effectiveStatus, status.conflicts.length);
    const badgeIcon = createDriveIconEl(badge, 14);
    badgeIcon.classList.add(stateClass);
    badge.createSpan({ text: this.computeBadgeLabel(daemon, effectiveStatus, status.conflicts.length) });
    const grid = contentEl.createDiv({ cls: "ogds-grid" });
    const addRow = (k, v) => {
      grid.createDiv({ cls: "ogds-grid-label", text: k });
      grid.createDiv({ cls: "ogds-grid-value", text: v });
    };
    addRow("Remote", cfg.REMOTE_ROOT);
    addRow("Local Vault", cfg.VAULT_ROOT);
    addRow("Daemon", daemon === "running" ? `active (poll: ${interval})` : daemon);
    addRow("Last Sync OK", formatRelativeAge(status.lastOkEpoch));
    addRow("Filter", `${cfg.FILTER_FILE} (\u2264 ${cfg.MAX_SIZE})`);
    if (status.lastErrorSummary && status.lastStatus.startsWith("error")) {
      contentEl.createDiv({
        cls: "ogds-error-box",
        text: `Error (${status.lastStatus}, fails=${status.failCount}): ${status.lastErrorSummary}`
      });
    }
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
      void this.runAction("Running bisync --resync", runResync);
    });
    const settingsBtn = actions.createEl("button", { text: "Settings" });
    settingsBtn.addEventListener("click", () => {
      this.close();
      const settingManager = this.app.setting;
      settingManager?.open();
      settingManager?.openTabById(this.plugin.manifest.id);
    });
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
    const logsBox = contentEl.createDiv({ cls: "ogds-logs" });
    logsBox.createEl("h4", { text: "Recent Daemon Logs" });
    logsBox.createEl("pre", { cls: "ogds-log-box", text: logs });
  }
  computeStateClass(daemon, lastStatus, conflicts) {
    if (lastStatus.startsWith("error") || lastStatus === "preflight_error") return "ogds-state-error";
    if (daemon === "stopped") return "ogds-state-stopped";
    if (lastStatus === "offline" || conflicts > 0) return "ogds-state-warn";
    return "ogds-state-ok";
  }
  computeBadgeLabel(daemon, lastStatus, conflicts) {
    if (lastStatus === "error:oauth") return "OAuth Expired";
    if (lastStatus === "error:resync") return "Needs Resync";
    if (lastStatus.startsWith("error") || lastStatus === "preflight_error") return "Sync Error";
    if (daemon === "stopped") return "Daemon Paused";
    if (lastStatus === "offline") return "Offline";
    if (conflicts > 0) return `${conflicts} Conflict${conflicts === 1 ? "" : "s"}`;
    return "Healthy";
  }
};

// src/settings.ts
var import_obsidian2 = require("obsidian");
var SyncSettingTab = class extends import_obsidian2.PluginSettingTab {
  constructor(app, plugin) {
    super(app, plugin);
    this.draftFilter = "";
    this.filterChanged = false;
    this.plugin = plugin;
  }
  display() {
    const { containerEl } = this;
    containerEl.empty();
    this.draft = readConfig();
    this.draftFilter = readFilter(this.draft);
    this.filterChanged = false;
    containerEl.createEl("h2", { text: "Google Drive Sync (rclone daemon)" });
    containerEl.createEl("p", {
      text: "Edits ~/.config/obsidian-gdrive-sync/config.env and filter.txt directly, then reloads the background daemon.",
      cls: "setting-item-description"
    });
    const actionsRow = containerEl.createDiv({ cls: "ogds-settings-actions" });
    const syncNowBtn = actionsRow.createEl("button", { text: "Sync Now", cls: "mod-cta" });
    syncNowBtn.addEventListener("click", async () => {
      const n = new import_obsidian2.Notice("Syncing DriveVault\u2026", 0);
      const res = await triggerManualSync();
      n.hide();
      new import_obsidian2.Notice(res.ok ? "Sync completed." : `Sync failed: ${res.stderr.slice(0, 160)}`, res.ok ? 3e3 : 8e3);
      await this.plugin.refreshStatus(true);
    });
    const restartBtn = actionsRow.createEl("button", { text: "Restart Daemon" });
    restartBtn.addEventListener("click", async () => {
      const res = await restartDaemon();
      new import_obsidian2.Notice(res.ok ? "Daemon restarted." : `Restart failed: ${res.stderr.slice(0, 160)}`);
      await this.plugin.refreshStatus(true);
    });
    const toggleBtn = actionsRow.createEl("button", { text: "Pause / Resume Daemon" });
    toggleBtn.addEventListener("click", async () => {
      const state = await getDaemonState();
      const res = state === "running" ? await stopDaemon() : await startDaemon();
      new import_obsidian2.Notice(
        res.ok ? state === "running" ? "Daemon paused." : "Daemon started." : `Failed: ${res.stderr.slice(0, 160)}`
      );
      await this.plugin.refreshStatus(true);
    });
    containerEl.createEl("h3", { text: "Vault & Remote" });
    new import_obsidian2.Setting(containerEl).setName("Google Drive remote folder").setDesc("rclone remote and folder path (e.g. gdrive:Vault). Changing this requires Re-sync.").addText(
      (text) => text.setPlaceholder("gdrive:Vault").setValue(this.draft.REMOTE_ROOT).onChange((val) => {
        this.draft.REMOTE_ROOT = val;
      })
    );
    new import_obsidian2.Setting(containerEl).setName("Local Obsidian vault path").setDesc("Absolute path to the local vault synced with REMOTE_ROOT.").addText(
      (text) => text.setPlaceholder("~/Documents/Obsidian/DriveVault").setValue(this.draft.VAULT_ROOT).onChange((val) => {
        this.draft.VAULT_ROOT = val;
      })
    );
    new import_obsidian2.Setting(containerEl).setName("Maximum file size").setDesc("Files larger than this are skipped (rclone size syntax, e.g. 20M).").addText(
      (text) => text.setPlaceholder("20M").setValue(this.draft.MAX_SIZE).onChange((val) => {
        this.draft.MAX_SIZE = val;
      })
    );
    containerEl.createEl("h3", { text: "Adaptive Polling & Debounce" });
    new import_obsidian2.Setting(containerEl).setName("Poll interval \u2014 Obsidian open + AC / Desktop (seconds)").setDesc("How often Drive -> Local syncs while Obsidian is open on AC power or Mac mini.").addText(
      (text) => text.setValue(String(this.draft.POLL_AC_OBSIDIAN)).onChange((val) => {
        this.draft.POLL_AC_OBSIDIAN = Number(val);
      })
    );
    new import_obsidian2.Setting(containerEl).setName("Poll interval \u2014 Obsidian open + Battery (seconds)").setDesc("How often Drive -> Local syncs while Obsidian is open on laptop battery.").addText(
      (text) => text.setValue(String(this.draft.POLL_BAT_OBSIDIAN)).onChange((val) => {
        this.draft.POLL_BAT_OBSIDIAN = Number(val);
      })
    );
    new import_obsidian2.Setting(containerEl).setName("Poll interval \u2014 Background / Obsidian closed (seconds)").setDesc("How often Drive -> Local syncs when Obsidian is not running.").addText(
      (text) => text.setValue(String(this.draft.POLL_BACKGROUND)).onChange((val) => {
        this.draft.POLL_BACKGROUND = Number(val);
      })
    );
    new import_obsidian2.Setting(containerEl).setName("Local edit debounce (seconds)").setDesc("Wait this many quiet seconds after saving a note before pushing to Drive.").addText(
      (text) => text.setValue(String(this.draft.DEBOUNCE_SECONDS)).onChange((val) => {
        this.draft.DEBOUNCE_SECONDS = Number(val);
      })
    );
    new import_obsidian2.Setting(containerEl).setName("Max debounce cap (seconds)").setDesc("Force a sync even during continuous typing after this many seconds.").addText(
      (text) => text.setValue(String(this.draft.MAX_DEBOUNCE_SECONDS)).onChange((val) => {
        this.draft.MAX_DEBOUNCE_SECONDS = Number(val);
      })
    );
    containerEl.createEl("h3", { text: "Resilience & Alerting" });
    new import_obsidian2.Setting(containerEl).setName("Bisync timeout").setDesc("Kill a hung rclone process after this duration (e.g. 120s).").addText(
      (text) => text.setValue(this.draft.BISYNC_TIMEOUT).onChange((val) => {
        this.draft.BISYNC_TIMEOUT = val;
      })
    );
    new import_obsidian2.Setting(containerEl).setName("Transient failure alert threshold").setDesc("Consecutive network/API errors before sending a desktop notification.").addText(
      (text) => text.setValue(String(this.draft.TRANSIENT_ALERT_THRESHOLD)).onChange((val) => {
        this.draft.TRANSIENT_ALERT_THRESHOLD = Number(val);
      })
    );
    containerEl.createEl("h3", { text: "Filter Rules (filter.txt)" });
    const filterSetting = new import_obsidian2.Setting(containerEl).setName("rclone --filter-from rules").setDesc("Note: changing filter rules requires clicking 'Save & Re-sync' so rclone bisync updates its filter hash.").addTextArea((area) => {
      area.inputEl.addClass("ogds-filter-textarea");
      area.setValue(this.draftFilter).onChange((val) => {
        this.draftFilter = val;
        this.filterChanged = true;
      });
    });
    filterSetting.settingEl.addClass("ogds-setting-vertical");
    new import_obsidian2.Setting(containerEl).addButton(
      (btn) => btn.setButtonText("Save & Restart Daemon").setCta().onClick(async () => {
        await this.saveAll(false);
      })
    ).addButton(
      (btn) => btn.setButtonText("Save & Re-sync (--resync)").onClick(async () => {
        await this.saveAll(true);
      })
    );
  }
  async saveAll(withResync) {
    const err = validateConfig(this.draft);
    if (err) {
      new import_obsidian2.Notice(`Invalid setting: ${err}`, 6e3);
      return;
    }
    try {
      writeConfig(this.draft);
      if (this.filterChanged) {
        writeFilter(this.draftFilter, this.draft);
      }
    } catch (e) {
      new import_obsidian2.Notice(`Failed to save config: ${e.message}`, 8e3);
      return;
    }
    if (withResync) {
      const n = new import_obsidian2.Notice("Saved config. Running bisync --resync\u2026", 0);
      const res = await runResync();
      n.hide();
      if (res.ok) {
        new import_obsidian2.Notice("Config saved and bisync --resync completed.");
      } else {
        new import_obsidian2.Notice(`Config saved, but --resync failed: ${(res.stderr || res.stdout).slice(0, 180)}`, 8e3);
      }
    } else {
      const res = await restartDaemon();
      if (res.ok) {
        new import_obsidian2.Notice(
          this.filterChanged ? "Saved & restarted daemon. Tip: you edited filter.txt \u2014 click 'Save & Re-sync' if bisync reports a filter change." : "Configuration saved and daemon restarted."
        );
      } else {
        new import_obsidian2.Notice(`Saved config, but daemon restart failed: ${res.stderr.slice(0, 160)}`, 8e3);
      }
    }
    this.filterChanged = false;
    await this.plugin.refreshStatus(true);
  }
};

// src/main.ts
var RIBBON_ICON_ID = "ogds-gdrive-logo";
var STATE_CLASSES = [
  "ogds-state-ok",
  "ogds-state-syncing",
  "ogds-state-warn",
  "ogds-state-error",
  "ogds-state-stopped"
];
var ObsidianGDriveSyncPlugin = class extends import_obsidian3.Plugin {
  constructor() {
    super(...arguments);
    this.statusBarEl = null;
    this.statusIconEl = null;
    this.textEl = null;
    this.ribbonIconEl = null;
    this.cachedDaemonState = "unknown";
    this.cachedOnline = true;
    this.lastDaemonCheckMs = 0;
    this.lastOnlineCheckMs = 0;
    this.isManualSyncing = false;
  }
  async onload() {
    (0, import_obsidian3.addIcon)(RIBBON_ICON_ID, GDRIVE_ICON_INNER_SVG);
    this.statusBarEl = this.addStatusBarItem();
    this.statusBarEl.addClass("ogds-status-bar");
    this.statusBarEl.setAttr("aria-label", "Google Drive Sync \u2014 click for status & controls");
    this.statusIconEl = createDriveIconEl(this.statusBarEl, 15);
    this.statusIconEl.classList.add("ogds-state-stopped");
    this.textEl = this.statusBarEl.createSpan({ cls: "ogds-status-label" });
    this.textEl.style.display = "none";
    this.statusBarEl.addEventListener("click", () => {
      new SyncControlModal(this.app, this).open();
    });
    this.ribbonIconEl = this.addRibbonIcon(
      RIBBON_ICON_ID,
      "Google Drive Sync: Status & Controls",
      () => {
        new SyncControlModal(this.app, this).open();
      }
    );
    this.registerDomEvent(window, "offline", () => {
      this.cachedOnline = false;
      this.lastOnlineCheckMs = Date.now();
      void this.refreshStatus(false);
    });
    this.registerDomEvent(window, "online", () => {
      this.lastOnlineCheckMs = 0;
      void this.refreshStatus(true);
    });
    this.addCommand({
      id: "open-status-modal",
      name: "Show status & controls",
      callback: () => {
        new SyncControlModal(this.app, this).open();
      }
    });
    this.addCommand({
      id: "sync-now",
      name: "Sync now",
      callback: async () => {
        await this.runSyncNow();
      }
    });
    this.addCommand({
      id: "restart-daemon",
      name: "Restart background daemon",
      callback: async () => {
        const res = await restartDaemon();
        new import_obsidian3.Notice(res.ok ? "Google Drive sync daemon restarted." : `Restart failed: ${res.stderr.slice(0, 160)}`);
        await this.refreshStatus(true);
      }
    });
    this.addCommand({
      id: "toggle-daemon",
      name: "Pause / resume background daemon",
      callback: async () => {
        const state = await getDaemonState();
        const res = state === "running" ? await stopDaemon() : await startDaemon();
        new import_obsidian3.Notice(
          res.ok ? state === "running" ? "Google Drive sync daemon paused." : "Google Drive sync daemon started." : `Failed: ${res.stderr.slice(0, 160)}`
        );
        await this.refreshStatus(true);
      }
    });
    this.addSettingTab(new SyncSettingTab(this.app, this));
    await this.refreshStatus(true);
    this.registerInterval(
      window.setInterval(() => {
        void this.refreshStatus(false);
      }, 3e3)
    );
  }
  async runSyncNow() {
    if (this.isManualSyncing) {
      new import_obsidian3.Notice("Google Drive sync already in progress.");
      return;
    }
    this.isManualSyncing = true;
    await this.refreshStatus(false);
    const notice = new import_obsidian3.Notice("Syncing with Google Drive\u2026", 0);
    try {
      const res = await triggerManualSync();
      notice.hide();
      if (res.ok) {
        new import_obsidian3.Notice("Google Drive sync complete.");
      } else {
        new import_obsidian3.Notice(`Sync failed: ${(res.stderr || res.stdout).slice(0, 180)}`, 8e3);
      }
    } finally {
      this.isManualSyncing = false;
      await this.refreshStatus(true);
    }
  }
  applyVisualState(state) {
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
  async refreshStatus(forceCheck) {
    if (!this.statusIconEl || !this.textEl || !this.statusBarEl) return;
    const nowMs = Date.now();
    if (forceCheck || nowMs - this.lastOnlineCheckMs >= 3e3) {
      this.lastOnlineCheckMs = nowMs;
      this.cachedOnline = await checkOnlineNow();
    }
    if (forceCheck || nowMs - this.lastDaemonCheckMs >= 1e4) {
      this.lastDaemonCheckMs = nowMs;
      this.cachedDaemonState = await getDaemonState();
    }
    const cfg = readConfig();
    const status = readSyncStatus(cfg.VAULT_ROOT);
    const age = formatRelativeAge(status.lastOkEpoch);
    let visualState = "ok";
    let label = "";
    let tooltip = `Google Drive Sync \u2014 Connected (${cfg.REMOTE_ROOT}, last synced ${age})`;
    if (this.isManualSyncing) {
      visualState = "syncing";
      tooltip = `Google Drive Sync \u2014 Syncing ${cfg.REMOTE_ROOT}\u2026`;
    } else if (!this.cachedOnline || status.lastStatus === "offline") {
      visualState = "warn";
      tooltip = `Google Drive Sync \u2014 Offline (last synced ${age})`;
    } else if (status.lastStatus === "error:oauth") {
      visualState = "error";
      label = "OAuth";
      tooltip = status.lastErrorSummary || "Google Drive Sync \u2014 OAuth token expired (click for details)";
    } else if (status.lastStatus === "error:resync") {
      visualState = "error";
      label = "Resync";
      tooltip = status.lastErrorSummary || "Google Drive Sync \u2014 Needs --resync (click for details)";
    } else if (status.lastStatus.startsWith("error") || status.lastStatus === "preflight_error") {
      visualState = "error";
      label = "Error";
      tooltip = status.lastErrorSummary || "Google Drive Sync \u2014 Error (click for details)";
    } else if (this.cachedDaemonState === "stopped") {
      visualState = "stopped";
      tooltip = `Google Drive Sync \u2014 Paused (last synced ${age}; click to resume)`;
    } else if (status.conflicts.length > 0) {
      visualState = "warn";
      label = `${status.conflicts.length}`;
      tooltip = `Google Drive Sync \u2014 ${status.conflicts.length} conflict(s): ${status.conflicts.join(", ")}`;
    } else if (!status.stateFileExists) {
      visualState = "warn";
      tooltip = "Google Drive Sync \u2014 Waiting for first sync status from daemon";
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
  }
};
