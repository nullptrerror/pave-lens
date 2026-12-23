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
  occurrenceDetail,
  occurrencePlace,
  nextOccurrenceIndex,
  sameGroup,
  statusClass,
  summarizeProfiles,
  uncheckedParts,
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
    id: 'figure-alt/missing',
    caption: 'Figure has no alternative text',
    status: 'failed',
    references: ['ISO 14289-1:2014, 7.3', 'Matterhorn 13-004'],
  };
  assert.equal(issueVisible(issue, { failed: true, warning: true }, ''), true);
  assert.equal(issueVisible(issue, { failed: false, warning: true }, ''), false);
  assert.equal(issueVisible(issue, { failed: true, warning: true }, 'figure'), true);
  assert.equal(issueVisible(issue, { failed: true, warning: true }, 'table'), false);
  assert.equal(issueVisible(issue, { failed: true, warning: true }, 'matterhorn 13-004'), true);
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
    { percent: 100, passed: 42, warned: 0, failed: 0, tone: 'passed', profileLabel: 'PDF/UA-1', complete: true },
  );
  assert.deepEqual(
    computeComplianceScore({
      ...base,
      results: { pdfua: { status: 'warning', counts: { passed: 42, warned: 3, failed: 0 } } },
    }),
    { percent: 100, passed: 42, warned: 3, failed: 0, tone: 'warning', profileLabel: 'PDF/UA-1', complete: true },
  );
  // Clamps to 99% when any failure remains so 100% strictly means zero failures
  assert.deepEqual(
    computeComplianceScore({
      ...base,
      results: { pdfua: { status: 'failed', counts: { passed: 10000, warned: 0, failed: 1 } } },
    }),
    { percent: 99, passed: 10000, warned: 0, failed: 1, tone: 'failed', profileLabel: 'PDF/UA-1', complete: true },
  );
  assert.deepEqual(
    computeComplianceScore({
      ...base,
      results: { wcag: { status: 'failed', counts: { passed: 3, warned: 1, failed: 1 } } },
    }),
    { percent: 75, passed: 3, warned: 1, failed: 1, tone: 'failed', profileLabel: 'WCAG 2.x', complete: true },
  );
});

const partlyChecked = {
  document: { fileName: 'damaged.pdf', pages: 9 },
  scan: {
    engineCompleted: false,
    errors: [
      'Page 2: stream data ends early',
      'Page 5: document content limit',
      'Page 6: document content limit',
      'Page 7: document content limit',
      'Page 9: document content limit',
      'Page 2: stream data ends early',
      'Structure elements nested too deeply could not be checked',
    ],
  },
  results: { pdfua: { status: 'passed', counts: { passed: 40, warned: 0, failed: 0 } } },
  issues: [],
};

test('uncheckedParts groups pages that share a reason', () => {
  assert.deepEqual(uncheckedParts(partlyChecked), [
    'Page 2: stream data ends early',
    'Pages 5–7, 9: document content limit',
    'Structure elements nested too deeply could not be checked',
  ]);
});

test('uncheckedParts is empty for a complete report and never for an incomplete one', () => {
  const document = { fileName: 'a.pdf', pages: 1 };
  assert.deepEqual(uncheckedParts({ document, issues: [] }), []);
  assert.deepEqual(uncheckedParts({ document, scan: { engineCompleted: true }, issues: [] }), []);
  assert.deepEqual(uncheckedParts(null), []);
  assert.deepEqual(uncheckedParts({ document, scan: { engineCompleted: false }, issues: [] }), [
    'The engine did not say which part.',
  ]);
});

test('a partly checked document never scores 100% or passes a profile', () => {
  const score = computeComplianceScore(partlyChecked);
  assert.equal(score.percent, 99);
  assert.equal(score.tone, 'warning');
  assert.equal(score.complete, false);
  const [pdfua] = summarizeProfiles(partlyChecked);
  assert.equal(pdfua.text, 'not fully checked');
  assert.equal(pdfua.badgeClass, 'badge-warning');
});

test('occurrenceDetail names what a finding is about', () => {
  const detail = (/** @type {string | undefined} */ context) => occurrenceDetail({ context });
  assert.equal(detail('Structure element Document/Table[2]/TR[5]'), 'Table[2]/TR[5]');
  assert.equal(detail('Structure element Document/P[7]'), 'Document/P[7]');
  assert.equal(detail('Structure element Link[1]'), 'Link[1]');
  assert.equal(detail('Object 7 0: unknown word'), 'Object 7 0: unknown word');
  assert.equal(
    detail('/P names object 8 0, but object 6 0 lists the element'),
    '/P names object 8 0, but object 6 0 lists the e…',
  );
});

test('occurrencePlace tells the page, the detail, and the box', () => {
  const bounds = { left: 0, bottom: 0, right: 10, top: 10 };
  const context = 'Font Helvetica';
  assert.equal(occurrencePlace({ pageNumber: 3, bounds, context }), 'Page 3 · Font Helvetica · [0.0, 0.0, 10.0, 10.0]');
  assert.equal(occurrencePlace({ pageNumber: 3, bounds }), 'Page 3 · [0.0, 0.0, 10.0, 10.0]');
  assert.equal(occurrencePlace({ context: 'The title is "a.docx"' }), 'Document level · The title is "a.docx"');
  assert.equal(occurrencePlace({}), 'Document level');
});

test('occurrenceDetail is empty when there is nothing more to say than the contrast ratio', () => {
  assert.equal(occurrenceDetail({}), '');
  assert.equal(
    occurrenceDetail({ context: 'Contrast ratio 3.75:1 (minimum 4.5:1 for normal text, 9.0 pt)' }),
    '',
  );
});
