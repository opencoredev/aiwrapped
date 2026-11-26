Make my AI Wrapped for this year.

1. Run `npx -y aiwrapped@latest scan` and show me what it found as a short list: tool, account, how many logs or chats.
2. Ask me, in one message: which of those to include, whether I have ChatGPT or Claude.ai data export zips to add (and where), whether to turn on roast mode, whether project names can show on the cards, and what name to print on them.
3. Run `npx -y aiwrapped@latest --sources <ids> [--import <zip>]... [--roast] [--hide-projects] [--name <name>] --open` with my answers. `<ids>` is the comma-separated ids from the scan, like `claude-code,codex`.
4. Tell me where the cards were saved.

Don't compute or change any numbers yourself, and don't upload or send anything anywhere. The CLI does the counting on this machine.
