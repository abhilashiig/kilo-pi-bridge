// Makes pi a model provider in Kilo: picking "Pi › <model>" sends each message, with its attachments, to the
// pi CLI and streams pi's thinking, steps and reply back as Kilo's own reply, with pi's summed token usage.
// Each Kilo chat maps to its own pi session, so pi keeps the conversation.
import type { Plugin } from "@kilocode/plugin"
import { execFile, spawn } from "node:child_process"
import { existsSync, mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs"
import { homedir, tmpdir } from "node:os"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { promisify } from "node:util"

type PiModel = {
  provider: string; id: string; name: string; context: number; output: number
  thinking: boolean; images: boolean; cost: { input: number; output: number; cacheRead: number }
}

const PROVIDER = "pi"
const LEVELS = ["off", "minimal", "low", "medium", "high", "xhigh"]
// Kilo's housekeeping agents: one plain model call through pi, not an agent run.
const UTILITY = new Set(["title", "summary", "compaction"])

const sessions = new Map<string, { task: string; files: string[]; variant?: string; model?: string }>()

function size(s: string) {
  const m = s.match(/^([\d.]+)([KM]?)$/)
  return m ? Math.round(+m[1] * (m[2] === "M" ? 1e6 : m[2] === "K" ? 1e3 : 1)) : 0
}

async function listModels(): Promise<PiModel[]> {
  const { stdout } = await promisify(execFile)("pi", ["--list-models"], { encoding: "utf8" })
  let config: any = {}
  try { config = JSON.parse(readFileSync(join(homedir(), ".pi/agent/models.json"), "utf8")) } catch {}
  return stdout.split("\n").slice(1).map((l) => l.trim().split(/\s+/)).filter((c) => c.length >= 6).map(
    ([provider, id, ctx, out, thinking, images]) => {
      const c = config.providers?.[provider]?.models?.find((m: any) => m.id === id) ?? {}
      return {
        provider, id, name: c.name ?? id,
        context: c.contextWindow ?? size(ctx), output: c.maxTokens ?? size(out),
        thinking: thinking === "yes", images: images === "yes",
        cost: { input: c.cost?.input ?? 0, output: c.cost?.output ?? 0, cacheRead: c.cost?.cacheRead ?? 0 },
      }
    },
  )
}

// Kilo model key: the plain id, or provider/id when two pi providers share an id.
const keyOf = (m: PiModel, all: PiModel[]) => (all.filter((o) => o.id === m.id).length > 1 ? `${m.provider}/${m.id}` : m.id)

function toPath(url: string, mime: string, name: string | undefined, dir: () => string): string | undefined {
  if (url.startsWith("file://")) return fileURLToPath(url)
  const m = url.match(/^data:[^;,]*(;base64)?,(.*)$/s)
  if (!m) return undefined
  const ext = mime.split("/")[1]?.replace(/[^a-z0-9]/gi, "") || "bin"
  const file = join(dir(), (name ?? "attachment").replace(/[^\w.-]/g, "_") + (name?.includes(".") ? "" : "." + ext))
  writeFileSync(file, m[1] ? Buffer.from(m[2], "base64") : decodeURIComponent(m[2]))
  return file
}

const short = (s: unknown, n = 160) => {
  const t = String(s ?? "").replace(/\s+/g, " ").trim()
  return t.length > n ? t.slice(0, n) + "…" : t
}
const resultText = (r: any) => (r?.content ?? []).filter((c: any) => c.type === "text").map((c: any) => c.text).join("\n")

/** Turns pi's JSON events into Kilo reasoning/content text and tallies usage and decode speed. */
function translator(now = () => Date.now()) {
  const usage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }
  let requests = 0, decodeMs = 0, decodeTokens = 0, firstDelta = 0
  let failed = ""
  // `boundary` ends the current text block, so pi's next text starts a new block below its later steps.
  const step = (ev: any): { reasoning?: string; content?: string; boundary?: boolean } => {
    const u = ev.assistantMessageEvent
    switch (ev.type) {
      case "message_update":
        if (u?.type?.endsWith("_delta") && !firstDelta) firstDelta = now()
        if (u?.type === "text_delta") return { content: u.delta }
        if (u?.type === "thinking_delta") return { reasoning: u.delta }
        if (u?.type === "toolcall_start") return { boundary: true }
        return {}
      case "message_end": {
        const m = ev.message
        if (m?.role !== "assistant") return {}
        requests++
        const us = m.usage ?? {}
        usage.input += us.input ?? 0; usage.output += us.output ?? 0
        usage.cacheRead += us.cacheRead ?? 0; usage.cacheWrite += us.cacheWrite ?? 0
        if (firstDelta && us.output) { decodeMs += now() - firstDelta; decodeTokens += us.output }
        firstDelta = 0
        if (m.stopReason === "error" || m.stopReason === "aborted") {
          failed = m.errorMessage ?? m.stopReason
          return { content: `\n\n**pi ${m.stopReason}:** ${failed}`, boundary: true }
        }
        return m.stopReason === "toolUse" ? { boundary: true } : {}
      }
      case "tool_execution_start": {
        const a = ev.args ?? {}
        const target = a.command ?? a.path ?? a.file_path ?? a.pattern ?? a.query
        return { reasoning: `\n\n▶ ${ev.toolName}${target ? ": " + short(target) : ""}\n` }
      }
      case "tool_execution_end": {
        const text = resultText(ev.result)
        if (ev.isError) return { reasoning: `  ✗ ${short(text, 400)}\n` }
        if (ev.toolName === "bash" && text.trim()) {
          const lines = text.trimEnd().split("\n")
          return { reasoning: lines.slice(-15).map((l) => "  " + l).join("\n") + "\n" }
        }
        return {}
      }
      case "auto_retry_start": return { reasoning: `\n· retrying (attempt ${ev.attempt}/${ev.maxAttempts}): ${short(ev.errorMessage)}\n` }
      case "compaction_start": return { reasoning: "\n· compacting context…\n" }
      default: return {}
    }
  }
  const footer = () => {
    const speed = decodeMs > 0 ? ` · ${(decodeTokens * 1000 / decodeMs).toFixed(1)} t/s` : ""
    return requests ? `\n\n_pi · ${requests} request${requests === 1 ? "" : "s"}${speed}_` : ""
  }
  // Summed over the whole task, so Kilo's totals and cost match what pi used.
  const openaiUsage = () => ({
    input_tokens: usage.input + usage.cacheRead + usage.cacheWrite,
    input_tokens_details: { cached_tokens: usage.cacheRead },
    output_tokens: usage.output,
    output_tokens_details: { reasoning_tokens: 0 },
    total_tokens: usage.input + usage.cacheRead + usage.cacheWrite + usage.output,
  })
  return { step, footer, openaiUsage, failed: () => failed }
}

type Out = { reasoning?: string; content?: string; boundary?: boolean }

// OpenAI Responses-format stream. Unlike chat completions, a reply is a list of items that open and close, so
// each run of pi's text becomes its own text block in Kilo, in order: the final answer streams live at the
// bottom instead of being appended to the first text block above pi's later steps.
function sse(model: string, run: (send: (o: Out) => void) => Promise<object | undefined>, signal: AbortSignal) {
  const enc = new TextEncoder()
  const respId = "resp_pi" + Date.now()
  let seq = 0, n = 0
  let cur: { type: "reasoning" | "message"; id: string; index: number; text: string } | undefined
  return new Response(new ReadableStream({
    async start(ctrl) {
      const write = (s: string) => { try { ctrl.enqueue(enc.encode(s)) } catch {} }
      const emit = (type: string, data: object) =>
        write(`event: ${type}\ndata: ${JSON.stringify({ type, sequence_number: seq++, ...data })}\n\n`)
      const item = (c: NonNullable<typeof cur>) => c.type === "message"
        ? { type: "message", id: c.id, status: "completed", role: "assistant",
            content: [{ type: "output_text", text: c.text, annotations: [] }] }
        : { type: "reasoning", id: c.id, summary: [{ type: "summary_text", text: c.text }], encrypted_content: null }
      const close = () => {
        if (!cur) return
        emit("response.output_item.done", { output_index: cur.index, item: item(cur) })
        cur = undefined
      }
      const add = (type: "reasoning" | "message", delta: string) => {
        if (cur?.type !== type) {
          close()
          cur = { type, id: (type === "message" ? "msg_" : "rs_") + respId + "_" + n, index: n++, text: "" }
          emit("response.output_item.added", { output_index: cur.index,
            item: type === "message" ? { type, id: cur.id, status: "in_progress", role: "assistant", content: [] }
              : { type, id: cur.id, summary: [], encrypted_content: null } })
        }
        cur.text += delta
        if (type === "message") {
          emit("response.output_text.delta", { item_id: cur.id, output_index: cur.index, content_index: 0, delta, logprobs: [] })
        } else {
          emit("response.reasoning_summary_text.delta", { item_id: cur.id, output_index: cur.index, summary_index: 0, delta })
        }
      }
      const send = (o: Out) => {
        if (o.reasoning) add("reasoning", o.reasoning)
        if (o.content) add("message", o.content)
        if (o.boundary && cur?.type === "message") close()
      }
      const created = Math.floor(Date.now() / 1000)
      emit("response.created", { response: { id: respId, object: "response", created_at: created, model, status: "in_progress", output: [] } })
      const ping = setInterval(() => write(": ping\n\n"), 10_000) // keeps the stream alive while pi runs a long command
      let usage: object | undefined
      try {
        usage = await run(send)
      } catch (e: any) {
        send({ content: `\n\n**pi bridge error:** ${e?.message ?? e}` })
      }
      clearInterval(ping)
      close()
      emit("response.completed", { response: { id: respId, object: "response", created_at: created, model, status: "completed",
        incomplete_details: null, output: [], usage: usage ?? { input_tokens: 0, output_tokens: 0, total_tokens: 0 } } })
      if (!signal.aborted) ctrl.close()
    },
  }), { headers: { "content-type": "text/event-stream", "cache-control": "no-cache" } })
}

// Responses-format request body → system text and a plain transcript.
function flatten(body: any) {
  const text = (c: any) => typeof c === "string" ? c : (c ?? []).map((x: any) => x.text ?? "").join("")
  const system: string[] = body.instructions ? [body.instructions] : []
  const turns: string[] = []
  for (const it of body.input ?? []) {
    if (it.role === "system" || it.role === "developer") system.push(text(it.content))
    else if (it.role) turns.push(`${it.role === "assistant" ? "Assistant" : "User"}: ${text(it.content)}`)
  }
  return { system: system.join("\n\n"), prompt: turns.join("\n\n") }
}

// Titles, summaries and compaction: one request to the model, with no tools, session or project context.
function runPlain(m: PiModel, body: any, cwd: string, signal: AbortSignal, send: (o: Out) => void) {
  return new Promise<undefined>((resolve, reject) => {
    const { system, prompt } = flatten(body)
    const args = ["-p", "--no-session", "--no-tools", "--no-extensions", "--no-skills", "--no-prompt-templates",
      "--no-context-files", "--no-mcp", "--provider", m.provider, "--model", m.id]
    if (m.thinking) args.push("--thinking", "off")
    if (system) args.push("--system-prompt", system)
    args.push("--", prompt || "Hello")
    const child = spawn("pi", args, { cwd, stdio: ["ignore", "pipe", "pipe"] })
    signal.addEventListener("abort", () => child.kill("SIGTERM"))
    let out = "", err = ""
    child.stdout.setEncoding("utf8").on("data", (s) => { out += s })
    child.stderr.setEncoding("utf8").on("data", (s) => { err = (err + s).slice(-1000) })
    child.on("error", (e) => reject(new Error(`couldn't start pi: ${e.message}`)))
    child.on("close", (code) => code ? reject(new Error(short(err, 500) || `pi exited with code ${code}`))
      : (send({ content: out.trim() }), resolve(undefined)))
  })
}

function runPi(m: PiModel, sessionID: string, task: string, files: string[], thinking: string | undefined,
  cwd: string, signal: AbortSignal, send: (o: Out) => void) {
  return new Promise<object>((resolve, reject) => {
    const attach = files.filter((f) => existsSync(f) && statSync(f).isFile())
    if (!task) task = attach.length ? "See the attached file(s)." : "Hello"
    if (task.startsWith("@")) task = "Task: " + task // pi would read a leading @ as a file
    const args = ["--mode", "json", "--provider", m.provider, "--model", m.id, "--session-id", sessionID,
      // Without this, models guess their own identity (often "Claude").
      "--append-system-prompt", `You are running on the model ${m.name} (${m.provider}/${m.id}).`]
    if (thinking) args.push("--thinking", thinking)
    args.push("--", ...attach.map((f) => "@" + f), task)
    const child = spawn("pi", args, { cwd, stdio: ["ignore", "pipe", "pipe"] })
    signal.addEventListener("abort", () => child.kill("SIGTERM"))
    const t = translator()
    let stderr = ""
    child.stderr.setEncoding("utf8").on("data", (s) => { stderr = (stderr + s).slice(-2000) })
    // JSONL framed on LF only (pi's docs: readline also splits on U+2028/9, which is wrong here).
    let buf = ""
    child.stdout.setEncoding("utf8").on("data", (chunk: string) => {
      buf += chunk
      let i
      while ((i = buf.indexOf("\n")) >= 0) {
        const rec = buf.slice(0, i).replace(/\r$/, "")
        buf = buf.slice(i + 1)
        if (!rec) continue
        let ev
        try { ev = JSON.parse(rec) } catch { continue }
        send(t.step(ev))
      }
    })
    child.on("error", (e) => reject(new Error(`couldn't start pi: ${e.message}`)))
    child.on("close", (code) => {
      if (code && !signal.aborted) send({ content: `\n\n**pi exited with code ${code}.** ${short(stderr, 1500)}` })
      send({ content: t.footer() })
      resolve(t.openaiUsage())
    })
  })
}

export const PiBridge: Plugin = async ({ directory }) => {
  let models: PiModel[] = []
  try { models = await listModels() } catch {}
  const byKey = new Map(models.map((m) => [keyOf(m, models), m]))

  // ponytail: one server per Kilo instance on a random port; Bun.serve is fine since Kilo runs plugins in Bun.
  const server = (globalThis as any).Bun.serve({
    hostname: "127.0.0.1", port: 0, idleTimeout: 0,
    async fetch(req: Request) {
      const path = new URL(req.url).pathname
      if (path.endsWith("/models")) return Response.json({ object: "list", data: [...byKey.keys()].map((id) => ({ id, object: "model" })) })
      if (!path.endsWith("/responses")) return new Response("not found", { status: 404 })
      const body: any = await req.json()
      const session = req.headers.get("x-pi-session") ?? ""
      const agent = req.headers.get("x-pi-agent") ?? ""
      const s = sessions.get(session)
      const m = byKey.get(body.model)
      if (!m) return sse(body.model, async (send) => { send({ content: `Model "${body.model}" isn't available in pi.` }); return undefined }, req.signal)
      if (UTILITY.has(agent)) {
        // Kilo may pick a "small" model for these; use the model the chat is on (title requests use "title-<id>").
        const chat = sessions.get(session.replace(/^title-/, ""))?.model
        const use = (chat && byKey.get(chat)) || m
        return sse(use.id, (send) => runPlain(use, body, directory, req.signal, send), req.signal)
      }
      if (!s) return sse(body.model, async (send) => { send({ content: "pi bridge: this message wasn't recorded; send it again." }); return undefined }, req.signal)
      // Kilo's variant picker; the OpenAI SDK may drop reasoning.effort for model ids it doesn't know.
      const level = s.variant ?? body.reasoning?.effort
      const effort = level === "none" ? "off" : level
      return sse(body.model, (send) => runPi(m, session, s.task, s.files,
        LEVELS.includes(effort) ? effort : undefined, directory, req.signal, send), req.signal)
    },
  })
  server.unref?.()

  return {
    config: async (cfg: any) => {
      if (!models.length) return
      cfg.provider ??= {}
      cfg.provider[PROVIDER] = {
        name: "Pi",
        npm: "@ai-sdk/openai",
        options: { baseURL: `http://127.0.0.1:${server.port}/v1`, apiKey: "pi", timeout: false },
        models: Object.fromEntries(models.map((m) => [keyOf(m, models), {
          // "Pi · " keeps them findable and distinct from the same models under their own provider.
          // With more than one pi provider, the provider is named too, e.g. "Pi · Qwen3.6 35B-A3B (openrouter)".
          name: `Pi · ${m.name}` + (new Set(models.map((o) => o.provider)).size > 1 ? ` (${m.provider})` : ""),
          attachment: m.images,
          reasoning: m.thinking,
          // pi brings its own tools and ignores Kilo's; true avoids Kilo's "no tool support" warning.
          tool_call: true,
          limit: { context: m.context, output: m.output },
          cost: { input: m.cost.input, output: m.cost.output, cache_read: m.cost.cacheRead },
          modalities: { input: m.images ? ["text", "image"] : ["text"], output: ["text"] },
          ...(m.thinking ? { variants: Object.fromEntries(LEVELS.map((l) => [l, { reasoningEffort: l }])) } : {}),
        }])),
      }
    },
    "chat.message": async (input, output) => {
      let tmp: string | undefined
      const dir = () => (tmp ??= mkdtempSync(join(tmpdir(), "pi-bridge-")))
      const files = output.parts
        .filter((p: any) => p.type === "file")
        .map((p: any) => toPath(p.url, p.mime ?? "", p.filename, dir))
        .filter((p): p is string => !!p)
      // What the user typed, without the file contents Kilo inlines for @-mentions (pi reads those files itself).
      const task = output.parts
        .filter((p: any) => p.type === "text" && !p.synthetic && !p.ignored)
        .map((p: any) => p.text)
        .join("\n")
        .trim()
      sessions.set(input.sessionID, { task, files, variant: input.variant,
        model: input.model?.providerID === PROVIDER ? input.model.modelID : undefined })
    },
    "chat.headers": async (input, output) => {
      if (input.model.providerID !== PROVIDER) return
      output.headers["x-pi-session"] = input.sessionID
      output.headers["x-pi-agent"] = input.agent
    },
  }
}
