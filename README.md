# kilo-pi-bridge

A **Pi** agent for Kilo Code (7.x) that hands each task, with its attached files and images, to the
[pi](https://github.com/earendil-works/pi) CLI and streams pi's work live in Kilo's chat.

## Install

Needs Kilo Code 7.x in VS Code, Node, and pi on `PATH` with your models set up (`pi --list-models`).

```sh
git clone https://github.com/abhilashiig/kilo-pi-bridge.git ~/Projects/kilo-pi-bridge
~/Projects/kilo-pi-bridge/install.sh
```

Reload VS Code and pick **Pi** in Kilo's agent picker.

## Models

- No model named in the message: pi uses Kilo's current model, or pi's default if pi doesn't have it.
- "Use model X": pi uses exactly X, or the run stops with the list of models pi has.

## Files

- `pi-run.mjs`: picks the model, runs pi and turns its event stream into readable lines.
  `node pi-run.mjs --self-check` tests the model rules.
- `plugin/pi-bridge.ts`: passes Kilo's model and the message's attachments to pi-run; gives pi runs a 1 h timeout.
- `agent/pi.md`: the Pi agent.
