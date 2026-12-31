import assert from 'node:assert/strict';
import { chmod, mkdir, mkdtemp, writeFile } from 'node:fs/promises';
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
