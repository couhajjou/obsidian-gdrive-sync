#!/usr/bin/env bash
set -euo pipefail

# Cross-platform health & safety audit for obsidian-gdrive-sync (Linux + macOS).

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
OS_NAME="${OBSIDIAN_SYNC_OS:-$(uname -s)}"
CONFIG_FILE="${OBSIDIAN_SYNC_CONFIG:-${HOME}/.config/obsidian-gdrive-sync/config.env}"
BIN_DIR="${HOME}/.local/bin"

if [[ -n "${OBSIDIAN_SYNC_STATE_DIR:-}" ]]; then
    STATUS_FILE="${OBSIDIAN_SYNC_STATE_DIR}/status.env"
elif [[ "${OS_NAME}" == "Darwin" ]]; then
    STATUS_FILE="${HOME}/Library/Caches/obsidian-gdrive-sync/status.env"
else
    RUNTIME_BASE="${XDG_RUNTIME_DIR:-/tmp}"
    RUNTIME_BASE="${RUNTIME_BASE%/}"
    STATUS_FILE="${RUNTIME_BASE}/obsidian-gdrive-sync-${UID}/status.env"
fi

failures=0
warnings=0

ok()   { printf '[OK]   %s\n' "$*"; }
warn() { printf '[WARN] %s\n' "$*"; warnings=$((warnings + 1)); }
fail() { printf '[FAIL] %s\n' "$*"; failures=$((failures + 1)); }

# 1. Config & filter
if [[ -f "${CONFIG_FILE}" ]]; then
    # shellcheck disable=SC1090
    source "${CONFIG_FILE}"
    ok "Loaded config: ${CONFIG_FILE} (${REMOTE_ROOT:-?} <-> ${VAULT_ROOT:-?})"
else
    fail "Missing config file: ${CONFIG_FILE} (run ./install.sh)"
    echo "Doctor summary: ${failures} failure(s), ${warnings} warning(s)."
    exit 1
fi

if [[ -s "${FILTER_FILE:-}" ]]; then
    ok "Filter file present and non-empty: ${FILTER_FILE}"
else
    fail "Filter file missing or empty: ${FILTER_FILE:-unset}"
fi

# 2. Dependencies
if command -v rclone >/dev/null 2>&1; then
    ok "Binary available: rclone ($(rclone version 2>/dev/null | head -n 1 || echo '?'))"
else
    fail "Missing binary: rclone"
fi

if [[ "${OS_NAME}" == "Darwin" ]]; then
    if command -v fswatch >/dev/null 2>&1; then
        ok "Watcher available: fswatch"
    else
        warn "fswatch not installed (brew install fswatch for instant local->Drive sync)"
    fi
else
    if command -v inotifywait >/dev/null 2>&1; then
        ok "Watcher available: inotifywait"
    else
        warn "inotifywait not installed (install inotify-tools for instant local->Drive sync)"
    fi
    if command -v notify-send >/dev/null 2>&1; then
        ok "Desktop notifications available: notify-send"
    else
        warn "notify-send not installed (desktop failure alerts disabled)"
    fi
fi

# 3. Installed scripts match repo
for bin_name in obsidian-gdrive-sync obsidian-gdrive-watch; do
    if [[ ! -x "${BIN_DIR}/${bin_name}" ]]; then
        fail "Missing executable: ${BIN_DIR}/${bin_name}"
    elif cmp -s "${SCRIPT_DIR}/bin/${bin_name}" "${BIN_DIR}/${bin_name}"; then
        ok "Up to date with repo: ${BIN_DIR}/${bin_name}"
    else
        warn "Differs from repo: ${BIN_DIR}/${bin_name} (run ./install.sh to upgrade)"
    fi
done

# 4. Background daemon state
interval="$("${BIN_DIR}/obsidian-gdrive-watch" --print-interval 2>/dev/null || echo '?')"
if [[ "${OS_NAME}" == "Darwin" ]]; then
    if launchctl print "gui/$(id -u)/com.obsidian-gdrive-sync.watch" >/dev/null 2>&1; then
        ok "LaunchAgent com.obsidian-gdrive-sync.watch is loaded (current adaptive poll: ${interval}s)"
    else
        fail "LaunchAgent com.obsidian-gdrive-sync.watch is NOT loaded"
    fi
else
    if systemctl --user is-active --quiet obsidian-gdrive-sync-watch.service; then
        ok "obsidian-gdrive-sync-watch.service is active (current adaptive poll: ${interval}s)"
    else
        fail "obsidian-gdrive-sync-watch.service is NOT active"
    fi
fi

# 5. Last sync status (parsed safely without 'source' so error text can never execute)
if [[ -f "${STATUS_FILE}" ]]; then
    LAST_STATUS=""
    LAST_OK_EPOCH=0
    FAIL_COUNT=0
    LAST_ERROR_SUMMARY=""
    while IFS='=' read -r k v; do
        case "${k}" in
            LAST_STATUS) LAST_STATUS="${v}" ;;
            LAST_OK_EPOCH) LAST_OK_EPOCH="${v}" ;;
            FAIL_COUNT) FAIL_COUNT="${v}" ;;
            LAST_ERROR_SUMMARY) LAST_ERROR_SUMMARY="${v}" ;;
        esac
    done < "${STATUS_FILE}"
    now="$(date +%s)"
    age=$(( now - ${LAST_OK_EPOCH:-0} ))
    if [[ "${LAST_STATUS}" == "ok" && "${FAIL_COUNT}" == "0" ]]; then
        ok "Last sync status: ok (${age}s ago)"
    elif [[ "${LAST_STATUS}" == "offline" ]]; then
        warn "Last sync status: offline (last ok ${age}s ago)"
    else
        fail "Last sync status: ${LAST_STATUS:-unknown} (fails=${FAIL_COUNT:-?}): ${LAST_ERROR_SUMMARY}"
    fi
else
    warn "No status file yet at ${STATUS_FILE}"
fi

# 6. Local vault safety checks
if [[ -d "${VAULT_ROOT}" ]]; then
    ok "Vault directory exists: ${VAULT_ROOT}"
else
    fail "Vault directory missing: ${VAULT_ROOT}"
fi

if [[ -d "${VAULT_ROOT}" ]] && find "${VAULT_ROOT}" -name ".git" 2>/dev/null | grep -q .; then
    fail "Found .git inside ${VAULT_ROOT} (avoid .git inside a cloud-synced vault)"
else
    ok "No .git/ inside ${VAULT_ROOT}"
fi

if [[ -d "${VAULT_ROOT}" ]]; then
    conflicts="$(find "${VAULT_ROOT}" \( -path "${VAULT_ROOT}/.obsidian" -o -path "${VAULT_ROOT}/.git" \) -prune -o -type f -name '*.conflict*' -print 2>/dev/null || true)"
    if [[ -n "${conflicts}" ]]; then
        warn "Unresolved conflict file(s) found:"
        printf '       %s\n' ${conflicts}
    else
        ok "Zero unresolved conflict files"
    fi
fi

# 6b. Obsidian plugin check
PLUGIN_DEST="${VAULT_ROOT}/.obsidian/plugins/obsidian-gdrive-sync"
if [[ -f "${PLUGIN_DEST}/main.js" ]]; then
    if [[ -f "${SCRIPT_DIR}/main.js" ]] && cmp -s "${SCRIPT_DIR}/main.js" "${PLUGIN_DEST}/main.js"; then
        ok "Obsidian plugin installed and up to date: ${PLUGIN_DEST}"
    else
        warn "Obsidian plugin differs from repo (run ./install.sh --with-plugin to update)"
    fi
else
    printf '[INFO] Obsidian plugin not installed in vault (install via BRAT or ./install.sh --with-plugin)\n'
fi

# 7. Live remote check
if command -v rclone >/dev/null 2>&1; then
    if lsd_out="$(rclone lsd "${REMOTE_ROOT}" 2>&1)"; then
        ok "Remote '${REMOTE_ROOT}' authenticated and reachable"
    else
        fail "Remote '${REMOTE_ROOT}' check failed: ${lsd_out}"
    fi
fi

echo "---"
echo "Doctor summary: ${failures} failure(s), ${warnings} warning(s)."
(( failures == 0 ))
