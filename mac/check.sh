#!/bin/sh
# Builds the app and checks its menu text against synthetic histories, with the network denied.
set -eu
cd "$(dirname "$0")"
swift build 2>&1 | tail -3
bin="$(swift build --show-bin-path)/TokountBar"
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
failed=0
expect() { if printf '%s' "$out" | grep -qF -- "$2"; then echo "ok   $1"; else echo "FAIL $1: $2"; failed=1; fi; }
dump() { TOKOUNT_HISTORY_HOME="$work/home" TOKOUNT_BAR_CACHE="$work/cache.json" TOKOUNT_DEVICE_ID="device-fixture" sandbox-exec -p '(version 1)(allow default)(deny network*)' "$bin" --dump "$@"; }

mkdir -p "$work/home/.codex/sessions" "$work/home/.gemini/tmp/a/chats"
now=$(date -u +%Y-%m-%dT%H:%M:%S.000Z)
printf '{"sessionId":"g","messages":[{"type":"gemini","timestamp":"%s","model":"gemini-2.5-pro","tokens":{"input":100,"output":20,"cached":40,"thoughts":5}}]}' "$now" > "$work/home/.gemini/tmp/a/chats/s.json"
out=$(dump)
expect 'fresh' '- Fresh · read'
expect 'title names observed lower bound and gaps' 'TITLE: Tokount ≥125 week (gaps)'
expect 'missing reader' 'Claude: missing'
expect 'empty reader' 'Codex: empty'
expect 'no false zero for missing' 'total unknown; 0 observed'
expect 'recent change without baseline' 'no earlier usage to compare'
expect 'timezone, source, observed' 'Source: Gemini history on this device'
expect 'combined total has detail' 'Coverage: this device · unknown'
expect 'spoken label' 'SPOKEN: Tokount, at least 125 observed tokens this week, total unknown'
expect 'canonical half-open Monday week' '(end excluded)'
if printf '%s' "$out" | grep -qF "$work"; then echo 'FAIL a path is shown'; failed=1; else echo 'ok   no paths shown'; fi

printf '{' > "$work/home/.gemini/tmp/a/chats/broken.json"
out=$(dump)
expect 'partial reader' '· partial'
expect 'partial gap counted' '1 invalid records'

out=$(dump --cached)
expect 'restart keeps saved result' 'TITLE: Tokount ≥125 week (gaps) (stale)'
out=$(TOKOUNT_CLI="$work/none.mjs" dump)
expect 'source lost: result kept, marked stale' '(stale)'
expect 'source lost: says why' 'Last refresh failed'
out=$(dump)
expect 'source back: fresh again' '- Fresh · read'

rm "$work/cache.json"
out=$(TOKOUNT_CLI="$work/none.mjs" dump)
expect 'no data at all' 'TITLE: Tokount: no data'

cat > "$work/invalid.mjs" <<'EOF'
console.log(JSON.stringify({schema:"tokount.local-report",schemaVersion:1,observedAt:new Date().toISOString(),timezone:"UTC",coverage:"complete",device:{id:"x",coverage:"this-device"},period:{startDate:"2026-01-01",endDateExclusive:"2026-01-08"},previousPeriod:{startDate:"2025-12-25",endDateExclusive:"2026-01-01"},current:{known:true,value:null,observed:{tokens:0,cost:null,unpricedTokens:0}},previous:{known:true,value:{tokens:0,cost:null,unpricedTokens:0},observed:{tokens:0,cost:null,unpricedTokens:0}},recovered:{current:{tokens:0,cost:null,unpricedTokens:0},previous:{tokens:0,cost:null,unpricedTokens:0}},agents:[],incremental:{cacheSchema:"tokount.history-cache",cacheVersion:2,pricesGenerated:"x",reusedFiles:0,readFiles:0,recoveredPreviousGeneration:false,cacheWrite:"ok"}}))
EOF
rm -f "$work/cache.json"
out=$(TOKOUNT_CLI="$work/invalid.mjs" dump)
expect 'contradictory report is rejected' 'TITLE: Tokount: no data'
exit $failed
