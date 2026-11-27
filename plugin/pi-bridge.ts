// Passes the latest message, Kilo's current model and the message's files/images to pi-run,
// and gives pi-run commands a long timeout so pi isn't cut off mid-task.
import type { Plugin } from "@kilocode/plugin"
import { mkdtempSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { fileURLToPath } from "node:url"

const sessions = new Map<string, { model?: string; files: string[]; task: string }>()

function toPath(url: string, mime: string, name: string | undefined, dir: () => string): string | undefined {
  if (url.startsWith("file://")) return fileURLToPath(url)
  const m = url.match(/^data:[^;,]*(;base64)?,(.*)$/s)
  if (!m) return undefined
  const ext = mime.split("/")[1]?.replace(/[^a-z0-9]/gi, "") || "bin"
  const file = join(dir(), (name ?? "attachment").replace(/[^\w.-]/g, "_") + (name?.includes(".") ? "" : "." + ext))
  writeFileSync(file, m[1] ? Buffer.from(m[2], "base64") : decodeURIComponent(m[2]))
  return file
}

export const PiBridge: Plugin = async () => ({
  "chat.message": async (input, output) => {
    let tmp: string | undefined
    const dir = () => (tmp ??= mkdtempSync(join(tmpdir(), "pi-bridge-")))
    const files = output.parts
      .filter((p: any) => p.type === "file")
      .map((p: any) => toPath(p.url, p.mime ?? "", p.filename, dir))
      .filter((p): p is string => !!p)
    const model = input.model ? `${input.model.providerID}/${input.model.modelID}` : sessions.get(input.sessionID)?.model
    // What the user typed, without the file contents Kilo inlines for @-mentions (pi gets those files itself).
    const task = output.parts
      .filter((p: any) => p.type === "text" && !p.synthetic && !p.ignored)
      .map((p: any) => p.text)
      .join("\n")
    sessions.set(input.sessionID, { model, files, task })
  },
  // The Pi agent only runs one command, so its own model needn't reason.
  "chat.params": async (input, output) => {
    if (input.agent === "pi") output.options.reasoning = { effort: "none" }
  },
  "shell.env": async (input, output) => {
    const s = input.sessionID ? sessions.get(input.sessionID) : undefined
    if (!s) return
    if (s.model) output.env.PI_KILO_MODEL = s.model
    output.env.PI_KILO_FILES = s.files.join("\n")
    output.env.PI_KILO_TASK = s.task
  },
  "tool.execute.before": async (input, output) => {
    if (input.tool === "bash" && String(output.args?.command ?? "").includes("pi-run.mjs")) {
      output.args.timeout = 60 * 60 * 1000 // ponytail: 1 h cap per pi run; raise if tasks run longer
    }
  },
})
