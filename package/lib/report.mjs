import { readdir, stat } from 'node:fs/promises';
import { addDays, civilDate, inPeriod, reportPeriods, timezoneOf } from './calendar.mjs';
import { CLAUDE_SCHEMA, keepClaude, scanClaudeFiles } from './collectors/claude.mjs';
import { CODEX_SCHEMA, scanCodexFile } from './collectors/codex.mjs';
import { GEMINI_SCHEMA, scanGeminiFile } from './collectors/gemini.mjs';
import { historyRoots } from './collectors/index.mjs';
import { diagnostic, listFiles } from './collectors/shared.mjs';
import { estimateCost, pricesGenerated } from './prices.mjs';
import { fileIdentity, newReportCache, privateKey, readReportCache, reportCacheFile, sameIdentity, writeReportCache } from './report-cache.mjs';

const readers = {
  claude: { schema: CLAUDE_SCHEMA, accept: name => name.endsWith('.jsonl'), scan: path => scanClaudeFiles([path]) },
  codex: { schema: CODEX_SCHEMA, accept: name => name.startsWith('rollout-') && (name.endsWith('.jsonl') || name.endsWith('.jsonl.zst')), scan: scanCodexFile },
  gemini: { schema: GEMINI_SCHEMA, accept: (name, path) => name.endsWith('.json') && /[\\/]chats[\\/]/.test(path), scan: scanGeminiFile }
};

async function inventory(agent, roots) {
  const report = diagnostic(agent, readers[agent].schema);
  const files = await listFiles(roots, readers[agent].accept, { metadata: true, report });
  const rootStates = await Promise.all(roots.map(root => readdir(root).then(() => 'present', error => error.code === 'ENOENT' ? 'absent' : 'denied')));
  return { files, unreadable: report.unreadable, rootStates };
}

const counters = ['records', 'skipped', 'duplicates', 'invalidJson', 'unreadable'];
const blankDiagnostic = () => Object.fromEntries(counters.map(name => [name, 0]));

function protectEntries(agent, fileId, entries, salt) {
  return entries.map(([key, item], ordinal) => ({
    key: privateKey(salt, `${agent}:event`, key == null ? `unkeyed:${fileId}:${item.timestamp}:${ordinal}` : String(key)),
    ...item,
    sessionId: privateKey(salt, `${agent}:session`, item.sessionId)
  }));
}

async function contribution(agent, file, salt) {
  for (let attempt = 0; attempt < 2; attempt++) {
    const identity = fileIdentity(file, salt);
    const part = await readers[agent].scan(file.path);
    try {
      const after = await stat(file.path, { bigint: true });
      const stable = Number(after.size) === file.size && String(after.mtimeNs) === file.mtimeNs && String(after.ctimeNs) === file.ctimeNs;
      if (stable) return { ...identity, diagnostic: Object.fromEntries(counters.map(name => [name, part.report[name] || 0])), events: protectEntries(agent, identity.id, part.entries, salt) };
    } catch {}
    if (attempt === 1) return { ...identity, diagnostic: { ...blankDiagnostic(), unreadable: 1 }, events: [] };
    const after = await stat(file.path, { bigint: true }).catch(() => null);
    if (!after) return { ...identity, diagnostic: { ...blankDiagnostic(), unreadable: 1 }, events: [] };
    file = { ...file, size: Number(after.size), mtimeNs: String(after.mtimeNs), ctimeNs: String(after.ctimeNs), mode: Number(after.mode), ino: String(after.ino), dev: String(after.dev) };
  }
}

function reconcile(agent, files) {
  const report = blankDiagnostic();
  const best = new Map();
  for (const file of files) {
    for (const name of counters) report[name] += file.diagnostic[name];
    for (const item of file.events) {
      const previous = best.get(item.key);
      if (!previous) { best.set(item.key, item); continue; }
      if (agent === 'claude') keepClaude(best, item.key, item, report);
      else if (item.timestamp < previous.timestamp) best.set(item.key, item);
      if (agent !== 'claude') report.duplicates++;
    }
  }
  return { events: [...best.values()], report };
}

function recoveredFiles(previous, currentFiles, currentEvents) {
  const currentKeys = new Set(currentEvents.map(item => item.key));
  const recovered = { ...(previous?.recovered || {}) };
  for (const [id, file] of Object.entries(previous?.files || {})) if (!currentFiles[id] && !recovered[id]) recovered[id] = file;
  for (const id of Object.keys(currentFiles)) delete recovered[id];
  for (const [id, file] of Object.entries(currentFiles)) {
    const hasGap = file.diagnostic.unreadable || file.diagnostic.invalidJson;
    if (hasGap && previous?.files?.[id]) recovered[id] = previous.files[id];
  }
  for (const [id, file] of Object.entries(recovered)) {
    const events = file.events.filter(item => !currentKeys.has(item.key));
    if (events.length) recovered[id] = { ...file, events };
    else delete recovered[id];
  }
  return recovered;
}

function measured(events, period, timezone, known) {
  const chosen = events.filter(item => inPeriod(civilDate(new Date(item.timestamp), timezone), period));
  let tokens = 0, pricedCost = 0, priced = false, unpricedTokens = 0;
  for (const item of chosen) {
    tokens += item.totalTokens;
    const cost = estimateCost(item);
    if (cost === null) unpricedTokens += item.totalTokens;
    else { priced = true; pricedCost += cost; }
  }
  const observed = { tokens, cost: priced ? pricedCost : null, unpricedTokens };
  return { known, value: known ? observed : null, observed };
}

function sourceState(rootStates, accepted, problems) {
  if (rootStates.every(value => value === 'absent')) return 'missing';
  if (problems) return 'partial';
  return accepted ? 'available' : 'empty';
}

const coverageFor = state => state === 'available' || state === 'empty' ? 'complete' : state === 'partial' ? 'incomplete' : 'unknown';

export async function localReport({ env = process.env, now = new Date(), timezone: requestedTimezone, period, cache = true, cacheObserver, cacheHooks } = {}) {
  const timezone = timezoneOf({ timezone: requestedTimezone, env });
  const defaults = reportPeriods({ now, timezone });
  const currentPeriod = period || defaults.currentWeek;
  const previousPeriod = { startDate: addDays(currentPeriod.startDate, -7), endDateExclusive: currentPeriod.startDate };
  const roots = historyRoots(env);
  const path = reportCacheFile(env);
  const loaded = await readReportCache(path);
  const next = newReportCache(loaded.value, env.TOKOUNT_DEVICE_ID);
  const results = {};
  let reusedFiles = 0, readFiles = 0;

  await Promise.all(Object.keys(readers).map(async agent => {
    const found = await inventory(agent, roots[agent]);
    const previous = cache ? loaded.value?.agents?.[agent] : null;
    const files = {};
    for (const file of found.files) {
      const identity = fileIdentity(file, next.salt);
      const cached = previous?.schema === readers[agent].schema ? previous.files?.[identity.id] : null;
      if (cache && sameIdentity(cached, identity)) { files[identity.id] = cached; reusedFiles++; cacheObserver?.(agent, true, identity.id); }
      else { files[identity.id] = await contribution(agent, file, next.salt); readFiles++; cacheObserver?.(agent, false, identity.id); }
    }
    const reduced = reconcile(agent, Object.values(files));
    const recovered = recoveredFiles(previous, files, reduced.events);
    next.agents[agent] = { schema: readers[agent].schema, rootStates: found.rootStates, inventoryUnreadable: found.unreadable, files, recovered };
    const recoveredResult = reconcile(agent, Object.values(recovered));
    const problems = found.unreadable + reduced.report.unreadable + reduced.report.invalidJson;
    const state = recoveredResult.events.length ? 'partial' : sourceState(found.rootStates, reduced.events.length, problems);
    results[agent] = { state, coverage: coverageFor(state), events: reduced.events, recoveredEvents: recoveredResult.events, report: reduced.report, files: Object.keys(files).length, problems };
  }));

  let cacheWrite = cache ? 'ok' : 'disabled';
  if (cache) try { await writeReportCache(path, next, { ...cacheHooks, preservePrevious: loaded.recovered }); } catch { cacheWrite = 'failed'; }
  const agents = Object.keys(readers).map(agent => [agent, results[agent]]).map(([agent, result]) => ({
    agent, schema: readers[agent].schema, state: result.state, coverage: result.coverage,
    files: result.files, accepted: result.events.length, unreadable: result.problems - result.report.invalidJson,
    invalidLines: result.report.invalidJson,
    lastUsage: result.events.length ? result.events.reduce((last, item) => item.timestamp > last ? item.timestamp : last, '') : null,
    current: measured(result.events, currentPeriod, timezone, result.coverage === 'complete'),
    previous: measured(result.events, previousPeriod, timezone, result.coverage === 'complete'),
    recovered: { current: measured(result.recoveredEvents, currentPeriod, timezone, false).observed, previous: measured(result.recoveredEvents, previousPeriod, timezone, false).observed }
  }));
  const complete = agents.every(agent => agent.coverage === 'complete');
  const allEvents = Object.values(results).flatMap(result => result.events);
  const recoveredEvents = Object.values(results).flatMap(result => result.recoveredEvents);
  return {
    schema: 'tokount.local-report', schemaVersion: 1, observedAt: now.toISOString(), timezone,
    device: { id: next.deviceId, coverage: 'this-device' }, period: currentPeriod, previousPeriod,
    coverage: complete ? 'complete' : agents.some(agent => agent.coverage === 'incomplete') ? 'incomplete' : 'unknown',
    current: measured(allEvents, currentPeriod, timezone, complete), previous: measured(allEvents, previousPeriod, timezone, complete),
    recovered: { current: measured(recoveredEvents, currentPeriod, timezone, false).observed, previous: measured(recoveredEvents, previousPeriod, timezone, false).observed }, agents,
    incremental: { cacheSchema: next.cacheSchema, cacheVersion: next.cacheVersion, pricesGenerated, reusedFiles, readFiles, recoveredPreviousGeneration: cache && loaded.recovered, cacheWrite }
  };
}