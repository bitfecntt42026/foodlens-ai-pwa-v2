#!/usr/bin/env bash
set -euo pipefail

# FoodLens AI — User-level Home Server Setup (NO sudo required)
# Configures systemd user service, scrypt password hash helper, and AC power check.

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_DIR="$(cd "${SCRIPT_DIR}/.." && pwd)"
SERVICE_SRC="${PROJECT_DIR}/systemd/foodlens-home-ai.service"
SERVICE_DST_DIR="${HOME}/.config/systemd/user"
SERVICE_DST="${SERVICE_DST_DIR}/foodlens-home-ai.service"
ENV_FILE="${PROJECT_DIR}/.env"

cmd="${1:-install}"

generate_hash() {
  node --input-type=module -e '
    import crypto from "node:crypto";
    const pw = process.argv[1];
    if (!pw || pw.length < 8) {
      console.error("Password must be at least 8 characters.");
      process.exit(1);
    }
    const salt = crypto.randomBytes(16).toString("hex");
    const derived = crypto.scryptSync(pw, Buffer.from(salt, "hex"), 32).toString("hex");
    console.log(`scrypt:${salt}:${derived}`);
  ' "${1:-}"
}

check_power() {
  if command -v gsettings >/dev/null 2>&1; then
    local cur
    cur="$(gsettings get org.gnome.settings-daemon.plugins.power sleep-inactive-ac-type 2>/dev/null || echo 'unknown')"
    echo "[power] sleep-inactive-ac-type = ${cur}"
    if [[ "${cur}" != "'nothing'" && "${cur}" != "unknown" ]]; then
      echo "[power] TIP: disable AC sleep with:"
      echo "        gsettings set org.gnome.settings-daemon.plugins.power sleep-inactive-ac-type 'nothing'"
    fi
  else
    echo "[power] gsettings not found; skipping GNOME power check."
  fi
}

case "${cmd}" in
  hash)
    if [[ $# -lt 2 ]]; then
      echo "Usage: $0 hash '<your-strong-password>'"
      exit 1
    fi
    echo "HOME_AI_PASSWORD_HASH=$(generate_hash "$2")"
    ;;

  install)
    mkdir -p "${SERVICE_DST_DIR}"
    sed "s|%h/Bản tải về/foodlens-ai-pwa-v2|${PROJECT_DIR}|g" "${SERVICE_SRC}" > "${SERVICE_DST}"
    echo "[systemd] Installed user unit: ${SERVICE_DST}"

    if ! [[ -f "${ENV_FILE}" ]] || ! grep -qE '^HOME_AI_PASSWORD(_HASH)?=.+' "${ENV_FILE}"; then
      echo "[auth] WARNING: HOME_AI_PASSWORD_HASH is not set in ${ENV_FILE}."
      echo "       Generate one without storing plaintext:"
      echo "         $0 hash '<strong-password>' >> \"${ENV_FILE}\""
    else
      echo "[auth] Password env variable detected in ${ENV_FILE}."
    fi

    check_power
    echo ""
    echo "[next] To enable & start the user service:"
    echo "       systemctl --user daemon-reload"
    echo "       systemctl --user enable --now foodlens-home-ai.service"
    echo "       systemctl --user status foodlens-home-ai.service"
    echo "       # Optional (run across logout without sudo if enabled by admin):"
    echo "       # loginctl enable-linger \"\$USER\""
    ;;

  status)
    check_power
    systemctl --user status foodlens-home-ai.service --no-pager || true
    ;;

  *)
    echo "Usage: $0 {install|hash <password>|status}"
    exit 1
    ;;
esac
