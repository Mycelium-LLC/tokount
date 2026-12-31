import { createHmac, randomBytes } from 'node:crypto';
import { mkdir, open, readFile, rename, rm } from 'node:fs/promises';
import { homedir, platform } from 'node:os';
import { dirname, join } from 'node:path';

export const REPORT_CACHE_VERSION = 1;

export function reportCacheFile(env = process.env) {
  if (env.TOKOUNT_CACHE_FILE) return env.TOKOUNT_CACHE_FILE;
  if (env.TOKOUNT_HISTORY_HOME) return join(env.TOKOUNT_HISTORY_HOME, '.tokount-test-cache', 'report-cache-v1.json');
  if (platform() === 'win32') return join(env.LOCALAPPDATA || join(homedir(), 'AppData', 'Local'), 'tokount', 'report-cache-v1.json');
  if (platform() === 'darwin') return join(homedir(), 'Library', 'Caches', 'tokount', 'report-cache-v1.json');
  return join(env.XDG_CACHE_HOME || join(homedir(), '.cache'), 'tokount', 'report-cache-v1.json');
}

export async function readReportCache(path) {
  try {
    const value = JSON.parse(await readFile(path, 'utf8'));
    if (value?.version !== REPORT_CACHE_VERSION || typeof value.salt !== 'string' || !value.agents) return null;
    return value;
  } catch { return null; }
}

const nonNegative = value => Number.isFinite(value) && value >= 0;
const states = new Set(['present', 'absent', 'denied']);

export function validCachedAgent(entry) {
  if (!entry || typeof entry.schema !== 'string' || typeof entry.timezone !== 'string' || typeof entry.pricesGenerated !== 'string') return false;
  if (!Array.isArray(entry.manifest) || !entry.manifest.every(item => item && typeof item.id === 'string' && nonNegative(item.size)
    && ['mtimeNs', 'ctimeNs', 'mode', 'ino', 'dev'].every(key => typeof item[key] === (key === 'mode' ? 'number' : 'string')))) return false;
  if (!Array.isArray(entry.rootStates) || !entry.rootStates.every(state => states.has(state)) || !nonNegative(entry.inventoryUnreadable)) return false;
  const value = entry.value;
  if (!value || typeof value.schema !== 'string' || !nonNegative(value.files) || !nonNegative(value.accepted)
    || !nonNegative(value.unreadable) || !nonNegative(value.invalidLines) || !Array.isArray(value.rootStates)
    || !value.rootStates.every(state => states.has(state)) || !(value.lastUsage === null || typeof value.lastUsage === 'string')
    || !value.days || typeof value.days !== 'object' || Array.isArray(value.days)) return false;
  return Object.entries(value.days).every(([day, row]) => /^\d{4}-\d{2}-\d{2}$/.test(day) && row && nonNegative(row.tokens)
    && nonNegative(row.pricedCost) && typeof row.priced === 'boolean' && nonNegative(row.unpricedTokens));
}

export function newReportCache(previous) {
  return { version: REPORT_CACHE_VERSION, salt: previous?.salt || randomBytes(32).toString('hex'), agents: {} };
}

export function privateManifest(files, salt) {
  return files.map(file => ({
    id: createHmac('sha256', salt).update(file.path).digest('hex'),
    size: file.size,
    mtimeNs: file.mtimeNs,
    ctimeNs: file.ctimeNs,
    mode: file.mode,
    ino: file.ino,
    dev: file.dev
  })).sort((a, b) => a.id.localeCompare(b.id));
}

export async function writeReportCache(path, value) {
  const directory = dirname(path);
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const temporary = `${path}.${process.pid}.${randomBytes(6).toString('hex')}.tmp`;
  let handle;
  try {
    handle = await open(temporary, 'wx', 0o600);
    await handle.writeFile(`${JSON.stringify(value)}\n`);
    await handle.sync();
    await handle.close();
    handle = null;
    await rename(temporary, path);
  } finally {
    if (handle) await handle.close().catch(() => {});
    await rm(temporary, { force: true }).catch(() => {});
  }
}