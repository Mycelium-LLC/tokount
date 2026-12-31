import { readdir } from 'node:fs/promises';
import { collectHistory, historyRoots } from './collectors/index.mjs';
import { estimateCost } from './prices.mjs';

/**
 * The local report the Mac menu bar reads. It stays on the computer and holds counts,
 * times and reader states only: no paths, project names or history content.
 */
export async function localReport({ env = process.env, now = new Date() } = {}) {
  const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  const format = new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit' });
  const today = format.format(now);
  const back = count => { const date = new Date(`${today}T12:00:00Z`); date.setUTCDate(date.getUTCDate() - count); return date.toISOString().slice(0, 10); };
  const ranges = [['today', today, today], ['last7', back(6), today], ['previous7', back(13), back(7)]];
  const roots = historyRoots(env);
  const history = await collectHistory({ env });

  const agents = await Promise.all(history.reports.map(async reader => {
    // A folder that exists and cannot be listed is a gap, not an empty history.
    const found = await Promise.all(roots[reader.agent].map(root => readdir(root).then(() => 'read', error => (error.code === 'ENOENT' ? 'absent' : 'denied'))));
    const events = history.events.filter(item => item.agent === reader.agent).map(item => ({ item, day: format.format(new Date(item.timestamp)) }));
    const denied = found.filter(value => value === 'denied').length;
    const problems = reader.unreadable + reader.invalidJson + denied;
    const state = found.every(value => value === 'absent') ? 'missing' : problems ? 'partial' : events.length ? 'available' : 'empty';
    const periods = Object.fromEntries(ranges.map(([name, from, to]) => {
      const total = { from, to, tokens: 0, cost: null, unpricedTokens: 0 };
      for (const { item, day } of events) {
        if (day < from || day > to) continue;
        total.tokens += item.totalTokens;
        const cost = estimateCost(item);
        if (cost === null) total.unpricedTokens += item.totalTokens;
        else total.cost = (total.cost ?? 0) + cost;
      }
      return [name, total];
    }));
    return {
      agent: reader.agent, state, schema: reader.schema, files: reader.files, accepted: events.length,
      unreadable: reader.unreadable + denied, invalidLines: reader.invalidJson,
      lastUsage: events.length ? events.reduce((last, { item }) => (item.timestamp > last ? item.timestamp : last), '') : null,
      periods
    };
  }));
  return { version: 1, observedAt: now.toISOString(), timezone, agents };
}
