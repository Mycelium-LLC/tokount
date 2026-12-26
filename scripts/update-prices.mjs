#!/usr/bin/env node
/**
 * Regenerates package/lib/prices.json from LiteLLM's public price list. Run by a maintainer,
 * never by the CLI: the published package carries the table and calls nothing at runtime.
 *
 *   node scripts/update-prices.mjs            fetch LiteLLM's list and rewrite prices.json
 *   node scripts/update-prices.mjs <file>     use a local copy of the list instead
 *
 * Kept: claude-*, gpt-*, gemini-* by their bare ids, in USD per million tokens. Google's newer
 * models are listed only under LiteLLM's gemini/ prefix (Google's own API), so those are read
 * too; no other provider's prefix is, because resellers set their own prices. An id listed at 0
 * has no known price and is left out. The one-hour cache write rate and the long-prompt tier
 * (`long`, billed on the whole request once the prompt is over `long.over` tokens) are kept
 * where LiteLLM lists them.
 */
import { readFile, writeFile } from 'node:fs/promises';

const SOURCE = 'https://raw.githubusercontent.com/BerriAI/litellm/main/model_prices_and_context_window.json';
const OUT = new URL('../package/lib/prices.json', import.meta.url);
const MILLION = 1_000_000;
/** Models LiteLLM dropped when they were retired, still in people's history and still on Anthropic's own page
 * (https://platform.claude.com/docs/en/about-claude/pricing, read 2026-12-26). The list wins if it has them again. */
const opus4 = { input: 15, output: 75, cacheRead: 1.5, cacheWrite: 18.75, cacheWrite1h: 30 };
const sonnet4 = { input: 3, output: 15, cacheRead: 0.3, cacheWrite: 3.75, cacheWrite1h: 6 };
const RETIRED = { 'claude-opus-4': opus4, 'claude-opus-4-0': opus4, 'claude-opus-4-1': opus4, 'claude-sonnet-4': sonnet4, 'claude-sonnet-4-0': sonnet4 };
const perMillion = value => (Number.isFinite(value) ? Math.round(value * MILLION * 1e6) / 1e6 : undefined);

const raw = process.argv[2]
  ? JSON.parse(await readFile(process.argv[2], 'utf8'))
  : await fetch(SOURCE).then(response => { if (!response.ok) throw new Error(`LiteLLM list: HTTP ${response.status}`); return response.json(); });

const listed = new Map();
for (const [key, entry] of Object.entries(raw)) {
  const id = key.replace(/^gemini\/(?=gemini-)/, '');
  if (!/^(claude|gpt|gemini)-[a-z0-9.\-]+$/.test(id)) continue;
  if (id === key || !listed.has(id)) listed.set(id, entry);
}

const models = { ...RETIRED };
for (const [id, entry] of [...listed].sort(([a], [b]) => a.localeCompare(b))) {
  if (!Number.isFinite(entry?.input_cost_per_token) || !Number.isFinite(entry?.output_cost_per_token)) continue;
  if (entry.input_cost_per_token === 0 && entry.output_cost_per_token === 0) continue;
  const price = {
    input: perMillion(entry.input_cost_per_token),
    output: perMillion(entry.output_cost_per_token),
    cacheRead: perMillion(entry.cache_read_input_token_cost) ?? perMillion(entry.input_cost_per_token),
    cacheWrite: perMillion(entry.cache_creation_input_token_cost) ?? perMillion(entry.input_cost_per_token)
  };
  // Claude Code writes its prompt cache with a one-hour lifetime, which Anthropic bills higher.
  if (Number.isFinite(entry.cache_creation_input_token_cost_above_1hr)) price.cacheWrite1h = perMillion(entry.cache_creation_input_token_cost_above_1hr);
  const size = Object.keys(entry).map(key => key.match(/^input_cost_per_token_above_(\d+)k_tokens$/)?.[1]).find(Boolean);
  if (size) {
    const over = `_above_${size}k_tokens`;
    const input = perMillion(entry[`input_cost_per_token${over}`]);
    price.long = {
      over: Number(size) * 1000,
      input,
      output: perMillion(entry[`output_cost_per_token${over}`]) ?? price.output,
      cacheRead: perMillion(entry[`cache_read_input_token_cost${over}`]) ?? input,
      cacheWrite: perMillion(entry[`cache_creation_input_token_cost${over}`]) ?? input
    };
    const longHour = perMillion(entry[`cache_creation_input_token_cost_above_1hr${over}`]);
    if (longHour !== undefined) price.long.cacheWrite1h = longHour;
  }
  models[id] = price;
}

const table = { source: SOURCE, generated: new Date().toISOString().slice(0, 10), unit: 'USD per million tokens', models: Object.fromEntries(Object.entries(models).sort(([a], [b]) => a.localeCompare(b))) };
await writeFile(OUT, JSON.stringify(table, null, 1) + '\n');
console.log(`prices.json: ${Object.keys(models).length} models`);
