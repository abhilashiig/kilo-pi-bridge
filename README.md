# kilo-pi-bridge

Makes the [pi](https://github.com/earendil-works/pi) CLI a model provider in Kilo Code (7.x). Pick
**Pi › &lt;model&gt;** in Kilo's model picker and every message, with its attached files and images, goes to pi.
pi's thinking, steps and reply stream back as Kilo's own reply.

- **Conversation:** each Kilo chat is its own pi session, so pi remembers earlier messages.
- **Thinking level:** Kilo's variant picker sets pi's `--thinking`.
- **Usage:** Kilo's token and cost stats show everything pi used for the task, summed across pi's requests.
  The context bar shows that sum too, so it fills faster than pi's real context; pi compacts on its own.
- **Speed:** Kilo's t/s counts the whole task, including pi's command runs. The last line of each reply,
  e.g. `pi · 4 requests · 41.3 t/s`, is pi's real decode speed.

## Install

Needs Kilo Code 7.x in VS Code and pi on `PATH` with your models set up (`pi --list-models`).

```sh
git clone https://github.com/abhilashiig/kilo-pi-bridge.git ~/Projects/kilo-pi-bridge
~/Projects/kilo-pi-bridge/install.sh
```

Reload VS Code. The Pi models are read from pi when Kilo starts, so reload after adding models to pi.

## Check

`./check.sh` runs Kilo's CLI against a fake pi and checks the streamed reply, usage and session link.
