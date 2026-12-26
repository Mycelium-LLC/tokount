import { createInterface } from 'node:readline';

/** The service's rule for a page name (service/src/app.mjs). */
export const HANDLE = /^[a-z0-9](?:[a-z0-9._-]{0,37}[a-z0-9])?$/;
export const HANDLE_RULE = 'up to 39 letters, numbers, dots, dashes or underscores, starting and ending with a letter or number';
export const cleanHandle = value => String(value ?? '').trim().replace(/^@/, '').toLowerCase();

/** One question at a time on a terminal. Ctrl-C, Ctrl-D or a closed input answers null. */
export function terminal(input = process.stdin, output = process.stdout) {
  return question => new Promise(resolve => {
    const reader = createInterface({ input, output });
    let answer = null;
    reader.on('SIGINT', () => { output.write('\n'); reader.close(); });
    reader.on('close', () => resolve(answer));
    reader.question(question, line => { answer = line.trim(); reader.close(); });
  });
}

/**
 * Whether to publish, and under which name. Publishing takes two answers: a yes, then a name,
 * so no single stray key, "no" or "y" can become a public page. Anything else returns null.
 * `owned` are the names this computer already holds a token for.
 */
export async function choosePublish(ask, { site, owned = [] }) {
  const mine = owned.length === 1 ? owned[0] : null;
  const answer = await ask(mine
    ? `  Update your public page ${site}/${mine} with these numbers? (y/N) `
    : '  Publish this as a story page? Anyone with the link can open it, for 30 days. (y/N) ');
  if (!/^y(es)?$/i.test(answer ?? '')) return null;
  return mine || chooseName(ask, { site, owned });
}

/** Asks for a page name until it is a valid one. An empty answer returns null. */
export async function chooseName(ask, { site, owned = [] }) {
  if (owned.length) console.log(`  Your pages: ${owned.join(', ')}`);
  for (;;) {
    const answer = await ask(`  Pick a name for ${site}/<name>, or press Enter to stop: `);
    const handle = cleanHandle(answer);
    if (!handle) return null;
    if (HANDLE.test(handle)) return handle;
    console.log(`  That name won't work: use ${HANDLE_RULE}.`);
  }
}
