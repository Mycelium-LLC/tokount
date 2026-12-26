/**
 * The shape of a published summary (schemaVersion 1, made by package/lib/summary.mjs).
 *
 * readSummary() copies a summary field by field: numbers are numbers, dates are dates, and names
 * hold only the characters below. A field that isn't listed here is never stored or shown.
 * A publish with a problem is refused. A story already stored is shown from the clean copy, so
 * it keeps opening whatever it holds.
 */
const NAME = /^[\p{L}\p{M}\p{N} ._:/@+()[\],#=~*-]{1,200}$/u;
const NOT_NAME = /[^\p{L}\p{M}\p{N} ._:/@+()[\],#=~*-]/gu;
const DAY = /^20\d\d-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])$/;
const MONTH = /^20\d\d-(?:0[1-9]|1[0-2])$/;
const TIME = /^20\d\d-\d\d-\d\d(?:[T ][\d:.]{5,18}(?:Z|[+-]\d\d:?\d\d)?)?$/;
const AGENTS = ['claude', 'codex', 'gemini'];

/** Each reader takes (value, path, problems) and returns a safe value. A missing value is `undefined`, not a problem. */
const optional = read => (value, path, problems) => (value === undefined ? undefined : read(value, path, problems));
const matching = (test, fallback) => optional((value, path, problems) => {
  if (typeof value === 'string' && test(value)) return value;
  problems.push(path);
  return fallback;
});
const number = optional((value, path, problems) => {
  if (typeof value === 'number' && Number.isFinite(value) && value >= 0) return value;
  problems.push(path);
  return 0;
});
/** null means no known price. */
const cost = (value, path, problems) => (value === null ? null : number(value, path, problems));
const hour = optional((value, path, problems) => {
  if (Number.isInteger(value) && value >= 0 && value < 24) return value;
  problems.push(path);
  return 0;
});
const day = matching(value => DAY.test(value), '2000-01-01');
const month = matching(value => MONTH.test(value), '2000-01');
const time = matching(value => TIME.test(value), '2000-01-01T00:00:00.000Z');
const agent = matching(value => AGENTS.includes(value), 'unknown');
const name = optional((value, path, problems) => {
  if (typeof value === 'string' && NAME.test(value)) return value;
  problems.push(path);
  return (typeof value === 'string' && value.replace(NOT_NAME, '').slice(0, 200)) || 'unknown';
});
const list = (read, max, exact = false) => optional((value, path, problems) => {
  if (!Array.isArray(value) || value.length > max || (exact && value.length !== max)) problems.push(path);
  const items = (Array.isArray(value) ? value.slice(0, max) : []).map((item, i) => read(item === undefined ? null : item, `${path}[${i}]`, problems));
  while (exact && items.length < max) items.push(read(0, path, []));
  return items;
});
/** `required` fields must be there: a missing one is a problem, and reads as its fallback. */
const object = (fields, required = []) => optional((value, path, problems) => {
  const known = value !== null && typeof value === 'object' && !Array.isArray(value);
  if (!known) problems.push(path);
  const out = {};
  for (const key of known ? Object.keys(value) : []) {
    if (!Object.hasOwn(fields, key)) continue;
    const item = fields[key](value[key], path ? `${path}.${key}` : key, problems);
    if (item !== undefined) out[key] = item;
  }
  for (const key of required) if (out[key] === undefined) out[key] = fields[key](null, path ? `${path}.${key}` : key, problems);
  return out;
});
const perAgent = read => Object.fromEntries(AGENTS.map(key => [key, read]));

const read = object({
  schemaVersion: number, handle: name, generated: time, first: day, last: day, span: number, activeDays: number,
  totals: object({ inputTokens: number, outputTokens: number, cacheReadTokens: number, cacheCreationTokens: number, totalTokens: number, totalCost: cost }),
  cacheShare: number,
  streak: object({ days: number, from: day, to: day }),
  bigDay: object({ date: day, cost, tokens: number, models: list(name, 500) }),
  bigTokDay: object({ date: day, tokens: number }),
  agents: list(object({ name: agent, cost, tokens: number, days: number }, ['name', 'tokens', 'days']), 3),
  models: list(object({ id: name, name, cost, tokens: number, out: number, first: day, last: day, agent, days: number }, ['id', 'name', 'tokens', 'first', 'last']), 50),
  modelCount: number,
  eras: list(object({ id: name, name, from: month, to: month }, ['name', 'from', 'to']), 600),
  months: list(object({ month, ...perAgent(cost) }, ['month']), 600),
  monthOut: list(object({ month, out: number, pricedOut: number, cost, days: number }, ['month', 'out']), 600),
  sessMonths: list(object({ month, n: number, out: number }, ['month', 'n', 'out']), 600),
  sessionsByAgent: object(perAgent(number)), sessionsAll: number, today: day,
  weekday: list(number, 7, true), heat: list(list(number, 24, true), 7, true), byHour: list(number, 24, true),
  peakHour: hour, night: number, morning: number,
  sessions: object({ count: number, top: object({ cost, tokens: number, first: time, last: time }), longestHours: number }),
  projects: list(() => null, 0), words: number,
  pricing: object({ generated: day, unpricedTokens: number, unpricedModels: list(name, 500) })
});

/** A clean copy of `value`, and the paths (never the values) of the fields that weren't as expected. */
export function readSummary(value) {
  const problems = [];
  const summary = read(value ?? null, '', problems);
  if (summary.first && summary.last && summary.first > summary.last) problems.push('first');
  return { summary, problems };
}
