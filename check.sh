#!/bin/sh
# End-to-end check: runs Kilo's CLI against a fake pi and asserts what Kilo receives.
set -e
KILO="${KILO:-$(ls -d "$HOME"/.vscode/extensions/kilocode.kilo-code-*/bin/kilo | tail -1)}"
T="$(mktemp -d)"
trap 'rm -rf "$T"' EXIT
mkdir -p "$T/bin" "$T/proj"
cat > "$T/bin/pi" <<'EOF'
#!/bin/sh
if [ "$1" = "--list-models" ]; then echo "provider model context max-out thinking images"; echo "fake m1 100K 8K yes yes"; exit 0; fi
echo "$@" >> "$(dirname "$0")/../args.log"
echo '{"type":"message_update","assistantMessageEvent":{"type":"thinking_delta","delta":"Thinking."}}'
echo '{"type":"message_update","assistantMessageEvent":{"type":"text_delta","delta":"Let me look."}}'
echo '{"type":"message_update","assistantMessageEvent":{"type":"toolcall_start","id":"c1","toolName":"read"}}'
echo '{"type":"tool_execution_start","toolName":"read","args":{"path":"a.txt"}}'
echo '{"type":"message_end","message":{"role":"assistant","stopReason":"toolUse","usage":{"input":100,"output":20,"cacheRead":1000}}}'
echo '{"type":"message_update","assistantMessageEvent":{"type":"text_delta","delta":"Done."}}'
echo '{"type":"message_end","message":{"role":"assistant","stopReason":"stop","usage":{"input":50,"output":10,"cacheRead":1100}}}'
EOF
chmod +x "$T/bin/pi"
cd "$T/proj"
PATH="$T/bin:$PATH" "$KILO" run -m pi/m1 --format json --thinking "Say hi" > "$T/out.jsonl" 2>&1
python3 - "$T" <<'EOF'
import json, sys
t = sys.argv[1]
parts = [json.loads(l).get("part", {}) for l in open(f"{t}/out.jsonl") if l.startswith("{")]
text = "".join(p.get("text", "") for p in parts if p.get("type") == "text")
reasoning = "".join(p.get("text", "") for p in parts if p.get("type") == "reasoning")
tokens = next(p["tokens"] for p in parts if p.get("type") == "step-finish")
args = open(f"{t}/args.log").read().splitlines()
assert text.startswith("Done.") and "pi · 2 requests" in text, text
assert "Thinking." in reasoning and "Let me look." in reasoning and "▶ read: a.txt" in reasoning, reasoning
assert (tokens["input"], tokens["output"], tokens["cache"]["read"]) == (150, 30, 2100), tokens
assert len(args) == 1 and "--session-id ses_" in args[0] and "running on the model m1 (fake/m1)" in args[0] and "Say hi" in args[0].split(" -- ")[-1], args  # kilo run quotes multi-word messages
print("kilo-pi-bridge check ok")
EOF
