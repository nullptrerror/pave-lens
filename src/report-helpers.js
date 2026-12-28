// Copyright 2026 Matias Miranda Noriega (NullPtrError)
// SPDX-License-Identifier: MPL-2.0

/**
 * Pure report formatting, filtering, and geometry helpers for PAVE Lens.
 */

/** @typedef {import('@nxf/pave-core').Bounds} Bounds */
/** @typedef {import('@nxf/pave-core').Issue} Issue */
/** @typedef {import('@nxf/pave-core').Occurrence} Occurrence */
/** @typedef {import('@nxf/pave-core').ScanReport} ScanReport */

export const STATUS_LABELS = /** @type {Record<string, string>} */ ({
  failed: 'Failed',
  warning: 'Warning',
  unchecked: 'Not checked',
});

/** The statuses from the most to the least urgent. */
export const STATUS_ORDER = { failed: 0, unchecked: 1, warning: 2, other: 3 };

export const STANDARD_LABELS = /** @type {Record<string, string>} */ ({
  pdfua: 'PDF/UA',
  wcag: 'WCAG',
  quality: 'Quality',
});

/**
 * Normalizes an issue's status into a CSS/grouping class.
 * @param {Pick<Issue, 'status'>} issue
 * @returns {'failed' | 'warning' | 'unchecked' | 'other'}
 */
export function statusClass(issue) {
  if (issue.status === 'warning') return 'warning';
  if (issue.status === 'not-checked') return 'unchecked';
  if (issue.status === 'failed') return 'failed';
  return 'other';
}

/**
 * Escapes untrusted text for safe insertion into HTML markup.
 * @param {unknown} value
 * @returns {string}
 */
export function escapeHtml(value) {
  if (value == null || value === '') return '';
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

/**
 * A number with its noun, for example `1 rule` or `3 rules`.
 * @param {number} count
 * @param {string} noun
 * @returns {string}
 */
export function plural(count, noun) {
  return `${count} ${noun}${count === 1 ? '' : 's'}`;
}

/**
 * Formats PDF bounding coordinates `[left, bottom, right, top]` to one decimal place.
 * @param {Bounds | null | undefined} bounds
 * @returns {string}
 */
export function formatBounds(bounds) {
  if (!bounds) return 'page only';
  return `[${bounds.left.toFixed(1)}, ${bounds.bottom.toFixed(1)}, ${bounds.right.toFixed(1)}, ${bounds.top.toFixed(1)}]`;
}

const characters = typeof Intl.Segmenter === 'function' ? new Intl.Segmenter() : null;

/**
 * Names in a few words what an occurrence is about, for its button in the list: its context, or
 * the last two steps of the path to its structure element. Empty for a contrast ratio, which has
 * its own label.
 * @param {Pick<Occurrence, 'context' | 'element'>} occurrence
 * @returns {string}
 */
export function occurrenceDetail({ context, element }) {
  if (context && /^Contrast ratio /.test(context)) return '';
  const text = context || (element?.path ?? '').split('/').slice(-2).join('/');
  if (text.length <= 48) return text;
  // Stop after the first 49 characters, even for a very long passage.
  let count = 0;
  let prefix = '';
  for (const part of characters?.segment(text) ?? text) {
    if (++count > 48) return prefix + '…';
    if (count < 48) prefix += typeof part === 'string' ? part : part.segment;
  }
  return text;
}

/**
 * Names the structure element of an occurrence, for example `Document/Table[2]/TR (object 41)`.
 * @param {Pick<Occurrence, 'element'>} occurrence
 * @returns {string}
 */
export function elementName({ element }) {
  if (!element) return '';
  return element.objectNumber ? `${element.path} (object ${element.objectNumber})` : element.path;
}

/**
 * The boxes of an occurrence on all pages. An element can be on several.
 * @param {Pick<Occurrence, 'pageNumber' | 'bounds' | 'element'>} occurrence
 * @returns {Array<{ pageNumber: number, bounds: Bounds }>}
 */
export function occurrenceBoxes({ pageNumber, bounds, element }) {
  const places = [{ pageNumber, bounds }, ...(element?.otherPages ?? [])];
  return /** @type {Array<{ pageNumber: number, bounds: Bounds }>} */ (
    places.filter((place) => place.pageNumber && place.bounds)
  );
}

/**
 * Says where an occurrence is and what it is about: its page, the detail, its element, and its box.
 * @param {Pick<Occurrence, 'pageNumber' | 'bounds' | 'context' | 'element'>} occurrence
 * @returns {string}
 */
export function occurrencePlace({ pageNumber, bounds, context, element }) {
  const parts = [pageNumber ? `Page ${pageNumber}` : 'Document level'];
  const others = (element?.pageCount ?? 1) - 1;
  if (others > 0) parts[0] += ` and ${others} more`;
  if (context) parts.push(context);
  if (element) parts.push(elementName({ element }));
  if (bounds) parts.push(formatBounds(bounds));
  return parts.join(' · ');
}

/**
 * Checks whether two issue objects belong to the same `(id, status)` group.
 * @param {Issue | null | undefined} a
 * @param {Issue | null | undefined} b
 * @returns {boolean}
 */
export function sameGroup(a, b) {
  return Boolean(a && b && a.id === b.id && a.status === b.status);
}

/**
 * Checks whether an issue passes the active status and search filters. What could not be checked
 * has no filter of its own and always stays in the list.
 * @param {Issue} issue
 * @param {{ failed: boolean, warning: boolean }} statusFilter
 * @param {string} filterText
 * @returns {boolean}
 */
export function issueVisible(issue, statusFilter, filterText) {
  const cls = statusClass(issue);
  if (statusFilter[cls] === false) return false;
  const query = filterText.trim().normalize('NFKC').toLowerCase();
  if (!query) return true;
  const matches = (text) => text?.normalize('NFKC').toLowerCase().includes(query);
  return matches([issue.id, issue.caption, ...(issue.references ?? [])].join(' ')) ||
    (issue.occurrences ?? []).some((occ) => matches(occ.context) || matches(occ.element?.path));
}

/**
 * Lists what the engine could not check, one line for each reason. Pages that share a reason
 * share a line, so a document with thousands of unread pages still gives a short list.
 * Empty when everything was checked.
 * @param {ScanReport | null | undefined} report
 * @returns {string[]}
 */
export function uncheckedParts(report) {
  const errors = report?.scan?.errors ?? [];
  if (errors.length === 0) {
    return report?.scan?.engineCompleted === false ? ['The engine did not say which part.'] : [];
  }
  /** @type {Map<string, Set<number>>} */
  const pagesByReason = new Map();
  for (const error of errors) {
    const [, page, reason] = error.match(/^Page (\d+): (.*)$/s) ?? [null, null, error];
    const pages = pagesByReason.get(reason) ?? new Set();
    if (page) pages.add(Number(page));
    pagesByReason.set(reason, pages);
  }
  return [...pagesByReason].map(([reason, pages]) => {
    if (pages.size === 0) return reason;
    return `Page${pages.size === 1 ? '' : 's'} ${formatPageRanges(pages)}: ${reason}`;
  });
}

/**
 * Formats page numbers as ranges, for example `"1–3, 7"`.
 * @param {Iterable<number>} pages
 * @returns {string}
 */
function formatPageRanges(pages) {
  /** @type {Array<[number, number]>} */
  const ranges = [];
  for (const page of [...pages].sort((a, b) => a - b)) {
    const last = ranges[ranges.length - 1];
    if (last && page === last[1] + 1) last[1] = page;
    else ranges.push([page, page]);
  }
  return ranges.map(([from, to]) => (from === to ? `${from}` : `${from}–${to}`)).join(', ');
}

/**
 * Summarizes total finding counts per status class (`failed`, `warning`).
 * @param {ScanReport | null | undefined} report
 * @returns {{ failed: number, warning: number }}
 */
export function countFindingsByStatus(report) {
  const counts = { failed: 0, warning: 0 };
  for (const issue of report?.issues ?? []) {
    const cls = statusClass(issue);
    if (cls === 'failed' || cls === 'warning') {
      counts[cls] += issue.occurrenceCount ?? issue.occurrences?.length ?? 0;
    }
  }
  return counts;
}

/**
 * The standards that a report is about, with their version, for example `PDF/UA-1`.
 * @param {ScanReport | null | undefined} report
 * @returns {{ pdfua: string, wcag: string, quality: string }}
 */
export function profileLabels(report) {
  const { pdfuaPart = 1, wcag } = report?.results ?? {};
  return {
    pdfua: `PDF/UA-${pdfuaPart}`,
    wcag: ['WCAG', wcag?.version, wcag?.level].filter(Boolean).join(' '),
    quality: 'Quality',
  };
}

/**
 * Builds profile status badges (`PDF/UA-1`, `WCAG 2.2 AA`, `Quality`) from a scan report.
 * @param {ScanReport | null | undefined} report
 * @returns {Array<{ key: string, label: string, badgeClass: string, text: string, warned: number, failed: number }>}
 */
export function summarizeProfiles(report) {
  const out = [];
  for (const [key, label] of Object.entries(profileLabels(report))) {
    const result = report?.results?.[key];
    if (!result) continue;
    const { warned, failed } = result.counts;
    const parts = [];
    if (failed) parts.push(`${failed} failed`);
    if (warned) parts.push(`${warned} warned`);
    if (result.counts.notChecked) parts.push('not fully checked');
    const badgeClass = failed ? 'badge-failed' : parts.length ? 'badge-warning' : 'badge-passed';
    out.push({ key, label, badgeClass, text: parts.join(', ') || 'passed', warned, failed });
  }
  return out;
}

/**
 * Says how much of WCAG the rules looked at, and which criteria a person still has to check.
 * Null for a report that does not say it.
 * @param {ScanReport | null | undefined} report
 * @returns {{ summary: string, byPerson: string } | null}
 */
export function describeCoverage(report) {
  const coverage = report?.results?.wcag?.coverage;
  if (!coverage) return null;
  const { partlyChecked, nothingToCheck, notChecked } = coverage;
  const total = partlyChecked.length + nothingToCheck.length + notChecked.length;
  return {
    summary: `Rules looked at ${partlyChecked.length} of ${total} criteria, and at each of them only in part.`,
    byPerson: notChecked.join(', '),
  };
}

/**
 * Checks whether an occurrence box should be drawn under the current scope.
 * @param {'all' | 'issue' | 'single'} scope
 * @param {{ issue: Issue, occIdx: number | null } | null} selection
 * @param {Issue} issue
 * @param {number} occIdx
 * @returns {boolean}
 */
export function isBoxInScope(scope, selection, issue, occIdx) {
  if (scope === 'all') return true;
  if (!selection) return false;
  if (scope === 'issue') return sameGroup(selection.issue, issue);
  return selection.occIdx != null && issue === selection.issue && occIdx === selection.occIdx;
}

/**
 * Computes the overall PDF/UA (or fallback WCAG) compliance pass percentage and semantic tone.
 * Clamps to 99% whenever a failure remains or part of the document was not checked, so 100%
 * strictly denotes a complete check with zero failures.
 * @param {ScanReport | null | undefined} report
 * @returns {{ percent: number, passed: number, warned: number, failed: number, tone: 'passed' | 'warning' | 'failed', profileLabel: string, complete: boolean }}
 */
export function computeComplianceScore(report) {
  const pdfua = report?.results?.pdfua?.counts;
  const wcag = report?.results?.wcag?.counts;
  const counts = pdfua ?? wcag ?? { passed: 0, warned: 0, failed: 0 };
  const profileLabel = profileLabels(report)[pdfua ? 'pdfua' : 'wcag'];
  const passed = counts.passed ?? 0;
  const warned = counts.warned ?? 0;
  const failed = counts.failed ?? 0;
  const total = passed + failed;
  let percent = total > 0 ? Math.round((passed / total) * 100) : failed > 0 ? 0 : 100;
  const complete = uncheckedParts(report).length === 0;
  if ((failed > 0 || !complete) && percent >= 100) percent = 99;
  const tone = failed > 0 ? 'failed' : warned > 0 || !complete ? 'warning' : 'passed';
  return { percent, passed, warned, failed, tone, profileLabel, complete };
}

/**
 * Computes the next occurrence index when stepping forward or backward with wrap-around.
 * @param {number} length
 * @param {number | null} current
 * @param {number} delta
 * @returns {number | null}
 */
export function nextOccurrenceIndex(length, current, delta) {
  if (length <= 0) return null;
  const start = current ?? (delta > 0 ? -1 : 0);
  return ((start + delta) % length + length) % length;
}
