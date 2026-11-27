#!/usr/bin/env node
// Runs one task through the pi CLI and streams its work as readable lines.
// Usage: pi-run.mjs [--model <provider/id|id>] [@file ...] [task]   (task may also come on stdin)
// Env from the Kilo pi-bridge plugin: PI_KILO_TASK (the user's message), PI_KILO_MODEL (provider/id),
// PI_KILO_FILES (newline-separated paths).
import { spawn, execFileSync } from "node:child_process";
import { existsSync, statSync } from "node:fs";

// Returns { args, note } or throws when an explicitly requested model isn't in pi.
export function resolveModel(models, explicit, kilo) {
  const find = (want) => {
    const exact = models.filter((m) => `${m.provider}/${m.id}` === want);
    if (exact.length) return exact;
    return models.filter((m) => m.id === want);
  };
  const flags = (m) => ["--provider", m.provider, "--model", m.id];
  if (explicit) {
    const hit = find(explicit);
    if (hit.length === 1) return { args: flags(hit[0]), note: `model ${hit[0].provider}/${hit[0].id}` };
    if (hit.length > 1) throw new Error(`Model "${explicit}" is offered by several pi providers (${hit.map((m) => m.provider).join(", ")}). Pass it as provider/model.`);
    throw new Error(`Model "${explicit}" isn't available in pi.\nAvailable: ${models.map((m) => `${m.provider}/${m.id}`).join(", ") || "none"}`);
  }
  if (kilo) {
    const hit = find(kilo);
    if (hit.length === 1) return { args: flags(hit[0]), note: `model ${hit[0].provider}/${hit[0].id} (same as Kilo)` };
    return { args: [], note: `Kilo's model ${kilo} isn't in pi, using pi's default model` };
  }
  return { args: [], note: "using pi's default model" };
}

function listModels() {
  const out = execFileSync("pi", ["--list-models"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
  return out.split("\n").slice(1).map((l) => l.trim().split(/\s+/)).filter((c) => c.length >= 2).map(([provider, id]) => ({ provider, id }));
}

function selfCheck() {
  const ms = [{ provider: "spark", id: "qwen" }, { provider: "spark", id: "arete" }, { provider: "other", id: "arete" }];
  const eq = (a, b) => { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${JSON.stringify(a)} != ${JSON.stringify(b)}`); };
  eq(resolveModel(ms, "qwen", null).args, ["--provider", "spark", "--model", "qwen"]);
  eq(resolveModel(ms, "other/arete", null).args, ["--provider", "other", "--model", "arete"]);
  eq(resolveModel(ms, null, "spark/qwen").args, ["--provider", "spark", "--model", "qwen"]);
  eq(resolveModel(ms, null, "kilo/gpt").args, []);
  eq(resolveModel(ms, null, null).args, []);
  for (const bad of ["qwe", "arete", "nope/qwen"]) {
    let threw = false;
    try { resolveModel(ms, bad, null); } catch { threw = true; }
    if (!threw) throw new Error(`expected "${bad}" to be rejected`);
  }
  console.log("pi-run self-check ok");
}

const short = (s, n = 160) => { s = String(s ?? "").replace(/\s+/g, " ").trim(); return s.length > n ? s.slice(0, n) + "…" : s; };
const resultText = (r) => (r?.content ?? []).filter((c) => c.type === "text").map((c) => c.text).join("\n");

function describeTool(name, a = {}) {
  const target = a.command ?? a.path ?? a.file_path ?? a.pattern ?? a.query;
  return `▶ ${name}${target ? ": " + short(target) : ""}`;
}

async function main() {
  const argv = process.argv.slice(2);
  if (argv[0] === "--self-check") return selfCheck();

  let explicit = null;
  const files = [];
  const words = [];
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--model") explicit = argv[++i];
    else if (argv[i].startsWith("@")) files.push(argv[i].slice(1));
    else words.push(argv[i]);
  }
  // The task: arguments, else the user's message from the Kilo plugin, else stdin.
  let task = words.join(" ") || process.env.PI_KILO_TASK || "";
  if (!task && !process.stdin.isTTY) {
    for await (const chunk of process.stdin) task += chunk;
  }
  task = task.trim();
  if (!task) { console.error("pi-run: no task given"); process.exit(2); }
  if (task.startsWith("@")) task = "Task: " + task; // pi would read a leading @ as a file

  for (const f of (process.env.PI_KILO_FILES ?? "").split("\n")) if (f) files.push(f);
  const attach = [...new Set(files)].filter((f) => existsSync(f) && statSync(f).isFile());

  let model;
  try {
    model = resolveModel(listModels(), explicit, process.env.PI_KILO_MODEL || null);
  } catch (e) {
    console.error(`✗ ${e.message}`);
    process.exit(2);
  }
  console.log(`pi · ${model.note}${attach.length ? ` · ${attach.length} file(s)` : ""}`);

  const child = spawn("pi", ["--mode", "json", ...model.args, "--", ...attach.map((f) => "@" + f), task], {
    stdio: ["ignore", "pipe", "inherit"],
  });
  for (const sig of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(sig, () => child.kill(sig));

  let failed = false;
  let midLine = false;
  const line = (s) => { process.stdout.write((midLine ? "\n" : "") + s + "\n"); midLine = false; };

  const handle = (ev) => {
    const u = ev.assistantMessageEvent;
    switch (ev.type) {
      case "message_update":
        if (u?.type === "text_delta") { process.stdout.write(u.delta); midLine = !u.delta.endsWith("\n"); }
        else if (u?.type === "thinking_start") { line("· thinking"); process.stdout.write("  "); midLine = true; }
        else if (u?.type === "thinking_delta") { process.stdout.write(u.delta.replace(/\n/g, "\n  ")); midLine = true; }
        else if (u?.type === "thinking_end" && midLine) { process.stdout.write("\n"); midLine = false; }
        break;
      case "message_end":
        if (ev.message?.role === "assistant" && ["error", "aborted"].includes(ev.message.stopReason)) {
          failed = true;
          line(`✗ ${ev.message.stopReason}: ${ev.message.errorMessage ?? ""}`);
        }
        break;
      case "tool_execution_start":
        line(describeTool(ev.toolName, ev.args));
        break;
      case "tool_execution_end": {
        const text = resultText(ev.result);
        if (ev.isError) line(`  ✗ ${short(text, 400)}`);
        else if (ev.toolName === "bash" && text.trim()) {
          const lines = text.trimEnd().split("\n");
          line(lines.slice(-15).map((l) => "  " + l).join("\n") + (lines.length > 15 ? `\n  … ${lines.length - 15} earlier lines` : ""));
        }
        break;
      }
      case "auto_retry_start": line(`· retrying (attempt ${ev.attempt}/${ev.maxAttempts}): ${short(ev.errorMessage)}`); break;
      case "compaction_start": line("· compacting context…"); break;
      case "agent_settled": line(ev.aborted ? "✗ pi was stopped" : "✓ pi finished"); if (ev.aborted) failed = true; break;
    }
  };

  // JSONL framed on LF only (pi's docs: readline also splits on U+2028/9, which is wrong here).
  let buf = "";
  child.stdout.setEncoding("utf8");
  child.stdout.on("data", (chunk) => {
    buf += chunk;
    let i;
    while ((i = buf.indexOf("\n")) >= 0) {
      const rec = buf.slice(0, i).replace(/\r$/, "");
      buf = buf.slice(i + 1);
      if (!rec) continue;
      try { handle(JSON.parse(rec)); } catch { line(rec); }
    }
  });

  const code = await new Promise((r) => child.on("close", (c) => r(c ?? 1)));
  process.exit(code || (failed ? 1 : 0));
}

main();
