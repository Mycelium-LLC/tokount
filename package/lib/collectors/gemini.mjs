import { diagnostic, event, listFiles, readJson, toSessions, validTimestamp } from './shared.mjs';

/**
 * Gemini CLI saves each chat as JSON under <home>/.gemini/tmp/<project-hash>/chats/.
 * A `gemini` message carries tokens { input, output, cached, thoughts, tool, total };
 * input includes the cached part, so fresh input is input - cached. Thoughts are billed as
 * output but kept apart from it, as Gemini reports them.
 */
export const GEMINI_SCHEMA = 'gemini-chat-message-v2';

export async function scanGeminiFile(path) {
  const report = diagnostic('gemini', GEMINI_SCHEMA);
  const document = await readJson(path, report);
  if (!document || !Array.isArray(document.messages) || !document.sessionId) { report.skipped++; return { entries: [], report }; }
  report.found = true;
  const entries = [];
  for (const [ordinal, message] of document.messages.entries()) {
    report.records++;
    if (message?.type !== 'gemini' || !message.tokens || !validTimestamp(message.timestamp) || typeof message.model !== 'string') { report.skipped++; continue; }
    const cached = message.tokens.cached || 0;
    const item = event({ agent: 'gemini', sessionId: String(document.sessionId), timestamp: message.timestamp, model: message.model,
      input: Math.max(0, (message.tokens.input || 0) - cached), output: message.tokens.output,
      cacheRead: cached, cacheWrite: 0, reasoning: message.tokens.thoughts });
    if (!item.totalTokens) { report.skipped++; continue; }
    entries.push([`${document.sessionId}:${message.timestamp}:${message.model}:${ordinal}`, item]);
    report.accepted++;
  }
  return { entries, report };
}

export async function collectGemini(roots, { inventory, inventoryUnreadable = 0 } = {}) {
  const started = Date.now();
  const report = diagnostic('gemini', GEMINI_SCHEMA);
  report.unreadable = inventoryUnreadable;
  report.roots = roots.length;
  const found = inventory || await listFiles(roots, (name, path) => name.endsWith('.json') && /[\\/]chats[\\/]/.test(path), { metadata: true, report });
  const files = found.map(file => file.path);
  report.files = files.length;
  const events = [];

  for (const path of files) {
    const part = await scanGeminiFile(path);
    for (const name of ['records', 'skipped', 'duplicates', 'invalidJson', 'unreadable']) report[name] += part.report[name];
    report.found ||= part.report.found;
    for (const [, item] of part.entries) events.push(item);
  }
  report.ms = Date.now() - started;
  return { events, sessions: toSessions(events), report };
}
