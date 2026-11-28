# kilo-pi-bridge

Use the [pi](https://github.com/earendil-works/pi) coding agent from inside VS Code, through Kilo Code's chat.

## Why

pi is a capable coding agent, but it only runs in a terminal. Kilo Code has a good VS Code chat (attachments,
images, history, a model picker) but you may prefer pi's agent. This plugin joins the two: you chat in
Kilo, pi does the work, and Kilo's own model isn't involved at all.

## What it does

The plugin adds a **Pi** provider to Kilo. Every model pi knows appears in Kilo's model picker as
**Pi · &lt;model&gt;**. When one of them is selected:

- **Your message goes to pi as you typed it,** with attached files and images. Pasted images are saved to a
  temporary folder and passed as files.
- **pi's work streams live as Kilo's reply, in order.** Thinking and each step (`▶ read: …`, `▶ bash: …` with
  the output's last lines) appear in Reasoning blocks, pi's short comments between steps appear as text, and
  pi's answer streams in at the bottom.
- **pi remembers the conversation.** Each Kilo chat is its own pi session, so follow-ups work.
- **Kilo's thinking picker sets pi's thinking level** (off, minimal, low, medium, high, xhigh).
- **Kilo's token and cost stats show what pi used,** summed over every request pi made for the task.
  Prices come from pi's model config.
- **Each reply ends with pi's real decode speed,** e.g. `pi · 4 requests · 41.3 t/s`.
- **Kilo's stop button stops pi.**

pi edits files and runs commands itself, using its own tools and rules (it reads the project's `AGENTS.md`).
Kilo's agents, tools and approval settings don't apply to it.

## Requirements

- VS Code with Kilo Code 7.x
- pi installed and on `PATH`, with at least one model set up: `pi --list-models` should list it
- `git`, for the curl install

## Install

```sh
curl -fsSL https://raw.githubusercontent.com/abhilashiig/kilo-pi-bridge/main/install.sh | sh
```

This clones the repo to `~/.local/share/kilo-pi-bridge` (set `KILO_PI_BRIDGE_DIR` to change it) and links
`plugin/pi-bridge.ts` into `~/.config/kilo/plugin/`. Then reload VS Code (**Developer: Reload Window**).
Running the same command again updates it.

Or from a clone you keep yourself:

```sh
git clone https://github.com/abhilashiig/kilo-pi-bridge.git ~/Projects/kilo-pi-bridge
~/Projects/kilo-pi-bridge/install.sh
```

kilo-pi-bridge collects nothing and sends nothing anywhere: it only talks to pi on your computer. Kilo Code
and VS Code do send usage telemetry, and the installer can turn theirs off:

```sh
curl -fsSL https://raw.githubusercontent.com/abhilashiig/kilo-pi-bridge/main/install.sh | sh -s -- --no-telemetry
```

From a clone, run `./install.sh --no-telemetry` instead. It sets VS Code's `telemetry.telemetryLevel` to `off` (Kilo follows it) and
Kilo's own `experimental.openTelemetry` to `false`, backing up both files first.

To update a clone: `git pull`, then reload VS Code.

To uninstall: `unlink ~/.config/kilo/plugin/pi-bridge.ts`, then delete the clone
(`~/.local/share/kilo-pi-bridge` for the curl install) and reload VS Code.

## Use

1. Open Kilo's model picker and search **Pi ·**.
2. Pick a model, e.g. **Pi · Qwen3.8 Flash(blazux-vLLM)**. When pi has more than one provider, names end
   with the provider, e.g. **Pi · Qwen3.6 35B-A3B (openrouter)**. The agent (Code, Ask…) doesn't matter.
3. Chat as usual.

## Good to know

- **Context bar:** it shows the task's summed usage, so it fills faster than pi's real context. pi compacts
  its own context when needed.
- **Kilo's t/s:** Kilo counts the whole task, including time pi spends running commands, so its figure is
  low on long tasks. Use the speed on the reply's last line instead.
- **New pi models** show up after a VS Code reload. The list is read from pi when Kilo starts.
- **Chat titles** come from the chat's own model, in one quick call with no tools or project context. Kilo
  waits to name a chat until your second message, or a first message of 200+ characters.

## How it works

The plugin runs a small server on a random local port inside Kilo and registers it as the Pi provider. For
each chat request, it starts `pi --mode json` with the selected model, the Kilo session ID as pi's session,
and your message and files. It then translates pi's event stream into a streamed reply, adding the summed
usage at the end.

The server speaks the OpenAI Responses format rather than chat completions. Responses are made of separate
blocks that open and close, so each run of pi's text becomes its own block and the answer lands below pi's
steps. With chat completions, all text joins one block placed where pi first wrote something.

Kilo's title, summary and compaction requests skip the agent: they go to the chat's model in one plain
`pi -p` call with no tools, session or project files, and thinking off.

## Check

```sh
./check.sh
```

Runs Kilo's CLI against a fake pi and checks the order of the reply's blocks (the answer last, once), the
summed usage, the thinking level and the session link.

## License

MIT. See [LICENSE](LICENSE).
