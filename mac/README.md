# Tokount menu bar (proof of concept)

A Swift/AppKit menu bar item for Folio E-133.2.1 to E-133.2.3. It reads `tokount --report`, which stays on this Mac. Unsigned local build, not distributed.

Needs Node 20+ on `PATH` (22.15+ for compressed Codex history) and Swift 5.9+.

```sh
cd mac
swift run TokountBar            # the menu bar item
swift run TokountBar --dump     # the same menu as text
./check.sh                      # checks on synthetic histories
```

`TOKOUNT_CLI` points at another `tokount.mjs`; `TOKOUNT_BAR_CACHE` moves the saved report.
The last good report (counts and times only) is kept in the app-support area. Separately, the CLI keeps privacy-reduced incremental reader state in the operating system's cache area, so unchanged readers do not rescan their files every five minutes.
