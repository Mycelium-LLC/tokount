const SITE = 'https://mycx.dev/tokount';
const NPM = 'https://www.npmjs.com/package/tokount';
const REPO = 'https://github.com/Mycelium-LLC/tokount';
const LICENSE = `${REPO}/blob/main/LICENSE`;
// First commit of service/public/index.html: afecb9d6eee51009bc78ad4e56ab4fb5778cf356.
export const LANDING_DATE_PUBLISHED = '2026-11-22T19:11:33.000Z';

/** One source for every word shared by the HTML landing, its markdown twin and the LLM files. */
export const landingContent = {
  meta: {
    title: 'tokount: your Claude Code, Codex and Gemini usage, as a story',
    description: 'Turn local Claude Code, Codex and Gemini CLI history into a private-by-link story of tokens, cost, models, streaks and peak hours.',
    eyebrow: 'Your AI coding year, counted'
  },
  hero: {
    title: 'Meet tokount.',
    summary: 'One command turns your Claude Code, Codex and Gemini history into a story worth sharing.',
    command: 'npx tokount',
    aside: 'It shows your numbers first, on your computer. It publishes a page only if you say yes.'
  },
  steps: [
    { number: '01', label: 'COUNT', title: 'Read locally.', body: 'tokount reads Claude Code, Codex and Gemini CLI history on your computer. Nothing raw is uploaded.' },
    { number: '02', label: 'DISTILL', title: 'Keep the story.', body: 'It turns billions of tokens into eras, streaks, peak hours and the models you kept coming back to.' },
    { number: '03', label: 'SHARE', title: 'Own the link.', body: 'Your private token protects the handle. Nobody else can overwrite it. Publish again to renew.' }
  ],
  demo: {
    title: 'Not a dashboard.\nA reveal.',
    linkLabel: 'Play Niko’s tokount →',
    posterKicker: '@nikotsy',
    posterTitle: 'Niko’s tokount.',
    playLabel: 'Play Niko’s tokount Here'
  },
  privacy: {
    title: 'The privacy promise.',
    rows: [
      { title: 'What leaves.', body: 'When you publish: a derived summary of totals, dates, model names and patterns. Project and folder names are never collected. A publish and `doctor` also send anonymous run telemetry by default: CLI version, OS, architecture, Node major, command, duration, an error code when present, and each reader’s name, schema, history-found status, files, records, accepted, skipped, duplicates, invalid JSON, unreadable files and time. `TOKOUNT_TELEMETRY=0` or `DO_NOT_TRACK=1` turns it off. Looking at your numbers without publishing sends nothing.' },
      { title: 'What stays.', body: 'Your prompts, responses, code, transcripts, file paths and project names never leave your computer.' },
      { title: 'What expires.', body: 'The public page goes offline after 30 days. Publish again under the same name to update it and restart the clock.' }
    ]
  },
  finalTitle: 'Want your own?',
  actions: { copy: 'Copy Command', copied: 'Command Copied' },
  ownership: {
    owner: 'Mycelium LLC',
    copyright: '© 2026 Mycelium LLC',
    licence: 'MIT License',
    repository: { label: 'Open source on GitHub', url: REPO },
    trademark: 'Product names are trademarks of their respective owners.',
    affiliation: 'Not affiliated with Anthropic, OpenAI or Google.'
  }
};

export const publicRoutes = [
  { title: 'tokount', url: `${SITE}/`, markdown: `${SITE}/index.md`, description: landingContent.hero.summary }
];

const html = value => String(value).replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
const inlineHtml = value => html(value).replace(/`([^`]+)`/g, '<code>$1</code>');
const multilineHtml = value => html(value).replaceAll('\n', '<br>');

export function renderLanding(template, version, dateModified = process.env.BUILT_AT || new Date().toISOString()) {
  const c = landingContent;
  const replacements = {
    META_TITLE: c.meta.title,
    META_DESCRIPTION: c.meta.description,
    META_EYEBROW: c.meta.eyebrow,
    HERO_TITLE_HTML: html(c.hero.title).replace('tokount.', '<span>tokount.</span>'),
    HERO_SUMMARY: c.hero.summary,
    COMMAND: c.hero.command,
    HERO_ASIDE: inlineHtml(c.hero.aside),
    DEMO_TITLE: multilineHtml(c.demo.title),
    DEMO_LINK_LABEL: c.demo.linkLabel,
    DEMO_POSTER_KICKER: c.demo.posterKicker,
    DEMO_POSTER_TITLE_HTML: html(c.demo.posterTitle).replace('tokount.', '<br><em>tokount.</em>'),
    DEMO_PLAY_LABEL: c.demo.playLabel,
    PRIVACY_TITLE: c.privacy.title,
    FINAL_TITLE: c.finalTitle,
    COPY_LABEL: c.actions.copy,
    COPIED_LABEL_JSON: JSON.stringify(c.actions.copied),
    COPY_LABEL_JSON: JSON.stringify(c.actions.copy),
    COPYRIGHT: c.ownership.copyright,
    LICENCE_LABEL: c.ownership.licence,
    REPOSITORY_LABEL: c.ownership.repository.label,
    REPOSITORY_URL: c.ownership.repository.url,
    TRADEMARK: c.ownership.trademark,
    AFFILIATION: c.ownership.affiliation,
    SOFTWARE_VERSION: version,
    OWNER: c.ownership.owner,
    DATE_PUBLISHED: LANDING_DATE_PUBLISHED,
    DATE_MODIFIED: dateModified
  };
  c.steps.forEach((step, index) => {
    const n = index + 1;
    replacements[`STEP_${n}_NUMBER`] = step.number;
    replacements[`STEP_${n}_LABEL`] = step.label;
    replacements[`STEP_${n}_TITLE`] = step.title;
    replacements[`STEP_${n}_BODY`] = step.body;
  });
  c.privacy.rows.forEach((row, index) => {
    const n = index + 1;
    replacements[`PRIVACY_${n}_TITLE`] = row.title;
    replacements[`PRIVACY_${n}_BODY`] = inlineHtml(row.body);
  });
  return Object.entries(replacements).reduce((page, [key, value]) => page.replaceAll(`{{${key}}}`, htmlSafeKeys.has(key) ? value : html(value)), template);
}

const htmlSafeKeys = new Set(['HERO_TITLE_HTML', 'HERO_ASIDE', 'DEMO_TITLE', 'DEMO_POSTER_TITLE_HTML', 'PRIVACY_1_BODY', 'PRIVACY_2_BODY', 'PRIVACY_3_BODY', 'COPIED_LABEL_JSON', 'COPY_LABEL_JSON']);

export function landingMarkdown() {
  const c = landingContent;
  return `---
title: "${c.meta.title}"
url: ${SITE}/
publisher: ${c.ownership.owner}
licence: MIT
---

# ${c.hero.title}

${c.meta.eyebrow}

${c.hero.summary}

\`${c.hero.command}\`

${c.hero.aside}

## How tokount works

${c.steps.map(step => `### ${step.number} · ${step.label}: ${step.title}\n\n${step.body}`).join('\n\n')}

## ${c.demo.title.replace('\n', ' ')}

The live example is [Niko’s tokount](${SITE}/nikotsy).

## ${c.privacy.title}

${c.privacy.rows.map(row => `### ${row.title}\n\n${row.body}`).join('\n\n')}

## ${c.finalTitle}

\`${c.hero.command}\`

Button states: ${c.actions.copy}; ${c.actions.copied}.

${c.ownership.copyright}. [${c.ownership.licence}](${LICENSE}). [${c.ownership.repository.label}](${c.ownership.repository.url}). ${c.ownership.trademark} ${c.ownership.affiliation}
`;
}

export function llmsText() {
  const c = landingContent;
  const landing = publicRoutes[0];
  return `# tokount

> ${c.hero.summary} The history itself stays local; only a derived summary is published when the person chooses to publish.

## Use tokount

- [${landing.title} landing](${landing.url}): What tokount reads, how sharing works and the privacy promise.
- [Run tokount](${NPM}): Run \`${c.hero.command}\` to see your numbers; it publishes a page only after you say yes. \`npx tokount --dry-run\` never asks and publishes nothing.
- [Markdown landing](${landing.markdown}): The complete landing page in markdown.

## Privacy

- [Privacy promise](${SITE}/index.md#the-privacy-promise): ${c.privacy.rows[0].body} ${c.privacy.rows[1].body}

## Ownership

${c.ownership.copyright}. [${c.ownership.licence}](${LICENSE}). [${c.ownership.repository.label}](${c.ownership.repository.url}).
`;
}

export function llmsFullText() {
  return `# tokount

> ${landingContent.hero.summary}

${publicRoutes.map(route => `- [${route.title}](${route.markdown}): ${route.description}`).join('\n')}

${landingMarkdown().replace(/^---\n[\s\S]*?\n---\n\n/, '')}`;
}

export function notFoundHtml() {
  const o = landingContent.ownership;
  return `<!doctype html><html lang="en" dir="ltr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>Page not found · tokount</title><link rel="icon" href="/tokount/favicon.ico" sizes="32x32"><link rel="icon" href="/tokount/favicon.svg" type="image/svg+xml"><style>body{box-sizing:border-box;margin:0;min-height:100vh;display:grid;place-items:center;padding:8vw;background:#0b0b0f;color:#f6f1e7;font-family:system-ui,sans-serif}main{max-width:42rem}p{font-size:clamp(18px,3vw,28px);line-height:1.4}h1{font-size:clamp(48px,12vw,120px);line-height:.85;margin:0}a{color:#d4ff3a;font-weight:800}footer{margin-block-start:48px;font-size:12px;line-height:1.6;text-transform:uppercase}</style></head><body><main><h1>404.</h1><p>This tokount page does not exist.</p><p><a href="/tokount/">Go to tokount home →</a></p><footer>${o.copyright} · <a rel="license" href="${LICENSE}">${o.licence}</a><br>${o.trademark}</footer></main></body></html>`;
}
