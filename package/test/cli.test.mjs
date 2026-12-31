import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { choosePublish } from '../lib/ask.mjs';
import { estimateCost, priceOf } from '../lib/prices.mjs';
import { collectSummary, prettyModel } from '../lib/summary.mjs';
import { telemetryPayload } from '../lib/telemetry.mjs';
import { collectHistory } from '../lib/collectors/index.mjs';
import { makeHome } from './fixtures.mjs';

const run = promisify(execFile);
const bin = fileURLToPath(new URL('../bin/tokount.mjs', import.meta.url));

/** A stand-in for mycx.dev that records what reaches it. */
async function fakeApi() {
  const hits = [];
  const server = createServer((req, res) => {
    let body = '';
    req.on('data', chunk => { body += chunk; });
    req.on('end', () => {
      hits.push({ path: req.url, body: body ? JSON.parse(body) : null });
      res.setHeader('content-type', 'application/json');
      if (req.url.endsWith('/telemetry')) return res.end('{"ok":true}');
      if (body && JSON.parse(body).handle === 'taken') { res.statusCode = 409; return res.end('{"error":"taken"}'); }
      res.end(JSON.stringify({ url: 'https://mycx.dev/tokount/x', claimToken: 'secret-token' }));
    });
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  return { hits, url: `http://127.0.0.1:${server.address().port}/api/tokount`, close: () => server.close() };
}

async function cli(args, env) {
  try { const out = await run(process.execPath, [bin, ...args], { env: { ...process.env, TOKOUNT_API: '', TOKOUNT_TELEMETRY: '', DO_NOT_TRACK: '', ...env } }); return { code: 0, ...out }; }
  catch (error) { return { code: error.code, stdout: error.stdout, stderr: error.stderr }; }
}

test('prices: exact id, then without its date; an unknown model has no cost, not $0', () => {
  assert.ok(priceOf('claude-opus-4-5'));
  assert.deepEqual(priceOf('claude-opus-4-5-20251101'), priceOf('claude-opus-4-5'));
  assert.equal(priceOf('codex-auto-review'), null);
  const item = { model: 'nope', inputTokens: 1e6, outputTokens: 1e6, cacheReadTokens: 0, cacheCreationTokens: 0 };
  assert.equal(estimateCost(item), null);
  const opus = { model: 'claude-opus-4-5', inputTokens: 1e6, outputTokens: 0, cacheReadTokens: 0, cacheCreationTokens: 1e6, cacheWrite1hTokens: 1e6 };
  const price = priceOf('claude-opus-4-5');
  assert.equal(estimateCost(opus), price.input + (price.cacheWrite1h ?? price.cacheWrite));
});

test('prices: the models people use now, and retired ones still in their history, have one', () => {
  for (const id of ['claude-opus-5-6', 'claude-sonnet-5-6', 'claude-sonnet-4-20250514', 'claude-opus-4-1-20250805', 'gpt-6.3-astra', 'gpt-6.2-sol', 'gemini-4-carbon', 'gemini-3.8-flash']) assert.ok(priceOf(id), id);
  const table = JSON.parse(readFileSync(new URL('../lib/prices.json', import.meta.url), 'utf8'));
  for (const [id, price] of Object.entries(table.models)) assert.ok(price.input > 0, `${id} is listed at $0`);
});

test('prices: a prompt over the long-prompt size is billed at the long rates, whole request', () => {
  const item = (model, inputTokens) => ({ model, inputTokens, outputTokens: 1e6, cacheReadTokens: 0, cacheCreationTokens: 0 });
  const near = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-9, `${actual} is not ${expected}`);
  near(estimateCost(item('claude-haiku-5-5', 100_000)), 0.01 + 0.5);
  near(estimateCost(item('claude-haiku-5-5', 100_001)), 0.0500005 + 2.5);
  near(estimateCost(item('gpt-6.2-sol', 272_000)), 0.544 + 10);
  near(estimateCost(item('gpt-6.2-sol', 300_000)), 1.2 + 15);
});

test('a model with no price is named and left out of the cost, never shown as $0', async () => {
  const home = await makeHome({ codex: false, gemini: false });
  const history = await collectHistory({ env: { TOKOUNT_HISTORY_HOME: home } });
  const mixed = structuredClone(history);
  mixed.events[0].model = 'claude-next-9';
  const some = await collectSummary({ handle: 'tester', history: mixed });
  assert.deepEqual(some.pricing.unpricedModels, ['claude-next-9']);
  assert.equal(some.pricing.unpricedTokens, mixed.events[0].totalTokens);
  assert.equal(some.models.find(model => model.id === 'claude-next-9').cost, null);
  assert.ok(some.totals.totalCost > 0);
  for (const item of mixed.events) item.model = 'claude-next-9';
  const none = await collectSummary({ handle: 'tester', history: mixed });
  assert.equal(none.totals.totalCost, null);
  assert.equal(none.agents[0].cost, null);
});

test('model names read like the vendor writes them', () => {
  assert.equal(prettyModel('claude-opus-4-5-20251101'), 'Opus 4.5');
  assert.equal(prettyModel('gpt-5.1-codex'), 'GPT-5.1 Codex');
  assert.equal(prettyModel('gemini-2.5-pro'), 'Gemini 2.5 Pro');
  assert.equal(prettyModel('claude-3-5-sonnet-20241022'), 'Claude 3.5 Sonnet');
});

test('summary carries no paths and no project names', async () => {
  const home = await makeHome();
  const history = await collectHistory({ env: { TOKOUNT_HISTORY_HOME: home } });
  const summary = await collectSummary({ handle: 'tester', history });
  const text = JSON.stringify(summary);
  assert.equal(summary.schemaVersion, 1);
  assert.ok(!text.includes(home) && !text.includes('work-alpha') && !text.includes('0f3a'));
  assert.deepEqual(summary.projects, []);
  assert.equal(summary.totals.totalTokens, summary.agents.reduce((total, agent) => total + agent.tokens, 0));
});

test('telemetry payload contains approved runtime metadata and reader counts only', async () => {
  const home = await makeHome();
  const { reports } = await collectHistory({ env: { TOKOUNT_HISTORY_HOME: home } });
  const payload = telemetryPayload({ command: 'publish', durationMs: 12.4, error: null, reports });
  assert.deepEqual(Object.keys(payload).sort(), ['adapters', 'arch', 'command', 'durationMs', 'error', 'node', 'os', 'version']);
  assert.ok(!JSON.stringify(payload).includes(home));
});

test('--dry-run, --json, --report, --version and --help make no network call', async () => {
  const api = await fakeApi();
  const home = await makeHome();
  // Telemetry left on: a dry run must still make no network call at all.
  const { code, stdout } = await cli(['--dry-run'], { TOKOUNT_HISTORY_HOME: home, TOKOUNT_API: api.url });
  const json = await cli(['--json'], { TOKOUNT_HISTORY_HOME: home, TOKOUNT_API: api.url });
  const report = await cli(['--report', '--timezone', 'UTC', '--week', '2026-06-03'], { TOKOUNT_HISTORY_HOME: home, TOKOUNT_CACHE_FILE: join(home, 'report-cache.json'), TOKOUNT_DEVICE_ID: 'device-fixture', TOKOUNT_API: api.url });
  const version = await cli(['--version'], { TOKOUNT_API: api.url });
  const help = await cli(['--help'], { TOKOUNT_API: api.url });
  api.close();
  assert.equal(code, 0);
  assert.match(stdout, /Dry run: nothing was published/);
  assert.equal(JSON.parse(json.stdout).schemaVersion, 1);
  assert.equal(JSON.parse(report.stdout).schema, 'tokount.local-report');
  assert.equal(JSON.parse(report.stdout).schemaVersion, 1);
  assert.deepEqual(JSON.parse(report.stdout).period, { startDate: '2026-06-01', endDateExclusive: '2026-06-08' });
  assert.ok(!report.stdout.includes(home));
  assert.equal(JSON.parse(json.stdout).tz, undefined, 'no time zone in the summary');
  assert.equal(version.code, 0);
  assert.equal(help.code, 0);
  assert.equal(api.hits.length, 0);
});

test('plain tokount shows the numbers, publishes nothing, sends nothing and exits well', async () => {
  const api = await fakeApi();
  const home = await makeHome();
  const env = { TOKOUNT_HISTORY_HOME: home, TOKOUNT_API: api.url, HOME: home, USERPROFILE: home };
  // Even where a page is already owned: only a yes or --handle publishes.
  await mkdir(join(home, '.config', 'tokount'), { recursive: true });
  await writeFile(join(home, '.config', 'tokount', 'credentials.json'), '{"tester":"secret-token"}');
  for (const args of [[], ['--handle', 'yourname']]) {
    const { code, stdout, stderr } = await cli(args, env);
    assert.equal(code, 0, stderr);
    assert.match(stdout, /tokens · /);
    assert.match(stdout, /nothing has been published/);
    assert.match(stdout, /npx tokount --handle <name>/);
  }
  api.close();
  assert.equal(api.hits.length, 0);
});

test('publishing takes a yes and then a name; anything else publishes nothing', async () => {
  const choose = (answers, owned = []) => choosePublish(async () => (answers.length ? answers.shift() : assert.fail('asked too often')), { site: 'mycx.dev/tokount', owned });
  for (const first of ['', 'n', 'no', 'ada', null]) assert.equal(await choose([first]), null, String(first));
  assert.equal(await choose(['y', '']), null);
  assert.equal(await choose(['y', null]), null);
  assert.equal(await choose(['yes', '@Ada']), 'ada');
  assert.equal(await choose(['y', 'ada lovelace', 'ada-lovelace']), 'ada-lovelace');
  assert.equal(await choose([''], ['ada']), null);
  assert.equal(await choose(['y'], ['ada']), 'ada');
  assert.equal(await choose(['y', 'grace'], ['ada', 'grace']), 'grace');
});

test('a name that cannot work says what can', async () => {
  const { code, stderr } = await cli(['--handle', 'ada lovelace'], { TOKOUNT_TELEMETRY: '0' });
  assert.equal(code, 1);
  assert.match(stderr, /up to 39 letters/);
  assert.match(stderr, /npx tokount --handle ada/);
});

test('publish saves the claim token; telemetry is one metadata-and-counts call', async () => {
  const api = await fakeApi();
  const home = await makeHome();
  const config = await mkdtemp(join(tmpdir(), 'tokount-config-'));
  const { code, stdout } = await cli(['--handle', 'tester'], { TOKOUNT_HISTORY_HOME: home, TOKOUNT_API: api.url, HOME: config, USERPROFILE: config });
  api.close();
  assert.equal(code, 0, stdout);
  assert.deepEqual(api.hits.map(hit => hit.path), ['/api/tokount', '/api/tokount/telemetry']);
  assert.equal(api.hits[0].body.handle, 'tester');
  assert.equal(api.hits[1].body.command, 'publish');
  assert.equal(api.hits[1].body.error, null);
  assert.ok(!JSON.stringify(api.hits[1].body).includes(home));
});

test('a taken handle fails clearly with a stable code', async () => {
  const api = await fakeApi();
  const home = await makeHome();
  const config = await mkdtemp(join(tmpdir(), 'tokount-config-'));
  const { code, stderr } = await cli(['--handle', 'taken'], { TOKOUNT_HISTORY_HOME: home, TOKOUNT_API: api.url, HOME: config, USERPROFILE: config });
  api.close();
  assert.equal(code, 1);
  assert.match(stderr, /belongs to someone else/);
  assert.match(stderr, /E_TAKEN/);
  assert.equal(api.hits.at(-1).body.error, 'E_TAKEN');
});

test('no history: a clear error, not a stack trace', async () => {
  const empty = await mkdtemp(join(tmpdir(), 'tokount-empty-'));
  const { code, stderr } = await cli(['--dry-run'], { TOKOUNT_HISTORY_HOME: empty, TOKOUNT_TELEMETRY: '0' });
  assert.equal(code, 1);
  assert.match(stderr, /no Claude Code, Codex or Gemini usage history/);
  assert.doesNotMatch(stderr, /at .*\.mjs/);
});

test('doctor prints counts, never paths', async () => {
  const home = await makeHome();
  const { code, stdout } = await cli(['doctor'], { TOKOUNT_HISTORY_HOME: home, TOKOUNT_TELEMETRY: '0' });
  assert.equal(code, 0);
  assert.match(stdout, /claude\s+found/);
  assert.match(stdout, /zstd: /);
  assert.ok(!stdout.includes(home));
});
