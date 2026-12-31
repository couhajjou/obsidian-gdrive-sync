#!/usr/bin/env bash
set -euo pipefail

# Cross-platform uninstaller for obsidian-gdrive-sync (Linux + macOS).
# NEVER deletes Google Drive data or your local Obsidian vault.

OS_NAME="${OBSIDIAN_SYNC_OS:-$(uname -s)}"
PURGE_CONFIG=0
PURGE_CACHE=0
DELETE_REMOTE=0

for arg in "$@"; do
    case "${arg}" in
        --purge-config) PURGE_CONFIG=1 ;;
        --purge-cache) PURGE_CACHE=1 ;;
        --delete-remote) DELETE_REMOTE=1 ;;
        -h|--help)
            cat <<'EOF'
Usage: ./uninstall.sh [--purge-config] [--purge-cache] [--delete-remote]

Removes background service, installed binaries, and runtime state.
NEVER deletes Google Drive data or your local Obsidian vault.

Options:
  --purge-config   Also remove ~/.config/obsidian-gdrive-sync/ (config.env & filter.txt)
  --purge-cache    Also remove rclone bisync cache listings
  --delete-remote  Also delete the configured rclone remote from rclone.conf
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
RUNTIME_BASE="${XDG_RUNTIME_DIR:-${TMPDIR:-/tmp}}"
RUNTIME_BASE="${RUNTIME_BASE%/}"
STATE_DIR="${RUNTIME_BASE}/obsidian-gdrive-sync-${UID}"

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
