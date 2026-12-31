# Tokount menu bar (proof of concept)

A Swift/AppKit menu bar item for Folio E-133.2.1 to E-133.2.3. It reads the canonical `tokount --report` contract from E-133.1.1 to E-133.1.3, which stays on this Mac. Unsigned local build, not distributed.

Needs Node 20+ on `PATH` (22.15+ for compressed Codex history) and Swift 5.9+.

```sh
cd mac
swift run TokountBar            # the menu bar item
swift run TokountBar --dump     # the same menu as text
./check.sh                      # checks on synthetic histories
```

`TOKOUNT_CLI` points at another `tokount.mjs`; `TOKOUNT_BAR_CACHE` moves the saved report.
The last good whole report (counts and times only) is kept in the app-support area and appears as stale after refresh failure. Separately, the CLI keeps privacy-reduced per-file incremental state in the operating system's cache area. The menu shows the report's Monday week, timezone, this-device coverage, unknown totals and observed lower bounds without deriving its own measurement rules.
