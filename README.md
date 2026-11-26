# aiwrapped

Your year with AI, wrapped. One prompt, every tool, every account, and nothing leaves your machine.

![aiwrapped demo cards](docs/cards.png)

aiwrapped reads the chat history your AI tools already keep on your computer, counts it the same way every time, and prints a set of 1080x1920 story cards you can post. It makes no network requests.

## Make yours

Paste this into Claude Code, Codex, Cursor, or any agent that can run a command:

```text
Make my AI Wrapped. Run `npx -y aiwrapped@latest prompt` and follow it.
```

The agent lists what it found, asks which tools and accounts to include, then runs the CLI. You can also run it yourself:

```sh
npx aiwrapped scan                       # see what's on this machine
npx aiwrapped --roast --name you --open  # make the cards
```

Cards, a square total for X, a `share.txt` post, a `wrapped.json` with the numbers, and an `index.html` story viewer land in `./aiwrapped-<year>`.

Use more than one computer? Run it on each, copy the `wrapped.json` files to one place, and merge them:

```sh
npx aiwrapped merge laptop/wrapped.json desktop/wrapped.json --open
```

## What it reads

| Tool | Where | Notes |
| --- | --- | --- |
| Claude Code | `~/.claude/projects`, any `~/.claude-*` dir, `CLAUDE_CONFIG_DIR` | one source per config dir, so work and personal accounts both count |
| Codex | `~/.codex/sessions`, `archived_sessions`, any `~/.codex-*`, `CODEX_HOME` | token counts, models, `apply_patch` line counts |
| Cursor | `state.vscdb` in Cursor's global storage | composer chats and token counts |
| ChatGPT | the data export zip (Settings, Data controls, Export) | `--import chatgpt-export.zip` |
| Claude.ai | the data export zip (Settings, Privacy, Export data) | `--import claude-export.zip` |

Add extra locations with `--claude-dir`, `--codex-dir`, `--cursor-db` and `--import`, each repeatable.

### Several machines

Copy each other machine's logs into a folder, then pass the folder with `--include` (repeatable):

```bash
rsync -a -m \
  --exclude='/.claude* */' --exclude='/.codex* */' \
  --include='/.claude/' --include='/.claude[-_.]?*/' --include='/.claude*/projects/' --include='/.claude*/projects/**/' --include='/.claude*/projects/**.jsonl' \
  --include='/.codex/' --include='/.codex[-_.]?*/' --include='/.codex*/sessions/' --include='/.codex*/sessions/**/' --include='/.codex*/sessions/**/rollout-*.jsonl' --include='/.codex*/sessions/rollout-*.jsonl' \
  --include='/.codex*/archived_sessions/' --include='/.codex*/archived_sessions/**/' --include='/.codex*/archived_sessions/**/rollout-*.jsonl' --include='/.codex*/archived_sessions/rollout-*.jsonl' \
  --exclude='*' other-box: ./other-box/
npx aiwrapped --include ./other-box
```

That copies only the chat logs aiwrapped reads (Claude Code's `projects` and Codex's `sessions` from every `~/.claude*` and `~/.codex*` folder), and skips config files, keys, debug logs and history. The logs are your full chats, so anything you pasted into them comes along: keep the copy on your own machines and delete it when you're done. Everything is read in one pass, so a session copied to two machines counts once. Copied folders carry no account info, so they don't add accounts to your count. The recipe can also copy a few oddly named folders that aiwrapped then skips, and that's harmless. Cursor keeps its sign-in token in the same database as its chats, so leave it out. `npx aiwrapped merge` still joins `wrapped.json` files made on each machine.

## The cards

Cover, the receipts (days, tokens, cost at API list prices), your year as a punch card, prompts and words typed, peak hour, tool and account split, top models, lines of code your agents wrote, the vibe check, top projects, your classification, an optional roast, and a one-sheet summary.

`--hide-projects` keeps project names off the cards. `--roast` adds the incident report.

## How the numbers work

- A prompt is a message you typed. Tool results, slash commands, injected context and subagent traffic are skipped; messages one agent sent another are counted separately.
- Compute is an estimate: your token counts times public API list prices per model family. Subscriptions cost what they cost.
- Lines of code are lines added by your agents' Write, Edit and `apply_patch` calls.
- Dates use your machine's time zone (`--tz` to change it).
- The same history on the same day gives the same cards. Re-render a saved run exactly with `npx aiwrapped render aiwrapped-2026/wrapped.json`.
- If your logs start partway through the year, the cards say so ("oct 30 to nov 26, local logs only") instead of pretending it was the whole year. Claude Code deletes transcripts older than 30 days unless you raise `cleanupPeriodDays` in its settings, so set that now if you want a fuller recap next year.

## Privacy

The CLI runs locally in Node and makes no network requests. The viewer is a single offline HTML file with a Content-Security-Policy that blocks all network access. Prompt text never leaves the parser: only counts are kept, and account emails are masked in `scan` output.

If you run it through an agent, the agent sees what the CLI prints (the source list and the share text), the same as any other command it runs for you. Run `npx aiwrapped` yourself if you'd rather it didn't.

## Requirements

Node 22.13 or newer.

## License

MIT. Fonts (Big Shoulders Display, Instrument Serif, JetBrains Mono) are under the SIL Open Font License; see `assets/fonts`.
