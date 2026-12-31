#!/usr/bin/env bash
set -euo pipefail

# Cross-platform uninstaller for obsidian-gdrive-sync (Linux + macOS).
# NEVER deletes Google Drive data or your local Obsidian vault.

OS_NAME="${OBSIDIAN_SYNC_OS:-$(uname -s)}"
PURGE_CONFIG=0
PURGE_CACHE=0
DELETE_REMOTE=0
REMOVE_PLUGIN=0

for arg in "$@"; do
    case "${arg}" in
        --purge-config) PURGE_CONFIG=1 ;;
        --purge-cache) PURGE_CACHE=1 ;;
        --delete-remote) DELETE_REMOTE=1 ;;
        --remove-plugin) REMOVE_PLUGIN=1 ;;
        -h|--help)
            cat <<'EOF'
Usage: ./uninstall.sh [--purge-config] [--purge-cache] [--delete-remote] [--remove-plugin]

Removes background service, installed binaries, and runtime state.
NEVER deletes Google Drive data or your local Obsidian vault.

Options:
  --purge-config   Also remove ~/.config/obsidian-gdrive-sync/ (config.env & filter.txt)
  --purge-cache    Also remove rclone bisync cache listings
  --delete-remote  Also delete the configured rclone remote from rclone.conf
  --remove-plugin  Also remove the Obsidian companion plugin from <VAULT>/.obsidian/plugins/
EOF
            exit 0
            ;;
        *)
            echo "Unknown option: ${arg}" >&2
            exit 1
            ;;
    esac
done

CONFIG_DIR="${HOME}/.config/obsidian-gdrive-sync"
CONFIG_FILE="${CONFIG_DIR}/config.env"
BIN_DIR="${HOME}/.local/bin"
if [[ "${OS_NAME}" == "Darwin" ]]; then
    STATE_DIR="${HOME}/Library/Caches/obsidian-gdrive-sync"
else
    RUNTIME_BASE="${XDG_RUNTIME_DIR:-/tmp}"
    RUNTIME_BASE="${RUNTIME_BASE%/}"
    STATE_DIR="${RUNTIME_BASE}/obsidian-gdrive-sync-${UID}"
fi

REMOTE_NAME="gdrive"
if [[ -f "${CONFIG_FILE}" ]]; then
    # shellcheck disable=SC1090
    source "${CONFIG_FILE}" || true
    if [[ -n "${REMOTE_ROOT:-}" ]]; then
        REMOTE_NAME="${REMOTE_ROOT%%:*}"
    fi
fi

if [[ "${OS_NAME}" == "Darwin" ]]; then
    PLIST_PATH="${HOME}/Library/LaunchAgents/com.obsidian-gdrive-sync.watch.plist"
    if command -v launchctl >/dev/null 2>&1; then
        launchctl bootout "gui/$(id -u)/com.obsidian-gdrive-sync.watch" 2>/dev/null || true
    fi
    rm -f "${PLIST_PATH}"
    BISYNC_CACHE_DIR="${HOME}/Library/Caches/rclone/bisync"
else
    SYSTEMD_DIR="${HOME}/.config/systemd/user"
    if command -v systemctl >/dev/null 2>&1; then
        systemctl --user disable --now obsidian-gdrive-sync-watch.service 2>/dev/null || true
        systemctl --user stop obsidian-gdrive-sync.service 2>/dev/null || true
    fi
    rm -f "${SYSTEMD_DIR}/obsidian-gdrive-sync-watch.service" \
          "${SYSTEMD_DIR}/obsidian-gdrive-sync.service"
    if command -v systemctl >/dev/null 2>&1; then
        systemctl --user daemon-reload 2>/dev/null || true
        systemctl --user reset-failed 2>/dev/null || true
    fi
    BISYNC_CACHE_DIR="${XDG_CACHE_HOME:-${HOME}/.cache}/rclone/bisync"
fi

rm -f "${BIN_DIR}/obsidian-gdrive-sync" "${BIN_DIR}/obsidian-gdrive-watch"
rm -rf "${STATE_DIR}"

if (( REMOVE_PLUGIN == 1 )) && [[ -n "${VAULT_ROOT:-}" ]]; then
    PLUGIN_DEST="${VAULT_ROOT}/.obsidian/plugins/obsidian-gdrive-sync"
    rm -rf "${PLUGIN_DEST}"
    COMM_PLUGINS="${VAULT_ROOT}/.obsidian/community-plugins.json"
    if [[ -f "${COMM_PLUGINS}" ]] && command -v python3 >/dev/null 2>&1; then
        python3 - "${COMM_PLUGINS}" <<'PY'
import json, sys
path = sys.argv[1]
try:
    with open(path, "r", encoding="utf-8") as f:
        data = json.load(f)
    if isinstance(data, list) and "obsidian-gdrive-sync" in data:
        data = [p for p in data if p != "obsidian-gdrive-sync"]
        with open(path, "w", encoding="utf-8") as f:
            json.dump(data, f, indent=2)
            f.write("\n")
except Exception:
    pass
PY
    fi
    echo "Removed Obsidian companion plugin from ${PLUGIN_DEST}"
fi

if (( PURGE_CONFIG == 1 )); then
    rm -rf "${CONFIG_DIR}"
    echo "Removed ${CONFIG_DIR}"
fi

if (( PURGE_CACHE == 1 )); then
    rm -rf "${BISYNC_CACHE_DIR}"
    echo "Removed ${BISYNC_CACHE_DIR}"
fi

if (( DELETE_REMOTE == 1 )) && command -v rclone >/dev/null 2>&1; then
    rclone config delete "${REMOTE_NAME}" 2>/dev/null || true
    echo "Deleted rclone remote '${REMOTE_NAME}'."
fi

echo "Uninstalled obsidian-gdrive-sync."
echo "Your Google Drive data and local Obsidian vault were left untouched."
