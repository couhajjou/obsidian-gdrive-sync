"use strict";
var __create = Object.create;
var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __getProtoOf = Object.getPrototypeOf;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __esm = (fn, res) => function __init() {
  return fn && (res = (0, fn[__getOwnPropNames(fn)[0]])(fn = 0)), res;
};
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

// raw-asset:/home/couhajjou/repos/obsidian-gdrive-sync/bin/obsidian-gdrive-sync
var obsidian_gdrive_sync_default;
var init_obsidian_gdrive_sync = __esm({
  "raw-asset:/home/couhajjou/repos/obsidian-gdrive-sync/bin/obsidian-gdrive-sync"() {
    obsidian_gdrive_sync_default = '#!/usr/bin/env bash\nset -euo pipefail\n\n# obsidian-gdrive-sync \u2014 Resilient, filtered two-way Google Drive sync for Obsidian.\n# Compatible with Linux (Omarchy/Arch/Ubuntu/Fedora) and macOS (bash 3.2+).\n\nCONFIG_FILE="${OBSIDIAN_SYNC_CONFIG:-${HOME}/.config/obsidian-gdrive-sync/config.env}"\n\n# Defaults (overridden by config.env, then by explicit OBSIDIAN_SYNC_* env vars)\nREMOTE_ROOT="gdrive:Vault"\nVAULT_ROOT="${HOME}/Documents/Obsidian/DriveVault"\nFILTER_FILE="${HOME}/.config/obsidian-gdrive-sync/filter.txt"\nMAX_SIZE="20M"\nBISYNC_TIMEOUT="120s"\nTRANSIENT_ALERT_THRESHOLD=3\n\nif [[ -f "${CONFIG_FILE}" ]]; then\n    # shellcheck disable=SC1090\n    source "${CONFIG_FILE}"\nfi\n\nREMOTE_ROOT="${OBSIDIAN_SYNC_REMOTE:-${REMOTE_ROOT}}"\nVAULT_ROOT="${OBSIDIAN_SYNC_VAULT:-${VAULT_ROOT}}"\nFILTER_FILE="${OBSIDIAN_SYNC_FILTER:-${FILTER_FILE}}"\nMAX_SIZE="${OBSIDIAN_SYNC_MAX_SIZE:-${MAX_SIZE}}"\nBISYNC_TIMEOUT="${OBSIDIAN_SYNC_TIMEOUT:-${BISYNC_TIMEOUT}}"\nTRANSIENT_ALERT_THRESHOLD="${OBSIDIAN_SYNC_TRANSIENT_THRESHOLD:-${TRANSIENT_ALERT_THRESHOLD}}"\n\nOS_NAME="${OBSIDIAN_SYNC_OS:-$(uname -s)}"\n\nif [[ -n "${OBSIDIAN_SYNC_STATE_DIR:-}" ]]; then\n    STATE_DIR="${OBSIDIAN_SYNC_STATE_DIR}"\nelif [[ "${OS_NAME}" == "Darwin" ]]; then\n    STATE_DIR="${HOME}/Library/Caches/obsidian-gdrive-sync"\nelse\n    RUNTIME_BASE="${XDG_RUNTIME_DIR:-/tmp}"\n    RUNTIME_BASE="${RUNTIME_BASE%/}"\n    STATE_DIR="${RUNTIME_BASE}/obsidian-gdrive-sync-${UID}"\nfi\n\nLOCK_FILE="${STATE_DIR}/sync.lock"\nLOCK_DIR="${STATE_DIR}/sync.lock.d"\nSTATUS_FILE="${STATE_DIR}/status.env"\nCONFLICTS_SEEN_FILE="${STATE_DIR}/conflicts.seen"\n\nRCLONE_BIN="${OBSIDIAN_SYNC_RCLONE_BIN:-rclone}"\nNOTIFY_BIN="${OBSIDIAN_SYNC_NOTIFY_BIN:-}"\nQUIET_OK="${OBSIDIAN_SYNC_QUIET_OK:-0}"\nSKIP_NET_CHECK="${OBSIDIAN_SYNC_SKIP_NET_CHECK:-0}"\n\nmkdir -p "${STATE_DIR}"\n\n# --- Portable lock (flock on Linux; atomic mkdir fallback on macOS) ---\nUSING_MKDIR_LOCK=0\nrelease_lock() {\n    if (( USING_MKDIR_LOCK == 1 )); then\n        rm -rf "${LOCK_DIR}" 2>/dev/null || true\n    fi\n}\n\nacquire_lock() {\n    if command -v flock >/dev/null 2>&1; then\n        exec 9>"${LOCK_FILE}"\n        flock -n 9\n        return $?\n    fi\n\n    if mkdir "${LOCK_DIR}" 2>/dev/null; then\n        printf \'%s\\n\' "$$" > "${LOCK_DIR}/pid"\n        USING_MKDIR_LOCK=1\n        trap release_lock EXIT INT TERM\n        return 0\n    fi\n\n    # Stale lock check if holder PID no longer exists\n    if [[ -f "${LOCK_DIR}/pid" ]]; then\n        local holder_pid\n        holder_pid="$(cat "${LOCK_DIR}/pid" 2>/dev/null || true)"\n        if [[ -n "${holder_pid}" ]] && ! kill -0 "${holder_pid}" 2>/dev/null; then\n            rm -rf "${LOCK_DIR}" 2>/dev/null || true\n            if mkdir "${LOCK_DIR}" 2>/dev/null; then\n                printf \'%s\\n\' "$$" > "${LOCK_DIR}/pid"\n                USING_MKDIR_LOCK=1\n                trap release_lock EXIT INT TERM\n                return 0\n            fi\n        fi\n    fi\n    return 1\n}\n\n# --- State helpers ---\nLAST_STATUS="unknown"\nLAST_RUN_EPOCH=0\nLAST_OK_EPOCH=0\nFAIL_COUNT=0\nALERTED_KIND=""\nLAST_ERROR_SUMMARY=""\n\nload_state() {\n    if [[ -f "${STATUS_FILE}" ]]; then\n        while IFS=\'=\' read -r k v; do\n            case "${k}" in\n                LAST_STATUS) LAST_STATUS="${v}" ;;\n                LAST_RUN_EPOCH) LAST_RUN_EPOCH="${v}" ;;\n                LAST_OK_EPOCH) LAST_OK_EPOCH="${v}" ;;\n                FAIL_COUNT) FAIL_COUNT="${v}" ;;\n                ALERTED_KIND) ALERTED_KIND="${v}" ;;\n                LAST_ERROR_SUMMARY) LAST_ERROR_SUMMARY="${v}" ;;\n            esac\n        done < "${STATUS_FILE}"\n    fi\n}\n\nsave_state() {\n    local tmp="${STATUS_FILE}.tmp.$$"\n    local clean_err\n    clean_err="$(printf \'%s\' "${LAST_ERROR_SUMMARY}" | tr \'\\r\\n\' \'  \')"\n    {\n        printf \'LAST_STATUS=%s\\n\' "${LAST_STATUS}"\n        printf \'LAST_RUN_EPOCH=%s\\n\' "${LAST_RUN_EPOCH}"\n        printf \'LAST_OK_EPOCH=%s\\n\' "${LAST_OK_EPOCH}"\n        printf \'FAIL_COUNT=%s\\n\' "${FAIL_COUNT}"\n        printf \'ALERTED_KIND=%s\\n\' "${ALERTED_KIND}"\n        printf \'LAST_ERROR_SUMMARY=%s\\n\' "${clean_err}"\n    } > "${tmp}"\n    mv -f "${tmp}" "${STATUS_FILE}"\n}\n\nsend_notification() {\n    local urgency="$1"\n    local title="$2"\n    local body="$3"\n\n    if [[ -n "${NOTIFY_BIN}" ]]; then\n        if command -v "${NOTIFY_BIN}" >/dev/null 2>&1; then\n            "${NOTIFY_BIN}" -a "Obsidian Drive Sync" -u "${urgency}" "${title}" "${body}" >/dev/null 2>&1 || true\n        fi\n        return 0\n    fi\n\n    if [[ "${OS_NAME}" == "Darwin" ]]; then\n        if command -v osascript >/dev/null 2>&1; then\n            osascript \\\n                -e \'on run {t, b}\' \\\n                -e \'display notification b with title t\' \\\n                -e \'end run\' \\\n                -- "${title}" "${body}" >/dev/null 2>&1 || true\n        fi\n    else\n        if command -v notify-send >/dev/null 2>&1; then\n            notify-send -a "Obsidian Drive Sync" -u "${urgency}" "${title}" "${body}" >/dev/null 2>&1 || true\n        fi\n    fi\n}\n\nhas_network() {\n    if [[ "${SKIP_NET_CHECK}" == "1" ]]; then\n        return 0\n    fi\n    if [[ "${OS_NAME}" == "Darwin" ]]; then\n        if command -v route >/dev/null 2>&1; then\n            route -n get default >/dev/null 2>&1 || route -n get -inet6 default >/dev/null 2>&1\n            return $?\n        fi\n        return 0\n    fi\n    if command -v ip >/dev/null 2>&1; then\n        local routes\n        routes="$( (ip route show default 2>/dev/null || true; ip -6 route show default 2>/dev/null || true) | grep -v \'linkdown\' || true )"\n        [[ -n "${routes}" ]]\n        return $?\n    fi\n    return 0\n}\n\nclassify_error() {\n    local text="$1"\n    local rc="$2"\n\n    if printf \'%s\\n\' "${text}" | grep -qiE \'invalid_grant|token expired|empty token|couldn\'\\\'\'t fetch token|failed to create oauth client|oauth2:.*cannot fetch token|401 Unauthorized\'; then\n        echo "oauth"\n        return 0\n    fi\n    if printf \'%s\\n\' "${text}" | grep -qiE \'must run --resync|critical error|cannot find prior Path|prior lock file|max-delete|too many deletes|corrupt|Filter file.*changed|Bisync aborted|directory not found\'; then\n        echo "resync"\n        return 0\n    fi\n    if (( rc == 124 || rc == 137 )) || printf \'%s\\n\' "${text}" | grep -qiE \'timeout|timed out|connection reset|no such host|temporary failure|network is unreachable|TLS handshake|429|500|502|503|504|context deadline exceeded|EOF\'; then\n        echo "transient"\n        return 0\n    fi\n    echo "error"\n}\n\nalert_if_needed() {\n    local kind="$1"\n    local summary="$2"\n    local remote_name="${REMOTE_ROOT%%:*}"\n\n    case "${kind}" in\n        preflight)\n            if [[ "${ALERTED_KIND}" != "preflight" ]]; then\n                send_notification "critical" "Obsidian Drive Sync Blocked" "${summary}"\n                ALERTED_KIND="preflight"\n            fi\n            ;;\n        oauth)\n            if [[ "${ALERTED_KIND}" != "oauth" ]]; then\n                send_notification "critical" "Obsidian Drive OAuth Expired" "Google Drive authentication failed (${REMOTE_ROOT}). Run: rclone config reconnect ${remote_name}:"\n                ALERTED_KIND="oauth"\n            fi\n            ;;\n        resync)\n            if [[ "${ALERTED_KIND}" != "resync" ]]; then\n                send_notification "critical" "Obsidian Bisync Needs Attention" "Bisync aborted safely (${REMOTE_ROOT}): ${summary}. Check logs or run --resync."\n                ALERTED_KIND="resync"\n            fi\n            ;;\n        transient)\n            if (( FAIL_COUNT >= TRANSIENT_ALERT_THRESHOLD )) && [[ "${ALERTED_KIND}" != "transient" ]]; then\n                send_notification "normal" "Obsidian Drive Sync Failing (${FAIL_COUNT}x)" "Repeated network/API errors (${REMOTE_ROOT}): ${summary}"\n                ALERTED_KIND="transient"\n            fi\n            ;;\n        *)\n            if (( FAIL_COUNT >= 2 )) && [[ "${ALERTED_KIND}" != "error" ]]; then\n                send_notification "critical" "Obsidian Drive Sync Error" "Sync failed (${REMOTE_ROOT}): ${summary}"\n                ALERTED_KIND="error"\n            fi\n            ;;\n    esac\n}\n\nscan_conflicts() {\n    local current_tmp="${STATE_DIR}/conflicts.current.$$"\n    : > "${current_tmp}"\n    find "${VAULT_ROOT}" \\\n        \\( -path "${VAULT_ROOT}/.obsidian" -o -path "${VAULT_ROOT}/.git" \\) -prune \\\n        -o -type f -name \'*.conflict*\' -print 2>/dev/null | LC_ALL=C sort > "${current_tmp}" || true\n\n    touch "${CONFLICTS_SEEN_FILE}"\n\n    local list=""\n    local path rel\n    while IFS= read -r path; do\n        [[ -n "${path}" ]] || continue\n        if ! grep -Fxq "${path}" "${CONFLICTS_SEEN_FILE}"; then\n            rel="${path#"${VAULT_ROOT}/"}"\n            if [[ -n "${list}" ]]; then\n                list="${list}, ${rel}"\n            else\n                list="${rel}"\n            fi\n        fi\n    done < "${current_tmp}"\n\n    mv -f "${current_tmp}" "${CONFLICTS_SEEN_FILE}"\n\n    if [[ -n "${list}" ]]; then\n        echo "obsidian-gdrive-sync: conflict file(s) detected: ${list}" >&2\n        send_notification "normal" "Obsidian Drive Sync Conflict" "Review conflict copy: ${list}"\n    fi\n}\n\nprint_transfer_summary() {\n    local logfile="$1"\n    grep -E \'Copied|Deleted|Updated|Moved|Renamed|conflict\' "${logfile}" | while IFS= read -r line; do\n        echo "obsidian-gdrive-sync: ${line}"\n    done || true\n}\n\nextract_error_summary() {\n    local logfile="$1"\n    local line\n    line="$(grep -E \'CRITICAL|ERROR|NOTICE.*abort|invalid_grant|directory not found\' "${logfile}" | tail -n 1 || true)"\n    if [[ -z "${line}" ]]; then\n        line="$(tail -n 1 "${logfile}" || true)"\n    fi\n    printf \'%s\' "${line:0:180}"\n}\n\nrun_with_timeout() {\n    if command -v timeout >/dev/null 2>&1; then\n        timeout --kill-after=15s "${BISYNC_TIMEOUT}" "$@"\n    elif command -v gtimeout >/dev/null 2>&1; then\n        gtimeout --kill-after=15s "${BISYNC_TIMEOUT}" "$@"\n    else\n        "$@"\n    fi\n}\n\n# --- Main ---\nif ! acquire_lock; then\n    if [[ "${QUIET_OK}" != "1" ]]; then\n        echo "obsidian-gdrive-sync: another sync is already running; skipping." >&2\n    fi\n    exit 0\nfi\n\nload_state\nnow="$(date +%s)"\nLAST_RUN_EPOCH="${now}"\n\n# Hard safety preflight guards\nremote_subpath="${REMOTE_ROOT#*:}"\nremote_subpath="${remote_subpath#/}"\nremote_subpath="${remote_subpath%/}"\nif [[ "${REMOTE_ROOT}" != *:* || -z "${remote_subpath}" || "${remote_subpath}" == "." ]]; then\n    LAST_STATUS="preflight_error"\n    FAIL_COUNT=$((FAIL_COUNT + 1))\n    LAST_ERROR_SUMMARY="Refusing to sync entire Google Drive root (\'${REMOTE_ROOT}\'); specify a dedicated subfolder (e.g. gdrive:Vault)."\n    echo "obsidian-gdrive-sync: CRITICAL: ${LAST_ERROR_SUMMARY}" >&2\n    alert_if_needed "preflight" "${LAST_ERROR_SUMMARY}"\n    save_state\n    exit 2\nfi\n\nif [[ ! -s "${FILTER_FILE}" ]]; then\n    LAST_STATUS="preflight_error"\n    FAIL_COUNT=$((FAIL_COUNT + 1))\n    LAST_ERROR_SUMMARY="Filter file missing or empty: ${FILTER_FILE}"\n    echo "obsidian-gdrive-sync: CRITICAL: ${LAST_ERROR_SUMMARY}" >&2\n    alert_if_needed "preflight" "${LAST_ERROR_SUMMARY}"\n    save_state\n    exit 2\nfi\n\nif [[ ! -d "${VAULT_ROOT}" ]]; then\n    LAST_STATUS="preflight_error"\n    FAIL_COUNT=$((FAIL_COUNT + 1))\n    LAST_ERROR_SUMMARY="Vault root directory missing: ${VAULT_ROOT}"\n    echo "obsidian-gdrive-sync: CRITICAL: ${LAST_ERROR_SUMMARY}" >&2\n    alert_if_needed "preflight" "${LAST_ERROR_SUMMARY}"\n    save_state\n    exit 2\nfi\n\nif ! has_network; then\n    LAST_STATUS="offline"\n    save_state\n    exit 0\nfi\n\nCOMMON_ARGS=(\n    --fast-list\n    --resilient\n    --recover\n    --max-lock 2m\n    --retries 2\n    --low-level-retries 3\n    --timeout 30s\n    --contimeout 10s\n    --filter-from "${FILTER_FILE}"\n    --max-size "${MAX_SIZE}"\n    --conflict-resolve newer\n    --conflict-loser num\n    --stats 0\n    --log-level INFO\n)\n\nvault_log="${STATE_DIR}/vault.log"\n: > "${vault_log}"\n\nrc=0\nrun_with_timeout "${RCLONE_BIN}" bisync "${REMOTE_ROOT}" "${VAULT_ROOT}" "${COMMON_ARGS[@]}" >"${vault_log}" 2>&1 || rc=$?\n\nprint_transfer_summary "${vault_log}"\nscan_conflicts\n\nif (( rc == 0 )); then\n    if [[ -n "${ALERTED_KIND}" ]]; then\n        send_notification "low" "Obsidian Drive Sync Recovered" "Two-way sync is healthy again (${REMOTE_ROOT})."\n    fi\n    LAST_STATUS="ok"\n    LAST_OK_EPOCH="$(date +%s)"\n    FAIL_COUNT=0\n    ALERTED_KIND=""\n    LAST_ERROR_SUMMARY=""\n    save_state\n    exit 0\nfi\n\n# If network went down mid-sync (e.g. Wi-Fi turned off), record offline cleanly instead of error\nif ! has_network; then\n    LAST_STATUS="offline"\n    save_state\n    exit 0\nfi\n\necho "obsidian-gdrive-sync: FAILED (exit ${rc}):" >&2\ntail -n 20 "${vault_log}" >&2\n\nerr_text="$(cat "${vault_log}")"\nerr_kind="$(classify_error "${err_text}" "${rc}")"\nerr_summary="$(extract_error_summary "${vault_log}")"\nif [[ -z "${err_summary}" ]]; then\n    err_summary="rclone bisync exited with code ${rc}"\nfi\n\nFAIL_COUNT=$((FAIL_COUNT + 1))\nLAST_STATUS="error:${err_kind}"\nLAST_ERROR_SUMMARY="${err_summary}"\nalert_if_needed "${err_kind}" "${err_summary}"\nsave_state\n\nexit "${rc}"\n';
  }
});

// raw-asset:/home/couhajjou/repos/obsidian-gdrive-sync/bin/obsidian-gdrive-watch
var obsidian_gdrive_watch_default;
var init_obsidian_gdrive_watch = __esm({
  "raw-asset:/home/couhajjou/repos/obsidian-gdrive-sync/bin/obsidian-gdrive-watch"() {
    obsidian_gdrive_watch_default = '#!/usr/bin/env bash\nset -euo pipefail\n\n# obsidian-gdrive-watch \u2014 Unified adaptive two-way sync daemon for Obsidian.\n#   - Local -> Drive: instant filesystem watcher (inotifywait on Linux, fswatch on macOS)\n#   - Drive -> Local: adaptive polling based on Obsidian & AC power state\n# Compatible with Linux (Omarchy/Arch/Ubuntu/Fedora) and macOS (bash 3.2+).\n\nCONFIG_FILE="${OBSIDIAN_SYNC_CONFIG:-${HOME}/.config/obsidian-gdrive-sync/config.env}"\n\nVAULT_ROOT="${HOME}/Documents/Obsidian/DriveVault"\nFILTER_FILE="${HOME}/.config/obsidian-gdrive-sync/filter.txt"\nDEBOUNCE_SECONDS=3\nMAX_DEBOUNCE_SECONDS=15\nPOLL_AC_OBSIDIAN=10\nPOLL_BAT_OBSIDIAN=20\nPOLL_BACKGROUND=60\n\nif [[ -f "${CONFIG_FILE}" ]]; then\n    # shellcheck disable=SC1090\n    source "${CONFIG_FILE}"\nfi\n\nVAULT_ROOT="${OBSIDIAN_SYNC_VAULT:-${VAULT_ROOT}}"\nFILTER_FILE="${OBSIDIAN_SYNC_FILTER:-${FILTER_FILE}}"\nSYNC_SCRIPT="${OBSIDIAN_SYNC_SCRIPT:-${HOME}/.local/bin/obsidian-gdrive-sync}"\nDEBOUNCE_SECONDS="${OBSIDIAN_SYNC_DEBOUNCE:-${DEBOUNCE_SECONDS}}"\nMAX_DEBOUNCE_SECONDS="${OBSIDIAN_SYNC_MAX_DEBOUNCE:-${MAX_DEBOUNCE_SECONDS}}"\nPOLL_AC_OBSIDIAN="${OBSIDIAN_SYNC_POLL_AC_OBSIDIAN:-${POLL_AC_OBSIDIAN}}"\nPOLL_BAT_OBSIDIAN="${OBSIDIAN_SYNC_POLL_BAT_OBSIDIAN:-${POLL_BAT_OBSIDIAN}}"\nPOLL_BACKGROUND="${OBSIDIAN_SYNC_POLL_BACKGROUND:-${POLL_BACKGROUND}}"\nOS_NAME="${OBSIDIAN_SYNC_OS:-$(uname -s)}"\n\nEXCLUDE_REGEX=\'(/\\.obsidian(/|$)|/\\.git(/|$)|/recordings(/|$)|/_TO_TRASH(/|$)|\\.partial$|\\.tmp$|~$)\'\n\n# Load allowed extensions dynamically from filter.txt ("+ *.ext") so custom user rules\n# (e.g. + *.canvas or + *.txt) also get instant local->Drive push.\nload_tracked_extensions() {\n    local exts=""\n    if [[ -f "${FILTER_FILE}" ]]; then\n        local line ext\n        while IFS= read -r line; do\n            case "${line}" in\n                "+ *."*)\n                    ext="$(printf \'%s\' "${line#+ *.}" | tr -d \' \\r\\t\' | tr \'[:upper:]\' \'[:lower:]\')"\n                    if [[ -n "${ext}" ]]; then\n                        exts="${exts}|.${ext}"\n                    fi\n                    ;;\n            esac\n        done < "${FILTER_FILE}"\n    fi\n    if [[ -z "${exts}" ]]; then\n        exts="|.md|.pdf|.jsonl|.yaml|.yml|.json"\n    fi\n    printf \'%s|\\n\' "${exts}"\n}\n\nTRACKED_EXTS="$(load_tracked_extensions)"\n\nis_tracked_file() {\n    local path="$1"\n    local lower ext\n    case "${path}" in\n        */.obsidian/*|*/.git/*|*/recordings/*|*/_TO_TRASH/*) return 1 ;;\n    esac\n    lower="$(printf \'%s\' "${path}" | tr \'[:upper:]\' \'[:lower:]\')"\n    case "${lower}" in\n        *.*)\n            ext=".${lower##*.}"\n            case "${TRACKED_EXTS}" in\n                *"|${ext}|"*) return 0 ;;\n            esac\n            ;;\n    esac\n    return 1\n}\n\nis_obsidian_running() {\n    if [[ -n "${OBSIDIAN_SYNC_FORCE_OBSIDIAN:-}" ]]; then\n        [[ "${OBSIDIAN_SYNC_FORCE_OBSIDIAN}" == "1" ]]\n        return $?\n    fi\n    if [[ "${OS_NAME}" == "Darwin" ]]; then\n        pgrep -x Obsidian >/dev/null 2>&1 || pgrep -f \'Obsidian\\.app\' >/dev/null 2>&1\n        return $?\n    fi\n    pgrep -f \'/obsidian/app\\.asar|/obsidian\\.asar|/bin/obsidian|Obsidian\\.AppImage|md\\.obsidian\\.Obsidian\' >/dev/null 2>&1\n}\n\nis_on_ac_power() {\n    if [[ -n "${OBSIDIAN_SYNC_FORCE_AC:-}" ]]; then\n        [[ "${OBSIDIAN_SYNC_FORCE_AC}" == "1" ]]\n        return $?\n    fi\n    if [[ "${OS_NAME}" == "Darwin" ]]; then\n        if command -v pmset >/dev/null 2>&1; then\n            local batt\n            batt="$(pmset -g batt 2>/dev/null || true)"\n            if printf \'%s\\n\' "${batt}" | grep -q \'Battery Power\'; then\n                return 1\n            fi\n        fi\n        # Desktop Macs (e.g. Mac mini) and AC-connected MacBooks report AC\n        return 0\n    fi\n    local ps found_mains=0\n    for ps in /sys/class/power_supply/*; do\n        [[ -f "${ps}/type" && -f "${ps}/online" ]] || continue\n        if [[ "$(cat "${ps}/type" 2>/dev/null || true)" == "Mains" ]]; then\n            found_mains=1\n            if [[ "$(cat "${ps}/online" 2>/dev/null || true)" == "1" ]]; then\n                return 0\n            fi\n        fi\n    done\n    if (( found_mains == 0 )); then\n        return 0\n    fi\n    return 1\n}\n\ncompute_poll_interval() {\n    if is_obsidian_running; then\n        if is_on_ac_power; then\n            echo "${POLL_AC_OBSIDIAN}"\n        else\n            echo "${POLL_BAT_OBSIDIAN}"\n        fi\n    else\n        echo "${POLL_BACKGROUND}"\n    fi\n}\n\nif [[ "${1:-}" == "--print-interval" ]]; then\n    compute_poll_interval\n    exit 0\nfi\n\nif [[ -n "${OBSIDIAN_SYNC_STATE_DIR:-}" ]]; then\n    STATE_DIR="${OBSIDIAN_SYNC_STATE_DIR}"\nelif [[ "${OS_NAME}" == "Darwin" ]]; then\n    STATE_DIR="${HOME}/Library/Caches/obsidian-gdrive-sync"\nelse\n    RUNTIME_BASE="${XDG_RUNTIME_DIR:-/tmp}"\n    RUNTIME_BASE="${RUNTIME_BASE%/}"\n    STATE_DIR="${RUNTIME_BASE}/obsidian-gdrive-sync-${UID}"\nfi\nmkdir -p "${STATE_DIR}"\nFIFO_PATH="${STATE_DIR}/watch.$$.fifo"\n\nWATCHER_PID=""\nSTOPPING=0\n\ncleanup() {\n    if [[ -n "${WATCHER_PID}" ]]; then\n        kill "${WATCHER_PID}" 2>/dev/null || true\n        wait "${WATCHER_PID}" 2>/dev/null || true\n    fi\n    rm -f "${FIFO_PATH}" 2>/dev/null || true\n}\n\non_signal() {\n    STOPPING=1\n    cleanup\n    exit 0\n}\n\ntrap cleanup EXIT\ntrap on_signal INT TERM\n\nstart_watcher() {\n    rm -f "${FIFO_PATH}"\n    mkfifo "${FIFO_PATH}"\n\n    if [[ "${OS_NAME}" == "Darwin" ]]; then\n        if command -v fswatch >/dev/null 2>&1; then\n            fswatch -r \\\n                --exclude \'/\\.obsidian(/|$)\' \\\n                --exclude \'/\\.git(/|$)\' \\\n                --exclude \'/recordings(/|$)\' \\\n                --exclude \'/_TO_TRASH(/|$)\' \\\n                --exclude \'\\.partial$\' \\\n                --exclude \'\\.tmp$\' \\\n                --exclude \'~$\' \\\n                --event Created --event Updated --event Removed --event Renamed \\\n                "${VAULT_ROOT}" > "${FIFO_PATH}" &\n            WATCHER_PID=$!\n            return 0\n        fi\n    else\n        if command -v inotifywait >/dev/null 2>&1; then\n            inotifywait -m -r -q \\\n                --exclude "${EXCLUDE_REGEX}" \\\n                -e close_write,moved_to,moved_from,delete \\\n                --format \'%w%f\' \\\n                "${VAULT_ROOT}" > "${FIFO_PATH}" &\n            WATCHER_PID=$!\n            return 0\n        fi\n    fi\n\n    echo "obsidian-gdrive-watch: no native file watcher found (install inotify-tools on Linux or fswatch on macOS); falling back to polling only." >&2\n    return 1\n}\n\necho "obsidian-gdrive-watch: starting adaptive daemon on ${VAULT_ROOT} (AC+Obsidian=${POLL_AC_OBSIDIAN}s, Bat+Obsidian=${POLL_BAT_OBSIDIAN}s, Bg=${POLL_BACKGROUND}s, debounce=${DEBOUNCE_SECONDS}s)"\n\nHAS_WATCHER=0\nif start_watcher; then\n    HAS_WATCHER=1\n    exec 3< "${FIFO_PATH}"\nfi\n\n# Initial sync on daemon startup\nOBSIDIAN_SYNC_QUIET_OK=1 "${SYNC_SCRIPT}" || true\nLAST_SYNC_END_EPOCH="$(date +%s)"\n\n# Polling-only fallback loop if neither inotifywait nor fswatch is installed\nif (( HAS_WATCHER == 0 )); then\n    while true; do\n        poll_sec="$(compute_poll_interval)"\n        sleep "${poll_sec}" &\n        wait $! || true\n        if (( STOPPING == 1 )); then exit 0; fi\n        OBSIDIAN_SYNC_QUIET_OK=1 "${SYNC_SCRIPT}" || true\n    done\nfi\n\nnext_poll_epoch=$(( $(date +%s) + $(compute_poll_interval) ))\n\nwhile true; do\n    now="$(date +%s)"\n    poll_sec="$(compute_poll_interval)"\n    if (( next_poll_epoch > now + poll_sec )); then\n        next_poll_epoch=$(( now + poll_sec ))\n    fi\n\n    remaining=$(( next_poll_epoch - now ))\n    if (( remaining < 1 )); then\n        remaining=1\n    fi\n\n    changed_path=""\n    read_rc=0\n    IFS= read -r -t "${remaining}" changed_path <&3 || read_rc=$?\n\n    if (( read_rc == 0 )); then\n        # Ignore buffered events flushed in the same instant our own sync finished\n        now_ev="$(date +%s)"\n        if (( now_ev <= LAST_SYNC_END_EPOCH )); then\n            continue\n        fi\n        if ! is_tracked_file "${changed_path}"; then\n            continue\n        fi\n\n        # Debounce rapid saves (bounded by MAX_DEBOUNCE_SECONDS, integer timeouts for bash 3.2)\n        debounce_deadline=$(( $(date +%s) + MAX_DEBOUNCE_SECONDS ))\n        while true; do\n            now_d="$(date +%s)"\n            left_d=$(( debounce_deadline - now_d ))\n            if (( left_d <= 0 )); then\n                break\n            fi\n            wait_d="${DEBOUNCE_SECONDS}"\n            if (( left_d < wait_d )); then\n                wait_d="${left_d}"\n            fi\n            if ! IFS= read -r -t "${wait_d}" _ <&3; then\n                break\n            fi\n        done\n\n        echo "obsidian-gdrive-watch: local change (${changed_path#"${VAULT_ROOT}/"}), syncing..."\n        OBSIDIAN_SYNC_QUIET_OK=1 "${SYNC_SCRIPT}" || true\n        LAST_SYNC_END_EPOCH="$(date +%s)"\n        next_poll_epoch=$(( LAST_SYNC_END_EPOCH + $(compute_poll_interval) ))\n    elif (( read_rc > 128 )); then\n        OBSIDIAN_SYNC_QUIET_OK=1 "${SYNC_SCRIPT}" || true\n        LAST_SYNC_END_EPOCH="$(date +%s)"\n        next_poll_epoch=$(( LAST_SYNC_END_EPOCH + $(compute_poll_interval) ))\n    else\n        if (( STOPPING == 1 )); then\n            exit 0\n        fi\n        echo "obsidian-gdrive-watch: watcher stream ended unexpectedly (rc=${read_rc}); exiting for restart." >&2\n        exit 1\n    fi\ndone\n';
  }
});

// raw-asset:/home/couhajjou/repos/obsidian-gdrive-sync/filter.txt.example
var filter_txt_default;
var init_filter_txt = __esm({
  "raw-asset:/home/couhajjou/repos/obsidian-gdrive-sync/filter.txt.example"() {
    filter_txt_default = "# Exclude local-only Obsidian config, git repos, and heavy/trash folders at any depth\n- .obsidian/**\n- .git/**\n- recordings/**\n- _TO_TRASH/**\n\n# Allowlist lightweight plain-text notes, configs, and PDFs (capped by MAX_SIZE)\n+ *.md\n+ *.pdf\n+ *.jsonl\n+ *.yaml\n+ *.yml\n+ *.json\n\n# Reject everything else by default\n- *\n";
  }
});

// raw-asset:/home/couhajjou/repos/obsidian-gdrive-sync/templates/linux/obsidian-gdrive-sync.service
var obsidian_gdrive_sync_default2;
var init_obsidian_gdrive_sync2 = __esm({
  "raw-asset:/home/couhajjou/repos/obsidian-gdrive-sync/templates/linux/obsidian-gdrive-sync.service"() {
    obsidian_gdrive_sync_default2 = "[Unit]\nDescription=Two-way rclone bisync for Obsidian Google Drive vault (on-demand run)\nAfter=network-online.target\nWants=network-online.target\n\n[Service]\nType=oneshot\nExecStart=%h/.local/bin/obsidian-gdrive-sync\nNice=10\nIOSchedulingClass=idle\n";
  }
});

// raw-asset:/home/couhajjou/repos/obsidian-gdrive-sync/templates/linux/obsidian-gdrive-sync-watch.service
var obsidian_gdrive_sync_watch_default;
var init_obsidian_gdrive_sync_watch = __esm({
  "raw-asset:/home/couhajjou/repos/obsidian-gdrive-sync/templates/linux/obsidian-gdrive-sync-watch.service"() {
    obsidian_gdrive_sync_watch_default = "[Unit]\nDescription=Adaptive two-way Google Drive sync daemon for Obsidian\nAfter=default.target network-online.target\nWants=network-online.target\n\n[Service]\nType=simple\nExecStart=%h/.local/bin/obsidian-gdrive-watch\nRestart=always\nRestartSec=5s\nNice=10\nIOSchedulingClass=idle\n\n[Install]\nWantedBy=default.target\n";
  }
});

// raw-asset:/home/couhajjou/repos/obsidian-gdrive-sync/templates/macos/com.obsidian-gdrive-sync.watch.plist
var com_obsidian_gdrive_sync_watch_default;
var init_com_obsidian_gdrive_sync_watch = __esm({
  "raw-asset:/home/couhajjou/repos/obsidian-gdrive-sync/templates/macos/com.obsidian-gdrive-sync.watch.plist"() {
    com_obsidian_gdrive_sync_watch_default = '<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n<plist version="1.0">\n<dict>\n    <key>Label</key>\n    <string>com.obsidian-gdrive-sync.watch</string>\n\n    <key>ProgramArguments</key>\n    <array>\n        <string>__BIN_DIR__/obsidian-gdrive-watch</string>\n    </array>\n\n    <key>EnvironmentVariables</key>\n    <dict>\n        <key>PATH</key>\n        <string>/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin</string>\n        <key>HOME</key>\n        <string>__HOME__</string>\n    </dict>\n\n    <key>RunAtLoad</key>\n    <true/>\n\n    <key>KeepAlive</key>\n    <true/>\n\n    <key>ThrottleInterval</key>\n    <integer>5</integer>\n\n    <key>ProcessType</key>\n    <string>Background</string>\n\n    <key>StandardOutPath</key>\n    <string>__HOME__/Library/Logs/obsidian-gdrive-sync.log</string>\n\n    <key>StandardErrorPath</key>\n    <string>__HOME__/Library/Logs/obsidian-gdrive-sync.log</string>\n</dict>\n</plist>\n';
  }
});

// src/assets.ts
var EMBEDDED_ASSETS;
var init_assets = __esm({
  "src/assets.ts"() {
    "use strict";
    init_obsidian_gdrive_sync();
    init_obsidian_gdrive_watch();
    init_filter_txt();
    init_obsidian_gdrive_sync2();
    init_obsidian_gdrive_sync_watch();
    init_com_obsidian_gdrive_sync_watch();
    EMBEDDED_ASSETS = {
      syncScript: obsidian_gdrive_sync_default,
      watchScript: obsidian_gdrive_watch_default,
      filterExample: filter_txt_default,
      linuxSyncService: obsidian_gdrive_sync_default2,
      linuxWatchService: obsidian_gdrive_sync_watch_default,
      macosWatchPlist: com_obsidian_gdrive_sync_watch_default
    };
  }
});

// src/backend.ts
var backend_exports = {};
__export(backend_exports, {
  canonicalBisyncSlug: () => canonicalBisyncSlug,
  checkOnlineNow: () => checkOnlineNow,
  checkPrerequisites: () => checkPrerequisites,
  configExists: () => configExists,
  countVaultUserFiles: () => countVaultUserFiles,
  formatRelativeAge: () => formatRelativeAge,
  getCurrentPollInterval: () => getCurrentPollInterval,
  getDaemonInstallStatus: () => getDaemonInstallStatus,
  getDaemonState: () => getDaemonState,
  getPaths: () => getPaths,
  hasBisyncListing: () => hasBisyncListing,
  hasBisyncListingForPair: () => hasBisyncListingForPair,
  inspectRemoteFolder: () => inspectRemoteFolder,
  installDaemon: () => installDaemon,
  isMacOS: () => isMacOS,
  readConfig: () => readConfig,
  readFilter: () => readFilter,
  readRecentLogs: () => readRecentLogs,
  readSyncStatus: () => readSyncStatus,
  restartDaemon: () => restartDaemon,
  runDryRun: () => runDryRun,
  runFile: () => runFile,
  runResync: () => runResync,
  startDaemon: () => startDaemon,
  stopDaemon: () => stopDaemon,
  triggerManualSync: () => triggerManualSync,
  uninstallDaemon: () => uninstallDaemon,
  validateConfig: () => validateConfig,
  writeConfig: () => writeConfig,
  writeFilter: () => writeFilter
});
function getDefaultConfig() {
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
    TRANSIENT_ALERT_THRESHOLD: 3
  };
}
function isMacOS() {
  return process.platform === "darwin";
}
function getPaths() {
  const home = os.homedir();
  const uid = typeof process.getuid === "function" ? process.getuid() : 0;
  const runtimeBase = (process.env.XDG_RUNTIME_DIR || "/tmp").replace(/\/+$/, "");
  const configDir = path.join(home, ".config", "obsidian-gdrive-sync");
  const stateDir = isMacOS() ? path.join(home, "Library", "Caches", "obsidian-gdrive-sync") : path.join(runtimeBase, `obsidian-gdrive-sync-${uid}`);
  const binDir = path.join(home, ".local", "bin");
  const systemdDir = path.join(home, ".config", "systemd", "user");
  const bisyncCacheDir = isMacOS() ? path.join(home, "Library", "Caches", "rclone", "bisync") : path.join(process.env.XDG_CACHE_HOME || path.join(home, ".cache"), "rclone", "bisync");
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
    bisyncCacheDir
  };
}
function buildChildEnv() {
  const home = os.homedir();
  const currentPath = process.env.PATH || "";
  const fallbackPaths = [
    path.join(home, ".local", "bin"),
    "/opt/homebrew/bin",
    "/usr/local/bin",
    "/usr/bin",
    "/bin"
  ];
  const mergedPath = [currentPath, ...fallbackPaths].filter(Boolean).join(":");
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
        maxBuffer: 4 * 1024 * 1024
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
function configExists() {
  return fs.existsSync(getPaths().configFile);
}
function readConfig(fallbackVaultRoot) {
  const { configFile } = getPaths();
  const defaults = getDefaultConfig();
  const cfg = {
    ...defaults,
    VAULT_ROOT: fallbackVaultRoot || defaults.VAULT_ROOT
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
function validateConfig(cfg) {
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
function atomicWrite(targetPath, content, mode) {
  const dir = path.dirname(targetPath);
  fs.mkdirSync(dir, { recursive: true });
  const tmp = `${targetPath}.tmp.${process.pid}`;
  fs.writeFileSync(tmp, content, "utf8");
  if (mode !== void 0) {
    fs.chmodSync(tmp, mode);
  }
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
    ""
  ].join("\n");
  atomicWrite(configFile, content, 420);
}
function readFilter(cfg) {
  const filterPath = cfg ? cfg.FILTER_FILE : readConfig().FILTER_FILE;
  if (!fs.existsSync(filterPath)) {
    return EMBEDDED_ASSETS.filterExample;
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
`, 420);
}
function canonicalBisyncSlug(p) {
  return p.trim().replace(/^\/+|\/+$/g, "").replace(/[^A-Za-z0-9._-]/g, "_");
}
function hasBisyncListingForPair(cfg) {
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
function countVaultUserFiles(vaultRoot, maxScan = 500) {
  if (!fs.existsSync(vaultRoot)) return 0;
  let count = 0;
  const stack = [vaultRoot];
  while (stack.length > 0 && count < maxScan) {
    const dir = stack.pop();
    let entries;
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
function hasBisyncListing() {
  const { bisyncCacheDir } = getPaths();
  if (!fs.existsSync(bisyncCacheDir)) return false;
  try {
    return fs.readdirSync(bisyncCacheDir).some((f) => f.endsWith(".path1.lst"));
  } catch {
    return false;
  }
}
function getDaemonInstallStatus() {
  const p = getPaths();
  const hasBins = fs.existsSync(p.syncBin) && fs.existsSync(p.watchBin);
  const hasService = isMacOS() ? fs.existsSync(p.macosPlist) : fs.existsSync(p.linuxSyncUnit) && fs.existsSync(p.linuxWatchUnit);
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
      const renderedPlist = EMBEDDED_ASSETS.macosWatchPlist.replace(/__HOME__/g, p.home).replace(/__BIN_DIR__/g, p.binDir);
      if (fs.readFileSync(p.macosPlist, "utf8") !== renderedPlist) {
        return "outdated";
      }
    } else {
      if (fs.readFileSync(p.linuxSyncUnit, "utf8") !== EMBEDDED_ASSETS.linuxSyncService || fs.readFileSync(p.linuxWatchUnit, "utf8") !== EMBEDDED_ASSETS.linuxWatchService) {
        return "outdated";
      }
    }
    return "up_to_date";
  } catch {
    return "outdated";
  }
}
async function checkPrerequisites() {
  const watcherName = isMacOS() ? "fswatch" : "inotifywait";
  const installHint = isMacOS() ? "brew install rclone fswatch" : "sudo pacman -S --needed rclone inotify-tools   (or apt/dnf)";
  const [rcloneRes, watcherRes, remotesRes, daemonState] = await Promise.all([
    runFile("rclone", ["version"], 5e3),
    runFile("which", [watcherName], 3e3),
    runFile("rclone", ["listremotes"], 5e3),
    getDaemonState()
  ]);
  const rcloneVersion = rcloneRes.ok ? rcloneRes.stdout.split(/\r?\n/)[0]?.trim() || "rclone" : null;
  const remotes = remotesRes.ok ? remotesRes.stdout.split(/\r?\n/).map((s) => s.trim()).filter(Boolean) : [];
  return {
    rcloneVersion,
    watcherName,
    watcherInstalled: watcherRes.ok,
    remotes,
    installStatus: getDaemonInstallStatus(),
    hasBisyncListing: hasBisyncListing(),
    daemonState,
    installHint
  };
}
async function inspectRemoteFolder(cfg, filterContent) {
  let filterPath = cfg.FILTER_FILE.trim();
  let tmpFilter = null;
  if (filterContent && filterContent.trim()) {
    tmpFilter = path.join(os.tmpdir(), `ogds-inspect-filter-${process.pid}-${Date.now()}.txt`);
    fs.writeFileSync(tmpFilter, `${filterContent.trim()}
`, "utf8");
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
        cfg.REMOTE_ROOT.trim()
      ],
      2e4
    );
    if (!res.ok) {
      const errLower = (res.stderr || "").toLowerCase();
      if (errLower.includes("directory not found") || errLower.includes("object not found")) {
        return { state: "empty_or_missing", fileCount: 0 };
      }
      return { state: "auth_error", fileCount: 0, error: (res.stderr || res.stdout).trim() };
    }
    const files = res.stdout.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
    return {
      state: files.length > 0 ? "has_files" : "empty_or_missing",
      fileCount: files.length
    };
  } finally {
    if (tmpFilter) {
      try {
        fs.unlinkSync(tmpFilter);
      } catch {
      }
    }
  }
}
async function installDaemon(cfg, filterContent, withResync, resyncMode = "newer") {
  const err = validateConfig(cfg);
  if (err) {
    return { ok: false, code: 1, stdout: "", stderr: err };
  }
  const p = getPaths();
  try {
    writeConfig(cfg);
    if (!fs.existsSync(cfg.FILTER_FILE) || filterContent.trim().length > 0) {
      writeFilter(filterContent.trim() || EMBEDDED_ASSETS.filterExample, cfg);
    }
    fs.mkdirSync(cfg.VAULT_ROOT, { recursive: true });
    atomicWrite(p.syncBin, EMBEDDED_ASSETS.syncScript, 493);
    atomicWrite(p.watchBin, EMBEDDED_ASSETS.watchScript, 493);
    if (isMacOS()) {
      fs.mkdirSync(p.macosLogsDir, { recursive: true });
      const renderedPlist = EMBEDDED_ASSETS.macosWatchPlist.replace(/__HOME__/g, p.home).replace(/__BIN_DIR__/g, p.binDir);
      atomicWrite(p.macosPlist, renderedPlist, 420);
    } else {
      atomicWrite(p.linuxSyncUnit, EMBEDDED_ASSETS.linuxSyncService, 420);
      atomicWrite(p.linuxWatchUnit, EMBEDDED_ASSETS.linuxWatchService, 420);
    }
  } catch (e) {
    return { ok: false, code: 1, stdout: "", stderr: e.message };
  }
  if (withResync) {
    await stopDaemon();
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
        "0"
      ],
      3e5
    );
    if (!resyncRes.ok) {
      return resyncRes;
    }
  }
  if (isMacOS()) {
    if (hasBisyncListing()) {
      await runFile("launchctl", ["bootout", `gui/${p.uid}/com.obsidian-gdrive-sync.watch`], 1e4);
      const boot = await runFile("launchctl", ["bootstrap", `gui/${p.uid}`, p.macosPlist], 1e4);
      if (!boot.ok) return boot;
      return { ok: true, code: 0, stdout: "Installed LaunchAgent and started sync daemon.", stderr: "" };
    }
    return {
      ok: true,
      code: 0,
      stdout: "Scripts & LaunchAgent installed. Click 'Install & Initial Sync (--resync)' to start syncing.",
      stderr: ""
    };
  } else {
    const reload = await runFile("systemctl", ["--user", "daemon-reload"], 1e4);
    if (!reload.ok) return reload;
    if (hasBisyncListing()) {
      await runFile("systemctl", ["--user", "enable", "obsidian-gdrive-sync-watch.service"], 1e4);
      const restart = await runFile("systemctl", ["--user", "restart", "obsidian-gdrive-sync-watch.service"], 1e4);
      if (!restart.ok) return restart;
      return { ok: true, code: 0, stdout: "Installed systemd units and started sync daemon.", stderr: "" };
    }
    return {
      ok: true,
      code: 0,
      stdout: "Scripts & systemd units installed. Click 'Install & Initial Sync (--resync)' to start syncing.",
      stderr: ""
    };
  }
}
async function runDryRun(cfg, filterContent) {
  const err = validateConfig(cfg);
  if (err) {
    return { ok: false, code: 1, stdout: "", stderr: err };
  }
  const tmpFilter = path.join(os.tmpdir(), `ogds-dryrun-filter-${process.pid}.txt`);
  try {
    fs.writeFileSync(tmpFilter, `${filterContent.trim() || EMBEDDED_ASSETS.filterExample}
`, "utf8");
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
        "num"
      ],
      12e4
    );
  } finally {
    try {
      fs.unlinkSync(tmpFilter);
    } catch {
    }
  }
}
async function uninstallDaemon() {
  const p = getPaths();
  try {
    if (isMacOS()) {
      await runFile("launchctl", ["bootout", `gui/${p.uid}/com.obsidian-gdrive-sync.watch`], 1e4);
      fs.rmSync(p.macosPlist, { force: true });
    } else {
      await runFile("systemctl", ["--user", "disable", "--now", "obsidian-gdrive-sync-watch.service"], 1e4);
      await runFile("systemctl", ["--user", "stop", "obsidian-gdrive-sync.service"], 1e4);
      fs.rmSync(p.linuxWatchUnit, { force: true });
      fs.rmSync(p.linuxSyncUnit, { force: true });
      await runFile("systemctl", ["--user", "daemon-reload"], 1e4);
      await runFile("systemctl", ["--user", "reset-failed"], 1e4);
    }
    fs.rmSync(p.syncBin, { force: true });
    fs.rmSync(p.watchBin, { force: true });
    fs.rmSync(p.stateDir, { recursive: true, force: true });
    return {
      ok: true,
      code: 0,
      stdout: "Daemon uninstalled cleanly. Google Drive, your vault, and config.env were left untouched.",
      stderr: ""
    };
  } catch (e) {
    return { ok: false, code: 1, stdout: "", stderr: e.message };
  }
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
      stderr: `Sync binary not found at ${syncBin}. Open Settings \u2192 Google Drive Sync and click 'Install Daemon'.`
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
async function runResync(resyncMode = "newer") {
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
var import_child_process, fs, os, path;
var init_backend = __esm({
  "src/backend.ts"() {
    "use strict";
    import_child_process = require("child_process");
    fs = __toESM(require("fs"));
    os = __toESM(require("os"));
    path = __toESM(require("path"));
    init_assets();
  }
});

// src/main.ts
var main_exports = {};
__export(main_exports, {
  default: () => ObsidianGDriveSyncPlugin
});
module.exports = __toCommonJS(main_exports);
var import_obsidian3 = require("obsidian");
var path4 = __toESM(require("path"));
init_backend();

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
var path2 = __toESM(require("path"));
init_backend();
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
        new import_obsidian.Notice(`${label} done.`);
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
    const openVault = this.plugin.getCurrentVaultPath();
    const cfg = readConfig(openVault);
    const installStatus = getDaemonInstallStatus();
    if (installStatus === "not_installed" || !configExists()) {
      contentEl.createEl("h2", { text: "Google Drive Sync" });
      contentEl.createEl("p", {
        text: "Google Drive Sync is not set up on this computer yet. Open Settings to connect this vault in 3 quick steps."
      });
      const row = contentEl.createDiv({ cls: "ogds-actions" });
      const setupBtn = row.createEl("button", { text: "Open Setup Wizard", cls: "mod-cta" });
      setupBtn.addEventListener("click", () => {
        this.close();
        this.plugin.openSettingsTab();
      });
      return;
    }
    if (openVault && openVault.replace(/\/+$/, "") !== cfg.VAULT_ROOT.replace(/\/+$/, "")) {
      const otherName = path2.basename(cfg.VAULT_ROOT) || cfg.VAULT_ROOT;
      contentEl.createEl("h2", { text: "Google Drive Sync" });
      contentEl.createEl("p", {
        text: `Sync is currently active for "${otherName}" (${cfg.REMOTE_ROOT}), not this vault.`
      });
      const row = contentEl.createDiv({ cls: "ogds-actions" });
      const settingsBtn2 = row.createEl("button", { text: "Open Settings", cls: "mod-cta" });
      settingsBtn2.addEventListener("click", () => {
        this.close();
        this.plugin.openSettingsTab();
      });
      return;
    }
    const status = readSyncStatus(cfg.VAULT_ROOT);
    const [daemon, online, interval, logs] = await Promise.all([
      getDaemonState(),
      checkOnlineNow(),
      getCurrentPollInterval(),
      readRecentLogs(15)
    ]);
    const effectiveStatus = !online ? "offline" : status.lastStatus;
    const header = contentEl.createDiv({ cls: "ogds-modal-header" });
    header.createEl("h2", { text: "Google Drive Sync" });
    const badge = header.createDiv({ cls: "ogds-badge" });
    const stateClass = this.computeStateClass(daemon, effectiveStatus, status.conflicts.length);
    const badgeIcon = createDriveIconEl(badge, 14);
    badgeIcon.classList.add(stateClass);
    badge.createSpan({
      text: this.computeBadgeLabel(daemon, effectiveStatus, status.conflicts.length)
    });
    const grid = contentEl.createDiv({ cls: "ogds-grid" });
    const addRow = (k, v) => {
      grid.createDiv({ cls: "ogds-grid-label", text: k });
      grid.createDiv({ cls: "ogds-grid-value", text: v });
    };
    addRow("Google Drive folder", cfg.REMOTE_ROOT);
    addRow("Last synced", formatRelativeAge(status.lastOkEpoch));
    addRow("Status", daemon === "running" ? `Active (checks every ${interval})` : "Paused");
    if (status.lastErrorSummary && status.lastStatus.startsWith("error")) {
      contentEl.createDiv({
        cls: "ogds-error-box",
        text: status.lastErrorSummary
      });
    }
    const actions = contentEl.createDiv({ cls: "ogds-actions" });
    const syncBtn = actions.createEl("button", { text: "Sync Now", cls: "mod-cta" });
    syncBtn.disabled = this.busy;
    syncBtn.addEventListener("click", () => {
      void this.runAction("Syncing", triggerManualSync);
    });
    if (daemon === "running") {
      const pauseBtn = actions.createEl("button", { text: "Pause Sync" });
      pauseBtn.disabled = this.busy;
      pauseBtn.addEventListener("click", () => {
        void this.runAction("Pausing sync", stopDaemon);
      });
    } else {
      const startBtn = actions.createEl("button", { text: "Resume Sync" });
      startBtn.disabled = this.busy;
      startBtn.addEventListener("click", () => {
        void this.runAction("Resuming sync", startDaemon);
      });
    }
    const settingsBtn = actions.createEl("button", { text: "Settings" });
    settingsBtn.addEventListener("click", () => {
      this.close();
      const settingManager = this.app.setting;
      settingManager?.open();
      settingManager?.openTabById(this.plugin.manifest.id);
    });
    if (status.conflicts.length > 0) {
      const conflictsBox = contentEl.createDiv({ cls: "ogds-conflicts" });
      conflictsBox.createEl("h4", { text: `Conflicts to Review (${status.conflicts.length})` });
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
    const details = contentEl.createEl("details", { cls: "ogds-advanced-details" });
    details.createEl("summary", { text: "Recent activity log" });
    details.createEl("pre", { cls: "ogds-log-box", text: logs });
  }
  computeStateClass(daemon, lastStatus, conflicts) {
    if (lastStatus.startsWith("error") || lastStatus === "preflight_error") return "ogds-state-error";
    if (daemon === "stopped") return "ogds-state-stopped";
    if (lastStatus === "offline" || conflicts > 0) return "ogds-state-warn";
    return "ogds-state-ok";
  }
  computeBadgeLabel(daemon, lastStatus, conflicts) {
    if (lastStatus === "error:oauth") return "Sign-in Expired";
    if (lastStatus === "error:resync") return "Needs Repair";
    if (lastStatus.startsWith("error") || lastStatus === "preflight_error") return "Sync Error";
    if (daemon === "stopped") return "Paused";
    if (lastStatus === "offline") return "Offline";
    if (conflicts > 0) return `${conflicts} Conflict${conflicts === 1 ? "" : "s"}`;
    return "Connected";
  }
};

// src/settings.ts
var import_obsidian2 = require("obsidian");
var fs2 = __toESM(require("fs"));
var path3 = __toESM(require("path"));
init_backend();
var ConfirmModal = class extends import_obsidian2.Modal {
  constructor(app, titleText, bodyParagraphs, confirmLabel, dangerous, onConfirm) {
    super(app);
    this.titleText = titleText;
    this.bodyParagraphs = bodyParagraphs;
    this.confirmLabel = confirmLabel;
    this.dangerous = dangerous;
    this.onConfirm = onConfirm;
  }
  onOpen() {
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
      cls: this.dangerous ? "mod-warning" : "mod-cta"
    });
    okBtn.addEventListener("click", async () => {
      this.close();
      await this.onConfirm();
    });
  }
};
var OutputModal = class extends import_obsidian2.Modal {
  constructor(app, titleText, outputText) {
    super(app);
    this.titleText = titleText;
    this.outputText = outputText;
  }
  onOpen() {
    const { contentEl } = this;
    contentEl.empty();
    contentEl.createEl("h2", { text: this.titleText });
    contentEl.createEl("pre", {
      cls: "ogds-log-box ogds-log-box-tall",
      text: this.outputText || "(no output)"
    });
    const row = contentEl.createDiv({ cls: "ogds-actions" });
    const closeBtn = row.createEl("button", { text: "Close", cls: "mod-cta" });
    closeBtn.addEventListener("click", () => this.close());
  }
};
function detectSpeedPreset(cfg) {
  if (cfg.POLL_AC_OBSIDIAN <= 15) return "fast";
  if (cfg.POLL_AC_OBSIDIAN <= 35) return "balanced";
  return "saver";
}
function applySpeedPreset(cfg, preset) {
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
function splitRemoteRoot(remoteRoot) {
  const idx = remoteRoot.indexOf(":");
  if (idx <= 0) {
    return { remote: "gdrive:", folder: remoteRoot.replace(/^\/+|\/+$/g, "") || "Vault" };
  }
  return {
    remote: remoteRoot.slice(0, idx + 1),
    folder: remoteRoot.slice(idx + 1).replace(/^\/+|\/+$/g, "")
  };
}
var SyncSettingTab = class extends import_obsidian2.PluginSettingTab {
  constructor(app, plugin) {
    super(app, plugin);
    this.busy = false;
    this.plugin = plugin;
  }
  async runGuarded(fn) {
    if (this.busy) {
      new import_obsidian2.Notice("Another sync action is already running\u2026");
      return;
    }
    this.busy = true;
    try {
      await fn();
    } finally {
      this.busy = false;
    }
  }
  getCurrentVaultPath() {
    const adapter = this.app.vault.adapter;
    if (adapter instanceof import_obsidian2.FileSystemAdapter) {
      return adapter.getBasePath();
    }
    return "";
  }
  display() {
    const { containerEl } = this;
    containerEl.empty();
    containerEl.createEl("h2", { text: "Google Drive Sync" });
    const loading = containerEl.createEl("p", {
      text: "Checking connection\u2026",
      cls: "setting-item-description"
    });
    void this.renderContent(loading);
  }
  async renderContent(loadingEl) {
    const { containerEl } = this;
    const openVaultPath = this.getCurrentVaultPath();
    const prereqs = await checkPrerequisites();
    loadingEl.remove();
    const hasSavedConfig = configExists();
    const savedCfg = readConfig(openVaultPath);
    const isLinkedElsewhere = hasSavedConfig && prereqs.installStatus !== "not_installed" && Boolean(openVaultPath) && openVaultPath.replace(/\/+$/, "") !== savedCfg.VAULT_ROOT.replace(/\/+$/, "");
    if (isLinkedElsewhere) {
      this.renderLockedOtherVault(containerEl, savedCfg);
      return;
    }
    const isConnected = hasSavedConfig && prereqs.installStatus !== "not_installed" && hasBisyncListingForPair(savedCfg);
    if (!isConnected) {
      this.renderSetupWizard(containerEl, prereqs, savedCfg, openVaultPath);
    } else {
      await this.renderConnectedDashboard(containerEl, prereqs, savedCfg);
    }
  }
  // --- View 1: Protective Lock when opened inside a different vault ---
  renderLockedOtherVault(containerEl, savedCfg) {
    const otherName = path3.basename(savedCfg.VAULT_ROOT) || savedCfg.VAULT_ROOT;
    const card = containerEl.createDiv({ cls: "ogds-setup-card" });
    card.createEl("h3", { text: `Already Syncing "${otherName}"`, cls: "ogds-setup-title" });
    card.createEl("p", {
      text: `Google Drive Sync is currently active for "${otherName}" (${savedCfg.VAULT_ROOT} \u2194 ${savedCfg.REMOTE_ROOT}). Only one vault is synced at a time so two vaults can never accidentally mix.`
    });
    card.createEl("p", {
      text: `Open "${otherName}" in Obsidian to manage its sync settings\u2014or disconnect it first if you want to switch to this vault instead.`,
      cls: "setting-item-description"
    });
    const row = card.createDiv({ cls: "ogds-settings-actions" });
    const disconnectBtn = row.createEl("button", {
      text: `Disconnect "${otherName}"`,
      cls: "mod-warning"
    });
    disconnectBtn.addEventListener("click", () => {
      new ConfirmModal(
        this.app,
        `Disconnect "${otherName}"?`,
        [
          `This stops background syncing for "${otherName}".`,
          "No files on Google Drive or on your computer will be deleted."
        ],
        "Disconnect",
        true,
        async () => {
          const { configFile } = await Promise.resolve().then(() => (init_backend(), backend_exports)).then((m) => m.getPaths());
          await uninstallDaemon();
          try {
            fs2.rmSync(configFile, { force: true });
          } catch {
          }
          new import_obsidian2.Notice(`Disconnected "${otherName}". You can now set up this vault.`);
          await this.plugin.refreshStatus(true);
          this.display();
        }
      ).open();
    });
  }
  // --- View 2: Guided 3-Step First-Time Setup Wizard ---
  renderSetupWizard(containerEl, prereqs, initialCfg, openVaultPath) {
    const vaultPath = openVaultPath || initialCfg.VAULT_ROOT;
    const vaultName = path3.basename(vaultPath) || "Vault";
    const parsed = splitRemoteRoot(initialCfg.REMOTE_ROOT);
    let selectedRemote = prereqs.remotes.includes(parsed.remote) ? parsed.remote : prereqs.remotes[0] || "gdrive:";
    let folderName = parsed.folder || vaultName;
    containerEl.createEl("p", {
      text: "Sync this vault two-ways with a folder on your Google Drive.",
      cls: "setting-item-description"
    });
    const step1 = containerEl.createDiv({ cls: "ogds-setup-card" });
    step1.createEl("h3", { text: "1. Check Requirements", cls: "ogds-setup-title" });
    const grid = step1.createDiv({ cls: "ogds-grid" });
    const addRow = (k, v, state) => {
      grid.createDiv({ cls: "ogds-grid-label", text: k });
      grid.createDiv({ cls: `ogds-grid-value ogds-check-${state}`, text: v });
    };
    addRow(
      "rclone",
      prereqs.rcloneVersion ? "\u2713 Installed" : `\u2717 Missing \u2014 install with: ${prereqs.installHint}`,
      prereqs.rcloneVersion ? "ok" : "error"
    );
    addRow(
      "Instant file watcher",
      prereqs.watcherInstalled ? `\u2713 Installed (${prereqs.watcherName})` : `! Optional \u2014 install with: ${prereqs.installHint}`,
      prereqs.watcherInstalled ? "ok" : "warn"
    );
    addRow(
      "Google Drive login",
      prereqs.remotes.length > 0 ? `\u2713 Connected (${prereqs.remotes.join(", ")})` : "\u2717 Not signed in yet \u2014 run 'rclone config' in your terminal",
      prereqs.remotes.length > 0 ? "ok" : "error"
    );
    if (!prereqs.rcloneVersion || prereqs.remotes.length === 0) {
      const helpActions = step1.createDiv({ cls: "ogds-settings-actions" });
      if (!prereqs.rcloneVersion) {
        const copyInstall = helpActions.createEl("button", { text: "Copy Install Command" });
        copyInstall.addEventListener("click", async () => {
          await navigator.clipboard.writeText(prereqs.installHint.replace(/\s+\(or.*\)$/, ""));
          new import_obsidian2.Notice("Copied install command to clipboard.");
        });
      } else if (prereqs.remotes.length === 0) {
        const copyCfg = helpActions.createEl("button", { text: "Copy 'rclone config' Command" });
        copyCfg.addEventListener("click", async () => {
          await navigator.clipboard.writeText("rclone config");
          new import_obsidian2.Notice("Copied 'rclone config' to clipboard.");
        });
      }
      const recheckBtn = helpActions.createEl("button", { text: "Check Again", cls: "mod-cta" });
      recheckBtn.addEventListener("click", () => this.display());
      return;
    }
    const step2 = containerEl.createDiv({ cls: "ogds-setup-card" });
    step2.createEl("h3", { text: "2. Choose Google Drive Folder", cls: "ogds-setup-title" });
    if (prereqs.remotes.length > 1) {
      new import_obsidian2.Setting(step2).setName("Google Drive account").setDesc("Choose which configured rclone remote to use.").addDropdown((dd) => {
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
    let previewEl = null;
    const updatePreview = () => {
      if (!previewEl) return;
      const cleanFolder = folderName.trim().replace(/^\/+|\/+$/g, "");
      previewEl.setText(
        cleanFolder ? `Will sync: ${selectedRemote}${cleanFolder}  \u2194  ${vaultPath}` : "Enter a folder name on Google Drive (syncing the entire root Drive is disabled for safety)."
      );
    };
    new import_obsidian2.Setting(step2).setName("Folder name on Google Drive").setDesc("Dedicated folder for this vault (created automatically if it doesn't exist yet).").addText(
      (text) => text.setPlaceholder(vaultName).setValue(folderName).onChange((val) => {
        folderName = val;
        updatePreview();
      })
    );
    previewEl = step2.createEl("p", { cls: "setting-item-description ogds-preview-line" });
    updatePreview();
    const step3 = containerEl.createDiv({ cls: "ogds-setup-card" });
    step3.createEl("h3", { text: "3. Start Syncing", cls: "ogds-setup-title" });
    step3.createEl("p", {
      text: "Syncs Markdown notes, JSON/YAML data, and PDFs (up to 20 MB). Keeps .obsidian settings local so devices never clash.",
      cls: "setting-item-description"
    });
    const actions = step3.createDiv({ cls: "ogds-settings-actions" });
    const buildDraftConfig = () => {
      const cleanFolder = folderName.trim().replace(/^\/+|\/+$/g, "");
      return {
        ...initialCfg,
        REMOTE_ROOT: `${selectedRemote}${cleanFolder}`,
        VAULT_ROOT: vaultPath
      };
    };
    const startBtn = actions.createEl("button", {
      text: "Connect & Start Sync",
      cls: "mod-cta"
    });
    const previewBtn = actions.createEl("button", { text: "Preview Files First" });
    previewBtn.addEventListener("click", async () => {
      const cfg = buildDraftConfig();
      const err = validateConfig(cfg);
      if (err) {
        new import_obsidian2.Notice(err, 6e3);
        return;
      }
      const n = new import_obsidian2.Notice("Checking files on Google Drive\u2026", 0);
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
        new import_obsidian2.Notice(err, 6e3);
        return;
      }
      startBtn.disabled = true;
      const checkNotice = new import_obsidian2.Notice("Checking local and Google Drive folders\u2026", 0);
      const localCount = countVaultUserFiles(cfg.VAULT_ROOT);
      const alreadyLinked = hasBisyncListingForPair(cfg);
      const remoteInfo = await inspectRemoteFolder(cfg, readFilter(cfg));
      checkNotice.hide();
      startBtn.disabled = false;
      if (remoteInfo.state === "auth_error") {
        new import_obsidian2.Notice(
          `Could not reach ${cfg.REMOTE_ROOT}: ${remoteInfo.error?.slice(0, 160) || "Check rclone login"}`,
          8e3
        );
        return;
      }
      const doInstallAndStart = async (mode) => {
        const n = new import_obsidian2.Notice("Setting up background sync & syncing files\u2026", 0);
        const res = await installDaemon(cfg, readFilter(cfg), true, mode);
        n.hide();
        if (res.ok) {
          new import_obsidian2.Notice("Google Drive Sync is live!");
        } else {
          new import_obsidian2.Notice(`Setup failed: ${(res.stderr || res.stdout).slice(0, 200)}`, 8e3);
        }
        await this.plugin.refreshStatus(true);
        this.display();
      };
      if (!alreadyLinked && localCount > 0 && remoteInfo.state === "has_files") {
        const localLabel = localCount >= 500 ? "500+" : String(localCount);
        const modal = new import_obsidian2.Modal(this.app);
        modal.onOpen = () => {
          const { contentEl } = modal;
          contentEl.empty();
          contentEl.createEl("h2", { text: "Cannot Connect \u2014 Both Folders Have Files" });
          contentEl.createEl("p", {
            text: `This Obsidian vault already contains ${localLabel} file(s), and "${cfg.REMOTE_ROOT}" on Google Drive also contains ${remoteInfo.fileCount} file(s).`
          });
          contentEl.createEl("p", {
            text: "To guarantee no notes are overwritten or mixed by mistake, first-time setup requires one side to be empty:"
          });
          const list = contentEl.createEl("ul");
          list.createEl("li", {
            text: "Downloading an existing Google Drive vault? Open a new empty Obsidian vault and connect from there."
          });
          list.createEl("li", {
            text: "Uploading this vault to Google Drive? Enter a new folder name on Google Drive in Step 2."
          });
          contentEl.createEl("p", {
            text: "If you want to combine files from two places, connect one first, then copy the extra files in afterward so normal conflict protection preserves both versions.",
            cls: "setting-item-description"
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
  async renderConnectedDashboard(containerEl, prereqs, cfg) {
    const status = readSyncStatus(cfg.VAULT_ROOT);
    const parsed = splitRemoteRoot(cfg.REMOTE_ROOT);
    const vaultName = path3.basename(cfg.VAULT_ROOT) || cfg.VAULT_ROOT;
    const card = containerEl.createDiv({ cls: "ogds-setup-card" });
    const header = card.createDiv({ cls: "ogds-modal-header" });
    const titleWrap = header.createDiv({ cls: "ogds-title-inline" });
    const icon = createDriveIconEl(titleWrap, 18);
    icon.classList.add(
      status.lastStatus.startsWith("error") ? "ogds-state-error" : prereqs.daemonState !== "running" ? "ogds-state-stopped" : status.lastStatus === "offline" || status.conflicts.length > 0 ? "ogds-state-warn" : "ogds-state-ok"
    );
    titleWrap.createEl("h3", {
      text: prereqs.daemonState === "running" ? `Connected to "${parsed.folder}"` : `Paused ("${parsed.folder}")`,
      cls: "ogds-setup-title"
    });
    const grid = card.createDiv({ cls: "ogds-grid" });
    const addRow = (k, v) => {
      grid.createDiv({ cls: "ogds-grid-label", text: k });
      grid.createDiv({ cls: "ogds-grid-value", text: v });
    };
    addRow("Google Drive folder", cfg.REMOTE_ROOT);
    addRow("Obsidian vault", `${vaultName} (${cfg.VAULT_ROOT})`);
    addRow("Last synced", formatRelativeAge(status.lastOkEpoch));
    if (status.lastErrorSummary && status.lastStatus.startsWith("error")) {
      card.createDiv({
        cls: "ogds-error-box",
        text: status.lastErrorSummary
      });
    }
    if (prereqs.installStatus === "outdated") {
      card.createDiv({
        cls: "ogds-warn-box",
        text: "A newer version of the background sync helper is bundled with this plugin update."
      });
    }
    const actions = card.createDiv({ cls: "ogds-settings-actions" });
    if (prereqs.installStatus === "outdated") {
      const updateBtn = actions.createEl("button", {
        text: "Update Background Helper",
        cls: "mod-cta"
      });
      updateBtn.addEventListener("click", () => {
        void this.runGuarded(async () => {
          const n = new import_obsidian2.Notice("Updating background helper\u2026", 0);
          const res = await installDaemon(cfg, readFilter(cfg), false);
          n.hide();
          new import_obsidian2.Notice(res.ok ? "Background helper updated!" : `Update failed: ${res.stderr}`, 5e3);
          await this.plugin.refreshStatus(true);
          this.display();
        });
      });
    }
    const syncBtn = actions.createEl("button", {
      text: "Sync Now",
      cls: prereqs.installStatus === "up_to_date" ? "mod-cta" : ""
    });
    syncBtn.addEventListener("click", () => {
      void this.runGuarded(async () => {
        const n = new import_obsidian2.Notice("Syncing with Google Drive\u2026", 0);
        const res = await triggerManualSync();
        n.hide();
        new import_obsidian2.Notice(res.ok ? "All changes synced." : `Sync failed: ${res.stderr.slice(0, 160)}`, res.ok ? 3e3 : 8e3);
        await this.plugin.refreshStatus(true);
        this.display();
      });
    });
    const pauseResumeBtn = actions.createEl("button", {
      text: prereqs.daemonState === "running" ? "Pause Sync" : "Resume Sync"
    });
    pauseResumeBtn.addEventListener("click", () => {
      void this.runGuarded(async () => {
        const state = await getDaemonState();
        const res = state === "running" ? await stopDaemon() : await startDaemon();
        new import_obsidian2.Notice(
          res.ok ? state === "running" ? "Sync paused." : "Sync resumed." : `Failed: ${res.stderr.slice(0, 160)}`
        );
        await this.plugin.refreshStatus(true);
        this.display();
      });
    });
    const disconnectBtn = actions.createEl("button", {
      text: "Disconnect",
      cls: "mod-warning"
    });
    disconnectBtn.addEventListener("click", () => {
      new ConfirmModal(
        this.app,
        "Disconnect Google Drive Sync?",
        [
          "This stops and removes the background sync service.",
          "Your notes in Obsidian and on Google Drive stay completely untouched."
        ],
        "Disconnect",
        true,
        async () => {
          const res = await uninstallDaemon();
          new import_obsidian2.Notice(res.ok ? "Disconnected Google Drive Sync." : `Failed: ${res.stderr}`, 5e3);
          await this.plugin.refreshStatus(true);
          this.display();
        }
      ).open();
    });
    containerEl.createEl("h3", { text: "Preferences" });
    new import_obsidian2.Setting(containerEl).setName("Sync speed").setDesc("How often Google Drive is checked while Obsidian is open vs. closed (your own edits always push within a few seconds).").addDropdown((dd) => {
      dd.addOption("fast", "Fast \u2014 10s on power, 20s on battery, 1m when closed (Recommended)");
      dd.addOption("balanced", "Balanced \u2014 30s on power, 1m on battery, 2m when closed");
      dd.addOption("saver", "Battery Saver \u2014 1m on power, 2m on battery, 5m when closed");
      dd.setValue(detectSpeedPreset(cfg));
      dd.onChange(async (val) => {
        applySpeedPreset(cfg, val);
        writeConfig(cfg);
        await restartDaemon();
        new import_obsidian2.Notice("Sync speed updated.");
        await this.plugin.refreshStatus(true);
      });
    });
    new import_obsidian2.Setting(containerEl).setName("Maximum file size").setDesc("Larger files (such as videos or big archives) are skipped automatically.").addDropdown((dd) => {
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
        const n = new import_obsidian2.Notice("Updating max file size\u2026", 0);
        await runResync("newer");
        n.hide();
        new import_obsidian2.Notice("Maximum file size updated.");
        await this.plugin.refreshStatus(true);
      });
    });
    const details = containerEl.createEl("details", { cls: "ogds-advanced-details" });
    details.createEl("summary", { text: "Advanced (Synced File Types & Diagnostics)" });
    let draftFilter = readFilter(cfg);
    const filterSetting = new import_obsidian2.Setting(details).setName("Synced file rules (filter.txt)").setDesc("Controls which file types and folders are included or ignored.").addTextArea((area) => {
      area.inputEl.addClass("ogds-filter-textarea");
      area.setValue(draftFilter).onChange((val) => {
        draftFilter = val;
      });
    });
    filterSetting.settingEl.addClass("ogds-setting-vertical");
    const advActions = details.createDiv({ cls: "ogds-settings-actions" });
    const saveFilterBtn = advActions.createEl("button", {
      text: "Save File Rules",
      cls: "mod-cta"
    });
    saveFilterBtn.addEventListener("click", () => {
      void this.runGuarded(async () => {
        try {
          writeFilter(draftFilter, cfg);
        } catch (e) {
          new import_obsidian2.Notice(e.message, 6e3);
          return;
        }
        const n = new import_obsidian2.Notice("Applying new file rules\u2026", 0);
        const res = await runResync("newer");
        n.hide();
        new import_obsidian2.Notice(
          res.ok ? "File rules saved and applied." : `Saved, but apply failed: ${res.stderr.slice(0, 160)}`,
          res.ok ? 4e3 : 8e3
        );
        await this.plugin.refreshStatus(true);
      });
    });
    const repairBtn = advActions.createEl("button", { text: "Repair Connection" });
    repairBtn.addEventListener("click", () => {
      void this.runGuarded(async () => {
        const n = new import_obsidian2.Notice("Repairing sync baseline\u2026", 0);
        const res = await installDaemon(cfg, draftFilter, true, "newer");
        n.hide();
        new import_obsidian2.Notice(
          res.ok ? "Connection repaired and synced." : `Repair failed: ${(res.stderr || res.stdout).slice(0, 180)}`,
          res.ok ? 4e3 : 8e3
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
    this.refreshing = false;
  }
  getCurrentVaultPath() {
    const adapter = this.app.vault.adapter;
    return adapter instanceof import_obsidian3.FileSystemAdapter ? adapter.getBasePath() : "";
  }
  openSettingsTab() {
    const settingManager = this.app.setting;
    settingManager?.open();
    settingManager?.openTabById(this.manifest.id);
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
    if (this.refreshing) return;
    this.refreshing = true;
    try {
      const openVault = this.getCurrentVaultPath();
      const cfg = readConfig(openVault);
      const installStatus = getDaemonInstallStatus();
      if (installStatus === "not_installed" || !configExists()) {
        this.applyVisualState("stopped");
        this.textEl.setText("");
        this.textEl.style.display = "none";
        const tip = "Google Drive Sync \u2014 Not set up yet (click to configure)";
        this.statusBarEl.setAttr("aria-label", tip);
        this.ribbonIconEl?.setAttr("aria-label", tip);
        return;
      }
      if (openVault && openVault.replace(/\/+$/, "") !== cfg.VAULT_ROOT.replace(/\/+$/, "")) {
        const otherName = path4.basename(cfg.VAULT_ROOT) || cfg.VAULT_ROOT;
        this.applyVisualState("stopped");
        this.textEl.setText("");
        this.textEl.style.display = "none";
        const tip = `Google Drive Sync is active for another vault ("${otherName}")`;
        this.statusBarEl.setAttr("aria-label", tip);
        this.ribbonIconEl?.setAttr("aria-label", tip);
        return;
      }
      const nowMs = Date.now();
      if (forceCheck || nowMs - this.lastOnlineCheckMs >= 3e3) {
        this.lastOnlineCheckMs = nowMs;
        this.cachedOnline = await checkOnlineNow();
      }
      if (forceCheck || nowMs - this.lastDaemonCheckMs >= 1e4) {
        this.lastDaemonCheckMs = nowMs;
        this.cachedDaemonState = await getDaemonState();
      }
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
    } finally {
      this.refreshing = false;
    }
  }
};
