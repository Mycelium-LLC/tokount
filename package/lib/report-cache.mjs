import { createHmac, randomBytes } from 'node:crypto';
import { mkdir, open, readFile, rename, rm } from 'node:fs/promises';
import { homedir, platform } from 'node:os';
import { dirname, join } from 'node:path';

export const REPORT_CACHE_VERSION = 2;
export const REDUCTION_VERSION = 1;

export function reportCacheFile(env = process.env) {
  if (env.TOKOUNT_CACHE_FILE) return env.TOKOUNT_CACHE_FILE;
  if (env.TOKOUNT_HISTORY_HOME) return join(env.TOKOUNT_HISTORY_HOME, '.tokount-test-cache', 'history-cache-v2.json');
  if (platform() === 'win32') return join(env.LOCALAPPDATA || join(homedir(), 'AppData', 'Local'), 'tokount', 'history-cache-v2.json');
  if (platform() === 'darwin') return join(homedir(), 'Library', 'Caches', 'tokount', 'history-cache-v2.json');
  return join(env.XDG_CACHE_HOME || join(homedir(), '.cache'), 'tokount', 'history-cache-v2.json');
}

const previousFile = path => `${path}.previous`;
const nonNegative = value => Number.isFinite(value) && value >= 0;
const rootStates = new Set(['present', 'absent', 'denied']);
const retryable = new Set(['EPERM', 'EACCES', 'EBUSY']);

async function renameRetry(from, to, { missing = false } = {}) {
  let last;
  for (let attempt = 0; attempt < 5; attempt++) {
    try { await rename(from, to); return true; }
    catch (error) {
      if (missing && error.code === 'ENOENT') return false;
      if (!retryable.has(error.code) || attempt === 4) throw error;
      last = error;
      await new Promise(resolve => setTimeout(resolve, 25 * (attempt + 1)));
    }
  }
  throw last;
}

function validEvent(item) {
  return item && typeof item.key === 'string' && typeof item.sessionId === 'string' && typeof item.timestamp === 'string'
    && typeof item.model === 'string' && ['inputTokens', 'outputTokens', 'cacheReadTokens', 'cacheCreationTokens', 'cacheWrite1hTokens', 'reasoningTokens', 'totalTokens'].every(name => nonNegative(item[name]));
}

function validContribution(value) {
  return value && typeof value.id === 'string' && ['size', 'mode'].every(name => nonNegative(value[name]))
    && ['mtimeNs', 'ctimeNs', 'ino', 'dev'].every(name => typeof value[name] === 'string')
    && value.diagnostic && ['records', 'skipped', 'duplicates', 'invalidJson', 'unreadable'].every(name => nonNegative(value.diagnostic[name]))
    && Array.isArray(value.events) && value.events.every(validEvent);
}

export function validCache(value) {
  if (!value || value.cacheSchema !== 'tokount.history-cache' || value.cacheVersion !== REPORT_CACHE_VERSION
    || value.reductionVersion !== REDUCTION_VERSION || typeof value.salt !== 'string' || typeof value.deviceId !== 'string'
    || !value.agents || typeof value.agents !== 'object') return false;
  return Object.values(value.agents).every(agent => agent && typeof agent.schema === 'string'
    && Array.isArray(agent.rootStates) && agent.rootStates.every(state => rootStates.has(state))
    && nonNegative(agent.inventoryUnreadable) && agent.files && typeof agent.files === 'object'
    && Object.values(agent.files).every(validContribution)
    && (!agent.recovered || typeof agent.recovered === 'object' && Object.values(agent.recovered).every(validContribution)));
}

async function readOne(path) {
  try { const value = JSON.parse(await readFile(path, 'utf8')); return validCache(value) ? value : null; }
  catch { return null; }
}

export async function readReportCache(path) {
  const current = await readOne(path);
  if (current) return { value: current, recovered: false };
  const previous = await readOne(previousFile(path));
  return previous ? { value: previous, recovered: true } : { value: null, recovered: false };
}

export function newReportCache(previous, deviceId) {
  return {
    cacheSchema: 'tokount.history-cache', cacheVersion: REPORT_CACHE_VERSION, reductionVersion: REDUCTION_VERSION,
    salt: previous?.salt || randomBytes(32).toString('hex'), deviceId: deviceId || previous?.deviceId || randomBytes(16).toString('hex'), agents: {}
  };
}

export const privateKey = (salt, domain, value) => createHmac('sha256', salt).update(`${domain}\0${value}`).digest('hex');

export function fileIdentity(file, salt) {
  return { id: privateKey(salt, 'file', file.path), size: file.size, mtimeNs: file.mtimeNs, ctimeNs: file.ctimeNs, mode: file.mode, ino: file.ino, dev: file.dev };
}

export const sameIdentity = (left, right) => left && ['id', 'size', 'mtimeNs', 'ctimeNs', 'mode', 'ino', 'dev'].every(name => left[name] === right[name]);

export async function writeReportCache(path, value, { beforeRename, afterBackup, preservePrevious = false } = {}) {
  const directory = dirname(path);
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const temporary = `${path}.${process.pid}.${randomBytes(6).toString('hex')}.tmp`;
  let handle;
  try {
    handle = await open(temporary, 'wx', 0o600);
    await handle.writeFile(`${JSON.stringify(value)}\n`);
    await handle.sync();
    await handle.close(); handle = null;
    await beforeRename?.(temporary);
    const previous = previousFile(path);
    const displaced = `${path}.${process.pid}.displaced`;
    let movedCurrent = false;
    if (preservePrevious) {
      await rm(displaced, { force: true });
      movedCurrent = await renameRetry(path, displaced, { missing: true });
    } else {
      await rm(previous, { force: true });
      movedCurrent = await renameRetry(path, previous, { missing: true });
    }
    try {
      await afterBackup?.();
      await renameRetry(temporary, path);
      if (preservePrevious) await rm(displaced, { force: true });
    } catch (error) {
      if (movedCurrent) {
        const restore = preservePrevious ? displaced : previous;
        await renameRetry(restore, path).catch(restoreError => { error.restoreError = restoreError; });
      }
      throw error;
    }
  } finally {
    if (handle) await handle.close().catch(() => {});
    await rm(temporary, { force: true }).catch(() => {});
  }
}