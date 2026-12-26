import test from 'node:test';
import vm from 'node:vm';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { createApp, safeJson } from '../src/app.mjs';
import { readSummary } from '../src/summary.mjs';

function memoryStore() {
  const values = new Map();
  return { values, async get(k) { return values.get(k) || null; }, async set(k, v) { values.set(k, v); } };
}
const summary = handle => ({ schemaVersion: 1, handle, totals: { totalTokens: 1 }, models: [] });

test('claim, protect, update and expire a handle', async t => {
  const store = memoryStore(); let clock = Date.parse('2026-11-22T12:00:00Z');
  const app = await createApp({ store, now: () => clock });
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve, reject) => { server.once('listening', resolve); server.once('error', reject); });
  t.after(() => new Promise(resolve => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}`;
  const claim = await fetch(`${base}/api/tokount`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ handle: 'niko', summary: summary('niko') }) });
  assert.equal(claim.status, 200); const first = await claim.json(); assert.ok(first.claimToken);
  const overwrite = await fetch(`${base}/api/tokount`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ handle: 'niko', summary: summary('niko') }) });
  assert.equal(overwrite.status, 409);
  const update = await fetch(`${base}/api/tokount`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ handle: 'niko', summary: summary('niko'), claimToken: first.claimToken }) });
  assert.equal(update.status, 200);
  clock += 31 * 86_400_000;
  assert.equal((await fetch(`${base}/tokount/niko`)).status, 410);
  const reclaim = await fetch(`${base}/api/tokount`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ handle: 'niko', summary: summary('niko') }) });
  assert.equal(reclaim.status, 409);
});

test('the landing example stays live past 30 days; every other story expires', async t => {
  const store = memoryStore(); let clock = Date.parse('2026-11-26T14:41:50Z');
  const app = await createApp({ store, now: () => clock });
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve, reject) => { server.once('listening', resolve); server.once('error', reject); });
  t.after(() => new Promise(resolve => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}`;
  const publish = handle => fetch(`${base}/api/tokount`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ handle, summary: summary(handle) }) });
  for (const handle of ['nikotsy', 'someone']) assert.equal((await publish(handle)).status, 200);
  clock += 400 * 86_400_000;
  assert.equal((await fetch(`${base}/tokount/nikotsy`)).status, 200);
  assert.equal((await fetch(`${base}/tokount/NIKOTSY`)).status, 200);
  assert.equal((await fetch(`${base}/tokount/someone`)).status, 410);
  assert.equal((await publish('nikotsy')).status, 409, 'staying live does not open the handle to others');
});

test('malformed publish JSON is a client error, not an Ops error', async t => {
  const app = await createApp({ store: memoryStore() });
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve, reject) => { server.once('listening', resolve); server.once('error', reject); });
  t.after(() => new Promise(resolve => server.close(resolve)));
  const events = [];
  const originalLog = console.log;
  console.log = value => events.push(value);
  t.after(() => { console.log = originalLog; });

  const response = await fetch(`http://127.0.0.1:${server.address().port}/api/tokount`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: '{'
  });
  assert.equal(response.status, 400);
  assert.equal((await response.json()).error, 'Malformed JSON.');
  assert.equal(events.some(line => String(line).includes('service.error')), false);
});

/** A full summary with the fields package/lib/summary.mjs sends. */
const full = (handle, model = 'claude-opus-5-6', name = 'Opus 5.6') => ({
  schemaVersion: 1, handle, generated: '2026-12-20T10:00:00.000Z', first: '2026-11-02', last: '2026-12-20', span: 49, activeDays: 3,
  totals: { inputTokens: 1, outputTokens: 2, cacheReadTokens: 3, cacheCreationTokens: 4, totalTokens: 10, totalCost: null }, cacheShare: 0.3,
  streak: { days: 1, from: '2026-11-02', to: '2026-11-02' }, bigDay: { date: '2026-11-02', cost: null, tokens: 5, models: [name] }, bigTokDay: { date: '2026-11-02', tokens: 5 },
  agents: [{ name: 'claude', cost: null, tokens: 10, days: 3 }],
  models: [{ id: model, name, cost: null, tokens: 10, out: 2, first: '2026-11-02', last: '2026-12-20', agent: 'claude', days: 3 }], modelCount: 1,
  eras: [{ id: model, name, from: '2026-11', to: '2026-12' }], months: [{ month: '2026-11', claude: null }], monthOut: [{ month: '2026-11', out: 2, pricedOut: 0, cost: null, days: 3 }],
  sessMonths: [{ month: '2026-11', n: 1, out: 2 }], sessionsByAgent: { claude: 1 }, sessionsAll: 1, today: '2026-12-20',
  weekday: Array(7).fill(0), heat: Array.from({ length: 7 }, () => Array(24).fill(0)), byHour: Array(24).fill(0), peakHour: 10, night: 0, morning: 0,
  sessions: { count: 1, top: { cost: null, tokens: 10, first: '2026-11-02T10:00:00.000Z', last: '2026-12-20T10:00:00Z' }, longestHours: 1 },
  projects: [], words: 1.5, pricing: { generated: '2026-12-26', unpricedTokens: 10, unpricedModels: [model] }
});

test('a summary is read field by field: a good one is unchanged, an unexpected value is named', () => {
  const good = full('ada');
  assert.deepEqual(readSummary(good), { summary: good, problems: [] });
  for (const id of ['claude-opus-4-5@20250929', 'openrouter/anthropic/claude-opus-5.6:beta', 'claude-opus-5-6[1m]', 'arn:aws:bedrock:us-east-1:000000000000:inference-profile/x']) assert.deepEqual(readSummary(full('ada', id)).problems, [], id);
  const cases = [
    ['models[0].name', s => { s.models[0].name = 'a<b>'; }], ['models[0].id', s => { s.models[0].id = 'x"y'; }], ['agents[0].name', s => { s.agents[0].name = 'other'; }],
    ['eras[0].name', s => { s.eras[0].name = '&lt;'; }], ['bigDay.models[0]', s => { s.bigDay.models = ["it's"]; }], ['pricing.unpricedModels[0]', s => { s.pricing.unpricedModels = ['`x`']; }],
    ['streak.days', s => { s.streak.days = '4'; }], ['totals.totalTokens', s => { s.totals.totalTokens = '10'; }], ['agents[0].days', s => { s.agents[0].days = '<i>'; }], ['heat[1][2]', s => { s.heat[1][2] = 'x'; }],
    ['first', s => { s.first = '2026-13-40'; }], ['generated', s => { s.generated = 'now'; }], ['months[0].month', s => { s.months[0].month = 'May'; }], ['span', s => { s.span = -1; }], ['streak', s => { s.streak = 'x'; }]
  ];
  for (const [path, change] of cases) {
    const bad = full('ada'); change(bad);
    const { summary, problems } = readSummary(bad);
    assert.equal(problems[0], path);
    if (path !== 'agents[0].name') assert.deepEqual(readSummary(summary).problems, [], `${path}: the clean copy is clean`); // an agent we don't know is shown as "unknown"
    assert.doesNotMatch(JSON.stringify(summary), /[<>&'`]/, path);
  }
  const extra = { ...full('ada'), note: 'x', months: [{ month: '2026-11', claude: 1, other: 2 }] };
  assert.equal(readSummary(extra).summary.note, undefined);
  assert.deepEqual(readSummary(extra).summary.months, [{ month: '2026-11', claude: 1 }]);
});

test('publish refuses unexpected values; a story stored earlier still opens, from a clean copy', async t => {
  const store = memoryStore();
  const app = await createApp({ store, now: () => Date.parse('2026-12-26T00:00:00Z') });
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve, reject) => { server.once('listening', resolve); server.once('error', reject); });
  t.after(() => new Promise(resolve => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}`;
  const publish = body => fetch(`${base}/api/tokount`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ handle: body.handle, summary: body }) });
  const refused = await publish(full('ada', 'claude-opus-5-6', 'a<b>c'));
  assert.equal(refused.status, 400);
  const { error } = await refused.json();
  assert.match(error, /bigDay\.models\[0\]/);
  assert.doesNotMatch(error, /a<b>c/, 'the value itself is not repeated');
  assert.equal(store.values.has('ada'), false);
  assert.equal((await publish(full('ada'))).status, 200);
  assert.deepEqual(store.values.get('ada').summary, full('ada'));

  store.values.set('old', { summary: { ...full('old', 'claude-opus-5-6', '</script><b>c'), streak: { days: '<i>', from: '2026-11-02', to: '2026-11-02' } }, expiresAt: '2027-01-01T00:00:00Z', updatedAt: 'x' });
  const old = await fetch(`${base}/tokount/old`);
  assert.equal(old.status, 200);
  const data = (await old.text()).match(/<script type="application\/json" id="data">(.*?)<\/script>/)[1];
  assert.equal(JSON.parse(data).models[0].name, '/scriptbc');
  assert.equal(JSON.parse(data).streak.days, 0);
  assert.equal((await fetch(`${base}/tokount/old/og.png`)).status, 200);
});

test('pages run only their own script', async t => {
  const store = memoryStore();
  store.values.set('ada', { summary: full('ada'), expiresAt: '2999-01-01T00:00:00Z', updatedAt: 'x' });
  const app = await createApp({ store });
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve, reject) => { server.once('listening', resolve); server.once('error', reject); });
  t.after(() => new Promise(resolve => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}`;
  for (const path of ['/tokount/', '/tokount/ada', '/tokount/nobody', '/tokount/a/b', '/tokount/index.md', '/tokount/favicon.svg', '/api/health']) {
    const response = await fetch(base + path);
    const policy = response.headers.get('content-security-policy');
    assert.match(policy, /default-src 'none'/, path);
    assert.doesNotMatch(policy.match(/script-src[^;]*/)[0], /unsafe|https:|\*/, path);
    assert.equal(response.headers.get('x-content-type-options'), 'nosniff', path);
    const html = await response.text();
    const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)];
    if (response.headers.get('content-type').startsWith('text/html') && path !== '/tokount/a/b') assert.equal(scripts.length, 1, path);
    for (const [, code] of scripts) assert.ok(policy.includes(createHash('sha256').update(code).digest('base64')), `${path}: the page's own script is allowed`);
    assert.doesNotMatch(html, / on(?:load|click|error)=/, `${path}: no inline handlers`);
  }
  assert.match((await fetch(`${base}/tokount/ada`)).headers.get('content-security-policy'), /; sandbox allow-scripts /);
});

async function serve(t, stories = {}) {
  const store = memoryStore();
  for (const [handle, story] of Object.entries(stories)) store.values.set(handle, { summary: story, expiresAt: '2999-01-01T00:00:00Z', updatedAt: 'x' });
  const app = await createApp({ store });
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve, reject) => { server.once('listening', resolve); server.once('error', reject); });
  t.after(() => new Promise(resolve => server.close(resolve)));
  return { store, base: `http://127.0.0.1:${server.address().port}` };
}
const post = (base, body, headers = {}) => fetch(`${base}/api/tokount`, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body });
const scriptOf = html => html.match(/<script>([\s\S]*?)<\/script>/)[1];
const dataOf = html => html.match(/<script type="application\/json" id="data">([\s\S]*?)<\/script>/)[1];
/** The slides a story's own script builds from `data`, without a browser. */
function slides(script, data) {
  const context = { document: { getElementById: () => ({ textContent: JSON.stringify(data) }) } };
  vm.runInNewContext(`${script.split('/* ---------- render ---------- */')[0]};globalThis.slides = S.map(slide => (slide.ghost ?? '') + slide.html).join('');`, context);
  return context.slides;
}

test('a request that cannot be a publish gets a plain refusal, never a server error', async t => {
  const { base, store } = await serve(t);
  const events = [];
  const originalLog = console.log;
  console.log = value => events.push(String(value));
  t.after(() => { console.log = originalLog; });
  const odd = [{ toString: 1 }, { toString: null, valueOf: null }, ['x'], 7, true, null];
  for (const value of odd) {
    assert.equal((await post(base, JSON.stringify({ handle: value, summary: full('ada') }))).status, 400, `handle ${JSON.stringify(value)}`);
    assert.equal((await post(base, JSON.stringify({ handle: 'ada', summary: value }))).status, 400, `summary ${JSON.stringify(value)}`);
    for (const change of [s => { s.models[0].name = value; }, s => { s.models[0] = value; }, s => { s.eras = value; }, s => { s.bigDay.models = [value]; }, s => { s.first = value; }, s => { s.totals = value; }, s => { s.heat = [value]; }, s => { s.months = [value]; }]) {
      const body = full('ada'); change(body);
      assert.equal((await post(base, JSON.stringify({ handle: 'ada', summary: body }))).status, 400, `${change} ${JSON.stringify(value)}`);
    }
  }
  for (const body of ['null', '[]', '7', '"x"', '']) assert.equal((await post(base, body)).status, 400, body);
  assert.equal((await post(base, JSON.stringify({ handle: 'ada', summary: { note: 'x'.repeat(200_000) } }))).status, 413);
  assert.equal((await post(base, '{}', { 'content-encoding': 'nope' })).status, 415);
  assert.equal((await post(base, '{}', { 'content-type': 'application/json; charset=nope' })).status, 415);
  assert.equal(store.values.size, 0);
  store.values.set('eve', { summary: full('eve'), claimHash: 'a'.repeat(64) });
  for (const claimToken of odd) assert.equal((await post(base, JSON.stringify({ handle: 'eve', summary: full('eve'), claimToken }))).status, 409, JSON.stringify(claimToken));
  assert.equal(events.some(line => line.includes('service.error')), false);
});

test('a publish stores only the fields a story has', async t => {
  const { base, store } = await serve(t);
  assert.equal((await post(base, JSON.stringify({ handle: 'ada', summary: { ...full('ada'), note: '<b>', totals: { ...full('ada').totals, note: 1 } } }))).status, 200);
  assert.deepEqual(store.values.get('ada').summary, full('ada'));
});

test('stored text goes into the data block as is: no replacement patterns, no markup', async t => {
  const names = ["$'", '$`', '$&', '$$', '$1', '</script>', '<!--', '__DATA__'];
  const stories = Object.fromEntries(names.map((name, i) => [`s${i}`, { ...full(`s${i}`, name, name), generated: name }]));
  const { base } = await serve(t, { plain: full('plain'), ...stories });
  const script = scriptOf(await (await fetch(`${base}/tokount/plain`)).text());
  for (const [i, name] of names.entries()) {
    const html = await (await fetch(`${base}/tokount/s${i}`)).text();
    assert.equal(scriptOf(html), script, `${name}: the page's script is unchanged`);
    assert.equal(JSON.parse(dataOf(html)).handle, `s${i}`, name);
    assert.doesNotMatch(dataOf(html), /[<>$]/, name);
  }
  const source = readFileSync(new URL('../src/app.mjs', import.meta.url), 'utf8');
  assert.match(source, /\.replace\('"__DATA__"', \(\) => safeJson\(/, 'inserted through a function, so $ has no meaning');
  assert.match(source, /\.replace\('<title>tokount<\/title>', \(\) => storyHead\(/);
});

test('a story runs apart from the site: its sandbox never shares the origin', async t => {
  const { base } = await serve(t, { ada: full('ada') });
  const policy = (await fetch(`${base}/tokount/ada`)).headers.get('content-security-policy');
  assert.equal(policy.match(/sandbox ([^;]*)/)[1], 'allow-scripts allow-downloads allow-popups allow-popups-to-escape-sandbox');
  assert.match(policy, /default-src 'none'/);
  assert.match(policy, /base-uri 'none'; form-action 'none'/);
});

test('the story escapes every name itself, whatever data it is given', async t => {
  const { base } = await serve(t, { ada: full('ada') });
  const script = scriptOf(await (await fetch(`${base}/tokount/ada`)).text());
  const mark = '<mark a="b">\'&';
  const data = full('ada', mark, mark);
  data.handle = mark; data.generated = mark; data.agents[0].name = mark; data.months = [{ month: '2026-11', [mark]: 1 }];
  const html = slides(script, data);
  assert.doesNotMatch(html, /<mark|a="b"/);
  assert.ok(html.split('&#60;mark').length > 8, 'the names are there, escaped');
});

test('a story without Claude Code history has no broken numbers', async t => {
  const { base } = await serve(t, { ada: full('ada') });
  const script = scriptOf(await (await fetch(`${base}/tokount/ada`)).text());
  const data = full('ada', 'gpt-5.1-codex', 'GPT-5.1 Codex');
  data.agents[0].name = 'codex'; data.models[0].agent = 'codex'; data.months = [{ month: '2026-11', codex: 1 }]; data.sessionsByAgent = { codex: 1 };
  const html = slides(script, data);
  assert.match(html, /100% Codex\./);
  assert.match(html, /Not priced/);
  assert.deepEqual(html.replace(/ style="[^"]*"/g, '').match(/.{0,60}(?:NaN|undefined|Infinity|\$0\b).{0,30}/g), null);
});

test('data written into a page cannot end its own block', () => {
  const value = { name: '</script><!--' };
  assert.doesNotMatch(safeJson(value), /[<>]/);
  assert.deepEqual(JSON.parse(safeJson(value)), value);
});
