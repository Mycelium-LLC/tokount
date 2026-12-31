import { readdir } from 'node:fs/promises';
import { collectClaude, CLAUDE_SCHEMA } from './collectors/claude.mjs';
import { collectCodex, CODEX_SCHEMA } from './collectors/codex.mjs';
import { collectGemini, GEMINI_SCHEMA } from './collectors/gemini.mjs';
import { historyRoots } from './collectors/index.mjs';
import { diagnostic, listFiles } from './collectors/shared.mjs';
import { estimateCost, pricesGenerated } from './prices.mjs';
import { newReportCache, privateManifest, readReportCache, reportCacheFile, validCachedAgent, writeReportCache } from './report-cache.mjs';

const readers = {
  claude: { schema: CLAUDE_SCHEMA, accept: name => name.endsWith('.jsonl'), collect: collectClaude },
  codex: { schema: CODEX_SCHEMA, accept: name => name.startsWith('rollout-') && (name.endsWith('.jsonl') || name.endsWith('.jsonl.zst')), collect: collectCodex },
  gemini: { schema: GEMINI_SCHEMA, accept: (name, path) => name.endsWith('.json') && /[\\/]chats[\\/]/.test(path), collect: collectGemini }
};

const same = (left, right) => JSON.stringify(left) === JSON.stringify(right);

async function inventory(agent, roots) {
  const report = diagnostic(agent, readers[agent].schema);
  const files = await listFiles(roots, readers[agent].accept, { metadata: true, report });
  const rootStates = await Promise.all(roots.map(root => readdir(root).then(() => 'present', error => error.code === 'ENOENT' ? 'absent' : 'denied')));
  return { files, unreadable: report.unreadable, rootStates };
}

function cacheAgent(result, found, format, oldest) {
  const days = {};
  for (const item of result.events) {
    const day = format.format(new Date(item.timestamp));
    if (day < oldest) continue;
    const row = days[day] ||= { tokens: 0, pricedCost: 0, priced: false, unpricedTokens: 0 };
    row.tokens += item.totalTokens;
    const cost = estimateCost(item);
    if (cost === null) row.unpricedTokens += item.totalTokens;
    else { row.priced = true; row.pricedCost += cost; }
  }
  return {
    schema: result.report.schema,
    files: result.report.files,
    accepted: result.events.length,
    unreadable: result.report.unreadable,
    invalidLines: result.report.invalidJson,
    rootStates: found.rootStates,
    lastUsage: result.events.length ? result.events.reduce((last, item) => item.timestamp > last ? item.timestamp : last, '') : null,
    days
  };
}

function presentAgent(agent, value, ranges) {
  const problems = value.unreadable + value.invalidLines;
  const state = value.rootStates.every(item => item === 'absent') ? 'missing' : problems ? 'partial' : value.accepted ? 'available' : 'empty';
  const periods = Object.fromEntries(ranges.map(([name, from, to]) => {
    const total = { from, to, tokens: 0, cost: null, unpricedTokens: 0 };
    for (const [day, row] of Object.entries(value.days)) {
      if (day < from || day > to) continue;
      total.tokens += row.tokens;
      total.unpricedTokens += row.unpricedTokens;
      if (row.priced) total.cost = (total.cost ?? 0) + row.pricedCost;
    }
    return [name, total];
  }));
  return { agent, state, schema: value.schema, files: value.files, accepted: value.accepted, unreadable: value.unreadable, invalidLines: value.invalidLines, lastUsage: value.lastUsage, periods };
}

/**
 * The local report the Mac menu bar reads. It stays on the computer and holds counts,
 * times and reader states only: no paths, project names or history content.
 */
export async function localReport({ env = process.env, now = new Date(), cacheObserver } = {}) {
  const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  const format = new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit' });
  const today = format.format(now);
  const back = count => { const date = new Date(`${today}T12:00:00Z`); date.setUTCDate(date.getUTCDate() - count); return date.toISOString().slice(0, 10); };
  const ranges = [['today', today, today], ['last7', back(6), today], ['previous7', back(13), back(7)]];
  const roots = historyRoots(env);
  const path = reportCacheFile(env);
  const previous = await readReportCache(path);
  const next = newReportCache(previous);
  const values = {};
  await Promise.all(Object.keys(readers).map(async agent => {
    const found = await inventory(agent, roots[agent]);
    const manifest = privateManifest(found.files, next.salt);
    const cached = previous?.agents?.[agent];
    if (validCachedAgent(cached) && cached.schema === readers[agent].schema && cached.timezone === timezone && cached.pricesGenerated === pricesGenerated && same(cached.manifest, manifest) && same(cached.rootStates, found.rootStates) && cached.inventoryUnreadable === found.unreadable) {
      values[agent] = cached.value;
      next.agents[agent] = cached;
      cacheObserver?.(agent, true);
      return;
    }
    cacheObserver?.(agent, false);
    const result = await readers[agent].collect(roots[agent], { inventory: found.files, inventoryUnreadable: found.unreadable });
    values[agent] = cacheAgent(result, found, format, back(13));
    next.agents[agent] = { schema: readers[agent].schema, timezone, pricesGenerated, manifest, rootStates: found.rootStates, inventoryUnreadable: found.unreadable, value: values[agent] };
  }));
  await writeReportCache(path, next).catch(() => {});
  const agents = Object.keys(readers).map(agent => presentAgent(agent, values[agent], ranges));
  return { version: 1, observedAt: now.toISOString(), timezone, agents };
}
