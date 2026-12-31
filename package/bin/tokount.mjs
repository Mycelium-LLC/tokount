#!/usr/bin/env node
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { chooseName, choosePublish, cleanHandle, HANDLE, HANDLE_RULE, terminal } from '../lib/ask.mjs';
import { collectHistory } from '../lib/collectors/index.mjs';
import { zstdSupported } from '../lib/collectors/shared.mjs';
import { pricesGenerated } from '../lib/prices.mjs';
import { localReport } from '../lib/report.mjs';
import { reportCacheFile } from '../lib/report-cache.mjs';
import { collectSummary } from '../lib/summary.mjs';
import { sendTelemetry, telemetryEnabled, telemetryPayload } from '../lib/telemetry.mjs';
import { COMMIT, VERSION } from '../lib/version.mjs';

const API = process.env.TOKOUNT_API || 'https://mycx.dev/api/tokount';
const SITE = process.env.TOKOUNT_SITE || 'https://mycx.dev/tokount';
const configDir = join(homedir(), '.config', 'tokount');
const configFile = join(configDir, 'credentials.json');
const started = Date.now();
const fmt = new Intl.NumberFormat('en-US');
const compact = new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 });
const dollars = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
/** Nothing with a price is "not priced"; a few cents are "<$1". Neither may read as $0. */
const usd = value => (value === null ? 'not priced' : value > 0 && value < 1 ? '<$1' : dollars.format(value));
const days = count => `${fmt.format(count)} day${count === 1 ? '' : 's'}`;

const HELP = `
  tokount ${VERSION}: your Claude Code, Codex and Gemini history as a story page.

  npx tokount                       read your history here and show your numbers, then ask
                                    whether to publish them; without a yes, nothing is sent
  npx tokount --handle <name>       publish the story at mycx.dev/tokount/<name> for 30 days,
                                    without asking
  npx tokount --dry-run             show your numbers, never ask, publish nothing
  npx tokount --json                print the exact summary that would be sent, publish nothing
  npx tokount --report              print the local usage and reader report as JSON, send nothing
      --timezone <IANA>             choose the report timezone explicitly
      --week <YYYY-MM-DD>           choose any date in the Monday-based report week
      --full-scan                   ignore reusable incremental state for this report
      --reset-cache                 remove local incremental state before this report
  npx tokount doctor                what each history reader found (counts only)
  npx tokount --version

  Only a derived summary leaves your computer: totals, dates, model names and patterns.
  Prompts, responses, code, file paths and project names never do.
  Your handle is yours: a token saved in ~/.config/tokount protects it.

  A publish and doctor send anonymous run counts (version, OS, how many records each
  reader accepted, an error code) to keep the readers working. Everything else sends
  nothing, plain \`npx tokount\` included unless you say yes. Turn the counts off with
  TOKOUNT_TELEMETRY=0 or DO_NOT_TRACK=1.
`;

/** A failure the user can act on, with a stable code for telemetry. */
class TokountError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}

let command = 'preview';
let reports = [];
let waited = 0; // time spent at a question, kept out of the reported duration

/** Only a publish and doctor report counts. A preview, a dry run, --json, --version and --help send nothing at all. */
const REPORTED = new Set(['publish', 'doctor']);

async function finish(error) {
  if (REPORTED.has(command) && error?.code !== 'E_USAGE') await sendTelemetry(API, telemetryPayload({ command, durationMs: Date.now() - started - waited, error: error?.code || (error ? 'E_UNEXPECTED' : null), reports }));
  if (error) {
    console.error(`\n  tokount: ${error instanceof TokountError ? error.message : `something went wrong (${error.message || error}).`}`);
    if (error.code !== 'E_USAGE') console.error(`  code ${error.code || 'E_UNEXPECTED'} · tokount ${VERSION} · run \`npx tokount doctor\` for details\n`);
    process.exitCode = 1;
  }
}

function parse(argv) {
  if (argv.length === 1 && argv[0] === '-h') return { values: { help: true }, positionals: [] };
  try {
    return parseArgs({
      args: argv,
      allowPositionals: true,
      options: {
        handle: { type: 'string', short: 'h' },
        'dry-run': { type: 'boolean' },
        json: { type: 'boolean' },
        report: { type: 'boolean' },
        timezone: { type: 'string' },
        week: { type: 'string' },
        'full-scan': { type: 'boolean' },
        'reset-cache': { type: 'boolean' },
        version: { type: 'boolean', short: 'v' },
        help: { type: 'boolean' }
      },
      strict: true
    });
  } catch (error) {
    throw new TokountError('E_USAGE', `${error.message}\n${HELP}`);
  }
}

function printSummary(summary, history) {
  console.log(`\n  ${summary.first} → ${summary.last} · ${fmt.format(summary.activeDays)} active day${summary.activeDays === 1 ? '' : 's'} · ${Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'}`);
  console.log(`  ${compact.format(summary.totals.totalTokens)} tokens · ${summary.totals.totalCost === null ? 'not priced' : `${usd(summary.totals.totalCost)} at list prices`}\n`);
  for (const agent of summary.agents) console.log(`  ${agent.name.padEnd(8)} ${compact.format(agent.tokens).padStart(8)} tokens  ${usd(agent.cost).padStart(10)}  ${days(agent.days)}`);
  console.log(`\n  Top models: ${summary.models.slice(0, 3).map(model => model.name).join(', ')}`);
  console.log(`  Longest streak: ${days(summary.streak.days)} · peak hour ${String(summary.peakHour).padStart(2, '0')}:00`);
  const { unpricedModels, unpricedTokens } = summary.pricing;
  if (unpricedModels.length) console.log(`  Not priced: ${unpricedModels.join(', ')}. No known list price, so ${summary.totals.totalCost === null ? 'there is no cost to show' : `the cost leaves out ${compact.format(unpricedTokens)} tokens`}.`);
  const skipped = history.reports.filter(report => report.unreadable);
  if (skipped.length) console.log(`  ${skipped.map(report => `${report.agent}: ${report.unreadable} file(s) unreadable`).join(' · ')}`);
}

async function doctor() {
  const history = await collectHistory();
  reports = history.reports;
  console.log(`\n  tokount ${VERSION} (${COMMIT.slice(0, 7)}) · Node ${process.versions.node} · ${process.platform}/${process.arch}`);
  console.log(`  zstd: ${zstdSupported ? 'yes' : 'no (Node 22.15+ reads compressed Codex history)'} · prices from ${pricesGenerated} · telemetry ${telemetryEnabled() ? 'on' : 'off'}\n`);
  for (const report of history.reports) {
    const state = report.found ? 'found' : 'not found';
    console.log(`  ${report.agent.padEnd(7)} ${state.padEnd(10)} schema ${report.schema}`);
    if (!report.found) continue;
    console.log(`          ${fmt.format(report.files)} files · ${fmt.format(report.records)} lines · ${fmt.format(report.accepted)} usage records · ${fmt.format(report.duplicates)} duplicates · ${(report.ms / 1000).toFixed(1)} s`);
    if (report.invalidJson || report.unreadable) console.log(`          ${fmt.format(report.invalidJson)} invalid lines · ${fmt.format(report.unreadable)} unreadable files`);
  }
  console.log(history.events.length ? `\n  Ready: ${fmt.format(history.events.length)} usage records.\n` : '\n  No usage history found. tokount reads ~/.claude, ~/.codex and ~/.gemini (or CLAUDE_CONFIG_DIR, CODEX_HOME, GEMINI_CLI_HOME).\n');
}

async function run() {
  const { values, positionals } = parse(process.argv.slice(2));
  if (values.version) { console.log(`tokount ${VERSION} (${COMMIT})`); command = 'version'; return; }
  if (values.help) { console.log(HELP); command = 'help'; return; }
  if (positionals[0] === 'doctor') { command = 'doctor'; return doctor(); }
  if (values.report && !positionals.length) {
    command = 'report';
    if (values['reset-cache']) await Promise.all([rm(reportCacheFile(), { force: true }), rm(`${reportCacheFile()}.previous`, { force: true })]);
    const period = values.week ? { startDate: values.week, endDateExclusive: values.week } : undefined;
    if (period) {
      const { mondayWeek } = await import('../lib/calendar.mjs');
      Object.assign(period, mondayWeek(values.week));
    }
    console.log(JSON.stringify(await localReport({ timezone: values.timezone, period, cache: !values['full-scan'] }), null, 2)); return;
  }
  if (positionals.length) throw new TokountError('E_USAGE', `unknown command "${positionals[0]}".${HANDLE.test(cleanHandle(positionals[0])) ? ` To publish under that name: npx tokount --handle ${cleanHandle(positionals[0])}` : ''}\n${HELP}`);

  const dryRun = Boolean(values['dry-run'] || values.json); // --json prints the summary that would be sent, and sends nothing
  // "yourname" is the placeholder our own instructions used: copied as is, it isn't a choice of name.
  let handle = cleanHandle(values.handle) === 'yourname' ? '' : cleanHandle(values.handle);
  if (values.handle !== undefined && !dryRun) command = 'publish';
  if (handle && !HANDLE.test(handle)) throw new TokountError('E_HANDLE', `"${values.handle}" can't be a page name: use ${HANDLE_RULE}. For example: npx tokount --handle ada`);
  if (!handle) command = dryRun ? 'dry-run' : 'preview';

  const say = values.json ? () => {} : line => console.log(line);
  say(`\n  tokount ${VERSION} by Mycelium`);
  say('  Reading your Claude Code, Codex and Gemini history here…');
  const history = await collectHistory();
  reports = history.reports;
  if (!history.events.length) throw new TokountError('E_NO_HISTORY', 'no Claude Code, Codex or Gemini usage history was found on this computer.\n  It reads what those tools save in ~/.claude, ~/.codex and ~/.gemini. Use one of them here, then run this again.');
  const summary = await collectSummary({ handle: handle || 'preview', history });

  if (values.json) { console.log(JSON.stringify(summary, null, 2)); return; }
  printSummary(summary, history);
  if (dryRun) { console.log('\n  Dry run: nothing was published.\n'); return; }

  let credentials = {};
  try { credentials = JSON.parse(await readFile(configFile, 'utf8')); } catch {}
  const site = SITE.replace(/^https?:\/\//, '');
  const owned = Object.keys(credentials);
  const asks = !handle && process.stdin.isTTY && process.stdout.isTTY;
  const ask = async question => { const from = Date.now(); try { return await terminal()(question); } finally { waited += Date.now() - from; } };
  if (!handle) {
    if (values.handle) console.log('\n  "yourname" is only the example: put your own name there.');
    console.log('\n  This stayed on your computer: nothing has been published.');
    if (asks) {
      console.log('  Publishing sends totals, dates, model names and patterns, plus anonymous run counts.\n  Never prompts, code, file paths or project names.\n');
      handle = await choosePublish(ask, { site, owned });
    }
    if (!handle) {
      console.log(`${asks ? '\n  Nothing was published.' : ''}\n  To publish it as a story page later: npx tokount --handle <name>\n`);
      return;
    }
    command = 'publish';
  }
  for (;;) {
    try { return await publish({ ...summary, handle }, credentials); }
    catch (error) {
      // At a terminal, a name that is taken or refused is a reason to ask again, not to start over.
      if (!asks || !['E_TAKEN', 'E_NAME'].includes(error.code)) throw error;
      console.log(`\n  ${error.message}`);
      handle = await chooseName(ask, { site, owned });
      if (!handle) { command = 'preview'; console.log('\n  Nothing was published.\n'); return; }
    }
  }
}

async function publish(summary, credentials) {
  const { handle } = summary;
  console.log(`\n  Publishing @${handle}…`);
  let response;
  try {
    response = await fetch(API, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'user-agent': `tokount/${VERSION}` },
      body: JSON.stringify({ handle, summary, claimToken: credentials[handle] || null }),
      signal: AbortSignal.timeout(30_000)
    });
  } catch (error) {
    throw new TokountError('E_NETWORK', `could not reach mycx.dev (${error.cause?.code || error.name}). Check your connection and run it again.`);
  }
  const result = await response.json().catch(() => ({}));
  if (response.status === 409) throw new TokountError('E_TAKEN', `@${handle} belongs to someone else. Choose another handle.`);
  if (response.status === 400 && result.error === 'Invalid handle.') throw new TokountError('E_NAME', `@${handle} is a name mycx.dev keeps for itself. Choose another handle.`);
  if (response.status >= 400 && response.status < 500) throw new TokountError('E_REJECTED', result.error || `mycx.dev refused the summary (${response.status}).`);
  if (!response.ok) throw new TokountError('E_SERVER', `mycx.dev could not publish it (${response.status}${result.requestId ? `, request ${result.requestId}` : ''}). Try again in a minute.`);

  if (result.claimToken) {
    credentials[handle] = result.claimToken;
    await mkdir(configDir, { recursive: true, mode: 0o700 });
    await writeFile(configFile, JSON.stringify(credentials, null, 2) + '\n', { mode: 0o600 });
    console.log(`  @${handle} is yours. Its token is saved in ${process.platform === 'win32' ? '%USERPROFILE%\\.config\\tokount' : '~/.config/tokount'}; keep it to update the page.`);
  }
  console.log(`\n  Live for 30 days:\n  ${result.url || `${SITE}/${handle}`}\n`);
}

try { await run(); await finish(null); }
catch (error) { await finish(error); }
