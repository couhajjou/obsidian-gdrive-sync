import { execFile } from "child_process";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { EMBEDDED_ASSETS } from "./assets";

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
export type InstallStatus = "not_installed" | "outdated" | "up_to_date";

export interface CommandResult {
  ok: boolean;
  code: number;
  stdout: string;
  stderr: string;
}

export interface Prerequisites {
  rcloneVersion: string | null;
  watcherName: string;
  watcherInstalled: boolean;
  remotes: string[];
  installStatus: InstallStatus;
  hasBisyncListing: boolean;
  daemonState: DaemonState;
  installHint: string;
}

function getDefaultConfig(): SyncConfig {
  const home = os.homedir();
  return {
    REMOTE_ROOT: "gdrive:Vault",
    VAULT_ROOT: path.join(home, "Documents", "Obsidian", "DriveVault"),
    FILTER_FILE: path.join(home, ".config", "obsidian-gdrive-sync", "filter.txt"),
    MAX_SIZE: "20M",
    POLL_AC_OBSIDIAN: 10,
    POLL_BAT_OBSIDIAN: 20,
    POLL_BACKGROUND: 60,
    DEBOUNCE_SECONDS: 3,
    MAX_DEBOUNCE_SECONDS: 15,
    BISYNC_TIMEOUT: "120s",
    TRANSIENT_ALERT_THRESHOLD: 3,
  };
}

export function isMacOS(): boolean {
  return process.platform === "darwin";
}

export function getPaths() {
  const home = os.homedir();
  const uid = typeof process.getuid === "function" ? process.getuid() : 0;
  const runtimeBase = (process.env.XDG_RUNTIME_DIR || "/tmp").replace(/\/+$/, "");
  const configDir = path.join(home, ".config", "obsidian-gdrive-sync");
  const stateDir = isMacOS()
    ? path.join(home, "Library", "Caches", "obsidian-gdrive-sync")
    : path.join(runtimeBase, `obsidian-gdrive-sync-${uid}`);
  const binDir = path.join(home, ".local", "bin");
  const systemdDir = path.join(home, ".config", "systemd", "user");
  const bisyncCacheDir = isMacOS()
    ? path.join(home, "Library", "Caches", "rclone", "bisync")
    : path.join(process.env.XDG_CACHE_HOME || path.join(home, ".cache"), "rclone", "bisync");

  return {
    home,
    uid,
    configDir,
    configFile: path.join(configDir, "config.env"),
    defaultFilterFile: path.join(configDir, "filter.txt"),
    stateDir,
    statusFile: path.join(stateDir, "status.env"),
    conflictsFile: path.join(stateDir, "conflicts.seen"),
    binDir,
    syncBin: path.join(binDir, "obsidian-gdrive-sync"),
    watchBin: path.join(binDir, "obsidian-gdrive-watch"),
    systemdDir,
    linuxSyncUnit: path.join(systemdDir, "obsidian-gdrive-sync.service"),
    linuxWatchUnit: path.join(systemdDir, "obsidian-gdrive-sync-watch.service"),
    macosPlistDir: path.join(home, "Library", "LaunchAgents"),
    macosPlist: path.join(home, "Library", "LaunchAgents", "com.obsidian-gdrive-sync.watch.plist"),
    macosLogsDir: path.join(home, "Library", "Logs"),
    macosLog: path.join(home, "Library", "Logs", "obsidian-gdrive-sync.log"),
    bisyncCacheDir,
  };
}

function buildChildEnv(): NodeJS.ProcessEnv {
  const home = os.homedir();
  const currentPath = process.env.PATH || "";
  const fallbackPaths = [
    path.join(home, ".local", "bin"),
    "/opt/homebrew/bin",
    "/usr/local/bin",
    "/usr/bin",
    "/bin",
  ];
  const mergedPath = [currentPath, ...fallbackPaths].filter(Boolean).join(":");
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
        maxBuffer: 4 * 1024 * 1024,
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

export function configExists(): boolean {
  return fs.existsSync(getPaths().configFile);
}

export function readConfig(fallbackVaultRoot?: string): SyncConfig {
  const { configFile } = getPaths();
  const defaults = getDefaultConfig();
  const cfg: SyncConfig = {
    ...defaults,
    VAULT_ROOT: fallbackVaultRoot || defaults.VAULT_ROOT,
  };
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
  const trimmedRemote = cfg.REMOTE_ROOT.trim();
  const colonIdx = trimmedRemote.indexOf(":");
  if (!trimmedRemote || colonIdx <= 0) {
    return "Choose a Google Drive remote and folder name (e.g. gdrive:Vault).";
  }
  const remoteFolder = trimmedRemote.slice(colonIdx + 1).replace(/^\/+|\/+$/g, "");
  if (!remoteFolder || remoteFolder === "." || remoteFolder.includes("..")) {
    return "For your safety, syncing the entire root of Google Drive is blocked. Enter a dedicated folder name (e.g. Vault).";
  }
  if (/[\n\r"$`\\]/.test(trimmedRemote) || /[\n\r"$`\\]/.test(cfg.VAULT_ROOT) || /[\n\r"$`\\]/.test(cfg.FILTER_FILE)) {
    return "Folder names and paths must not contain quotes, newlines, backticks, or '$'.";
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

function atomicWrite(targetPath: string, content: string, mode?: number): void {
  const dir = path.dirname(targetPath);
  fs.mkdirSync(dir, { recursive: true });
  const tmp = `${targetPath}.tmp.${process.pid}`;
  fs.writeFileSync(tmp, content, "utf8");
  if (mode !== undefined) {
    fs.chmodSync(tmp, mode);
  }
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
    "# Managed by obsidian-gdrive-sync",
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
  atomicWrite(configFile, content, 0o644);
}

export function readFilter(cfg?: SyncConfig): string {
  const filterPath = cfg ? cfg.FILTER_FILE : readConfig().FILTER_FILE;
  if (!fs.existsSync(filterPath)) {
    return EMBEDDED_ASSETS.filterExample;
  }
  return fs.readFileSync(filterPath, "utf8");
}

export function writeFilter(content: string, cfg?: SyncConfig): void {
  const trimmed = content.trim();
  if (!trimmed) {
    throw new Error("Filter rules cannot be empty (safety guard against unfiltered sync).");
  }
  const filterPath = cfg ? cfg.FILTER_FILE : readConfig().FILTER_FILE;
  atomicWrite(filterPath, `${trimmed}\n`, 0o644);
}

export function canonicalBisyncSlug(p: string): string {
  return p.trim().replace(/^\/+|\/+$/g, "").replace(/[^A-Za-z0-9._-]/g, "_");
}

export function hasBisyncListingForPair(cfg?: SyncConfig): boolean {
  const { bisyncCacheDir } = getPaths();
  if (!fs.existsSync(bisyncCacheDir)) return false;
  const active = cfg || readConfig();
  const remoteSlug = canonicalBisyncSlug(active.REMOTE_ROOT);
  const vaultSlug = canonicalBisyncSlug(expandHome(active.VAULT_ROOT));
  const expectedPrefix = `${remoteSlug}..${vaultSlug}.`;
  try {
    return fs.readdirSync(bisyncCacheDir).some((f) => f.startsWith(expectedPrefix) && f.endsWith(".lst"));
  } catch {
    return false;
  }
}

export function countVaultUserFiles(vaultRoot: string, maxScan = 500): number {
  if (!fs.existsSync(vaultRoot)) return 0;
  let count = 0;
  const stack = [vaultRoot];
  while (stack.length > 0 && count < maxScan) {
    const dir = stack.pop()!;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const ent of entries) {
      if (ent.name === ".obsidian" || ent.name === ".git" || ent.name === ".DS_Store" || ent.name === ".trash") {
        continue;
      }
      const full = path.join(dir, ent.name);
      if (ent.isDirectory()) {
        stack.push(full);
      } else if (ent.isFile()) {
        count++;
        if (count >= maxScan) break;
      }
    }
  }
  return count;
}

export function hasBisyncListing(): boolean {
  const { bisyncCacheDir } = getPaths();
  if (!fs.existsSync(bisyncCacheDir)) return false;
  try {
    return fs.readdirSync(bisyncCacheDir).some((f) => f.endsWith(".path1.lst"));
  } catch {
    return false;
  }
}

export function getDaemonInstallStatus(): InstallStatus {
  const p = getPaths();
  const hasBins = fs.existsSync(p.syncBin) && fs.existsSync(p.watchBin);
  const hasService = isMacOS()
    ? fs.existsSync(p.macosPlist)
    : fs.existsSync(p.linuxSyncUnit) && fs.existsSync(p.linuxWatchUnit);

  if (!hasBins || !hasService) {
    return "not_installed";
  }

  try {
    const syncMatches = fs.readFileSync(p.syncBin, "utf8") === EMBEDDED_ASSETS.syncScript;
    const watchMatches = fs.readFileSync(p.watchBin, "utf8") === EMBEDDED_ASSETS.watchScript;
    if (!syncMatches || !watchMatches) {
      return "outdated";
    }
    if (isMacOS()) {
      const renderedPlist = EMBEDDED_ASSETS.macosWatchPlist
        .replace(/__HOME__/g, p.home)
        .replace(/__BIN_DIR__/g, p.binDir);
      if (fs.readFileSync(p.macosPlist, "utf8") !== renderedPlist) {
        return "outdated";
      }
    } else {
      if (
        fs.readFileSync(p.linuxSyncUnit, "utf8") !== EMBEDDED_ASSETS.linuxSyncService ||
        fs.readFileSync(p.linuxWatchUnit, "utf8") !== EMBEDDED_ASSETS.linuxWatchService
      ) {
        return "outdated";
      }
    }
    return "up_to_date";
  } catch {
    return "outdated";
  }
}

export async function checkPrerequisites(): Promise<Prerequisites> {
  const watcherName = isMacOS() ? "fswatch" : "inotifywait";
  const installHint = isMacOS()
    ? "brew install rclone fswatch"
    : "sudo pacman -S --needed rclone inotify-tools   (or apt/dnf)";

  const [rcloneRes, watcherRes, remotesRes, daemonState] = await Promise.all([
    runFile("rclone", ["version"], 5000),
    runFile("which", [watcherName], 3000),
    runFile("rclone", ["listremotes"], 5000),
    getDaemonState(),
  ]);

  const rcloneVersion = rcloneRes.ok ? rcloneRes.stdout.split(/\r?\n/)[0]?.trim() || "rclone" : null;
  const remotes = remotesRes.ok
    ? remotesRes.stdout
        .split(/\r?\n/)
        .map((s) => s.trim())
        .filter(Boolean)
    : [];

  return {
    rcloneVersion,
    watcherName,
    watcherInstalled: watcherRes.ok,
    remotes,
    installStatus: getDaemonInstallStatus(),
    hasBisyncListing: hasBisyncListing(),
    daemonState,
    installHint,
  };
}

export type RemoteFolderState = "has_files" | "empty_or_missing" | "auth_error";

export async function inspectRemoteFolder(
  cfg: SyncConfig,
  filterContent?: string
): Promise<{
  state: RemoteFolderState;
  fileCount: number;
  error?: string;
}> {
  let filterPath = cfg.FILTER_FILE.trim();
  let tmpFilter: string | null = null;

  if (filterContent && filterContent.trim()) {
    tmpFilter = path.join(os.tmpdir(), `ogds-inspect-filter-${process.pid}-${Date.now()}.txt`);
    fs.writeFileSync(tmpFilter, `${filterContent.trim()}\n`, "utf8");
    filterPath = tmpFilter;
  } else if (!fs.existsSync(filterPath)) {
    tmpFilter = path.join(os.tmpdir(), `ogds-inspect-filter-${process.pid}-${Date.now()}.txt`);
    fs.writeFileSync(tmpFilter, EMBEDDED_ASSETS.filterExample, "utf8");
    filterPath = tmpFilter;
  }

  try {
    const res = await runFile(
      "rclone",
      [
        "lsf",
        "-R",
        "--files-only",
        "--fast-list",
        "--filter-from",
        filterPath,
        "--max-size",
        cfg.MAX_SIZE.trim(),
        cfg.REMOTE_ROOT.trim(),
      ],
      20000
    );
    if (!res.ok) {
      const errLower = (res.stderr || "").toLowerCase();
      if (errLower.includes("directory not found") || errLower.includes("object not found")) {
        return { state: "empty_or_missing", fileCount: 0 };
      }
      return { state: "auth_error", fileCount: 0, error: (res.stderr || res.stdout).trim() };
    }
    const files = res.stdout
      .split(/\r?\n/)
      .map((s) => s.trim())
      .filter(Boolean);
    return {
      state: files.length > 0 ? "has_files" : "empty_or_missing",
      fileCount: files.length,
    };
  } finally {
    if (tmpFilter) {
      try {
        fs.unlinkSync(tmpFilter);
      } catch {
        // ignore
      }
    }
  }
}

export async function installDaemon(
  cfg: SyncConfig,
  filterContent: string,
  withResync: boolean,
  resyncMode: "path1" | "newer" = "newer"
): Promise<CommandResult> {
  const err = validateConfig(cfg);
  if (err) {
    return { ok: false, code: 1, stdout: "", stderr: err };
  }

  const p = getPaths();
  try {
    // 1. Write config & filter (only create filter if missing or explicitly edited/provided)
    writeConfig(cfg);
    if (!fs.existsSync(cfg.FILTER_FILE) || filterContent.trim().length > 0) {
      writeFilter(filterContent.trim() || EMBEDDED_ASSETS.filterExample, cfg);
    }
    fs.mkdirSync(cfg.VAULT_ROOT, { recursive: true });

    // 2. Write embedded daemon scripts to ~/.local/bin
    atomicWrite(p.syncBin, EMBEDDED_ASSETS.syncScript, 0o755);
    atomicWrite(p.watchBin, EMBEDDED_ASSETS.watchScript, 0o755);

    // 3. Write OS service templates
    if (isMacOS()) {
      fs.mkdirSync(p.macosLogsDir, { recursive: true });
      const renderedPlist = EMBEDDED_ASSETS.macosWatchPlist
        .replace(/__HOME__/g, p.home)
        .replace(/__BIN_DIR__/g, p.binDir);
      atomicWrite(p.macosPlist, renderedPlist, 0o644);
    } else {
      atomicWrite(p.linuxSyncUnit, EMBEDDED_ASSETS.linuxSyncService, 0o644);
      atomicWrite(p.linuxWatchUnit, EMBEDDED_ASSETS.linuxWatchService, 0o644);
    }
  } catch (e) {
    return { ok: false, code: 1, stdout: "", stderr: (e as Error).message };
  }

  // 4. Optional initial --resync
  if (withResync) {
    await stopDaemon();

    // rclone bisync aborts subsequent runs if BOTH sides have 0 files ("Empty prior Path1 listing").
    // If both local and remote have 0 user files on initial setup, seed Welcome.md so sync works immediately.
    if (countVaultUserFiles(cfg.VAULT_ROOT) === 0) {
      const remoteCheck = await inspectRemoteFolder(cfg, filterContent);
      if (remoteCheck.state === "empty_or_missing" && remoteCheck.fileCount === 0) {
        const welcomePath = path.join(cfg.VAULT_ROOT, "Welcome.md");
        if (!fs.existsSync(welcomePath)) {
          fs.writeFileSync(
            welcomePath,
            "# Welcome\n\nThis Obsidian vault is connected to Google Drive via `obsidian-gdrive-sync`.\n",
            "utf8"
          );
        }
      }
    }

    const resyncRes = await runFile(
      "rclone",
      [
        "bisync",
        cfg.REMOTE_ROOT.trim(),
        cfg.VAULT_ROOT.trim(),
        "--resync",
        "--resync-mode",
        resyncMode,
        "--fast-list",
        "--filter-from",
        cfg.FILTER_FILE.trim(),
        "--max-size",
        cfg.MAX_SIZE.trim(),
        "--conflict-resolve",
        "newer",
        "--conflict-loser",
        "num",
        "--stats",
        "0",
      ],
      300000
    );
    if (!resyncRes.ok) {
      return resyncRes;
    }
  }

  // 5. Enable & start OS background service if bisync listing exists
  if (isMacOS()) {
    if (hasBisyncListing()) {
      await runFile("launchctl", ["bootout", `gui/${p.uid}/com.obsidian-gdrive-sync.watch`], 10000);
      const boot = await runFile("launchctl", ["bootstrap", `gui/${p.uid}`, p.macosPlist], 10000);
      if (!boot.ok) return boot;
      return { ok: true, code: 0, stdout: "Installed LaunchAgent and started sync daemon.", stderr: "" };
    }
    return {
      ok: true,
      code: 0,
      stdout: "Scripts & LaunchAgent installed. Click 'Install & Initial Sync (--resync)' to start syncing.",
      stderr: "",
    };
  } else {
    const reload = await runFile("systemctl", ["--user", "daemon-reload"], 10000);
    if (!reload.ok) return reload;
    if (hasBisyncListing()) {
      await runFile("systemctl", ["--user", "enable", "obsidian-gdrive-sync-watch.service"], 10000);
      const restart = await runFile("systemctl", ["--user", "restart", "obsidian-gdrive-sync-watch.service"], 10000);
      if (!restart.ok) return restart;
      return { ok: true, code: 0, stdout: "Installed systemd units and started sync daemon.", stderr: "" };
    }
    return {
      ok: true,
      code: 0,
      stdout: "Scripts & systemd units installed. Click 'Install & Initial Sync (--resync)' to start syncing.",
      stderr: "",
    };
  }
}

export async function runDryRun(cfg: SyncConfig, filterContent: string): Promise<CommandResult> {
  const err = validateConfig(cfg);
  if (err) {
    return { ok: false, code: 1, stdout: "", stderr: err };
  }
  const tmpFilter = path.join(os.tmpdir(), `ogds-dryrun-filter-${process.pid}.txt`);
  try {
    fs.writeFileSync(tmpFilter, `${filterContent.trim() || EMBEDDED_ASSETS.filterExample}\n`, "utf8");
    fs.mkdirSync(cfg.VAULT_ROOT, { recursive: true });
    return await runFile(
      "rclone",
      [
        "bisync",
        cfg.REMOTE_ROOT.trim(),
        cfg.VAULT_ROOT.trim(),
        "--resync",
        "--dry-run",
        "--fast-list",
        "-v",
        "--filter-from",
        tmpFilter,
        "--max-size",
        cfg.MAX_SIZE.trim(),
        "--conflict-resolve",
        "newer",
        "--conflict-loser",
        "num",
      ],
      120000
    );
  } finally {
    try {
      fs.unlinkSync(tmpFilter);
    } catch {
      // ignore
    }
  }
}

export async function uninstallDaemon(): Promise<CommandResult> {
  const p = getPaths();
  try {
    if (isMacOS()) {
      await runFile("launchctl", ["bootout", `gui/${p.uid}/com.obsidian-gdrive-sync.watch`], 10000);
      fs.rmSync(p.macosPlist, { force: true });
    } else {
      await runFile("systemctl", ["--user", "disable", "--now", "obsidian-gdrive-sync-watch.service"], 10000);
      await runFile("systemctl", ["--user", "stop", "obsidian-gdrive-sync.service"], 10000);
      fs.rmSync(p.linuxWatchUnit, { force: true });
      fs.rmSync(p.linuxSyncUnit, { force: true });
      await runFile("systemctl", ["--user", "daemon-reload"], 10000);
      await runFile("systemctl", ["--user", "reset-failed"], 10000);
    }
    fs.rmSync(p.syncBin, { force: true });
    fs.rmSync(p.watchBin, { force: true });
    fs.rmSync(p.stateDir, { recursive: true, force: true });
    return {
      ok: true,
      code: 0,
      stdout: "Daemon uninstalled cleanly. Google Drive, your vault, and config.env were left untouched.",
      stderr: "",
    };
  } catch (e) {
    return { ok: false, code: 1, stdout: "", stderr: (e as Error).message };
  }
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
      stderr: `Sync binary not found at ${syncBin}. Open Settings → Google Drive Sync and click 'Install Daemon'.`,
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

export async function runResync(resyncMode: "path1" | "newer" = "newer"): Promise<CommandResult> {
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
      "--resync-mode",
      resyncMode,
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
