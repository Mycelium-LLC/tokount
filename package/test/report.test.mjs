import assert from 'node:assert/strict';
import { chmod, mkdir, mkdtemp, readFile, rename, rm, stat, truncate, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { localReport } from '../lib/report.mjs';
import { geminiHome } from './fixtures.mjs';

const now = new Date('2026-06-03T12:00:00Z');
const state = (report, agent) => report.agents.find(row => row.agent === agent);

test('report names available, empty, partial and missing readers without paths', async () => {
  const home = await mkdtemp(join(tmpdir(), 'tokount-report-'));
  await geminiHome(home);
  await mkdir(join(home, '.codex/sessions'), { recursive: true });
  let report = await localReport({ env: { TOKOUNT_HISTORY_HOME: home }, now });
  assert.equal(state(report, 'claude').state, 'missing');
  assert.equal(state(report, 'codex').state, 'empty');
  assert.equal(state(report, 'gemini').state, 'available');
  assert.equal(state(report, 'gemini').periods.last7.tokens, 125);
  assert.equal(state(report, 'gemini').periods.previous7.tokens, 0);
  assert.equal(state(report, 'gemini').periods.previous7.cost, null);
  assert.ok(!JSON.stringify(report).includes(home));
  if (process.platform !== 'win32' && process.getuid() !== 0) {
    await chmod(join(home, '.codex/sessions'), 0);
    assert.equal(state(await localReport({ env: { TOKOUNT_HISTORY_HOME: home }, now }), 'codex').state, 'partial');
    await chmod(join(home, '.codex/sessions'), 0o700);
  }
  await writeFile(join(home, '.gemini/tmp/0f3a/chats/broken.json'), '{');
  report = await localReport({ env: { TOKOUNT_HISTORY_HOME: home }, now });
  assert.equal(state(report, 'gemini').state, 'partial');
});

test('report cache is private, reused unchanged and invalidated by file changes', async () => {
  const home = await mkdtemp(join(tmpdir(), 'tokount-report-cache-'));
  const cache = join(home, 'cache.json');
  await geminiHome(home);
  const env = { TOKOUNT_HISTORY_HOME: home, TOKOUNT_CACHE_FILE: cache };
  const first = await localReport({ env, now });
  const source = join(home, '.gemini/tmp/0f3a/chats/session-2026-06-01.json');
  const saved = await readFile(cache, 'utf8');
  assert.ok(!saved.includes(home) && !saved.includes('session-2026') && !saved.includes('gemini-2.5-pro') && !saved.includes('g-1'));
  const hits = [];
  const cached = await localReport({ env, now, cacheObserver: (agent, hit) => hits.push([agent, hit]) });
  assert.deepEqual(state(cached, 'gemini').periods, state(first, 'gemini').periods);
  assert.deepEqual(hits, [['claude', true], ['codex', true], ['gemini', true]]);

  const document = JSON.parse(await readFile(source, 'utf8'));
  document.messages.push({ type: 'gemini', timestamp: '2026-06-02T09:00:05.000Z', model: 'gemini-2.5-pro', tokens: { input: 10, output: 5, cached: 0, thoughts: 0 } });
  await writeFile(source, JSON.stringify(document));
  const changed = await localReport({ env, now });
  assert.equal(state(changed, 'gemini').periods.last7.tokens, 140);

  const beforeReplace = await stat(source);
  const replacement = join(home, 'replacement.json');
  const replacedDocument = JSON.parse(await readFile(source, 'utf8'));
  replacedDocument.messages[1].tokens.output = 4;
  let replaced = JSON.stringify(replacedDocument);
  const original = await readFile(source, 'utf8');
  replaced = replaced.padEnd(original.length, ' ');
  assert.equal(replaced.length, original.length);
  await writeFile(replacement, replaced);
  await utimes(replacement, beforeReplace.atime, beforeReplace.mtime);
  await rename(replacement, source);
  const replacementReport = await localReport({ env, now });
  assert.equal(state(replacementReport, 'gemini').periods.last7.tokens, 124, 'same-size replacement with restored mtime invalidates by file identity');

  if (process.platform !== 'win32' && process.getuid() !== 0) {
    await chmod(source, 0);
    assert.equal(state(await localReport({ env, now }), 'gemini').state, 'partial');
    await chmod(source, 0o600);
  }

  await truncate(source, 1);
  const truncated = await localReport({ env, now });
  assert.equal(state(truncated, 'gemini').state, 'partial');
  assert.equal(state(truncated, 'gemini').periods.last7.tokens, 0);

  await rm(source);
  const removed = await localReport({ env, now });
  assert.equal(state(removed, 'gemini').state, 'empty');
  assert.equal(state(removed, 'gemini').periods.last7.tokens, 0);
});

test('a corrupt report cache is ignored and replaced', async () => {
  const home = await mkdtemp(join(tmpdir(), 'tokount-report-corrupt-'));
  const cache = join(home, 'cache.json');
  await geminiHome(home);
  await writeFile(cache, '{');
  const report = await localReport({ env: { TOKOUNT_HISTORY_HOME: home, TOKOUNT_CACHE_FILE: cache }, now });
  assert.equal(state(report, 'gemini').periods.last7.tokens, 125);
  assert.equal(JSON.parse(await readFile(cache, 'utf8')).version, 1);
  const semantic = JSON.parse(await readFile(cache, 'utf8'));
  semantic.agents.gemini.value.days = null;
  await writeFile(cache, JSON.stringify(semantic));
  assert.equal(state(await localReport({ env: { TOKOUNT_HISTORY_HOME: home, TOKOUNT_CACHE_FILE: cache }, now }), 'gemini').periods.last7.tokens, 125);
});
