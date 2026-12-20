// Copyright 2026 Matias Miranda Noriega (NullPtrError)
// SPDX-License-Identifier: MPL-2.0

import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeComplianceScore,
  countFindingsByStatus,
  escapeHtml,
  formatBounds,
  isBoxInScope,
  issueVisible,
  nextOccurrenceIndex,
  sameGroup,
  statusClass,
  summarizeProfiles,
} from '../src/report-helpers.js';

test('statusClass categorizes failed, warning, and other statuses', () => {
  assert.equal(statusClass({ status: 'failed' }), 'failed');
  assert.equal(statusClass({ status: 'warning' }), 'warning');
  assert.equal(statusClass({ status: 'info' }), 'other');
});

test('escapeHtml neutralizes HTML special characters', () => {
  assert.equal(escapeHtml('<script>"a" & \'b\'</script>'), '&lt;script&gt;&quot;a&quot; &amp; &#039;b&#039;&lt;/script&gt;');
  assert.equal(escapeHtml(null), '');
  assert.equal(escapeHtml(''), '');
});

test('formatBounds formats rectangles or reports page-only findings', () => {
  assert.equal(formatBounds(null), 'page only');
  assert.equal(formatBounds(undefined), 'page only');
  assert.equal(
    formatBounds({ left: 72.04, bottom: 450, right: 172.06, top: 550.25 }),
    '[72.0, 450.0, 172.1, 550.3]',
  );
});

test('issueVisible filters by status toggles and search query', () => {
  const issue = {
    id: 'FigureHasAltText-AltTextMissing',
    caption: 'Alternative text missing for "Figure" structure element',
    status: 'failed',
  };
  assert.equal(issueVisible(issue, { failed: true, warning: true }, ''), true);
  assert.equal(issueVisible(issue, { failed: false, warning: true }, ''), false);
  assert.equal(issueVisible(issue, { failed: true, warning: true }, 'figure'), true);
  assert.equal(issueVisible(issue, { failed: true, warning: true }, 'table'), false);
});

test('countFindingsByStatus aggregates occurrenceCount across issues', () => {
  const report = {
    document: { fileName: 'sample.pdf', pages: 1 },
    issues: [
      { id: 'A', status: 'failed', occurrenceCount: 3 },
      { id: 'B', status: 'warning', occurrences: [{ pageNumber: 1 }, { pageNumber: 1 }] },
      { id: 'C', status: 'failed', occurrenceCount: 1 },
    ],
  };
  assert.deepEqual(countFindingsByStatus(report), { failed: 4, warning: 2 });
});

test('summarizeProfiles produces expected badge states', () => {
  const report = {
    document: { fileName: 'sample.pdf', pages: 1 },
    results: {
      pdfua: { status: 'failed', counts: { passed: 10, warned: 1, failed: 2 } },
      wcag: { status: 'passed', counts: { passed: 5, warned: 0, failed: 0 } },
      quality: { status: 'warning', counts: { passed: 3, warned: 4, failed: 0 } },
    },
    issues: [],
  };
  assert.deepEqual(summarizeProfiles(report), [
    { key: 'pdfua', label: 'PDF/UA', badgeClass: 'badge-failed', text: '2 failed, 1 warned', warned: 1, failed: 2 },
    { key: 'wcag', label: 'WCAG', badgeClass: 'badge-passed', text: 'passed', warned: 0, failed: 0 },
    { key: 'quality', label: 'Quality', badgeClass: 'badge-warning', text: '4 warned', warned: 4, failed: 0 },
  ]);
});

test('isBoxInScope and sameGroup govern bounding-box visibility', () => {
  const a = { id: 'RuleA', status: 'failed' };
  const b = { id: 'RuleB', status: 'failed' };
  assert.equal(sameGroup(a, { id: 'RuleA', status: 'failed' }), true);
  assert.equal(sameGroup(a, b), false);
  assert.equal(isBoxInScope('all', null, a, 0), true);
  assert.equal(isBoxInScope('issue', null, a, 0), false);
  assert.equal(isBoxInScope('issue', { issue: a, occIdx: null }, a, 2), true);
  assert.equal(isBoxInScope('issue', { issue: a, occIdx: null }, b, 0), false);
  assert.equal(isBoxInScope('single', { issue: a, occIdx: 1 }, a, 1), true);
  assert.equal(isBoxInScope('single', { issue: a, occIdx: 1 }, a, 0), false);
});

test('nextOccurrenceIndex wraps cleanly forward and backward', () => {
  assert.equal(nextOccurrenceIndex(0, null, 1), null);
  assert.equal(nextOccurrenceIndex(3, null, 1), 0);
  assert.equal(nextOccurrenceIndex(3, null, -1), 2);
  assert.equal(nextOccurrenceIndex(3, 2, 1), 0);
  assert.equal(nextOccurrenceIndex(3, 0, -1), 2);
});

test('computeComplianceScore computes honest pass rates and semantic tones', () => {
  const base = { document: { fileName: 'sample.pdf', pages: 1 }, issues: [] };
  assert.deepEqual(
    computeComplianceScore({
      ...base,
      results: { pdfua: { status: 'passed', counts: { passed: 42, warned: 0, failed: 0 } } },
    }),
    { percent: 100, passed: 42, warned: 0, failed: 0, tone: 'passed', profileLabel: 'PDF/UA-1' },
  );
  assert.deepEqual(
    computeComplianceScore({
      ...base,
      results: { pdfua: { status: 'warning', counts: { passed: 42, warned: 3, failed: 0 } } },
    }),
    { percent: 100, passed: 42, warned: 3, failed: 0, tone: 'warning', profileLabel: 'PDF/UA-1' },
  );
  // Clamps to 99% when any failure remains so 100% strictly means zero failures
  assert.deepEqual(
    computeComplianceScore({
      ...base,
      results: { pdfua: { status: 'failed', counts: { passed: 10000, warned: 0, failed: 1 } } },
    }),
    { percent: 99, passed: 10000, warned: 0, failed: 1, tone: 'failed', profileLabel: 'PDF/UA-1' },
  );
  assert.deepEqual(
    computeComplianceScore({
      ...base,
      results: { wcag: { status: 'failed', counts: { passed: 3, warned: 1, failed: 1 } } },
    }),
    { percent: 75, passed: 3, warned: 1, failed: 1, tone: 'failed', profileLabel: 'WCAG 2.x' },
  );
});
