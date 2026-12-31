#!/usr/bin/env bash
set -euo pipefail

# Offline automated test suite for obsidian-gdrive-sync (Linux + macOS portability).
# Runs in an isolated temp directory — zero network calls, zero mutation of real vaults.

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
TMP_ROOT="$(mktemp -d)"
trap 'rm -rf "${TMP_ROOT}"' EXIT

PASS=0
FAIL=0

pass() { printf '[PASS] %s\n' "$*"; PASS=$((PASS + 1)); }
fail() { printf '[FAIL] %s\n' "$*" >&2; FAIL=$((FAIL + 1)); }

assert_eq() {
    local expected="$1"
    local actual="$2"
    local msg="$3"
    if [[ "${expected}" == "${actual}" ]]; then
        pass "${msg}"
    else
        fail "${msg} (expected='${expected}', actual='${actual}')"
    fi
}

# --- Test 1: Bash syntax valid on all scripts ---
syntax_ok=1
for f in "${SCRIPT_DIR}"/*.sh "${SCRIPT_DIR}"/bin/*; do
    if ! bash -n "${f}"; then
        fail "Syntax error in ${f}"
        syntax_ok=0
    fi
done
if (( syntax_ok == 1 )); then
    pass "Bash syntax valid for all scripts"
fi

# --- Test 2: Bash 3.2 (macOS) portability static check ---
if grep -rnE '^\s*coproc\b|\$\{[A-Za-z0-9_]+,,\}|declare -A' "${SCRIPT_DIR}/bin" "${SCRIPT_DIR}/install.sh" "${SCRIPT_DIR}/uninstall.sh" "${SCRIPT_DIR}/doctor.sh" >/dev/null 2>&1; then
    fail "Bash 4+ only syntax found (breaks macOS /bin/bash 3.2)"
else
    pass "Scripts are macOS bash 3.2 compatible (no coproc, \${var,,}, or declare -A)"
fi

# --- Test 3: Zero secrets or personal hardcoded references ---
if grep -rnE 'GOCSPX-[A-Za-z0-9_-]{10,}|"(refresh|access)_token"[[:space:]]*:|ICM_Second_Brain|ERP_Vault|_Our Drive|couhajjou@gmail\.com' \
    "${SCRIPT_DIR}/bin" "${SCRIPT_DIR}/templates" "${SCRIPT_DIR}/install.sh" "${SCRIPT_DIR}/uninstall.sh" "${SCRIPT_DIR}/doctor.sh" "${SCRIPT_DIR}/config.env.example" "${SCRIPT_DIR}/filter.txt.example" >/dev/null 2>&1; then
    fail "Personal data or secret pattern found in shareable repo files"
else
    pass "Zero secrets or personal hardcoded paths in shareable repo"
fi

# --- Test 4: Filter allowlist/denylist + 20M max-size with real rclone ---
FILTER_TREE="${TMP_ROOT}/filter_tree"
mkdir -p "${FILTER_TREE}/.obsidian" "${FILTER_TREE}/.git" \
         "${FILTER_TREE}/notes/recordings" "${FILTER_TREE}/notes/_TO_TRASH" "${FILTER_TREE}/notes/sub"

touch "${FILTER_TREE}/notes/doc.md" \
      "${FILTER_TREE}/notes/sub/nested.md" \
      "${FILTER_TREE}/notes/report.pdf" \
      "${FILTER_TREE}/notes/events.jsonl" \
      "${FILTER_TREE}/notes/cfg.yaml" \
      "${FILTER_TREE}/notes/cfg2.yml" \
      "${FILTER_TREE}/notes/data.json" \
      "${FILTER_TREE}/.obsidian/app.json" \
      "${FILTER_TREE}/.obsidian/workspace.json" \
      "${FILTER_TREE}/.git/config" \
      "${FILTER_TREE}/.git/note.md" \
      "${FILTER_TREE}/notes/recordings/call.md" \
      "${FILTER_TREE}/notes/_TO_TRASH/old.md" \
      "${FILTER_TREE}/notes/video.mp4" \
      "${FILTER_TREE}/notes/photo.png" \
      "${FILTER_TREE}/notes/archive.zip"

truncate -s 21M "${FILTER_TREE}/notes/huge.pdf"

matched="$(rclone lsf -R --files-only --filter-from "${SCRIPT_DIR}/filter.txt.example" --max-size 20M "${FILTER_TREE}" | LC_ALL=C sort)"
expected=$'notes/cfg.yaml\nnotes/cfg2.yml\nnotes/data.json\nnotes/doc.md\nnotes/events.jsonl\nnotes/report.pdf\nnotes/sub/nested.md'
assert_eq "${expected}" "${matched}" "filter.txt.example + --max-size 20M matches ONLY allowed small files"

# --- Isolated sync harness ---
VAULT="${TMP_ROOT}/vault"
STATE="${TMP_ROOT}/state"
MOCK_BIN="${TMP_ROOT}/bin"
NOTIFY_LOG="${TMP_ROOT}/notify.log"
RCLONE_CALLS="${TMP_ROOT}/rclone.calls"
TEST_CFG="${TMP_ROOT}/config.env"
mkdir -p "${VAULT}/notes" "${VAULT}/.obsidian" "${STATE}" "${MOCK_BIN}"

cat > "${TEST_CFG}" <<EOF
REMOTE_ROOT="testdrive:MyVault"
VAULT_ROOT="${VAULT}"
FILTER_FILE="${SCRIPT_DIR}/filter.txt.example"
MAX_SIZE="20M"
POLL_AC_OBSIDIAN=10
POLL_BAT_OBSIDIAN=20
POLL_BACKGROUND=60
DEBOUNCE_SECONDS=1
MAX_DEBOUNCE_SECONDS=5
BISYNC_TIMEOUT="30s"
TRANSIENT_ALERT_THRESHOLD=3
EOF

cat > "${MOCK_BIN}/notify-send" <<EOF
#!/usr/bin/env bash
printf '%s\n' "\$*" >> "${NOTIFY_LOG}"
EOF
chmod +x "${MOCK_BIN}/notify-send"

cat > "${MOCK_BIN}/rclone-ok" <<EOF
#!/usr/bin/env bash
printf '%s\n' "\$*" >> "${RCLONE_CALLS}"
exit 0
EOF
chmod +x "${MOCK_BIN}/rclone-ok"

# --- Test 5: Config file respected (passes REMOTE_ROOT from config.env) ---
: > "${RCLONE_CALLS}"
OBSIDIAN_SYNC_CONFIG="${TEST_CFG}" \
OBSIDIAN_SYNC_STATE_DIR="${STATE}" \
OBSIDIAN_SYNC_RCLONE_BIN="${MOCK_BIN}/rclone-ok" \
OBSIDIAN_SYNC_NOTIFY_BIN="${MOCK_BIN}/notify-send" \
OBSIDIAN_SYNC_SKIP_NET_CHECK=1 \
"${SCRIPT_DIR}/bin/obsidian-gdrive-sync" >/dev/null 2>&1
if grep -q "bisync testdrive:MyVault ${VAULT}" "${RCLONE_CALLS}"; then
    pass "sync script loads REMOTE_ROOT & VAULT_ROOT from config.env"
else
    fail "sync script did not use config.env values: $(cat "${RCLONE_CALLS}")"
fi

# --- Test 6: Preflight guard aborts if filter missing & deduplicates alert ---
rm -rf "${STATE:?}"/*
: > "${NOTIFY_LOG}"
rc=0
OBSIDIAN_SYNC_CONFIG="${TEST_CFG}" \
OBSIDIAN_SYNC_FILTER="${TMP_ROOT}/missing-filter.txt" \
OBSIDIAN_SYNC_STATE_DIR="${STATE}" \
OBSIDIAN_SYNC_NOTIFY_BIN="${MOCK_BIN}/notify-send" \
OBSIDIAN_SYNC_SKIP_NET_CHECK=1 \
"${SCRIPT_DIR}/bin/obsidian-gdrive-sync" >/dev/null 2>&1 || rc=$?
assert_eq "2" "${rc}" "Preflight aborts with exit 2 when filter file is missing"

OBSIDIAN_SYNC_CONFIG="${TEST_CFG}" \
OBSIDIAN_SYNC_FILTER="${TMP_ROOT}/missing-filter.txt" \
OBSIDIAN_SYNC_STATE_DIR="${STATE}" \
OBSIDIAN_SYNC_NOTIFY_BIN="${MOCK_BIN}/notify-send" \
OBSIDIAN_SYNC_SKIP_NET_CHECK=1 \
"${SCRIPT_DIR}/bin/obsidian-gdrive-sync" >/dev/null 2>&1 || true
assert_eq "1" "$(wc -l < "${NOTIFY_LOG}")" "Preflight alert deduplicated across repeat failures"

# --- Test 7: OAuth expiry alert + deduplication + recovery ---
rm -rf "${STATE:?}"/*
: > "${NOTIFY_LOG}"
cat > "${MOCK_BIN}/rclone-oauth-fail" <<'EOF'
#!/usr/bin/env bash
echo 'CRITICAL: oauth2: "invalid_grant" "Token has been expired or revoked."' >&2
exit 1
EOF
chmod +x "${MOCK_BIN}/rclone-oauth-fail"

for _ in 1 2; do
    OBSIDIAN_SYNC_CONFIG="${TEST_CFG}" \
    OBSIDIAN_SYNC_STATE_DIR="${STATE}" \
    OBSIDIAN_SYNC_RCLONE_BIN="${MOCK_BIN}/rclone-oauth-fail" \
    OBSIDIAN_SYNC_NOTIFY_BIN="${MOCK_BIN}/notify-send" \
    OBSIDIAN_SYNC_SKIP_NET_CHECK=1 \
    "${SCRIPT_DIR}/bin/obsidian-gdrive-sync" >/dev/null 2>&1 || true
done
assert_eq "1" "$(wc -l < "${NOTIFY_LOG}")" "OAuth expiry sends 1 deduplicated alert"
if grep -q "rclone config reconnect testdrive:" "${NOTIFY_LOG}"; then
    pass "OAuth alert dynamically names remote from config.env (testdrive:)"
else
    fail "OAuth alert missing dynamic remote name: $(cat "${NOTIFY_LOG}")"
fi

OBSIDIAN_SYNC_CONFIG="${TEST_CFG}" \
OBSIDIAN_SYNC_STATE_DIR="${STATE}" \
OBSIDIAN_SYNC_RCLONE_BIN="${MOCK_BIN}/rclone-ok" \
OBSIDIAN_SYNC_NOTIFY_BIN="${MOCK_BIN}/notify-send" \
OBSIDIAN_SYNC_SKIP_NET_CHECK=1 \
"${SCRIPT_DIR}/bin/obsidian-gdrive-sync" >/dev/null 2>&1
assert_eq "2" "$(wc -l < "${NOTIFY_LOG}")" "Recovery sends 1 recovery notification"

# --- Test 8: Transient error threshold (3) ---
rm -rf "${STATE:?}"/*
: > "${NOTIFY_LOG}"
cat > "${MOCK_BIN}/rclone-transient" <<'EOF'
#!/usr/bin/env bash
echo 'ERROR : TLS handshake timeout' >&2
exit 1
EOF
chmod +x "${MOCK_BIN}/rclone-transient"

for _ in 1 2; do
    OBSIDIAN_SYNC_CONFIG="${TEST_CFG}" \
    OBSIDIAN_SYNC_STATE_DIR="${STATE}" \
    OBSIDIAN_SYNC_RCLONE_BIN="${MOCK_BIN}/rclone-transient" \
    OBSIDIAN_SYNC_NOTIFY_BIN="${MOCK_BIN}/notify-send" \
    OBSIDIAN_SYNC_SKIP_NET_CHECK=1 \
    "${SCRIPT_DIR}/bin/obsidian-gdrive-sync" >/dev/null 2>&1 || true
done
assert_eq "0" "$(wc -l < "${NOTIFY_LOG}")" "Transient failures <3 stay quiet"

for _ in 3 4; do
    OBSIDIAN_SYNC_CONFIG="${TEST_CFG}" \
    OBSIDIAN_SYNC_STATE_DIR="${STATE}" \
    OBSIDIAN_SYNC_RCLONE_BIN="${MOCK_BIN}/rclone-transient" \
    OBSIDIAN_SYNC_NOTIFY_BIN="${MOCK_BIN}/notify-send" \
    OBSIDIAN_SYNC_SKIP_NET_CHECK=1 \
    "${SCRIPT_DIR}/bin/obsidian-gdrive-sync" >/dev/null 2>&1 || true
done
assert_eq "1" "$(wc -l < "${NOTIFY_LOG}")" "Transient failures >=3 send 1 deduplicated alert"

# --- Test 9: Conflict file detection ignores .obsidian ---
rm -rf "${STATE:?}"/*
: > "${NOTIFY_LOG}"
touch "${VAULT}/notes/doc.md.conflict1" "${VAULT}/.obsidian/app.json.conflict1"
for _ in 1 2; do
    OBSIDIAN_SYNC_CONFIG="${TEST_CFG}" \
    OBSIDIAN_SYNC_STATE_DIR="${STATE}" \
    OBSIDIAN_SYNC_RCLONE_BIN="${MOCK_BIN}/rclone-ok" \
    OBSIDIAN_SYNC_NOTIFY_BIN="${MOCK_BIN}/notify-send" \
    OBSIDIAN_SYNC_SKIP_NET_CHECK=1 \
    "${SCRIPT_DIR}/bin/obsidian-gdrive-sync" >/dev/null 2>&1
done
assert_eq "1" "$(wc -l < "${NOTIFY_LOG}")" "Conflict notification sent once"
if grep -q "notes/doc.md.conflict1" "${NOTIFY_LOG}" && ! grep -q ".obsidian" "${NOTIFY_LOG}"; then
    pass "Conflict scanner reports notes/doc.md.conflict1 and ignores .obsidian/"
else
    fail "Conflict scanner output unexpected: $(cat "${NOTIFY_LOG}")"
fi
rm -f "${VAULT}/notes/doc.md.conflict1" "${VAULT}/.obsidian/app.json.conflict1"

# --- Test 10: Concurrency lock prevents overlapping runs (flock AND mkdir fallback) ---
rm -rf "${STATE:?}"/*
: > "${RCLONE_CALLS}"
cat > "${MOCK_BIN}/rclone-slow" <<EOF
#!/usr/bin/env bash
printf '%s\n' "\$*" >> "${RCLONE_CALLS}"
sleep 1.0
exit 0
EOF
chmod +x "${MOCK_BIN}/rclone-slow"

OBSIDIAN_SYNC_CONFIG="${TEST_CFG}" \
OBSIDIAN_SYNC_STATE_DIR="${STATE}" \
OBSIDIAN_SYNC_RCLONE_BIN="${MOCK_BIN}/rclone-slow" \
OBSIDIAN_SYNC_NOTIFY_BIN="${MOCK_BIN}/notify-send" \
OBSIDIAN_SYNC_SKIP_NET_CHECK=1 \
"${SCRIPT_DIR}/bin/obsidian-gdrive-sync" >/dev/null 2>&1 &
p1=$!
sleep 0.2
OBSIDIAN_SYNC_CONFIG="${TEST_CFG}" \
OBSIDIAN_SYNC_STATE_DIR="${STATE}" \
OBSIDIAN_SYNC_RCLONE_BIN="${MOCK_BIN}/rclone-slow" \
OBSIDIAN_SYNC_NOTIFY_BIN="${MOCK_BIN}/notify-send" \
OBSIDIAN_SYNC_SKIP_NET_CHECK=1 \
"${SCRIPT_DIR}/bin/obsidian-gdrive-sync" >/dev/null 2>&1
wait "${p1}"
assert_eq "1" "$(wc -l < "${RCLONE_CALLS}")" "flock prevents overlapping runs"

# --- Test 11: Adaptive poll intervals (Linux + Darwin) ---
assert_eq "10" "$(OBSIDIAN_SYNC_CONFIG="${TEST_CFG}" OBSIDIAN_SYNC_OS=Linux OBSIDIAN_SYNC_FORCE_OBSIDIAN=1 OBSIDIAN_SYNC_FORCE_AC=1 "${SCRIPT_DIR}/bin/obsidian-gdrive-watch" --print-interval)" "Adaptive poll Linux AC+Obsidian = 10s"
assert_eq "20" "$(OBSIDIAN_SYNC_CONFIG="${TEST_CFG}" OBSIDIAN_SYNC_OS=Linux OBSIDIAN_SYNC_FORCE_OBSIDIAN=1 OBSIDIAN_SYNC_FORCE_AC=0 "${SCRIPT_DIR}/bin/obsidian-gdrive-watch" --print-interval)" "Adaptive poll Linux Bat+Obsidian = 20s"
assert_eq "60" "$(OBSIDIAN_SYNC_CONFIG="${TEST_CFG}" OBSIDIAN_SYNC_OS=Darwin OBSIDIAN_SYNC_FORCE_OBSIDIAN=0 OBSIDIAN_SYNC_FORCE_AC=1 "${SCRIPT_DIR}/bin/obsidian-gdrive-watch" --print-interval)" "Adaptive poll macOS Bg = 60s"
assert_eq "10" "$(OBSIDIAN_SYNC_CONFIG="${TEST_CFG}" OBSIDIAN_SYNC_OS=Darwin OBSIDIAN_SYNC_FORCE_OBSIDIAN=1 OBSIDIAN_SYNC_FORCE_AC=1 "${SCRIPT_DIR}/bin/obsidian-gdrive-watch" --print-interval)" "Adaptive poll macOS AC+Obsidian = 10s"

# --- Test 12: Live FIFO watcher ignores .png & .obsidian/workspace.json, triggers on .md ---
WATCH_CALLS="${TMP_ROOT}/watch.calls"
: > "${WATCH_CALLS}"
cat > "${MOCK_BIN}/mock-sync" <<EOF
#!/usr/bin/env bash
date +%s >> "${WATCH_CALLS}"
EOF
chmod +x "${MOCK_BIN}/mock-sync"

OBSIDIAN_SYNC_CONFIG="${TEST_CFG}" \
OBSIDIAN_SYNC_STATE_DIR="${STATE}" \
OBSIDIAN_SYNC_SCRIPT="${MOCK_BIN}/mock-sync" \
OBSIDIAN_SYNC_DEBOUNCE=1 \
OBSIDIAN_SYNC_POLL_AC_OBSIDIAN=30 \
OBSIDIAN_SYNC_FORCE_OBSIDIAN=1 \
OBSIDIAN_SYNC_FORCE_AC=1 \
"${SCRIPT_DIR}/bin/obsidian-gdrive-watch" >/dev/null 2>&1 &
wpid=$!
sleep 1.5
assert_eq "1" "$(wc -l < "${WATCH_CALLS}")" "Watcher runs 1 initial sync on startup"

echo "ignore" > "${VAULT}/notes/ignored.png"
echo '{"open":true}' > "${VAULT}/.obsidian/workspace.json"
sleep 1.5
assert_eq "1" "$(wc -l < "${WATCH_CALLS}")" "Watcher ignores .png and .obsidian/workspace.json"

echo "# hello" > "${VAULT}/notes/live_test.md"
sleep 2.0
kill -TERM "${wpid}" 2>/dev/null || true
wait "${wpid}" 2>/dev/null || true
assert_eq "2" "$(wc -l < "${WATCH_CALLS}")" "Watcher triggers sync on tracked .md edit"

# --- Test 13: Cross-platform install + uninstall round-trip (Linux & macOS) ---
for target_os in Linux Darwin; do
    FAKE_HOME="${TMP_ROOT}/home_${target_os}"
    FAKE_RT="${TMP_ROOT}/rt_${target_os}"
    mkdir -p "${FAKE_HOME}" "${FAKE_RT}"

    HOME="${FAKE_HOME}" XDG_RUNTIME_DIR="${FAKE_RT}" OBSIDIAN_SYNC_OS="${target_os}" \
        "${SCRIPT_DIR}/install.sh" --remote "gdrive:TestVault" --vault "${FAKE_HOME}/ObsVault" --yes >/dev/null 2>&1

    if [[ "${target_os}" == "Darwin" ]]; then
        plist="${FAKE_HOME}/Library/LaunchAgents/com.obsidian-gdrive-sync.watch.plist"
        if [[ -f "${plist}" ]] && grep -q "${FAKE_HOME}/.local/bin/obsidian-gdrive-watch" "${plist}" && ! grep -q "__HOME__" "${plist}"; then
            pass "macOS install.sh renders LaunchAgent plist cleanly"
        else
            fail "macOS install.sh plist rendering failed"
        fi
    else
        if [[ -f "${FAKE_HOME}/.config/systemd/user/obsidian-gdrive-sync-watch.service" && -x "${FAKE_HOME}/.local/bin/obsidian-gdrive-sync" ]]; then
            pass "Linux install.sh installs systemd user units and binaries cleanly"
        else
            fail "Linux install.sh missing expected files"
        fi
    fi

    touch "${FAKE_HOME}/ObsVault/keep_me.md"
    HOME="${FAKE_HOME}" XDG_RUNTIME_DIR="${FAKE_RT}" OBSIDIAN_SYNC_OS="${target_os}" \
        "${SCRIPT_DIR}/uninstall.sh" >/dev/null 2>&1

    if [[ ! -e "${FAKE_HOME}/.local/bin/obsidian-gdrive-sync" && \
          ! -e "${FAKE_HOME}/.local/bin/obsidian-gdrive-watch" && \
          -f "${FAKE_HOME}/ObsVault/keep_me.md" && \
          -f "${FAKE_HOME}/.config/obsidian-gdrive-sync/config.env" ]]; then
        pass "${target_os} uninstall.sh cleans binaries/units while preserving vault and config.env"
    else
        fail "${target_os} uninstall.sh cleanup verification failed"
    fi
done

# --- Test 14: Root BRAT-ready Obsidian plugin bundle, embedded scripts & install/uninstall round-trip ---
if [[ -f "${SCRIPT_DIR}/main.js" && -f "${SCRIPT_DIR}/manifest.json" && -f "${SCRIPT_DIR}/styles.css" && -f "${SCRIPT_DIR}/versions.json" ]]; then
    pass "BRAT-ready plugin files exist at repo root (main.js, manifest.json, styles.css, versions.json)"
else
    fail "Root plugin bundle files missing"
fi

if grep -q "obsidian-gdrive-watch" "${SCRIPT_DIR}/main.js" && grep -q "com.obsidian-gdrive-sync.watch" "${SCRIPT_DIR}/main.js"; then
    pass "main.js embeds daemon scripts and LaunchAgent/systemd templates"
else
    fail "main.js missing embedded daemon assets"
fi

PLUG_HOME="${TMP_ROOT}/home_plug"
PLUG_RT="${TMP_ROOT}/rt_plug"
mkdir -p "${PLUG_HOME}/ObsVault/.obsidian" "${PLUG_RT}"
printf '[\n  "obsidian-minimal-settings"\n]\n' > "${PLUG_HOME}/ObsVault/.obsidian/community-plugins.json"

HOME="${PLUG_HOME}" XDG_RUNTIME_DIR="${PLUG_RT}" OBSIDIAN_SYNC_OS=Linux \
    "${SCRIPT_DIR}/install.sh" --remote "gdrive:TestVault" --vault "${PLUG_HOME}/ObsVault" --with-plugin --yes >/dev/null 2>&1

if [[ -f "${PLUG_HOME}/ObsVault/.obsidian/plugins/obsidian-gdrive-sync/main.js" ]] && \
   grep -q '"obsidian-gdrive-sync"' "${PLUG_HOME}/ObsVault/.obsidian/community-plugins.json" && \
   grep -q '"obsidian-minimal-settings"' "${PLUG_HOME}/ObsVault/.obsidian/community-plugins.json"; then
    pass "install.sh --with-plugin installs root plugin and preserves existing community-plugins.json entries"
else
    fail "install.sh --with-plugin failed to install or broke community-plugins.json"
fi

HOME="${PLUG_HOME}" XDG_RUNTIME_DIR="${PLUG_RT}" OBSIDIAN_SYNC_OS=Linux \
    "${SCRIPT_DIR}/uninstall.sh" --remove-plugin >/dev/null 2>&1

if [[ ! -d "${PLUG_HOME}/ObsVault/.obsidian/plugins/obsidian-gdrive-sync" ]] && \
   ! grep -q '"obsidian-gdrive-sync"' "${PLUG_HOME}/ObsVault/.obsidian/community-plugins.json" && \
   grep -q '"obsidian-minimal-settings"' "${PLUG_HOME}/ObsVault/.obsidian/community-plugins.json"; then
    pass "uninstall.sh --remove-plugin removes plugin while keeping other plugins intact"
else
    fail "uninstall.sh --remove-plugin cleanup check failed"
fi

# --- Test 15: Execute plugin's own JS installDaemon() / getDaemonInstallStatus() / uninstallDaemon() ---
if command -v node >/dev/null 2>&1 && [[ -d "${SCRIPT_DIR}/node_modules/esbuild" ]]; then
    JS_HOME="${TMP_ROOT}/js_home"
    JS_RT="${TMP_ROOT}/js_rt"
    JS_MOCK="${TMP_ROOT}/js_mock"
    mkdir -p "${JS_HOME}" "${JS_RT}" "${JS_MOCK}"

    # Mock systemctl so we never touch the host's live user systemd during the isolated JS test
    cat > "${JS_MOCK}/systemctl" <<'EOF'
#!/usr/bin/env bash
exit 0
EOF
    chmod +x "${JS_MOCK}/systemctl"

    cat > "${TMP_ROOT}/build-backend-test.mjs" <<EOF
import esbuild from "${SCRIPT_DIR}/node_modules/esbuild/lib/main.js";
import * as fs from "fs";
import * as path from "path";

const rawAssetPlugin = {
  name: "raw-asset",
  setup(build) {
    build.onResolve({ filter: /^raw:/ }, (args) => ({
      path: path.resolve(args.resolveDir, args.path.slice(4)),
      namespace: "raw-asset",
    }));
    build.onLoad({ filter: /.*/, namespace: "raw-asset" }, async (args) => ({
      contents: await fs.promises.readFile(args.path, "utf8"),
      loader: "text",
    }));
  },
};

await esbuild.build({
  entryPoints: ["${SCRIPT_DIR}/src/backend.ts"],
  bundle: true,
  plugins: [rawAssetPlugin],
  platform: "node",
  format: "cjs",
  outfile: "${TMP_ROOT}/backend.cjs",
});
EOF
    node "${TMP_ROOT}/build-backend-test.mjs"

    HOME="${JS_HOME}" XDG_RUNTIME_DIR="${JS_RT}" PATH="${JS_MOCK}:${PATH}" node - "${TMP_ROOT}/backend.cjs" "${JS_HOME}" "${SCRIPT_DIR}" <<'NODE'
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const backend = require(process.argv[2]);
const jsHome = process.argv[3];
const repoDir = process.argv[4];

(async () => {
  // 1. Initially not installed
  assert.strictEqual(backend.getDaemonInstallStatus(), "not_installed");

  // 2. Run installDaemon() from JS
  const vaultDir = path.join(jsHome, "MyVault");
  const cfg = backend.readConfig(vaultDir);
  cfg.REMOTE_ROOT = "gdrive:TestVault";
  const filter = backend.readFilter(cfg);

  const res = await backend.installDaemon(cfg, filter, false);
  assert.strictEqual(res.ok, true, "installDaemon failed: " + res.stderr);
  assert.strictEqual(backend.getDaemonInstallStatus(), "up_to_date");

  // 3. Verify byte-for-byte parity with bin/ scripts & executable mode
  const syncBin = path.join(jsHome, ".local/bin/obsidian-gdrive-sync");
  const watchBin = path.join(jsHome, ".local/bin/obsidian-gdrive-watch");
  assert.strictEqual(
    fs.readFileSync(syncBin, "utf8"),
    fs.readFileSync(path.join(repoDir, "bin/obsidian-gdrive-sync"), "utf8"),
    "sync script mismatch"
  );
  assert.strictEqual(
    fs.readFileSync(watchBin, "utf8"),
    fs.readFileSync(path.join(repoDir, "bin/obsidian-gdrive-watch"), "utf8"),
    "watch script mismatch"
  );
  assert.notStrictEqual(fs.statSync(syncBin).mode & 0o111, 0, "syncBin not executable");
  assert.notStrictEqual(fs.statSync(watchBin).mode & 0o111, 0, "watchBin not executable");

  // 4. Drift detection -> outdated -> one-click update back to up_to_date
  fs.appendFileSync(syncBin, "\n# drift\n");
  assert.strictEqual(backend.getDaemonInstallStatus(), "outdated");
  const up = await backend.installDaemon(cfg, filter, false);
  assert.strictEqual(up.ok, true);
  assert.strictEqual(backend.getDaemonInstallStatus(), "up_to_date");

  // 5. Create a vault note, verify non-empty unlinked vault detection & root-Drive block, then uninstallDaemon()
  assert.notStrictEqual(backend.validateConfig({ ...cfg, REMOTE_ROOT: "gdrive:" }), null);
  assert.notStrictEqual(backend.validateConfig({ ...cfg, REMOTE_ROOT: "gdrive:/" }), null);
  assert.strictEqual(backend.validateConfig({ ...cfg, REMOTE_ROOT: "gdrive:Vault" }), null);

  fs.writeFileSync(path.join(vaultDir, "note.md"), "# keep me\n");
  assert.strictEqual(backend.countVaultUserFiles(vaultDir), 1);
  assert.strictEqual(backend.hasBisyncListingForPair(cfg), false);

  const un = await backend.uninstallDaemon();
  assert.strictEqual(un.ok, true);
  assert.strictEqual(backend.getDaemonInstallStatus(), "not_installed");
  assert.strictEqual(fs.existsSync(syncBin), false);
  assert.strictEqual(fs.existsSync(watchBin), false);
  assert.strictEqual(fs.existsSync(path.join(vaultDir, "note.md")), true);
  assert.strictEqual(fs.existsSync(path.join(jsHome, ".config/obsidian-gdrive-sync/config.env")), true);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
NODE
    pass "Plugin JS installDaemon/getDaemonInstallStatus/uninstallDaemon verified end-to-end (byte-for-byte parity)"
fi

# --- Test 16: First-time --resync matrix (blocks BOTH-non-empty, allows 1-side-empty) ---
GUARD_MOCK="${TMP_ROOT}/guard_mock"
mkdir -p "${GUARD_MOCK}"
cat > "${GUARD_MOCK}/systemctl" <<'EOF'
#!/usr/bin/env bash
exit 0
EOF
chmod +x "${GUARD_MOCK}/systemctl"

# 16a: BOTH local and remote have files (unlinked) -> MUST abort with exit 2 and modify nothing!
GUARD_HOME="${TMP_ROOT}/guard_home"
GUARD_CACHE="${TMP_ROOT}/guard_cache"
GUARD_REMOTE="${TMP_ROOT}/guard_remote/Vault"
mkdir -p "${GUARD_HOME}/ExistingMainVault/.obsidian" "${GUARD_REMOTE}" "${GUARD_CACHE}"
echo "# local precious" > "${GUARD_HOME}/ExistingMainVault/same.md"
echo "# remote precious" > "${GUARD_REMOTE}/same.md"

guard_rc=0
HOME="${GUARD_HOME}" XDG_CACHE_HOME="${GUARD_CACHE}" PATH="${GUARD_MOCK}:${PATH}" OBSIDIAN_SYNC_OS=Linux \
    "${SCRIPT_DIR}/install.sh" --remote ":local:${GUARD_REMOTE}" --vault "${GUARD_HOME}/ExistingMainVault" --resync --yes >/dev/null 2>&1 || guard_rc=$?
assert_eq "2" "${guard_rc}" "install.sh --resync strictly blocks when BOTH local and remote have unlinked files"
assert_eq "# local precious" "$(cat "${GUARD_HOME}/ExistingMainVault/same.md")" "Local file untouched after blocked setup"
assert_eq "# remote precious" "$(cat "${GUARD_REMOTE}/same.md")" "Remote file untouched after blocked setup"

# 16b: Non-empty local + EMPTY remote -> MUST succeed (uploads local vault to new Drive folder)
UP_HOME="${TMP_ROOT}/up_home"
UP_CACHE="${TMP_ROOT}/up_cache"
UP_REMOTE="${TMP_ROOT}/up_remote/NewVault"
mkdir -p "${UP_HOME}/MyLocalVault" "${UP_REMOTE}" "${UP_CACHE}"
echo "# upload me" > "${UP_HOME}/MyLocalVault/local_only.md"

HOME="${UP_HOME}" XDG_CACHE_HOME="${UP_CACHE}" PATH="${GUARD_MOCK}:${PATH}" OBSIDIAN_SYNC_OS=Linux \
    "${SCRIPT_DIR}/install.sh" --remote ":local:${UP_REMOTE}" --vault "${UP_HOME}/MyLocalVault" --resync --yes >/dev/null 2>&1
if [[ -f "${UP_REMOTE}/local_only.md" ]]; then
    pass "Non-empty local + empty remote uploads cleanly on first setup"
else
    fail "Non-empty local + empty remote failed to upload local_only.md"
fi

# 16c: EMPTY local + Non-empty remote -> MUST succeed (downloads Drive vault into empty local vault)
DOWN_HOME="${TMP_ROOT}/down_home"
DOWN_CACHE="${TMP_ROOT}/down_cache"
DOWN_REMOTE="${TMP_ROOT}/down_remote/ExistingVault"
mkdir -p "${DOWN_HOME}/EmptyLocalVault" "${DOWN_REMOTE}" "${DOWN_CACHE}"
echo "# download me" > "${DOWN_REMOTE}/remote_only.md"

HOME="${DOWN_HOME}" XDG_CACHE_HOME="${DOWN_CACHE}" PATH="${GUARD_MOCK}:${PATH}" OBSIDIAN_SYNC_OS=Linux \
    "${SCRIPT_DIR}/install.sh" --remote ":local:${DOWN_REMOTE}" --vault "${DOWN_HOME}/EmptyLocalVault" --resync --yes >/dev/null 2>&1
if [[ -f "${DOWN_HOME}/EmptyLocalVault/remote_only.md" ]]; then
    pass "Empty local + non-empty remote downloads cleanly on first setup"
else
    fail "Empty local + non-empty remote failed to download remote_only.md"
fi

# --- Test 17: Both CLI sync and install.sh block bare root Google Drive (gdrive:) ---
root_rc=0
OBSIDIAN_SYNC_CONFIG="${TEST_CFG}" \
OBSIDIAN_SYNC_REMOTE="gdrive:" \
OBSIDIAN_SYNC_STATE_DIR="${STATE}" \
OBSIDIAN_SYNC_NOTIFY_BIN="${MOCK_BIN}/notify-send" \
OBSIDIAN_SYNC_SKIP_NET_CHECK=1 \
"${SCRIPT_DIR}/bin/obsidian-gdrive-sync" >/dev/null 2>&1 || root_rc=$?
assert_eq "2" "${root_rc}" "obsidian-gdrive-sync refuses bare root remote 'gdrive:' (exit 2)"

inst_root_rc=0
HOME="${GUARD_HOME}" OBSIDIAN_SYNC_OS=Linux \
    "${SCRIPT_DIR}/install.sh" --remote "gdrive:/" --vault "${GUARD_HOME}/EmptyVault" --yes >/dev/null 2>&1 || inst_root_rc=$?
assert_eq "2" "${inst_root_rc}" "install.sh refuses bare root remote 'gdrive:/' (exit 2)"

# --- Test 18: Both-empty initial setup seeds Welcome.md so subsequent normal bisync succeeds ---
EMPTY_HOME="${TMP_ROOT}/empty_home"
EMPTY_CACHE="${TMP_ROOT}/empty_cache"
EMPTY_REMOTE="${TMP_ROOT}/empty_remote/Vault"
EMPTY_LOCAL="${EMPTY_HOME}/FreshVault"
EMPTY_MOCK="${TMP_ROOT}/empty_mock"
mkdir -p "${EMPTY_REMOTE}" "${EMPTY_LOCAL}" "${EMPTY_CACHE}" "${EMPTY_MOCK}"
cat > "${EMPTY_MOCK}/systemctl" <<'EOF'
#!/usr/bin/env bash
exit 0
EOF
chmod +x "${EMPTY_MOCK}/systemctl"

HOME="${EMPTY_HOME}" XDG_CACHE_HOME="${EMPTY_CACHE}" PATH="${EMPTY_MOCK}:${PATH}" OBSIDIAN_SYNC_OS=Linux \
    "${SCRIPT_DIR}/install.sh" --remote ":local:${EMPTY_REMOTE}" --vault "${EMPTY_LOCAL}" --resync --yes >/dev/null 2>&1

if [[ -f "${EMPTY_LOCAL}/Welcome.md" && -f "${EMPTY_REMOTE}/Welcome.md" ]]; then
    pass "Both-empty setup seeds Welcome.md and syncs it on initial --resync"
else
    fail "Both-empty setup did not seed/sync Welcome.md"
fi

# Verify subsequent normal sync (without --resync) works when user adds their first note!
echo "# First real note" > "${EMPTY_LOCAL}/Note1.md"
HOME="${EMPTY_HOME}" XDG_CACHE_HOME="${EMPTY_CACHE}" XDG_RUNTIME_DIR="${TMP_ROOT}/empty_rt" \
    OBSIDIAN_SYNC_CONFIG="${EMPTY_HOME}/.config/obsidian-gdrive-sync/config.env" \
    OBSIDIAN_SYNC_SKIP_NET_CHECK=1 \
    "${EMPTY_HOME}/.local/bin/obsidian-gdrive-sync" >/dev/null 2>&1

if [[ -f "${EMPTY_REMOTE}/Note1.md" ]]; then
    pass "Subsequent normal sync after both-empty setup syncs new notes cleanly (no Empty Path1 error)"
else
    fail "Subsequent normal sync after both-empty setup failed to sync Note1.md"
fi

# --- Test 19: Vault/remote names with spaces match rclone bisync listing slug ---
SPACE_HOME="${TMP_ROOT}/space_home"
SPACE_CACHE="${TMP_ROOT}/space_cache"
SPACE_REMOTE="${TMP_ROOT}/space_remote/My Drive Vault"
SPACE_LOCAL="${SPACE_HOME}/My Local Vault"
mkdir -p "${SPACE_REMOTE}" "${SPACE_LOCAL}" "${SPACE_CACHE}"
echo "# spaced" > "${SPACE_LOCAL}/hello.md"

HOME="${SPACE_HOME}" XDG_CACHE_HOME="${SPACE_CACHE}" PATH="${EMPTY_MOCK}:${PATH}" OBSIDIAN_SYNC_OS=Linux \
    "${SCRIPT_DIR}/install.sh" --remote ":local:${SPACE_REMOTE}" --vault "${SPACE_LOCAL}" --resync --yes >/dev/null 2>&1

if command -v node >/dev/null 2>&1 && [[ -f "${TMP_ROOT}/backend.cjs" ]]; then
    HOME="${SPACE_HOME}" XDG_CACHE_HOME="${SPACE_CACHE}" node - "${TMP_ROOT}/backend.cjs" ":local:${SPACE_REMOTE}" "${SPACE_LOCAL}" <<'NODE'
const assert = require("assert");
const backend = require(process.argv[2]);
const cfg = backend.readConfig();
cfg.REMOTE_ROOT = process.argv[3];
cfg.VAULT_ROOT = process.argv[4];
assert.strictEqual(backend.hasBisyncListingForPair(cfg), true, "hasBisyncListingForPair failed on spaced paths");
NODE
    pass "hasBisyncListingForPair matches rclone cache slug for vault/remote names with spaces"
fi

# --- Test 20: inspectRemoteFolder respects filter.txt (ignores .png-only remote folder) ---
if command -v node >/dev/null 2>&1 && [[ -f "${TMP_ROOT}/backend.cjs" ]]; then
    PNG_REMOTE="${TMP_ROOT}/png_only_remote"
    mkdir -p "${PNG_REMOTE}"
    echo "fake png" > "${PNG_REMOTE}/photo.png"
    node - "${TMP_ROOT}/backend.cjs" ":local:${PNG_REMOTE}" "${SCRIPT_DIR}/filter.txt.example" <<'NODE'
const assert = require("assert");
const fs = require("fs");
const backend = require(process.argv[2]);
(async () => {
  const cfg = backend.readConfig();
  cfg.REMOTE_ROOT = process.argv[3];
  const filter = fs.readFileSync(process.argv[4], "utf8");
  const info = await backend.inspectRemoteFolder(cfg, filter);
  assert.strictEqual(info.state, "empty_or_missing", "Expected empty_or_missing for .png-only remote");
  assert.strictEqual(info.fileCount, 0);
})().catch((e) => { console.error(e); process.exit(1); });
NODE
    pass "inspectRemoteFolder respects filter.txt (ignores non-matching files like .png)"
fi

# --- Test 21: Watcher dynamically tracks custom extensions added to filter.txt (+ *.canvas) ---
CANVAS_FILTER="${TMP_ROOT}/canvas-filter.txt"
printf '+ *.md\n+ *.canvas\n- *\n' > "${CANVAS_FILTER}"
CANVAS_CALLS="${TMP_ROOT}/canvas.calls"
: > "${CANVAS_CALLS}"
cat > "${MOCK_BIN}/mock-canvas-sync" <<EOF
#!/usr/bin/env bash
date +%s >> "${CANVAS_CALLS}"
EOF
chmod +x "${MOCK_BIN}/mock-canvas-sync"

OBSIDIAN_SYNC_CONFIG="${TEST_CFG}" \
OBSIDIAN_SYNC_FILTER="${CANVAS_FILTER}" \
OBSIDIAN_SYNC_STATE_DIR="${STATE}" \
OBSIDIAN_SYNC_SCRIPT="${MOCK_BIN}/mock-canvas-sync" \
OBSIDIAN_SYNC_DEBOUNCE=1 \
OBSIDIAN_SYNC_POLL_AC_OBSIDIAN=30 \
OBSIDIAN_SYNC_FORCE_OBSIDIAN=1 \
OBSIDIAN_SYNC_FORCE_AC=1 \
"${SCRIPT_DIR}/bin/obsidian-gdrive-watch" >/dev/null 2>&1 &
cpid=$!
sleep 1.5
echo '{"nodes":[]}' > "${VAULT}/notes/board.canvas"
sleep 2.0
kill -TERM "${cpid}" 2>/dev/null || true
wait "${cpid}" 2>/dev/null || true
assert_eq "2" "$(wc -l < "${CANVAS_CALLS}")" "Watcher dynamically picks up custom '+ *.canvas' from filter.txt"

# --- Test 22: doctor.sh safely parses malicious/quoted status.env without shell execution ---
SAFE_STATE="${TMP_ROOT}/safe_state"
PWN_MARKER="${TMP_ROOT}/should_not_exist"
mkdir -p "${SAFE_STATE}"
cat > "${SAFE_STATE}/status.env" <<EOF
LAST_STATUS=error:oauth
LAST_OK_EPOCH=1700000000
FAIL_COUNT=1
LAST_ERROR_SUMMARY=CRITICAL: "invalid_grant" \$(touch ${PWN_MARKER})
EOF
OBSIDIAN_SYNC_STATE_DIR="${SAFE_STATE}" OBSIDIAN_SYNC_CONFIG="${TEST_CFG}" \
    "${SCRIPT_DIR}/doctor.sh" >/dev/null 2>&1 || true
if [[ ! -e "${PWN_MARKER}" ]]; then
    pass "doctor.sh safely parses status.env without shell command execution"
else
    fail "doctor.sh executed shell payload inside status.env!"
fi

echo "---"
echo "Test summary: ${PASS} passed, ${FAIL} failed."
(( FAIL == 0 ))
