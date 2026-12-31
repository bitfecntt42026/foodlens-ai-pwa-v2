#!/usr/bin/env bash
set -euo pipefail

# FoodLens AI — Tailscale Funnel helper (strictly exposes port 8890 ONLY)
# NEVER exposes Ollama port 11434 or SigLIP 2 port 8889!

HOME_AI_PORT="${HOME_AI_PORT:-8890}"
cmd="${1:-status}"

if ! command -v tailscale >/dev/null 2>&1; then
  cat <<EOF
[tailscale] 'tailscale' CLI is not installed yet.

To install & enable Tailscale Funnel (run these steps yourself):
  1. Install Tailscale:
     curl -fsSL https://tailscale.com/install.sh | sh
  2. Sign in to your Tailscale account:
     sudo tailscale up
  3. Enable HTTPS & Funnel on your tailnet (one-time in Tailscale Admin Console -> DNS):
     - Enable MagicDNS
     - Enable HTTPS Certificates
     - Enable Funnel ACL for your node
  4. Expose ONLY FoodLens Home Server port ${HOME_AI_PORT}:
     bash scripts/setup-tailscale-funnel.sh on

Security reminder:
  - ONLY port ${HOME_AI_PORT} (auth-gated server/home-server.mjs) may be funneled.
  - NEVER funnel port 11434 (Ollama) or port 8889 (SigLIP 2).
EOF
  exit 0
fi

case "${cmd}" in
  on)
    echo "[tailscale] Enabling HTTPS Funnel for http://127.0.0.1:${HOME_AI_PORT} ONLY..."
    tailscale funnel --bg "http://127.0.0.1:${HOME_AI_PORT}"
    echo "[tailscale] Done. Check status:"
    tailscale funnel status || true
    ;;

  off)
    echo "[tailscale] Disabling Funnel on port ${HOME_AI_PORT}..."
    tailscale funnel reset
    tailscale funnel status || true
    ;;

  status)
    echo "[tailscale] Current Funnel status:"
    tailscale funnel status || true
    echo ""
    echo "[security] Verify ONLY port ${HOME_AI_PORT} is listed above (never 11434 or 8889)."
    ;;

  *)
    echo "Usage: $0 {on|off|status}"
    exit 1
    ;;
esac
