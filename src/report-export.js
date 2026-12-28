// Copyright 2026 Matias Miranda Noriega (NullPtrError)
// SPDX-License-Identifier: MPL-2.0

/**
 * Pure standalone HTML/CSV executive compliance report builders, page health
 * summarizer, and WCAG contrast context parser for PAVE Lens.
 */

import { buildStandaloneLogoSvg } from './brand/pave-logo.js';
import { pageOfFinding } from './finding-links.js';
import {
  STANDARD_LABELS,
  STATUS_LABELS,
  STATUS_ORDER,
  computeComplianceScore,
  describeCoverage,
  elementName,
  escapeHtml,
  statusClass,
  summarizeProfiles,
  uncheckedParts,
} from './report-helpers.js';

/** @typedef {import('@nxf/pave-core').Issue} Issue */
/** @typedef {import('@nxf/pave-core').ScanReport} ScanReport */

/**
 * How many findings there are at a place, and the most urgent status among them.
 * @typedef {{
 *   failed: number,
 *   unchecked: number,
 *   warning: number,
 *   total: number,
 *   tone: 'failed' | 'unchecked' | 'warning' | 'passed'
 * }} FindingCounts
 */

/** @returns {FindingCounts} */
function noFindings() {
  return { failed: 0, unchecked: 0, warning: 0, total: 0, tone: 'passed' };
}

/**
 * Counts the findings by status for each page (`1..=pages`), and those without a page for the
 * document.
 * @param {ScanReport | null | undefined} report
 * @returns {{ pages: Array<FindingCounts & { page: number }>, document: FindingCounts }}
 */
export function summarizePageHealth(report) {
  const numPages = Math.max(0, report?.document?.pages ?? 0);
  const pages = Array.from({ length: numPages }, (_, i) => ({ page: i + 1, ...noFindings() }));
  const document = noFindings();

  for (const issue of report?.issues ?? []) {
    const cls = statusClass(issue);
    if (cls === 'other') continue;

    let counted = false;
    for (const [pageKey, count] of Object.entries(issue.pages ?? {})) {
      const entry = pages[Number(pageKey) - 1];
      if (entry && count > 0) {
        entry[cls] += count;
        counted = true;
      }
    }
    if (issue.documentOccurrences > 0) {
      document[cls] += issue.documentOccurrences;
      counted = true;
    }
    if (!counted) {
      for (const { pageNumber } of issue.occurrences ?? []) {
        (pages[pageNumber - 1] ?? document)[cls] += 1;
      }
    }
  }

  for (const entry of [...pages, document]) {
    entry.total = entry.failed + entry.unchecked + entry.warning;
    if (entry.failed) entry.tone = 'failed';
    else if (entry.unchecked) entry.tone = 'unchecked';
    else if (entry.warning) entry.tone = 'warning';
  }
  return { pages, document };
}

/**
 * Parses PAVE's WCAG contrast occurrence context string into structured ratio metadata.
 * Example: `"Contrast ratio 3.75:1 (minimum 4.5:1 for normal text, 9.0 pt)"`
 * @param {string | null | undefined} context
 * @returns {{ ratio: string, threshold: string, level: 'AA' | 'AAA', sizePt: string | null } | null}
 */
export function parseContrastContext(context) {
  if (!context || typeof context !== 'string') return null;
  const match = context.match(
    /Contrast ratio\s+(\d+(?:\.\d+)?):1\s*\((minimum|enhanced)\s+(\d+(?:\.\d+)?):1[^,)]*(?:,\s*(\d+(?:\.\d+)?)\s*pt)?/i,
  );
  if (!match) return null;
  const [, ratio, kind, threshold, sizePt] = match;
  return {
    ratio: `${ratio}:1`,
    threshold: `${threshold}:1`,
    level: kind.toLowerCase() === 'enhanced' ? 'AAA' : 'AA',
    sizePt: sizePt ? `${sizePt}pt` : null,
  };
}

/**
 * Escapes a single CSV cell per RFC 4180 while neutralizing spreadsheet formula prefixes
 * (`=`, `+`, `-`, `@`, `\t`, `\r`) to prevent CSV injection.
 * @param {unknown} value
 * @returns {string}
 */
export function escapeCsvCell(value) {
  let str = value == null ? '' : String(value);
  if (/^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

const PAGE_PREVIEW_LIMIT = 10;

/** @param {Issue} issue */
function issueLocations(issue) {
  /** @type {Set<number>} */
  const pageSet = new Set();
  if (issue.pages) {
    for (const key of Object.keys(issue.pages)) {
      const n = Number(key);
      if (Number.isInteger(n) && n >= 1) pageSet.add(n);
    }
  }
  for (const occ of issue.occurrences ?? []) {
    if (typeof occ.pageNumber === 'number' && occ.pageNumber >= 1) {
      pageSet.add(occ.pageNumber);
    }
  }
  const pages = [...pageSet].sort((a, b) => a - b).slice(0, PAGE_PREVIEW_LIMIT);
  const hasDoc =
    (issue.documentOccurrences ?? 0) > 0 ||
    (issue.occurrences ?? []).some((o) => !o.pageNumber);
  return { documentLevel: hasDoc, pages, omittedPages: pageSet.size - pages.length };
}

/**
 * A compact, plain JSON summary for pasting into a task or chat. Pick fields
 * explicitly so occurrence text, snippets and internal element data stay local.
 * @param {Issue} issue
 */
export function buildFindingSummary(issue) {
  return JSON.stringify({
    id: issue.id,
    caption: issue.caption,
    status: issue.status,
    standards: issue.standards,
    references: issue.references,
    occurrenceCount: issue.occurrenceCount ?? issue.occurrences?.length ?? 0,
    documentOccurrences: issue.documentOccurrences,
    ...issueLocations(issue),
    guidance: new URL(pageOfFinding(issue.id), 'https://pave.nxf.ai').href,
  }, null, 2);
}

/** @param {Issue} issue */
export function formatIssuePages(issue) {
  const { pages, documentLevel: hasDoc, omittedPages } = issueLocations(issue);
  if (pages.length === 0) return hasDoc ? 'Document' : '—';
  const pageText = pages.join(', ') + (omittedPages ? ` (+${omittedPages})` : '');
  return hasDoc ? `Document; ${pageText}` : pageText;
}

/**
 * Sorts issues by status, the most urgent first, preserving their original relative order.
 * @param {Issue[]} issues
 * @returns {Issue[]}
 */
function sortIssues(issues) {
  return issues
    .map((issue, idx) => ({ issue, idx }))
    .sort((a, b) => STATUS_ORDER[statusClass(a.issue)] - STATUS_ORDER[statusClass(b.issue)] || a.idx - b.idx)
    .map((x) => x.issue);
}

/**
 * What the first occurrence that says something is about: its context, or its structure element.
 * @param {Issue} issue
 * @returns {string}
 */
function sampleContext(issue) {
  const occurrences = issue.occurrences ?? [];
  const withContext = occurrences.find((occurrence) => occurrence.context);
  if (withContext) return withContext.context ?? '';
  return elementName(occurrences.find((occurrence) => occurrence.element) ?? {});
}

/**
 * Builds an RFC 4180 CSV summary of all findings in a PAVE scan report.
 * @param {ScanReport} report
 * @returns {string}
 */
export function buildCsvReport(report) {
  const header = [
    'rule_id',
    'status',
    'standards',
    'caption',
    'occurrence_count',
    'pages',
    'sample_context',
    'references',
  ].join(',');
  const rows = sortIssues(report?.issues ?? []).map((issue) => {
    const standards = (issue.standards ?? [])
      .map((s) => STANDARD_LABELS[s] ?? s)
      .join('; ');
    const count = issue.occurrenceCount ?? issue.occurrences?.length ?? 0;
    return [
      issue.id,
      issue.status,
      standards,
      issue.caption ?? '',
      count,
      formatIssuePages(issue),
      sampleContext(issue),
      (issue.references ?? []).join('; '),
    ]
      .map(escapeCsvCell)
      .join(',');
  });
  return [header, ...rows].join('\r\n') + '\r\n';
}

/**
 * Builds a standalone, zero-dependency, print-ready, accessible HTML5 compliance report
 * supporting both light and dark color schemes and responsive container-queried tables.
 * @param {ScanReport} report
 * @param {{ generatedAt?: string }} [options]
 * @returns {string}
 */
export function buildStandaloneHtmlReport(report, options = {}) {
  const score = computeComplianceScore(report);
  const profiles = summarizeProfiles(report);
  const sortedIssues = sortIssues(report?.issues ?? []);
  const unchecked = uncheckedParts(report);
  const fileName = report?.document?.fileName || 'document.pdf';
  const pages = report?.document?.pages ?? 0;
  const durationMs =
    typeof report?.scan?.durationSeconds === 'number'
      ? `${(report.scan.durationSeconds * 1000).toFixed(1)} ms`
      : '—';
  const generatedAt = options.generatedAt ?? new Date().toISOString();
  const logoState =
    score.tone === 'failed' ? 'error' : score.tone === 'warning' ? 'warning' : 'success';
  const logoSvg = buildStandaloneLogoSvg(logoState).replace(
    'width="96" height="96"',
    'width="44" height="44" aria-hidden="true"',
  );

  const profileCardsHtml = profiles
    .map(
      (p) =>
        `<div class="profile-card ${p.badgeClass.replace('badge', 'tone')}">
          <div class="profile-label">${escapeHtml(p.label)}</div>
          <div class="profile-value">${escapeHtml(p.text)}</div>
        </div>`,
    )
    .join('\n');

  const uncheckedHtml =
    unchecked.length === 0
      ? ''
      : `<section class="unchecked tone-warning" aria-labelledby="unchecked-heading">
      <h2 id="unchecked-heading">Not fully checked</h2>
      <p>PAVE could not check these parts, so they may hold more issues than this report lists.</p>
      <ul>${unchecked.map((part) => `<li>${escapeHtml(part)}</li>`).join('')}</ul>
    </section>`;

  const coverage = describeCoverage(report);
  const coverageHtml = coverage
    ? `<section class="coverage" aria-labelledby="coverage-heading">
      <h2 id="coverage-heading">What the WCAG result covers</h2>
      <p>${escapeHtml(coverage.summary)} A person has to judge the rest.</p>
      ${coverage.byPerson ? `<p>Nothing was checked for these criteria: ${escapeHtml(coverage.byPerson)}.</p>` : ''}
    </section>`
    : '';

  const rowsHtml =
    sortedIssues.length === 0
      ? `<tr><td colspan="6" class="empty-row">${score.complete ? 'No accessibility issues found. All checks passed.' : 'No accessibility issues found in the parts that were checked.'}</td></tr>`
      : sortedIssues
          .map((issue) => {
            const cls = statusClass(issue);
            const count = issue.occurrenceCount ?? issue.occurrences?.length ?? 0;
            const standards = (issue.standards ?? [])
              .map((s) => STANDARD_LABELS[s] ?? s)
              .join(', ');
            const context = sampleContext(issue);
            const references = (issue.references ?? []).join('; ');
            return `<tr>
              <th scope="row"><code>${escapeHtml(issue.id)}</code></th>
              <td><span class="pill pill-${cls}">${escapeHtml(STATUS_LABELS[cls] ?? issue.status)}</span></td>
              <td>${escapeHtml(standards || '—')}</td>
              <td class="num">${count.toLocaleString()}</td>
              <td>${escapeHtml(formatIssuePages(issue))}</td>
              <td>
                <div>${escapeHtml(issue.caption ?? '')}</div>
                ${context ? `<div class="ctx">${escapeHtml(context)}</div>` : ''}
                ${references ? `<div class="ctx">${escapeHtml(references)}</div>` : ''}
              </td>
            </tr>`;
          })
          .join('\n');

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <meta name="color-scheme" content="light dark">
  <title>PAVE Accessibility Report — ${escapeHtml(fileName)}</title>
  <style>
    :root {
      --bg-light: #f8fafc;
      --bg-dark: #0b1120;
      --surface-light: #ffffff;
      --surface-dark: #111827;
      --surface-alt-light: #f1f5f9;
      --surface-alt-dark: #1e293b;
      --text-light: #0f172a;
      --text-dark: #f1f5f9;
      --muted-light: #475569;
      --muted-dark: #94a3b8;
      --border-light: #cbd5e1;
      --border-dark: #334155;
      --bg: var(--bg-light);
      --surface: var(--surface-light);
      --surface-alt: var(--surface-alt-light);
      --text: var(--text-light);
      --muted: var(--muted-light);
      --border: var(--border-light);
      color-scheme: light dark;
    }
    @media (prefers-color-scheme: dark) {
      :root {
        --bg: var(--bg-dark);
        --surface: var(--surface-dark);
        --surface-alt: var(--surface-alt-dark);
        --text: var(--text-dark);
        --muted: var(--muted-dark);
        --border: var(--border-dark);
      }
    }
    @supports (color: light-dark(white, black)) {
      :root {
        --bg: light-dark(var(--bg-light), var(--bg-dark));
        --surface: light-dark(var(--surface-light), var(--surface-dark));
        --surface-alt: light-dark(var(--surface-alt-light), var(--surface-alt-dark));
        --text: light-dark(var(--text-light), var(--text-dark));
        --muted: light-dark(var(--muted-light), var(--muted-dark));
        --border: light-dark(var(--border-light), var(--border-dark));
      }
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      padding: 1.5rem;
      font-family: system-ui, -apple-system, Segoe UI, Roboto, sans-serif;
      background: var(--bg);
      color: var(--text);
      line-height: 1.5;
    }
    main { max-inline-size: 1120px; margin-inline: auto; display: grid; gap: 1.25rem; }
    .report-header {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 1rem;
      padding: 1.25rem;
      border-radius: 12px;
      background: var(--surface);
      border: 1px solid var(--border);
    }
    .brand-row { display: flex; align-items: center; gap: 0.9rem; }
    h1 { margin: 0; font-size: 1.25rem; }
    .doc-meta { font-size: 0.85rem; color: var(--muted); }
    .score-pill {
      padding: 0.55rem 1rem;
      border-radius: 10px;
      font-weight: 800;
      font-size: 1.1rem;
      font-variant-numeric: tabular-nums;
      border: 1px solid var(--border);
    }
    .tone-passed { background: rgba(16, 185, 129, 0.14); border-color: #10b981; }
    .tone-warning { background: rgba(245, 158, 11, 0.14); border-color: #f59e0b; }
    .tone-failed { background: rgba(239, 68, 68, 0.14); border-color: #ef4444; }
    .profiles-grid {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(180px, 1fr));
      gap: 0.75rem;
    }
    .profile-card {
      padding: 0.85rem 1rem;
      border-radius: 10px;
      border: 1px solid var(--border);
      background: var(--surface);
    }
    .profile-label { font-size: 0.75rem; text-transform: uppercase; letter-spacing: 0.04em; color: var(--muted); font-weight: 700; }
    .profile-value { font-size: 1rem; font-weight: 700; margin-top: 0.2rem; }
    .unchecked { padding: 0.85rem 1rem; border-radius: 10px; border: 1px solid; }
    .unchecked h2 { margin: 0; font-size: 1rem; }
    .unchecked p, .unchecked ul { margin: 0.35rem 0 0; font-size: 0.88rem; }
    .coverage h2 { margin: 0; font-size: 1rem; }
    .coverage p { margin: 0.35rem 0 0; font-size: 0.88rem; }
    .table-wrapper {
      overflow: auto;
      max-inline-size: 100%;
      container-type: inline-size;
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: 12px;
    }
    table {
      inline-size: 100%;
      border-collapse: separate;
      border-spacing: 0;
      font-size: 0.88rem;
      --label-2: "Status";
      --label-3: "Standards";
      --label-4: "Count";
      --label-5: "Pages";
      --label-6: "Details";
    }
    caption {
      text-align: start;
      padding: 0.9rem 1rem 0.6rem;
      font-weight: 700;
      font-size: 0.95rem;
    }
    thead th {
      position: sticky;
      inset-block-start: 0;
      z-index: 1;
      text-align: start;
      background: var(--surface-alt);
      border-block: 1px solid var(--border);
      padding: 0.65rem 0.85rem;
      font-size: 0.78rem;
      text-transform: uppercase;
      letter-spacing: 0.03em;
    }
    tbody th, tbody td {
      padding: 0.65rem 0.85rem;
      border-block-end: 1px solid var(--border);
      vertical-align: top;
      text-align: start;
    }
    tbody th { font-weight: 600; background: var(--surface); }
    code { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 0.82rem; word-break: break-word; }
    .num { font-variant-numeric: tabular-nums; font-weight: 700; }
    .ctx { margin-top: 0.25rem; font-size: 0.8rem; color: var(--muted); }
    .pill {
      display: inline-block;
      padding: 0.14rem 0.5rem;
      border-radius: 999px;
      font-size: 0.75rem;
      font-weight: 700;
    }
    .pill-failed { background: rgba(239, 68, 68, 0.18); color: #b91c1c; }
    .pill-warning { background: rgba(245, 158, 11, 0.2); color: #92400e; }
    .pill-unchecked, .pill-other { background: var(--surface-alt); }
    @media (prefers-color-scheme: dark) {
      .pill-failed { color: #fca5a5; }
      .pill-warning { color: #fcd34d; }
    }
    .empty-row { text-align: center; padding: 1.5rem; color: var(--muted); }
    footer { font-size: 0.78rem; color: var(--muted); text-align: center; }
    @container (width < 600px) {
      table, thead, tbody, tr, th, td { display: block; }
      thead { display: none; }
      tbody tr { margin: 0.75rem; border: 1px solid var(--border); border-radius: 8px; overflow: hidden; }
      tbody th { position: sticky; inset-block-start: 0; z-index: 2; background: var(--surface-alt); }
      tbody td:nth-child(2)::before { content: var(--label-2) ": "; font-weight: 700; }
      tbody td:nth-child(3)::before { content: var(--label-3) ": "; font-weight: 700; }
      tbody td:nth-child(4)::before { content: var(--label-4) ": "; font-weight: 700; }
      tbody td:nth-child(5)::before { content: var(--label-5) ": "; font-weight: 700; }
      tbody td:nth-child(6)::before { content: var(--label-6) ": "; font-weight: 700; }
    }
    @media print {
      :root { color-scheme: light; --bg: #ffffff; --surface: #ffffff; --surface-alt: #f1f5f9; --text: #0f172a; --muted: #475569; --border: #cbd5e1; }
      body { padding: 0; }
      .table-wrapper { overflow: visible; border-radius: 0; }
      thead th { position: static; }
    }
  </style>
</head>
<body>
  <main>
    <header class="report-header">
      <div class="brand-row">
        ${logoSvg}
        <div>
          <h1>PAVE Accessibility Report</h1>
          <div class="doc-meta">${escapeHtml(fileName)} · ${pages} page${pages === 1 ? '' : 's'} · Scanned in ${escapeHtml(durationMs)} · Generated ${escapeHtml(generatedAt)}</div>
        </div>
      </div>
      <div class="score-pill tone-${score.tone}">
        ${score.percent}% ${escapeHtml(score.profileLabel)} (${score.passed.toLocaleString()} passed · ${score.failed.toLocaleString()} failed)
      </div>
    </header>
    ${uncheckedHtml}
    <section class="profiles-grid" aria-label="Standards summary">
      ${profileCardsHtml}
    </section>
    ${coverageHtml}
    <div tabindex="0" role="region" aria-labelledby="findings-table-caption" class="table-wrapper">
      <table>
        <caption id="findings-table-caption">Accessibility Findings (${sortedIssues.length} rule${sortedIssues.length === 1 ? '' : 's'})</caption>
        <thead>
          <tr>
            <th scope="col">Rule ID</th>
            <th scope="col">Status</th>
            <th scope="col">Standards</th>
            <th scope="col">Count</th>
            <th scope="col">Pages</th>
            <th scope="col">Details</th>
          </tr>
        </thead>
        <tbody>
          ${rowsHtml}
        </tbody>
      </table>
    </div>
    <footer>Generated locally by PAVE Lens (MPL-2.0) · Zero cloud uploads</footer>
  </main>
</body>
</html>
`;
}
