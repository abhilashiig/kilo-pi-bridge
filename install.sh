#!/bin/sh
# Links the plugin into Kilo's config, so edits here take effect after a VS Code reload.
set -e
cd "$(dirname "$0")"
K="${KILO_CONFIG_DIR:-$HOME/.config/kilo}"
mkdir -p "$K/plugin"
ln -sfn "$PWD/plugin/pi-bridge.ts" "$K/plugin/pi-bridge.ts"
echo "linked $K/plugin/pi-bridge.ts"
# Links left by the earlier agent-based version.
for f in "$K/pi-run.mjs" "$K/agent/pi.md"; do [ -L "$f" ] && unlink "$f" && echo "removed $f"; done
command -v pi >/dev/null || echo "warning: pi isn't on PATH; install it first"
echo "Reload VS Code, then pick a Pi model in Kilo's model picker."
