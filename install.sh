#!/usr/bin/env bash
set -euo pipefail

# Cross-platform idempotent installer for obsidian-gdrive-sync (Linux + macOS).
# Safe to re-run for upgrades: preserves existing config.env and filter.txt.

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
OS_NAME="${OBSIDIAN_SYNC_OS:-$(uname -s)}"

CONFIG_DIR="${HOME}/.config/obsidian-gdrive-sync"
CONFIG_FILE="${CONFIG_DIR}/config.env"
FILTER_FILE="${CONFIG_DIR}/filter.txt"
BIN_DIR="${HOME}/.local/bin"

ARG_REMOTE=""
ARG_VAULT=""
DO_RESYNC=0
DO_DRY_RUN=0
OVERWRITE_FILTER=0
NON_INTERACTIVE=0
WITH_PLUGIN=0

while (( $# > 0 )); do
    case "$1" in
        --remote)
            ARG_REMOTE="${2:?--remote requires a value (e.g. gdrive:Vault)}"
            shift 2
            ;;
        --vault)
            ARG_VAULT="${2:?--vault requires a directory path}"
            shift 2
            ;;
        --resync)
            DO_RESYNC=1
            shift
            ;;
        --dry-run)
            DO_DRY_RUN=1
            shift
            ;;
        --overwrite-filter)
            OVERWRITE_FILTER=1
            shift
            ;;
        --with-plugin)
            WITH_PLUGIN=1
            shift
            ;;
        -y|--yes)
            NON_INTERACTIVE=1
            shift
            ;;
        -h|--help)
            cat <<'EOF'
Usage: ./install.sh [options]

Options:
  --remote <remote:path>   Set REMOTE_ROOT in config.env (e.g. gdrive:Vault)
  --vault <local_path>     Set VAULT_ROOT in config.env (e.g. ~/Documents/Obsidian/DriveVault)
  --dry-run                Preview initial rclone bisync --resync without modifying files
  --resync                 Run initial rclone bisync --resync and start the background daemon
  --overwrite-filter       Reset ~/.config/obsidian-gdrive-sync/filter.txt from filter.txt.example
  --with-plugin            Install/enable the Obsidian companion plugin in <VAULT>/.obsidian/plugins/
  -y, --yes                Non-interactive mode (accept defaults without prompting)
EOF
            exit 0
            ;;
        *)
            echo "Unknown option: $1" >&2
            exit 1
            ;;
    esac
done

# 1. Dependency check with OS-specific install hints
if ! command -v rclone >/dev/null 2>&1; then
    echo "Missing required dependency: rclone" >&2
    if [[ "${OS_NAME}" == "Darwin" ]]; then
        echo "Install via Homebrew: brew install rclone fswatch" >&2
    elif command -v pacman >/dev/null 2>&1; then
        echo "Install on Arch/Omarchy: sudo pacman -S --needed rclone inotify-tools" >&2
    elif command -v apt-get >/dev/null 2>&1; then
        echo "Install on Debian/Ubuntu: sudo apt install rclone inotify-tools" >&2
    elif command -v dnf >/dev/null 2>&1; then
        echo "Install on Fedora: sudo dnf install rclone inotify-tools" >&2
    fi
    exit 1
fi

if [[ "${OS_NAME}" == "Darwin" ]]; then
    if ! command -v fswatch >/dev/null 2>&1; then
        echo "Note: 'fswatch' not found (install via 'brew install fswatch' for instant local->Drive push; daemon will poll otherwise)."
    fi
else
    if ! command -v inotifywait >/dev/null 2>&1; then
        echo "Note: 'inotifywait' not found (install 'inotify-tools' for instant local->Drive push; daemon will poll otherwise)."
    fi
fi

mkdir -p "${CONFIG_DIR}" "${BIN_DIR}"

# 2. Initialize config.env (never overwrite an existing one unless flags given)
if [[ ! -f "${CONFIG_FILE}" ]]; then
    cp "${SCRIPT_DIR}/config.env.example" "${CONFIG_FILE}"
    echo "Created ${CONFIG_FILE}"

    if (( NON_INTERACTIVE == 0 )) && [[ -z "${ARG_REMOTE}" && -z "${ARG_VAULT}" ]] && [[ -t 0 ]]; then
        printf 'Google Drive remote folder [gdrive:Vault]: '
        read -r input_remote || true
        if [[ -n "${input_remote}" ]]; then ARG_REMOTE="${input_remote}"; fi

        printf 'Local Obsidian vault path [%s/Documents/Obsidian/DriveVault]: ' "${HOME}"
        read -r input_vault || true
        if [[ -n "${input_vault}" ]]; then ARG_VAULT="${input_vault/#\~/${HOME}}"; fi
    fi
fi

update_config_var() {
    local key="$1"
    local val="$2"
    local tmp="${CONFIG_FILE}.tmp.$$"
    CFG_KEY="${key}" CFG_VAL="${val}" awk '
        BEGIN { k = ENVIRON["CFG_KEY"]; v = ENVIRON["CFG_VAL"]; updated = 0 }
        index($0, k "=") == 1 { print k "=\"" v "\""; updated = 1; next }
        { print }
        END { if (!updated) print k "=\"" v "\"" }
    ' "${CONFIG_FILE}" > "${tmp}"
    mv -f "${tmp}" "${CONFIG_FILE}"
}

if [[ -n "${ARG_REMOTE}" ]]; then
    update_config_var "REMOTE_ROOT" "${ARG_REMOTE}"
fi
if [[ -n "${ARG_VAULT}" ]]; then
    ARG_VAULT="${ARG_VAULT/#\~/${HOME}}"
    update_config_var "VAULT_ROOT" "${ARG_VAULT}"
fi

# 3. Initialize filter.txt
if [[ ! -f "${FILTER_FILE}" ]] || (( OVERWRITE_FILTER == 1 )); then
    install -m 0644 "${SCRIPT_DIR}/filter.txt.example" "${FILTER_FILE}"
    echo "Installed ${FILTER_FILE}"
fi

# Load active config
# shellcheck disable=SC1090
source "${CONFIG_FILE}"

remote_sub="${REMOTE_ROOT#*:}"
remote_sub="${remote_sub#/}"
remote_sub="${remote_sub%/}"
if [[ "${REMOTE_ROOT}" != *:* || -z "${remote_sub}" || "${remote_sub}" == "." ]]; then
    echo "SAFETY ABORT: Refusing to sync entire Google Drive root ('${REMOTE_ROOT}')." >&2
    echo "Specify a dedicated folder on Google Drive, e.g. --remote gdrive:Vault" >&2
    exit 2
fi

mkdir -p "${VAULT_ROOT}"

# 4. Install executables
install -m 0755 "${SCRIPT_DIR}/bin/obsidian-gdrive-sync" "${BIN_DIR}/obsidian-gdrive-sync"
install -m 0755 "${SCRIPT_DIR}/bin/obsidian-gdrive-watch" "${BIN_DIR}/obsidian-gdrive-watch"

# 4b. Install or upgrade Obsidian companion plugin if requested or already installed
PLUGIN_DEST="${VAULT_ROOT}/.obsidian/plugins/obsidian-gdrive-sync"
if (( WITH_PLUGIN == 1 )) || [[ -d "${PLUGIN_DEST}" ]]; then
    if [[ -f "${SCRIPT_DIR}/main.js" ]]; then
        mkdir -p "${PLUGIN_DEST}"
        install -m 0644 "${SCRIPT_DIR}/manifest.json" "${PLUGIN_DEST}/manifest.json"
        install -m 0644 "${SCRIPT_DIR}/main.js" "${PLUGIN_DEST}/main.js"
        install -m 0644 "${SCRIPT_DIR}/styles.css" "${PLUGIN_DEST}/styles.css"

        COMM_PLUGINS="${VAULT_ROOT}/.obsidian/community-plugins.json"
        if command -v python3 >/dev/null 2>&1; then
            python3 - "${COMM_PLUGINS}" <<'PY'
import json, os, sys
path = sys.argv[1]
plugins = []
if os.path.exists(path):
    try:
        with open(path, "r", encoding="utf-8") as f:
            data = json.load(f)
            if isinstance(data, list):
                plugins = data
    except Exception:
        plugins = []
if "obsidian-gdrive-sync" not in plugins:
    plugins.append("obsidian-gdrive-sync")
    with open(path, "w", encoding="utf-8") as f:
        json.dump(plugins, f, indent=2)
        f.write("\n")
PY
        fi
        echo "Installed Obsidian plugin in ${PLUGIN_DEST}"
    else
        echo "Warning: main.js not found at repo root (run 'npm run build')." >&2
    fi
fi

# 5. Optional dry-run or initial resync
if (( DO_DRY_RUN == 1 )); then
    echo "Dry-run bisync: ${REMOTE_ROOT} -> ${VAULT_ROOT}"
    rclone bisync "${REMOTE_ROOT}" "${VAULT_ROOT}" \
        --resync --dry-run --fast-list -v \
        --filter-from "${FILTER_FILE}" --max-size "${MAX_SIZE:-20M}" \
        --conflict-resolve newer --conflict-loser num
    exit 0
fi

# Detect bisync cache dir (Linux vs macOS)
if [[ "${OS_NAME}" == "Darwin" ]]; then
    BISYNC_CACHE_DIR="${HOME}/Library/Caches/rclone/bisync"
else
    BISYNC_CACHE_DIR="${XDG_CACHE_HOME:-${HOME}/.cache}/rclone/bisync"
fi

has_pair_listing() {
    local r_slug v_slug
    r_slug="$(printf '%s' "${REMOTE_ROOT}" | sed -E 's|^/+||; s|/+$||; s|[^A-Za-z0-9._-]|_|g')"
    v_slug="$(printf '%s' "${VAULT_ROOT}" | sed -E 's|^/+||; s|/+$||; s|[^A-Za-z0-9._-]|_|g')"
    ls "${BISYNC_CACHE_DIR}/${r_slug}..${v_slug}."*.lst >/dev/null 2>&1
}

if (( DO_RESYNC == 1 )); then
    existing_count="$(find "${VAULT_ROOT}" \( -path "${VAULT_ROOT}/.obsidian" -o -path "${VAULT_ROOT}/.git" -o -name ".DS_Store" \) -prune -o -type f -print 2>/dev/null | wc -l | tr -d ' ')"
    remote_count="$(rclone lsf -R --files-only --fast-list --filter-from "${FILTER_FILE}" --max-size "${MAX_SIZE:-20M}" "${REMOTE_ROOT}" 2>/dev/null | wc -l | tr -d ' ' || true)"
    remote_count="${remote_count:-0}"

    if (( existing_count > 0 && remote_count > 0 )) && ! has_pair_listing; then
        echo "SAFETY ABORT: Both local '${VAULT_ROOT}' (${existing_count} file(s)) and remote '${REMOTE_ROOT}' (${remote_count} file(s)) already contain files and are not linked." >&2
        echo "To prevent mixing vaults or overwriting notes, first-time setup requires one side to be empty:" >&2
        echo "  - Downloading an existing Drive vault? Point --vault to an empty local directory." >&2
        echo "  - Uploading this local vault? Point --remote to a new/empty Google Drive folder." >&2
        echo "If you want to combine files, set up sync with one empty side first, then copy extra files in afterward." >&2
        exit 2
    fi

    echo "Running initial rclone bisync --resync: ${REMOTE_ROOT} -> ${VAULT_ROOT}..."
    if (( existing_count == 0 && remote_count == 0 )) && ! [[ -f "${VAULT_ROOT}/Welcome.md" ]]; then
        printf '# Welcome\n\nThis Obsidian vault is connected to Google Drive via `obsidian-gdrive-sync`.\n' > "${VAULT_ROOT}/Welcome.md"
        echo "Both local and remote vaults were empty — created Welcome.md so rclone bisync initializes a non-empty baseline."
    fi
    rclone bisync "${REMOTE_ROOT}" "${VAULT_ROOT}" \
        --resync --resync-mode newer --fast-list \
        --filter-from "${FILTER_FILE}" --max-size "${MAX_SIZE:-20M}" \
        --conflict-resolve newer --conflict-loser num
fi

has_bisync_listing() {
    ls "${BISYNC_CACHE_DIR}/"*.path1.lst >/dev/null 2>&1
}

# 6. Install & start platform background service
if [[ "${OS_NAME}" == "Darwin" ]]; then
    PLIST_DIR="${HOME}/Library/LaunchAgents"
    PLIST_PATH="${PLIST_DIR}/com.obsidian-gdrive-sync.watch.plist"
    mkdir -p "${PLIST_DIR}" "${HOME}/Library/Logs"

    sed -e "s|__HOME__|${HOME}|g" -e "s|__BIN_DIR__|${BIN_DIR}|g" \
        "${SCRIPT_DIR}/templates/macos/com.obsidian-gdrive-sync.watch.plist" > "${PLIST_PATH}"
    echo "Installed LaunchAgent: ${PLIST_PATH}"

    if has_bisync_listing && command -v launchctl >/dev/null 2>&1; then
        domain="gui/$(id -u)"
        launchctl bootout "${domain}/com.obsidian-gdrive-sync.watch" 2>/dev/null || true
        launchctl bootstrap "${domain}" "${PLIST_PATH}"
        launchctl kickstart -k "${domain}/com.obsidian-gdrive-sync.watch" 2>/dev/null || true
        echo "Started LaunchAgent: com.obsidian-gdrive-sync.watch"
    else
        echo "LaunchAgent installed, but initial bisync listing was not found in ${BISYNC_CACHE_DIR}."
        echo "Run './install.sh --dry-run' then './install.sh --resync' to initialize and start syncing."
    fi
else
    SYSTEMD_DIR="${HOME}/.config/systemd/user"
    mkdir -p "${SYSTEMD_DIR}"
    install -m 0644 "${SCRIPT_DIR}/templates/linux/obsidian-gdrive-sync.service" "${SYSTEMD_DIR}/obsidian-gdrive-sync.service"
    install -m 0644 "${SCRIPT_DIR}/templates/linux/obsidian-gdrive-sync-watch.service" "${SYSTEMD_DIR}/obsidian-gdrive-sync-watch.service"
    echo "Installed systemd user units in ${SYSTEMD_DIR}"

    if command -v systemctl >/dev/null 2>&1 && systemctl --user status >/dev/null 2>&1; then
        systemctl --user daemon-reload
        if has_bisync_listing; then
            systemctl --user enable obsidian-gdrive-sync-watch.service >/dev/null
            systemctl --user restart obsidian-gdrive-sync-watch.service
            echo "Enabled and restarted obsidian-gdrive-sync-watch.service."
        else
            echo "Units installed, but initial bisync listing was not found in ${BISYNC_CACHE_DIR}."
            echo "Run './install.sh --dry-run' then './install.sh --resync' to initialize and start syncing."
        fi
    fi
fi

echo "Done. Run './doctor.sh' to verify health."
