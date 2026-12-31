import assert from 'node:assert/strict';
import { chmod, mkdir, mkdtemp, readFile, rename, rm, stat, truncate, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { addDays, civilDate, mondayWeek, reportPeriods, timezoneOf } from '../lib/calendar.mjs';
import { localReport } from '../lib/report.mjs';
import { geminiHome, makeHome } from './fixtures.mjs';

const now = new Date('2026-06-03T12:00:00Z');
const agent = (report, name) => report.agents.find(row => row.agent === name);
const envFor = (home, cache = join(home, 'cache.json')) => ({ TOKOUNT_HISTORY_HOME: home, TOKOUNT_CACHE_FILE: cache, TOKOUNT_DEVICE_ID: 'device-fixture' });
const semantic = report => { const copy = structuredClone(report); delete copy.observedAt; delete copy.incremental; return copy; };
const currentEvidence = report => ({
  period: report.period, previousPeriod: report.previousPeriod, timezone: report.timezone,
  agents: report.agents.map(row => ({ agent: row.agent, schema: row.schema, files: row.files, accepted: row.accepted,
    unreadable: row.unreadable, invalidLines: row.invalidLines, lastUsage: row.lastUsage,
    current: row.current.observed, previous: row.previous.observed }))
});

test('calendar uses deterministic civil Monday weeks across DST and validates timezone', () => {
  assert.equal(civilDate(new Date('2026-03-29T00:30:00Z'), 'Europe/Berlin'), '2026-03-29');
  assert.deepEqual(mondayWeek('2026-03-29'), { startDate: '2026-03-23', endDateExclusive: '2026-03-30' });
  assert.deepEqual(reportPeriods({ now: new Date('2026-11-01T05:30:00Z'), timezone: 'America/New_York' }).currentWeek,
    { startDate: '2026-10-26', endDateExclusive: '2026-11-02' });
  assert.equal(addDays('2024-02-28', 1), '2024-02-29');
  assert.throws(() => timezoneOf({ timezone: 'Not/AZone' }), /Invalid IANA timezone/);
});

test('e-133.1.1 source health is explicit, private and missing differs from partial', async () => {
  const home = await mkdtemp(join(tmpdir(), 'tokount-report-health-'));
  await geminiHome(home);
  await mkdir(join(home, '.codex/sessions'), { recursive: true });
  let report = await localReport({ env: envFor(home), now, timezone: 'UTC' });
  assert.equal(report.schema, 'tokount.local-report');
  assert.equal(report.schemaVersion, 1);
  assert.equal(report.observedAt, now.toISOString());
  assert.deepEqual(report.device, { id: 'device-fixture', coverage: 'this-device' });
  assert.equal(agent(report, 'claude').state, 'missing');
  assert.equal(agent(report, 'claude').coverage, 'unknown');
  assert.equal(agent(report, 'claude').current.known, false);
  assert.equal(agent(report, 'claude').current.value, null);
  assert.equal(agent(report, 'codex').state, 'empty');
  assert.equal(agent(report, 'codex').current.known, true);
  assert.equal(agent(report, 'codex').current.value.tokens, 0);
  assert.equal(agent(report, 'gemini').state, 'available');
  assert.equal(agent(report, 'gemini').lastUsage, '2026-06-01T09:00:05.000Z');
  assert.equal(report.coverage, 'unknown');
  assert.equal(report.current.known, false);
  const text = JSON.stringify(report);
  assert.ok(!text.includes(home) && !text.includes('session-2026') && !text.includes('g-1'));
  await writeFile(join(home, '.gemini/tmp/0f3a/chats/broken.json'), '{');
  report = await localReport({ env: envFor(home), now, timezone: 'UTC' });
  assert.equal(agent(report, 'gemini').state, 'partial');
  assert.equal(agent(report, 'gemini').current.known, false);
  assert.equal(agent(report, 'gemini').current.observed.tokens, 125);
});

test('e-133.1.2 fixed records, period and timezone reproduce boundaries and totals', async () => {
  const home = await mkdtemp(join(tmpdir(), 'tokount-report-week-'));
  await geminiHome(home);
  const env = envFor(home);
  const period = { startDate: '2026-06-01', endDateExclusive: '2026-06-08' };
  const first = await localReport({ env, now, timezone: 'UTC', period });
  const second = await localReport({ env, now: new Date('2026-06-07T23:59:59Z'), timezone: 'UTC', period });
  assert.deepEqual(semantic(second), semantic(first));
  assert.deepEqual(first.period, period);
  assert.deepEqual(first.previousPeriod, { startDate: '2026-05-25', endDateExclusive: '2026-06-01' });
  assert.equal(agent(first, 'gemini').current.value.tokens, 125);
  const west = await localReport({ env, now, timezone: 'America/Los_Angeles', period: { startDate: '2026-05-25', endDateExclusive: '2026-06-01' }, cache: false });
  assert.equal(agent(west, 'gemini').current.value.tokens, 0);
});

async function assertIncrementalEqualsFull(env) {
  const incremental = await localReport({ env, now, timezone: 'UTC' });
  const reuse = [];
  const full = await localReport({ env, now, timezone: 'UTC', cache: false, cacheObserver: (...entry) => reuse.push(entry) });
  assert.ok(reuse.every(([, hit]) => hit === false), 'cache-disabled scan reuses no contribution');
  assert.deepEqual(currentEvidence(incremental), currentEvidence(full));
  return incremental;
}

test('e-133.1.3 per-file reuse catches up exactly once and equals a clean rescan', async () => {
  const home = await makeHome();
  const env = envFor(home);
  const first = await assertIncrementalEqualsFull(env);
  assert.ok(first.incremental.readFiles >= 6);
  const second = await assertIncrementalEqualsFull(env);
  assert.equal(second.incremental.readFiles, 0);
  assert.ok(second.incremental.reusedFiles >= 6);
  const source = join(home, '.gemini/tmp/0f3a/chats/session-2026-06-01.json');
  const document = JSON.parse(await readFile(source, 'utf8'));
  document.messages.push({ type: 'gemini', timestamp: '2026-06-02T09:00:05.000Z', model: 'gemini-2.5-pro', tokens: { input: 10, output: 5, cached: 0, thoughts: 0 } });
  await writeFile(source, JSON.stringify(document));
  const caughtUp = await assertIncrementalEqualsFull(env);
  assert.equal(caughtUp.incremental.readFiles, 1);
  assert.equal(agent(caughtUp, 'gemini').current.value.tokens, 140);
  const once = await assertIncrementalEqualsFull(env);
  assert.equal(once.incremental.readFiles, 0);
  assert.equal(agent(once, 'gemini').current.value.tokens, 140);
  const before = await stat(source);
  const replacement = join(home, 'replacement.json');
  const changed = JSON.parse(await readFile(source, 'utf8'));
  changed.messages[1].tokens.output = 4;
  const original = await readFile(source, 'utf8');
  const sameSize = JSON.stringify(changed).padEnd(original.length, ' ');
  assert.equal(sameSize.length, original.length);
  await writeFile(replacement, sameSize); await utimes(replacement, before.atime, before.mtime); await rename(replacement, source);
  assert.equal(agent(await assertIncrementalEqualsFull(env), 'gemini').current.value.tokens, 124);
  await truncate(source, 1);
  const truncated = await assertIncrementalEqualsFull(env);
  assert.equal(agent(truncated, 'gemini').state, 'partial');
  assert.equal(agent(truncated, 'gemini').current.value, null);
  await rm(source);
  const deleted = await assertIncrementalEqualsFull(env);
  assert.equal(agent(deleted, 'gemini').state, 'partial');
  assert.equal(agent(deleted, 'gemini').current.value, null);
  assert.equal(agent(deleted, 'gemini').recovered.current.tokens, 124);
});

test('compressed, resumed and forked histories remain equal incrementally and after deletion', async () => {
  const home = await makeHome({ gemini: false });
  const env = envFor(home);
  const first = await assertIncrementalEqualsFull(env);
  assert.equal(agent(first, 'claude').accepted, 2);
  assert.equal(agent(first, 'codex').accepted, 4);
  await rm(join(home, '.codex/archived_sessions/rollout-2026-04-09T10-00-00-fork-1.jsonl'));
  const removedFork = await assertIncrementalEqualsFull(env);
  assert.equal(agent(removedFork, 'codex').accepted, 4);
  assert.equal(agent(removedFork, 'codex').state, 'available', 'a deleted replay has no unrecovered logical evidence');
  await rm(join(home, '.codex/sessions/2026/05/01/rollout-2026-05-01T10-00-00-zst-1.jsonl.zst'));
  assert.equal(agent(await assertIncrementalEqualsFull(env), 'codex').accepted, 3);
});

test('moving a source file between roots preserves the same current evidence', async () => {
  const home = await makeHome({ claude: false, gemini: false });
  const env = envFor(home);
  const before = await assertIncrementalEqualsFull(env);
  const from = join(home, '.codex/sessions/2026/04/01/rollout-2026-04-01T10-00-00-parent-1.jsonl');
  const to = join(home, '.codex/archived_sessions/rollout-moved-parent-1.jsonl');
  await rename(from, to);
  const after = await assertIncrementalEqualsFull(env);
  assert.equal(agent(after, 'codex').accepted, agent(before, 'codex').accepted);
  assert.deepEqual(agent(after, 'codex').current.observed, agent(before, 'codex').current.observed);
});

test('cache corruption, previous-generation recovery and interrupted writes preserve correctness', async () => {
  const home = await mkdtemp(join(tmpdir(), 'tokount-report-recovery-'));
  await geminiHome(home);
  const cache = join(home, 'cache.json');
  const env = envFor(home, cache);
  await localReport({ env, now, timezone: 'UTC' });
  await localReport({ env, now, timezone: 'UTC' });
  await writeFile(cache, '{');
  const recovered = await localReport({ env, now, timezone: 'UTC' });
  assert.equal(recovered.incremental.recoveredPreviousGeneration, true);
  assert.equal(agent(recovered, 'gemini').current.value.tokens, 125);
  const before = await readFile(cache, 'utf8');
  const failed = await localReport({ env, now, timezone: 'UTC', cacheHooks: { beforeRename: () => { throw new Error('synthetic interruption'); } } });
  assert.equal(failed.incremental.cacheWrite, 'failed');
  assert.equal(agent(failed, 'gemini').current.value.tokens, 125);
  assert.equal(await readFile(cache, 'utf8'), before);
  const afterBackup = await localReport({ env, now, timezone: 'UTC', cacheHooks: { afterBackup: () => { throw new Error('synthetic replacement interruption'); } } });
  assert.equal(afterBackup.incremental.cacheWrite, 'failed');
  assert.equal(agent(afterBackup, 'gemini').current.value.tokens, 125);
  assert.equal(JSON.parse(await readFile(cache, 'utf8')).cacheSchema, 'tokount.history-cache', 'the previous current generation was restored');
});

test('permission failure is partial and cache contains no synthetic private sentinels', async () => {
  const home = await mkdtemp(join(tmpdir(), 'tokount-report-private-SENTINEL-'));
  await geminiHome(home);
  const cache = join(home, 'cache.json');
  const env = envFor(home, cache);
  await localReport({ env, now, timezone: 'UTC' });
  const saved = await readFile(cache, 'utf8');
  for (const secret of [home, 'SENTINEL', 'session-2026', 'g-1']) assert.ok(!saved.includes(secret), secret);
  const source = join(home, '.gemini/tmp/0f3a/chats/session-2026-06-01.json');
  if (process.platform !== 'win32' && process.getuid() !== 0) {
    await chmod(source, 0);
    const partial = await localReport({ env, now, timezone: 'UTC' });
    assert.equal(agent(partial, 'gemini').state, 'partial');
    assert.equal(agent(partial, 'gemini').current.known, false);
    await chmod(source, 0o600);
  }
});