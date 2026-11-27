#!/bin/sh
# Links the bridge into Kilo's config, so edits here take effect after a VS Code reload.
set -e
cd "$(dirname "$0")"
K="${KILO_CONFIG_DIR:-$HOME/.config/kilo}"
for f in pi-run.mjs plugin/pi-bridge.ts agent/pi.md; do
  mkdir -p "$K/$(dirname "$f")"
  ln -sfn "$PWD/$f" "$K/$f"
  echo "linked $K/$f"
done
command -v pi >/dev/null || echo "warning: pi isn't on PATH; install it before using the Pi agent"
node pi-run.mjs --self-check
echo "Reload VS Code, then pick Pi in Kilo's agent picker."
