// Copyright 2026 Matias Miranda Noriega (NullPtrError)
// SPDX-License-Identifier: MPL-2.0

// A page for each problem that PAVE finds, one with all of them, and the list of pages for search
// engines. content/findings.json has what they say, and build/update-findings.mjs writes it.

import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { linkToExample, pageOfFinding } from '../src/finding-links.js';

/**
 * @typedef {{ id: string, caption: string, statuses: string[], standards: string[], fix: string }} Finding
 * @typedef {{ rule: string, title: string, why: string, references: string[], example?: string, findings: Finding[] }} Rule
 * @typedef {{ topic: string, rules: Rule[] }} Topic
 * @typedef {{ version: string, common: { documents: number, findings: Record<string, number> }, topics: Topic[] }} Content
 */

const SITE = 'https://pave.nxf.ai';
const CORE = 'https://github.com/nullptrerror/pave-core';
const CONTENT = fileURLToPath(new URL('../content/findings.json', import.meta.url));
const EXAMPLES = fileURLToPath(new URL('../content/examples', import.meta.url));
/** So many are in the list of the most common ones. */
const MOST_COMMON = 15;

/** @returns {Content} */
export const readContent = () => JSON.parse(readFileSync(CONTENT, 'utf8'));

/** The example files by their paths on the website. @returns {Map<string, Uint8Array>} */
export const examples = () => new Map(readdirSync(EXAMPLES).map((name) => [`examples/${name}`, readFileSync(`${EXAMPLES}/${name}`)]));

/** The parts of WCAG by their names in the addresses of W3C. */
const WCAG = /** @type {Record<string, string>} */ ({
  '1.1.1': 'non-text-content',
  '1.2.1': 'audio-only-and-video-only-prerecorded',
  '1.2.2': 'captions-prerecorded',
  '1.2.3': 'audio-description-or-media-alternative-prerecorded',
  '1.2.5': 'audio-description-prerecorded',
  '1.3.1': 'info-and-relationships',
  '1.3.2': 'meaningful-sequence',
  '1.4.1': 'use-of-color',
  '1.4.2': 'audio-control',
  '1.4.3': 'contrast-minimum',
  '1.4.5': 'images-of-text',
  '1.4.6': 'contrast-enhanced',
  '1.4.11': 'non-text-contrast',
  '2.2.1': 'timing-adjustable',
  '2.2.2': 'pause-stop-hide',
  '2.3.1': 'three-flashes-or-below-threshold',
  '2.4.2': 'page-titled',
  '2.4.3': 'focus-order',
  '2.4.4': 'link-purpose-in-context',
  '2.4.5': 'multiple-ways',
  '2.4.6': 'headings-and-labels',
  '3.1.1': 'language-of-page',
  '3.1.2': 'language-of-parts',
  '3.2.1': 'on-focus',
  '3.2.2': 'on-input',
  '4.1.2': 'name-role-value',
});

const NAMES = /** @type {const} */ ([
  [/^ISO 14289-1:2014, (.+)$/, 'PDF/UA-1 (ISO 14289-1:2014)'],
  [/^ISO 14289-2:2024, (.+)$/, 'PDF/UA-2 (ISO 14289-2:2024)'],
  [/^Matterhorn (.+)$/, 'Matterhorn Protocol'],
  [/^WCAG 2\.2, (.+)$/, 'WCAG 2.2'],
  [/^ISO 32000-1:2008, (.+)$/, 'PDF 1.7 (ISO 32000-1:2008)'],
]);

const escaped = (/** @type {string} */ text) => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
/** Text with `code`. @param {string} text */
const html = (text) => escaped(text).replace(/`([^`]+)`/g, '<code>$1</code>');
const plain = (/** @type {string} */ text) => text.replaceAll('`', '');

/** The first of the titles that a search engine shows in full. @param {string} title */
const titleOf = (title) => [`${title} | PDF accessibility`, `${title} | PAVE`, title].find((one) => one.length <= 65) ?? title;

/** As many whole sentences as a search engine shows. @param {string} text */
export function shortened(text) {
  let short = '';
  for (const sentence of plain(text).match(/.+?[.?!](?= |$)/g) ?? []) {
    if (short && short.length + sentence.length > 200) break;
    short += sentence;
  }
  return short.length <= 200 ? short.trim() : `${short.slice(0, 197).replace(/\s\S*$/, '')}…`;
}

/** @param {{ path: string, title: string, description: string, main: string }} page */
const pageOf = ({ path, title, description, main }) => `<!DOCTYPE html>
<!-- Copyright 2026 Matias Miranda Noriega (NullPtrError) -->
<!-- SPDX-License-Identifier: MPL-2.0 -->
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${escaped(titleOf(title))}</title>
  <meta name="description" content="${escaped(description)}">
  <link rel="canonical" href="${SITE}${path}">
  <meta property="og:type" content="article">
  <meta property="og:url" content="${SITE}${path}">
  <meta property="og:title" content="${escaped(title)}">
  <meta property="og:description" content="${escaped(description)}">
  <meta property="og:image" content="${SITE}/brand/social.png">
  <meta name="twitter:card" content="summary_large_image">
  <link rel="icon" type="image/svg+xml" href="/brand/pave-mark.svg">
  <link rel="stylesheet" href="/text.css">
</head>
<body>
<header>
  <a href="/"><img src="/brand/pave-mark.svg" alt="PAVE, to the checker" width="36" height="36"></a>
  <a href="/">Open the checker</a>
</header>
<main>
${main}
</main>
<footer>
  <p><a href="/">Checker</a> · <a href="/findings">All problems</a> · <a href="/about">How to check a PDF</a> · <a href="${CORE}">Source of the checks</a> · <a href="https://github.com/nullptrerror/pave-lens">Source of this website</a></p>
</footer>
</body>
</html>
`;

/** Such as "Fails PDF/UA and WCAG". @param {Finding} finding */
function result({ statuses, standards }) {
  const names = standards.flatMap((standard) => ({ pdfua: ['PDF/UA'], wcag: ['WCAG'] })[standard] ?? []).join(' and ');
  const says = /** @type {Record<string, string>} */ ({
    failed: names ? `Fails ${names}` : 'Advice',
    warning: 'Warning: a person should look at it',
    'not-checked': 'Could not be checked',
  });
  return statuses.map((status, i) => (i ? says[status].replace(/^./, (letter) => letter.toLowerCase()) : says[status])).join(', or ');
}

/** The clauses by standard, with links to WCAG, which is free to read. @param {string[]} references */
function clauses(references) {
  const lists = new Map();
  for (const reference of references) {
    const [pattern, name] = NAMES.find(([one]) => one.test(reference)) ?? [/^(.+)$/, 'Other'];
    const clause = /** @type {RegExpExecArray} */ (pattern.exec(reference))[1];
    const slug = name === 'WCAG 2.2' && WCAG[clause.split(' ')[0]];
    const text = slug ? `<a href="https://www.w3.org/WAI/WCAG22/Understanding/${slug}.html">${clause}</a>` : escaped(clause);
    lists.set(name, [...(lists.get(name) ?? []), text]);
  }
  return [...lists].map(([name, list]) => `    <li><strong>${name}:</strong> ${list.join(', ')}</li>`).join('\n');
}

/** The title and the request to display it are separate PDF settings. @param {string} rule */
function titleSteps(rule) {
  if (rule !== 'document-title' && rule !== 'title-display') return '';
  const step = (/** @type {string} */ id, /** @type {string} */ label) => pageOfFinding(id) === pageOfFinding(rule)
    ? `<strong>${label}</strong>`
    : `<a href="${pageOfFinding(id)}">${label}</a>`;
  return `  <ol>
    <li>${step('document-title/missing', 'Set the document title')}. Give the document a short, descriptive title in the source file’s properties.</li>
    <li>${step('title-display/off', 'Show the title in the PDF viewer')}. A separate setting asks the viewer to show that title in the tab or window.</li>
  </ol>
`;
}

/** @param {Topic} topic @param {Rule} rule @param {Content['common']} common */
function rulePage({ topic }, { rule, title, why, references, example, findings }, common) {
  const fixes = [...new Set(findings.map(({ fix }) => fix))];
  const steps = titleSteps(rule);
  const followUp = steps
    ? 'Scan the exported PDF again. Check that neither <code>document-title/missing</code> nor <code>title-display/off</code> appears in the report.'
    : 'It is best to correct the source document, such as the Word file, and to export it again. Where the text names an entry such as <code>/Alt</code>, it is one of the PDF itself, for programs that write or repair PDFs.';
  const captionsOf = (/** @type {string} */ fix) => findings.filter((finding) => finding.fix === fix).map(({ caption }) => `<strong>${html(caption)}.</strong>`);
  const more = example
    ? `To see what it looks like, <a href="${linkToExample(example)}" rel="nofollow">open an example file with this problem</a>.`
    : 'This check is newer than the one on this website, and comes with the next version.';
  const rows = findings.map((finding) => {
    const count = common.findings[finding.id];
    return `      <tr id="${escaped(finding.id.split('/')[1])}"><td>${html(finding.caption)}<br><code>${escaped(finding.id)}</code></td><td>${result(finding)}</td><td>${count ? `${count} of ${common.documents}` : 'None'}</td></tr>`;
  });
  const main = `  <p><a href="/findings">Problems in PDFs</a> › ${escaped(topic)}</p>
  <h1>${escaped(title)}</h1>
  <p>${html(why)}</p>

  <h2>How to fix it</h2>
${steps}${fixes.length === 1 ? `  <p>${html(findings[0].fix)}</p>` : `  <ul>\n${fixes.map((fix) => `    <li>${[...captionsOf(fix), html(fix)].join('<br>')}</li>`).join('\n')}\n  </ul>`}
  <p>${followUp}</p>
  <p><strong>Do you know how to do this in Word, InDesign, LibreOffice or Acrobat?</strong> <a href="${CORE}/edit/main/docs/findings-fixes.json">Add a sentence here</a>. It needs no code, and helps the next person who looks for it.</p>

  <h2>Is it in your PDF?</h2>
  <p><a class="button" href="/">Check a PDF in your browser</a></p>
  <p>The check is free, needs no account, and the file never leaves your computer. ${more}</p>

  <h2>What the checker says</h2>
  <div class="table" role="region" aria-labelledby="says" tabindex="0">
  <table>
    <caption id="says">Findings, and in how many of our public test documents they are</caption>
    <thead><tr><th scope="col">Finding</th><th scope="col">Result</th><th scope="col">Documents</th></tr></thead>
    <tbody>
${rows.join('\n')}
    </tbody>
  </table>
  </div>
${references.length ? `
  <h2>What asks for it</h2>
  <ul>
${clauses(references)}
  </ul>` : ''}
  <p>Is something wrong on this page? <a href="${CORE}/edit/main/docs/findings-why.json">Correct it</a>, or <a href="${CORE}/issues/new/choose">say what is wrong</a>.</p>`;
  return pageOf({ path: `/findings/${rule}`, title, description: shortened(`${why} ${findings[0].fix}`), main });
}

/** @param {Content} content */
function listPage({ common, topics }) {
  const rules = topics.flatMap((topic) => topic.rules);
  const most = Object.entries(common.findings).slice(0, MOST_COMMON).map(([id, count]) => {
    const rule = /** @type {Rule} */ (rules.find(({ findings }) => findings.some((finding) => finding.id === id)));
    const { caption } = /** @type {Finding} */ (rule.findings.find((finding) => finding.id === id));
    return `      <tr><td><a href="${pageOfFinding(id)}">${html(caption)}</a></td><td>${count}</td><td>${Math.round((100 * count) / common.documents)} %</td></tr>`;
  });
  const lists = topics.map(({ topic, rules: own }) => `  <h3>${escaped(topic)}</h3>
  <ul>
${own.map(({ rule, title }) => `    <li><a href="/findings/${rule}">${escaped(title)}</a></li>`).join('\n')}
  </ul>`);
  const main = `  <h1>Accessibility problems in PDFs, and how to fix them</h1>
  <p>These are all ${rules.length} kinds of problems that PAVE looks for in a PDF: why each one matters to a reader, how to fix it, and which part of PDF/UA or WCAG asks for it.</p>
  <p><a class="button" href="/">Check a PDF in your browser</a></p>

  <h2>The most common ones</h2>
  <p>We checked ${common.documents} public PDFs with tags, from the tests of open source projects. They were made with many programs, but they are test files, so other documents can have other problems.</p>
  <div class="table" role="region" aria-labelledby="most" tabindex="0">
  <table>
    <caption id="most">In how many of ${common.documents} documents a problem is</caption>
    <thead><tr><th scope="col">Problem</th><th scope="col">Documents</th><th scope="col">Share</th></tr></thead>
    <tbody>
${most.join('\n')}
    </tbody>
  </table>
  </div>
  <p><a href="${CORE}/blob/main/docs/accuracy.md">How often PAVE is right, and what it misses</a> is measured with the same documents. The newest checks may not be in the released version yet.</p>

  <h2>All problems</h2>
${lists.join('\n')}`;
  const description = `${rules.length} accessibility problems of PDF files with a way to fix each: tags, headings, tables, pictures, forms, links, fonts and contrast. With the clauses of PDF/UA and WCAG 2.2 behind them.`;
  return pageOf({ path: '/findings', title: 'Accessibility problems in PDFs, and how to fix them', description, main });
}

/** All pages by the path of their file. @param {Content} content @returns {Map<string, string>} */
export function findingPages(content) {
  const pages = new Map([['findings.html', listPage(content)]]);
  for (const topic of content.topics) {
    for (const rule of topic.rules) pages.set(`findings/${rule.rule}.html`, rulePage(topic, rule, content.common));
  }
  return pages;
}

/** The list of all pages for search engines. @param {Content} content */
export function sitemap(content) {
  const paths = ['/', '/about', '/findings', ...content.topics.flatMap(({ rules }) => rules.map(({ rule }) => `/findings/${rule}`))];
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${paths.map((path) => `  <url><loc>${SITE}${path}</loc></url>`).join('\n')}\n</urlset>\n`;
}

/** Adds the pages to the website, and shows them during the development. */
export function findingPagesPlugin() {
  const files = () => {
    const content = readContent();
    /** @type {Map<string, string | Uint8Array>} */
    const all = new Map(examples());
    for (const [path, page] of findingPages(content)) all.set(path, page);
    return all.set('sitemap.xml', sitemap(content));
  };
  return {
    name: 'finding-pages',
    generateBundle() {
      for (const [fileName, source] of files()) this.emitFile({ type: 'asset', fileName, source });
    },
    /** @param {import('vite').ViteDevServer} server */
    configureServer(server) {
      server.middlewares.use((request, response, next) => {
        const path = (request.url ?? '').split(/[?#]/)[0].slice(1);
        const source = files().get(path) ?? files().get(`${path}.html`);
        if (!source) return next();
        const type = path.endsWith('.xml') ? 'application/xml' : path.endsWith('.pdf') ? 'application/pdf' : 'text/html; charset=utf-8';
        response.setHeader('Content-Type', type);
        response.end(source);
      });
    },
  };
}
