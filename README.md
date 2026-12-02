# aiwrap

Your year with AI, wrapped. One prompt, every tool, every account, and nothing leaves your machine.

![aiwrap demo cards](docs/cards.png)

aiwrap reads the chat history your AI tools already keep on your computer, counts it the same way every time, and prints a set of 1080x1920 story cards you can post. It makes no network requests.

## Make yours

Paste this into Claude Code, Codex, Cursor, or any agent that can run a command:

```text
Make my AI Wrapped. Run `npx -y aiwrap@latest prompt` and follow it.
```

The agent lists what it found, asks which tools and accounts to include, then runs the CLI. You can also run it yourself:

```sh
npx aiwrap scan                       # see what's on this machine
npx aiwrap --roast --name you --open  # make the cards
```

Everything lands in `./aiwrap-<year>`:

- the story cards as PNGs, plus square cards for X
- `index.html`, an animated story you open in a browser. It plays like a stories feed: numbers count up, charts draw in, hold to pause, tap or use the arrow keys to skip. From there you can save any card, grab the square cards for X from the card grid, copy the post, or export a video. It works offline.
- `wrapped.mp4`, an 18-second vertical video of the best cards, made when [ffmpeg](https://ffmpeg.org) is installed. Pass `--no-video` to skip it.
- `share.txt`, a post ready to paste, and `wrapped.json` with the numbers

Use more than one computer? Run it on each, copy the `wrapped.json` files to one place, and merge them:

```sh
npx aiwrap merge laptop/wrapped.json desktop/wrapped.json --open
```

## What it reads

| Tool | Where | Notes |
| --- | --- | --- |
| Claude Code | `~/.claude/projects`, any `~/.claude-*` dir, `CLAUDE_CONFIG_DIR` | one source per config dir, so work and personal accounts both count |
| Codex | `~/.codex/sessions`, `archived_sessions`, any `~/.codex-*`, `CODEX_HOME` | token counts, models, `apply_patch` line counts |
| Cursor | `state.vscdb` in Cursor's global storage | composer chats and token counts |
| ChatGPT | the data export zip (Settings, Data controls, Export) | `--import chatgpt-export.zip` |
| Claude.ai | the data export zip (Settings, Privacy, Export data) | `--import claude-export.zip` |
| Mistral Vibe | `~/.vibe/logs/session/unified`, `VIBE_HOME` | sessions, token counts, models, tool calls and file edits |

Add extra locations with `--claude-dir`, `--codex-dir`, `--cursor-db`, `--vibe-dir` and `--import`, each repeatable.

### Several machines

Copy each other machine's logs into a folder, then pass the folder with `--include` (repeatable):

```bash
rsync -a -m \
  --exclude='/.claude* */' --exclude='/.codex* */' \
  --include='/.claude/' --include='/.claude[-_.]?*/' --include='/.claude*/projects/' --include='/.claude*/projects/**/' --include='/.claude*/projects/**.jsonl' \
  --include='/.codex/' --include='/.codex[-_.]?*/' --include='/.codex*/sessions/' --include='/.codex*/sessions/**/' --include='/.codex*/sessions/**/rollout-*.jsonl' --include='/.codex*/sessions/rollout-*.jsonl' \
  --include='/.codex*/archived_sessions/' --include='/.codex*/archived_sessions/**/' --include='/.codex*/archived_sessions/**/rollout-*.jsonl' --include='/.codex*/archived_sessions/rollout-*.jsonl' \
  --exclude='*' other-box: ./other-box/
npx aiwrap --include ./other-box
```

That copies only the chat logs aiwrap reads (Claude Code's `projects` and Codex's `sessions` from every `~/.claude*` and `~/.codex*` folder), and skips config files, keys, debug logs and history. The logs are your full chats, so anything you pasted into them comes along: keep the copy on your own machines and delete it when you're done. Everything is read in one pass, so a session copied to two machines counts once. Copied folders carry no account info, so they don't add accounts to your count. The recipe can also copy a few oddly named folders that aiwrap then skips, and that's harmless. Cursor keeps its sign-in token in the same database as its chats, so leave it out. `npx aiwrap merge` still joins `wrapped.json` files made on each machine.

## The cards

Cover, the receipts (sessions, tokens, cost at API list prices), your active days with your peak day and busiest weekday, prompts and words typed, peak hour, tool split, top models, lines of code your agents wrote, the vibe check, top projects, your class, an optional roast, and a one-sheet summary.

`--hide-projects` keeps project names off the cards. `--roast` adds an off-the-record roast built from stats no other card shows. `--no-video` skips `wrapped.mp4`.

## How the numbers work

- A prompt is a message you typed. Tool results, slash commands, injected context and subagent traffic are skipped; messages one agent sent another are counted separately.
- Compute is an estimate: your token counts times public API list prices per model family. Subscriptions cost what they cost.
- Lines of code are lines added by your agents' Write, Edit and `apply_patch` calls.
- Dates use your machine's time zone (`--tz` to change it).
- The same history on the same day gives the same cards. Re-render a saved run exactly with `npx aiwrap render aiwrap-2026/wrapped.json`.
- If your logs start partway through the year, the cards say so ("oct 30 to nov 26, local logs only") instead of pretending it was the whole year. Claude Code deletes transcripts older than 30 days unless you raise `cleanupPeriodDays` in its settings, so set that now if you want a fuller recap next year.

## Privacy

The CLI runs locally in Node and makes no network requests. `wrapped.mp4` is made by your own ffmpeg, also locally. The viewer is a single offline HTML file with a Content-Security-Policy that blocks all network access, and its video export records in the browser. Prompt text never leaves the parser: only counts are kept, and account emails are masked in `scan` output.

If you run it through an agent, the agent sees what the CLI prints (the source list and the share text), the same as any other command it runs for you. Run `npx aiwrap` yourself if you'd rather it didn't.

## Requirements

Node 22.13 or newer. ffmpeg is optional, for `wrapped.mp4`.

## License

MIT. The Inter and Inter Display fonts are under the SIL Open Font License; see `assets/fonts/OFL-Inter.txt`. The fallback emoji graphics in `assets/emoji/` are from [Twemoji](https://github.com/jdecked/twemoji) under CC-BY 4.0; see `assets/emoji/LICENSE-Twemoji.txt`.

On macOS, aiwrap draws the emoji from the Apple Color Emoji font already installed on your Mac, so no Apple artwork ships in this package. Set `AIWRAP_EMOJI_FONT=none` to use Twemoji instead, or point it at another emoji font file.
