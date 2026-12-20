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
});

export const STANDARD_LABELS = /** @type {Record<string, string>} */ ({
  pdfua: 'PDF/UA',
  wcag: 'WCAG',
  quality: 'Quality',
});

/**
 * Normalizes an issue's status into a CSS/grouping class.
 * @param {Pick<Issue, 'status'>} issue
 * @returns {'failed' | 'warning' | 'other'}
 */
export function statusClass(issue) {
  if (issue.status === 'warning') return 'warning';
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
 * Formats PDF bounding coordinates `[left, bottom, right, top]` to one decimal place.
 * @param {Bounds | null | undefined} bounds
 * @returns {string}
 */
export function formatBounds(bounds) {
  if (!bounds) return 'page only';
  return `[${bounds.left.toFixed(1)}, ${bounds.bottom.toFixed(1)}, ${bounds.right.toFixed(1)}, ${bounds.top.toFixed(1)}]`;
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
 * Checks whether an issue passes the active status and search filters.
 * @param {Issue} issue
 * @param {{ failed: boolean, warning: boolean }} statusFilter
 * @param {string} filterText
 * @returns {boolean}
 */
export function issueVisible(issue, statusFilter, filterText) {
  const cls = statusClass(issue);
  if (cls !== 'other' && !statusFilter[cls]) return false;
  const query = filterText.trim().toLowerCase();
  if (!query) return true;
  return `${issue.id} ${issue.caption ?? ''}`.toLowerCase().includes(query);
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
 * Builds profile status badges (`PDF/UA`, `WCAG`, `Quality`) from a scan report.
 * @param {ScanReport | null | undefined} report
 * @returns {Array<{ key: string, label: string, badgeClass: string, text: string, warned: number, failed: number }>}
 */
export function summarizeProfiles(report) {
  /** @type {Array<[string, string]>} */
  const defs = [
    ['pdfua', 'PDF/UA'],
    ['wcag', 'WCAG'],
    ['quality', 'Quality'],
  ];
  const out = [];
  for (const [key, label] of defs) {
    const result = report?.results?.[key];
    if (!result) continue;
    const warned = result.counts?.warned ?? 0;
    const failed = result.counts?.failed ?? 0;
    const badgeClass = failed ? 'badge-failed' : warned ? 'badge-warning' : 'badge-passed';
    const text = failed
      ? `${failed} failed${warned ? `, ${warned} warned` : ''}`
      : warned
        ? `${warned} warned`
        : 'passed';
    out.push({ key, label, badgeClass, text, warned, failed });
  }
  return out;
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
 * Computes the overall PDF/UA-1 (or fallback WCAG) compliance pass percentage and semantic tone.
 * Clamps to 99% whenever at least one failure remains so 100% strictly denotes zero failures.
 * @param {ScanReport | null | undefined} report
 * @returns {{ percent: number, passed: number, warned: number, failed: number, tone: 'passed' | 'warning' | 'failed', profileLabel: string }}
 */
export function computeComplianceScore(report) {
  const pdfua = report?.results?.pdfua?.counts;
  const wcag = report?.results?.wcag?.counts;
  const counts = pdfua ?? wcag ?? { passed: 0, warned: 0, failed: 0 };
  const profileLabel = pdfua ? 'PDF/UA-1' : 'WCAG 2.x';
  const passed = counts.passed ?? 0;
  const warned = counts.warned ?? 0;
  const failed = counts.failed ?? 0;
  const total = passed + failed;
  let percent = total > 0 ? Math.round((passed / total) * 100) : failed > 0 ? 0 : 100;
  if (failed > 0 && percent >= 100) percent = 99;
  const tone = failed > 0 ? 'failed' : warned > 0 ? 'warning' : 'passed';
  return { percent, passed, warned, failed, tone, profileLabel };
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
