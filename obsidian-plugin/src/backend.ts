import { execFile } from "child_process";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";

export interface SyncConfig {
  REMOTE_ROOT: string;
  VAULT_ROOT: string;
  FILTER_FILE: string;
  MAX_SIZE: string;
  POLL_AC_OBSIDIAN: number;
  POLL_BAT_OBSIDIAN: number;
  POLL_BACKGROUND: number;
  DEBOUNCE_SECONDS: number;
  MAX_DEBOUNCE_SECONDS: number;
  BISYNC_TIMEOUT: string;
  TRANSIENT_ALERT_THRESHOLD: number;
}

export interface SyncStatus {
  lastStatus: string;
  lastRunEpoch: number;
  lastOkEpoch: number;
  failCount: number;
  alertedKind: string;
  lastErrorSummary: string;
  conflicts: string[];
  stateFileExists: boolean;
}

export type DaemonState = "running" | "stopped" | "unknown";

export interface CommandResult {
  ok: boolean;
  code: number;
  stdout: string;
  stderr: string;
}

const DEFAULT_CONFIG: SyncConfig = {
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
  TRANSIENT_ALERT_THRESHOLD: 3,
};

export function isMacOS(): boolean {
  return process.platform === "darwin";
}

export function getPaths() {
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
    macosLog: path.join(home, "Library", "Logs", "obsidian-gdrive-sync.log"),
  };
}

function buildChildEnv(): NodeJS.ProcessEnv {
  const home = os.homedir();
  const extraPaths = [
    path.join(home, ".local", "bin"),
    "/opt/homebrew/bin",
    "/usr/local/bin",
    "/usr/bin",
    "/bin",
  ];
  const currentPath = process.env.PATH || "";
  const mergedPath = [...extraPaths, currentPath].filter(Boolean).join(":");
  return {
    ...process.env,
    HOME: home,
    PATH: mergedPath,
  };
}

export function runFile(
  file: string,
  args: string[],
  timeoutMs = 120000
): Promise<CommandResult> {
  return new Promise((resolve) => {
    execFile(
      file,
      args,
      {
        env: buildChildEnv(),
        timeout: timeoutMs,
        maxBuffer: 2 * 1024 * 1024,
      },
      (err, stdout, stderr) => {
        if (!err) {
          resolve({ ok: true, code: 0, stdout: stdout || "", stderr: stderr || "" });
          return;
        }
        const code = typeof (err as NodeJS.ErrnoException & { code?: number | string }).code === "number"
          ? ((err as unknown as { code: number }).code)
          : 1;
        resolve({
          ok: false,
          code,
          stdout: stdout || "",
          stderr: stderr || err.message || "",
        });
      }
    );
  });
}

function expandHome(val: string): string {
  const home = os.homedir();
  return val
    .replace(/^\$\{HOME\}/, home)
    .replace(/^\$HOME/, home)
    .replace(/^~/, home);
}

function stripQuotes(val: string): string {
  const trimmed = val.trim();
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    return trimmed.slice(1, -1);
  }
  return trimmed;
}

export function readConfig(): SyncConfig {
  const { configFile } = getPaths();
  const cfg: SyncConfig = { ...DEFAULT_CONFIG };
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

export function validateConfig(cfg: SyncConfig): string | null {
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
  const intFields: Array<[string, number, number]> = [
    ["AC + Obsidian poll", cfg.POLL_AC_OBSIDIAN, 5],
    ["Battery + Obsidian poll", cfg.POLL_BAT_OBSIDIAN, 5],
    ["Background poll", cfg.POLL_BACKGROUND, 10],
    ["Debounce seconds", cfg.DEBOUNCE_SECONDS, 1],
    ["Max debounce seconds", cfg.MAX_DEBOUNCE_SECONDS, 2],
    ["Transient alert threshold", cfg.TRANSIENT_ALERT_THRESHOLD, 1],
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

function atomicWrite(targetPath: string, content: string): void {
  const dir = path.dirname(targetPath);
  fs.mkdirSync(dir, { recursive: true });
  const tmp = `${targetPath}.tmp.${process.pid}`;
  fs.writeFileSync(tmp, content, "utf8");
  fs.renameSync(tmp, targetPath);
}

export function writeConfig(cfg: SyncConfig): void {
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
    "",
  ].join("\n");
  atomicWrite(configFile, content);
}

export function readFilter(cfg?: SyncConfig): string {
  const filterPath = cfg ? cfg.FILTER_FILE : readConfig().FILTER_FILE;
  if (!fs.existsSync(filterPath)) {
    return "";
  }
  return fs.readFileSync(filterPath, "utf8");
}

export function writeFilter(content: string, cfg?: SyncConfig): void {
  const trimmed = content.trim();
  if (!trimmed) {
    throw new Error("Filter rules cannot be empty (safety guard against unfiltered sync).");
  }
  const filterPath = cfg ? cfg.FILTER_FILE : readConfig().FILTER_FILE;
  atomicWrite(filterPath, `${trimmed}\n`);
}

export function readSyncStatus(vaultRoot?: string): SyncStatus {
  const { statusFile, conflictsFile } = getPaths();
  const status: SyncStatus = {
    lastStatus: "unknown",
    lastRunEpoch: 0,
    lastOkEpoch: 0,
    failCount: 0,
    alertedKind: "",
    lastErrorSummary: "",
    conflicts: [],
    stateFileExists: false,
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
    status.conflicts = lines
      .filter((p) => fs.existsSync(p))
      .map((p) => (p.startsWith(rootPrefix) ? p.slice(rootPrefix.length) : p));
  }

  return status;
}

export async function checkOnlineNow(): Promise<boolean> {
  if (typeof navigator !== "undefined" && navigator.onLine === false) {
    return false;
  }
  if (isMacOS()) {
    const v4 = await runFile("route", ["-n", "get", "default"], 2000);
    if (v4.ok) return true;
    const v6 = await runFile("route", ["-n", "get", "-inet6", "default"], 2000);
    return v6.ok;
  }
  const v4 = await runFile("ip", ["route", "show", "default"], 2000);
  if (v4.ok && v4.stdout.split(/\r?\n/).some((l) => l.trim() && !l.includes("linkdown"))) {
    return true;
  }
  const v6 = await runFile("ip", ["-6", "route", "show", "default"], 2000);
  if (v6.ok && v6.stdout.split(/\r?\n/).some((l) => l.trim() && !l.includes("linkdown"))) {
    return true;
  }
  return false;
}

export async function getDaemonState(): Promise<DaemonState> {
  if (isMacOS()) {
    const { uid } = getPaths();
    const res = await runFile("launchctl", ["print", `gui/${uid}/com.obsidian-gdrive-sync.watch`], 5000);
    if (res.ok && res.stdout.includes("state = running")) {
      return "running";
    }
    return res.ok ? "running" : "stopped";
  }

  const res = await runFile("systemctl", ["--user", "is-active", "obsidian-gdrive-sync-watch.service"], 5000);
  const out = res.stdout.trim();
  if (out === "active") return "running";
  if (out === "inactive" || out === "failed" || out === "deactivating") return "stopped";
  return "unknown";
}

export async function getCurrentPollInterval(): Promise<string> {
  const { watchBin } = getPaths();
  if (!fs.existsSync(watchBin)) return "?";
  const res = await runFile(watchBin, ["--print-interval"], 5000);
  return res.ok ? `${res.stdout.trim()}s` : "?";
}

export async function triggerManualSync(): Promise<CommandResult> {
  const { syncBin } = getPaths();
  if (!fs.existsSync(syncBin)) {
    return {
      ok: false,
      code: 127,
      stdout: "",
      stderr: `Sync binary not found at ${syncBin}. Run install.sh from obsidian-gdrive-sync first.`,
    };
  }
  return runFile(syncBin, [], 150000);
}

export async function startDaemon(): Promise<CommandResult> {
  const { uid, macosPlist } = getPaths();
  if (isMacOS()) {
    if (!fs.existsSync(macosPlist)) {
      return { ok: false, code: 1, stdout: "", stderr: `LaunchAgent not found: ${macosPlist}` };
    }
    const boot = await runFile("launchctl", ["bootstrap", `gui/${uid}`, macosPlist], 10000);
    if (boot.ok) return boot;
    return runFile("launchctl", ["kickstart", "-k", `gui/${uid}/com.obsidian-gdrive-sync.watch`], 10000);
  }
  return runFile("systemctl", ["--user", "start", "obsidian-gdrive-sync-watch.service"], 10000);
}

export async function stopDaemon(): Promise<CommandResult> {
  const { uid } = getPaths();
  if (isMacOS()) {
    return runFile("launchctl", ["bootout", `gui/${uid}/com.obsidian-gdrive-sync.watch`], 10000);
  }
  return runFile("systemctl", ["--user", "stop", "obsidian-gdrive-sync-watch.service"], 10000);
}

export async function restartDaemon(): Promise<CommandResult> {
  const { uid, macosPlist } = getPaths();
  if (isMacOS()) {
    await runFile("launchctl", ["bootout", `gui/${uid}/com.obsidian-gdrive-sync.watch`], 10000);
    return runFile("launchctl", ["bootstrap", `gui/${uid}`, macosPlist], 10000);
  }
  return runFile("systemctl", ["--user", "restart", "obsidian-gdrive-sync-watch.service"], 10000);
}

export async function runResync(): Promise<CommandResult> {
  const cfg = readConfig();
  if (!fs.existsSync(cfg.FILTER_FILE)) {
    return { ok: false, code: 2, stdout: "", stderr: `Filter file not found: ${cfg.FILTER_FILE}` };
  }
  const wasRunning = (await getDaemonState()) === "running";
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
      "0",
    ],
    300000
  );
  if (wasRunning) {
    await startDaemon();
  }
  return res;
}

export async function readRecentLogs(lines = 25): Promise<string> {
  if (isMacOS()) {
    const { macosLog } = getPaths();
    if (!fs.existsSync(macosLog)) return "(no log file yet)";
    const raw = fs.readFileSync(macosLog, "utf8").split(/\r?\n/);
    return raw.slice(-lines).join("\n").trim() || "(empty)";
  }
  const res = await runFile(
    "journalctl",
    ["--user", "-u", "obsidian-gdrive-sync-watch.service", "-n", String(lines), "--no-pager"],
    5000
  );
  return (res.stdout || res.stderr || "(no logs)").trim();
}

export function formatRelativeAge(epochSeconds: number): string {
  if (!epochSeconds || epochSeconds <= 0) return "never";
  const diff = Math.max(0, Math.floor(Date.now() / 1000) - epochSeconds);
  if (diff < 60) return `${diff}s ago`;
  if (diff < 3600) return `${Math.floor(diff / 60)}m ago`;
  if (diff < 86400) return `${Math.floor(diff / 3600)}h ago`;
  return `${Math.floor(diff / 86400)}d ago`;
}
