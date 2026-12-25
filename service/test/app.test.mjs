import test from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/app.mjs';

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
