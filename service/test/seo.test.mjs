import test from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/app.mjs';
import { storySvg } from '../src/og.mjs';
import { LANDING_DATE_PUBLISHED, landingContent } from '../src/public-content.mjs';

const memory = () => { const values = new Map(); return { async get(k) { return values.get(k) || null; }, async set(k, v) { values.set(k, v); } }; };
const summary = handle => ({ schemaVersion: 1, handle, generated: '2026-11-26T10:00:00.000Z', first: '2026-01-01', last: '2026-11-26', activeDays: 40, totals: { totalTokens: 1.5e9, totalCost: 812 }, models: [{ id: 'claude-opus-4-5', name: 'Opus 4.5', tokens: 1.5e9, first: '2026-01-01', last: '2026-11-26' }], streak: { days: 9 } });

async function serve(t) {
  const app = await createApp({ store: memory(), now: () => Date.parse('2026-11-26T12:00:00Z') });
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve, reject) => { server.once('listening', resolve); server.once('error', reject); });
  t.after(() => new Promise(resolve => server.close(resolve)));
  return { base: `http://127.0.0.1:${server.address().port}` };
}

test('landing: readable HTML, metadata, canonical redirect, markdown alternate and structured data', async t => {
  const { base } = await serve(t);
  const response = await fetch(`${base}/tokount/`);
  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-type'), /^text\/html/);
  const html = await response.text();
  assert.match(html, /<html lang="en" dir="ltr">/);
  assert.match(html, /<h1>Meet <span>tokount\.<\/span><\/h1>/);
  assert.match(html, /The privacy promise\./);
  assert.doesNotMatch(html, /\{\{[A-Z0-9_]+\}\}/);
  assert.match(html, /<link rel="canonical" href="https:\/\/mycx\.dev\/tokount\/">/);
  assert.match(html, /<link rel="alternate" type="text\/markdown" href="\/tokount\/index\.md">/);
  assert.match(html, /property="og:image" content="https:\/\/mycx\.dev\/tokount\/og\.png"/);
  assert.match(html, /name="twitter:card" content="summary_large_image"/);
  const structuredData = JSON.parse(html.match(/<script type="application\/ld\+json">(.*?)<\/script>/)[1]);
  assert.equal(structuredData['@context'], 'https://schema.org');
  assert.deepEqual(structuredData['@graph'].map(node => node['@type']), ['SoftwareApplication', 'WebSite', 'WebPage', 'BreadcrumbList']);
  const software = structuredData['@graph'][0];
  assert.equal(software.offers['@type'], 'Offer');
  assert.equal(software.publisher.name, 'Mycelium LLC');
  const webPage = structuredData['@graph'][2];
  assert.equal(webPage.datePublished, LANDING_DATE_PUBLISHED);
  assert.ok(Number.isFinite(Date.parse(webPage.dateModified)));
  assert.ok(Date.parse(webPage.dateModified) >= Date.parse(webPage.datePublished));
  assert.match(html, /content="index, follow"/);
  assert.match(html, /rel="license"/);
  const withoutSlash = await fetch(`${base}/tokount`, { redirect: 'manual' });
  assert.equal(withoutSlash.status, 301);
  assert.equal(withoutSlash.headers.get('location'), '/tokount/');
  const withQuery = await fetch(`${base}/tokount?utm=x`, { redirect: 'manual' });
  assert.equal(withQuery.status, 301);
  assert.equal(withQuery.headers.get('location'), '/tokount/?utm=x');
  const image = await fetch(`${base}/tokount/og.png`);
  assert.equal(image.headers.get('content-type'), 'image/png');
  const bytes = Buffer.from(await image.arrayBuffer());
  assert.equal(bytes.readUInt32BE(16), 1200);
  assert.equal(bytes.readUInt32BE(20), 630);
});

test('machine-readable landing routes share the landing content and correct crawler headers', async t => {
  const { base } = await serve(t);
  const markdown = await fetch(`${base}/tokount/index.md`);
  assert.equal(markdown.status, 200);
  assert.match(markdown.headers.get('content-type'), /^text\/markdown/);
  assert.match(markdown.headers.get('x-robots-tag'), /noindex/);
  const markdownBody = await markdown.text();
  assert.match(markdownBody, /^---\ntitle:/);
  assert.match(markdownBody, /# Meet tokount\./);
  assert.match(markdownBody, /The privacy promise\./);
  assert.match(markdownBody, /publisher: Mycelium LLC/);
  assert.match(markdownBody, /© 2026 Mycelium LLC/);
  assert.match(markdownBody, /\[Open source on GitHub\]\(https:\/\/github\.com\/Mycelium-LLC\/tokount\)/);

  const llms = await fetch(`${base}/tokount/llms.txt`);
  assert.equal(llms.status, 200);
  assert.match(llms.headers.get('content-type'), /^text\/plain/);
  const llmsBody = await llms.text();
  assert.match(llmsBody, /^# tokount\n\n> /);
  assert.match(llmsBody, /`npx tokount`/);
  assert.match(llmsBody, /https:\/\/mycx\.dev\/tokount\/index\.md/);
  assert.match(llmsBody, /https:\/\/www\.npmjs\.com\/package\/tokount/);
  assert.match(llmsBody, /Your prompts, responses, code, transcripts, file paths and project names never leave/);
  assert.ok(llmsBody.includes(landingContent.privacy.rows[0].body), 'llms.txt carries the shared telemetry wording verbatim');
  assert.match(llmsBody, /© 2026 Mycelium LLC/);

  const full = await fetch(`${base}/tokount/llms-full.txt`);
  assert.equal(full.status, 200);
  assert.match(full.headers.get('content-type'), /^text\/plain/);
  const fullBody = await full.text();
  assert.match(fullBody, /# Meet tokount\./);
  assert.match(fullBody, /The privacy promise\./);
  assert.match(fullBody, /Button states: Copy Command; Command Copied\./);
  assert.doesNotMatch(fullBody, /\n---\ntitle:/, 'llms-full.txt has no mid-file YAML front matter');
  assert.match(fullBody, /© 2026 Mycelium LLC/);
});

test('a story with no known price never carries a $0', () => {
  const svg = cost => storySvg('ada', { ...summary('ada'), totals: { totalTokens: 5e6, totalCost: cost } });
  assert.match(svg(null), />Not priced</);
  assert.match(svg(0), />Not priced</);
  assert.match(svg(0.4), />&lt;\$1</);
  assert.match(svg(812), />\$812</);
});

test('unknown tokount paths return a useful noindex 404 page', async t => {
  const { base } = await serve(t);
  for (const path of ['/tokount/not/a/route', '/tokount/a/b/c', '/tokount/x@y', '/tokount/-bad', '/tokount/Bad%20Name']) {
    const response = await fetch(base + path);
    assert.equal(response.status, 404, path);
    assert.match(response.headers.get('content-type'), /^text\/html/, path);
    const html = await response.text();
    assert.match(html, /<meta name="robots" content="noindex">/, path);
    assert.match(html, /href="\/tokount\/"/, path);
    assert.match(html, /This tokount page does not exist\./, path);
    assert.match(html, /<link rel="icon" href="\/tokount\/favicon\.svg" type="image\/svg\+xml">/, path);
  }
});

test('a story page is noindex with its own share image; a missing one is noindex too', async t => {
  const { base } = await serve(t);
  const claim = await fetch(`${base}/api/tokount`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ handle: 'ada', summary: summary('ada') }) });
  assert.equal(claim.status, 200);
  const html = await (await fetch(`${base}/tokount/ada`)).text();
  assert.match(html, /<meta name="robots" content="noindex, follow">/);
  assert.match(html, /property="og:image" content="https:\/\/mycx\.dev\/tokount\/ada\/og\.png/);
  assert.match(html, /<title>@ada’s tokount: 1\.5B tokens<\/title>/);
  assert.match(html, /<link rel="icon" href="\/tokount\/favicon\.svg" type="image\/svg\+xml">/);
  assert.match(html, /<link rel="apple-touch-icon" href="\/tokount\/apple-touch-icon\.png">/);
  const image = await fetch(`${base}/tokount/ada/og.png`);
  assert.equal(image.status, 200);
  assert.equal(image.headers.get('content-type'), 'image/png');
  const missing = await fetch(`${base}/tokount/nobody`);
  assert.equal(missing.status, 404);
  const missingHtml = await missing.text();
  assert.match(missingHtml, /content="noindex"/);
  assert.match(missingHtml, /<p class="missing" id="missing">@nobody has no tokount yet\. Make it yours below\.<\/p>/, 'the server renders the missing-handle note without JavaScript');
  assert.doesNotMatch(missingHtml, /dataset\.missing/, 'the missing-handle state does not depend on JavaScript');
  const unknown = await fetch(`${base}/tokount/no/such/page`);
  assert.equal(unknown.status, 404);
  assert.match(await unknown.text(), /This tokount page does not exist/);
  assert.equal((await fetch(`${base}/tokount/nobody/og.png`)).status, 404);
});

test('health, version and telemetry', async t => {
  const { base } = await serve(t);
  for (const path of ['/api/health', '/api/tokount/health']) {
    const body = await (await fetch(base + path)).json();
    assert.equal(body.app, 'tokount');
    assert.match(body.version, /^\d+\.\d+\.\d+$/);
  }
  const version = await fetch(`${base}/tokount/version.json`);
  assert.match(version.headers.get('content-type'), /json/);
  const ok = await fetch(`${base}/api/tokount/telemetry`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ version: '0.1.0', os: 'win32', arch: 'x64', node: 22, command: 'publish', durationMs: 900, error: null, adapters: [{ agent: 'claude', schema: 'claude-assistant-usage-v2', found: true, files: 3, records: 10, accepted: 4, path: '/Users/x' }] }) });
  assert.equal(ok.status, 204);
  const bad = await fetch(`${base}/api/tokount/telemetry`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ command: 'rm -rf', version: '0.1.0' }) });
  assert.equal(bad.status, 400);
});

test('tab and home-screen icons: served with their types, linked from the landing and a story, never a handle', async t => {
  const { base } = await serve(t);
  const types = { 'favicon.svg': /svg/, 'favicon.ico': /icon/, 'favicon-32.png': /png/, 'apple-touch-icon.png': /png/, 'icon-192.png': /png/, 'icon-512.png': /png/, 'manifest.webmanifest': /manifest\+json/ };
  for (const [name, type] of Object.entries(types)) {
    const res = await fetch(`${base}/tokount/${name}`);
    assert.equal(res.status, 200, name);
    assert.match(res.headers.get('content-type'), type, name);
    assert.ok((await res.arrayBuffer()).byteLength > 100, name);
  }
  const landing = await (await fetch(`${base}/tokount/`)).text();
  for (const href of ['/tokount/favicon.svg', '/tokount/favicon.ico', '/tokount/apple-touch-icon.png', '/tokount/manifest.webmanifest']) assert.ok(landing.includes(`href="${href}"`), href);
  assert.ok(!landing.includes('rel="icon" href="/tokount/brand.svg"'));
  for (const handle of ['favicon.svg', 'index.md', 'llms.txt', 'llms-full.txt']) {
    const claim = await fetch(`${base}/api/tokount`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ handle, summary: {} }) });
    assert.equal(claim.status, 400, handle);
  }
});
