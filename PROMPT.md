Make my AI Wrapped for this year.

1. Run `npx -y aiwrapped@latest scan` and show me what it found: tool, account, how many logs or chats.
2. Confirm in one short message, with these defaults: every source it found, roast on, project names hidden, no name on the cards. Ask if I want a name printed or have a ChatGPT or Claude.ai export zip to add (and where).
3. Run `npx -y aiwrapped@latest --sources <ids> --roast --hide-projects [--name <name>] [--import <zip>]... --open` with my answers. `<ids>` is the comma-separated ids from the scan, like `claude-code,codex`. Drop `--roast` or `--hide-projects` if I said so.
4. Tell me where it saved the cards, the animated story (`index.html`) and the video (`wrapped.mp4`, made when ffmpeg is installed).

Don't compute or change any numbers yourself, and don't upload or send anything anywhere. The CLI does the counting on this machine.
