# tokount

See how much you've used Claude Code, Codex and Gemini CLI: tokens, cost at list prices, top models, streaks and peak hours. If you like, publish it as a story page to share.

```bash
npx tokount
```

You need Node 20 or newer, and some history from at least one of the three tools on this computer. No account, no key, nothing to set up.

It reads the history those tools already keep on your computer and shows your numbers:

```text
  2026-03-01 → 2026-06-01 · 4 active days · UTC
  2.8K tokens · <$1 at list prices

  claude       1.4K tokens         <$1  1 day
  codex        1.2K tokens         <$1  2 days
  gemini        125 tokens         <$1  1 day
```

Then it asks whether to publish them. **Without a yes, nothing leaves your computer.** Outside a terminal, in a script or run by an agent, it never asks and never publishes.

## Publish a page

Answer `y`, pick a name, and your story is at `mycx.dev/tokount/<name>`. Here is [Niko's](https://mycx.dev/tokount/nikotsy).

- Anyone with the link can open it. Search engines are asked not to list it.
- It goes offline after 30 days. Publish again under the same name to update it and restart the 30 days.
- The name stays yours. Its key is saved in `~/.config/tokount/credentials.json`: keep that file, because the page can't be updated without it.

To publish without being asked:

```bash
npx tokount --handle ada
```

## Commands

| Command | What it does | Publishes? |
|---|---|---|
| `npx tokount` | Shows your numbers, then asks | Only after a yes |
| `npx tokount --handle <name>` | Publishes at `mycx.dev/tokount/<name>` | Yes |
| `npx tokount --dry-run` | Shows your numbers, never asks | No |
| `npx tokount --json` | Prints the exact summary a publish would send | No |
| `npx tokount --report` | Prints a private local reader report used by the Mac menu | No |
| `npx tokount doctor` | Shows what it found for each tool, as counts | No |
| `npx tokount --help` | Lists all of this | No |

## What it reads

| Tool | Folder | If you moved it |
|---|---|---|
| Claude Code | `~/.claude/projects`, `~/.config/claude/projects` | `CLAUDE_CONFIG_DIR` |
| Codex | `~/.codex/sessions`, `~/.codex/archived_sessions` | `CODEX_HOME` |
| Gemini CLI | `~/.gemini/tmp` | `GEMINI_CLI_HOME` |

It works on macOS, Linux and Windows. Codex compresses older history, and reading that part needs Node 22.15 or newer.

It can only count what is still on this computer. If a tool has deleted its older history, those days are missing.

## About the cost

The cost is what the same tokens would cost at the providers' public API list prices. It isn't your bill: a subscription may cost far less.

The prices come with the package and are the ones known on the day it was released, for all of your history. `npx tokount doctor` shows that date. A model with no known price is named as not priced and left out of the cost. It is never counted as $0.

## Privacy

- **Sent when you publish:** totals, dates, model names and patterns such as streaks and busy hours. `npx tokount --json` shows all of it.
- **Never sent:** prompts, responses, code, file paths and project names.
- **Run counts:** a publish and `doctor` also send anonymous counts, such as the version, the operating system, how many records were read and an error code. Turn them off with `TOKOUNT_TELEMETRY=0` or `DO_NOT_TRACK=1`. Nothing else sends anything.
- **Local report:** `--report` uses a reproducible Monday week and says which IANA timezone and this-device coverage it measured. `--timezone <IANA>` and `--week <date>` reproduce a period; `--full-scan` verifies without reuse; `--reset-cache` discards incremental state first.
- **Incremental state:** unchanged files reuse privacy-reduced contributions; changed files are reread completely and all logical records are reconciled again. Missing or partial sources are unknown, never zero. Persistent state contains no literal path, filename, prompt, response, code, project name or raw provider identifier.

## If something goes wrong

- **"no Claude Code, Codex or Gemini usage history was found"**: use one of the three on this computer first, or set the variable above if you moved its folder.
- **"belongs to someone else"**: pick another name. If it was your page, the computer that published it has the key.
- Anything else: run `npx tokount doctor` and [open an issue](https://github.com/Mycelium-LLC/tokount/issues).

MIT license. Made by [Mycelium](https://myceliumllc.dev). Not affiliated with Anthropic, OpenAI or Google. The code is on [GitHub](https://github.com/Mycelium-LLC/tokount).
