#!/bin/sh
# Links the plugin into Kilo's config, so edits here take effect after a VS Code reload.
set -e
# Run from a checkout, or piped from curl: then clone (or update) the repo and link from there.
if [ -f "$0" ] && [ -f "$(dirname "$0")/plugin/pi-bridge.ts" ]; then  # piped: $0 is "sh", not a file
  cd "$(dirname "$0")"
else
  command -v git >/dev/null || { echo "git is required"; exit 1; }
  DIR="${KILO_PI_BRIDGE_DIR:-$HOME/.local/share/kilo-pi-bridge}"
  if [ -d "$DIR/.git" ]; then git -C "$DIR" pull -q --ff-only; else git clone -q https://github.com/abhilashiig/kilo-pi-bridge.git "$DIR"; fi
  echo "kilo-pi-bridge in $DIR"
  cd "$DIR"
fi
K="${KILO_CONFIG_DIR:-$HOME/.config/kilo}"
mkdir -p "$K/plugin"
ln -sfn "$PWD/plugin/pi-bridge.ts" "$K/plugin/pi-bridge.ts"
echo "linked $K/plugin/pi-bridge.ts"
# Links left by the earlier agent-based version.
for f in "$K/pi-run.mjs" "$K/agent/pi.md"; do [ -L "$f" ] && unlink "$f" && echo "removed $f"; done
command -v pi >/dev/null || echo "warning: pi isn't on PATH; install it first"

# --no-telemetry: turn off VS Code's telemetry (Kilo follows it) and Kilo's own, backing up both files first.
if [ "$1" = "--no-telemetry" ]; then
  python3 - "$HOME/Library/Application Support/Code/User/settings.json" "$K/kilo.jsonc" <<'EOF'
import json, os, re, shutil, sys, time
vscode, kilo = sys.argv[1], sys.argv[2]
stamp = time.strftime("%Y%m%d%H%M%S")

def backup(path):
    if os.path.exists(path):
        shutil.copy2(path, f"{path}.bak-pi-bridge-{stamp}")

# VS Code settings may have comments, so edit the one line as text instead of re-serialising the file.
text = open(vscode).read() if os.path.exists(vscode) else "{\n}\n"
if re.search(r'"telemetry\.telemetryLevel"\s*:\s*"off"', text):
    print("VS Code telemetry: already off")
else:
    backup(vscode)
    if '"telemetry.telemetryLevel"' in text:
        text = re.sub(r'("telemetry\.telemetryLevel"\s*:\s*)"[^"]*"', r'\1"off"', text)
    else:
        text = text.replace("{", '{\n  "telemetry.telemetryLevel": "off",', 1)
    os.makedirs(os.path.dirname(vscode), exist_ok=True)
    open(vscode, "w").write(text)
    print("VS Code telemetry: off")

try:
    cfg = json.load(open(kilo)) if os.path.exists(kilo) else {}
except ValueError:
    sys.exit(f'Kilo config has comments; add "experimental": {{"openTelemetry": false}} to {kilo} by hand')
if cfg.get("experimental", {}).get("openTelemetry") is False:
    print("Kilo telemetry: already off")
else:
    backup(kilo)
    cfg.setdefault("experimental", {})["openTelemetry"] = False
    os.makedirs(os.path.dirname(kilo), exist_ok=True)
    json.dump(cfg, open(kilo, "w"), indent=2)
    print("Kilo telemetry: off")
EOF
fi
echo "Reload VS Code, then pick a Pi model in Kilo's model picker."
