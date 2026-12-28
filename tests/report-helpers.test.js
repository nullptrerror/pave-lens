// Copyright 2026 Matias Miranda Noriega (NullPtrError)
// SPDX-License-Identifier: MPL-2.0

import test from 'node:test';
import assert from 'node:assert/strict';
import {
  STATUS_LABELS,
  computeComplianceScore,
  countFindingsByStatus,
  describeCoverage,
  escapeHtml,
  formatBounds,
  isBoxInScope,
  issueVisible,
  nextOccurrenceIndex,
  occurrenceBoxes,
  occurrenceDetail,
  occurrencePlace,
  profileLabels,
  sameGroup,
  statusClass,
  summarizeProfiles,
  uncheckedParts,
} from '../src/report-helpers.js';
import { partialIssue, partialReport } from './partial.js';

test('statusClass categorizes failed, warning, and other statuses', () => {
  assert.equal(statusClass(partialIssue({ status: 'failed' })), 'failed');
  assert.equal(statusClass(partialIssue({ status: 'warning' })), 'warning');
  assert.equal(statusClass(partialIssue({ status: 'info' })), 'other');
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
  const issue = partialIssue({
    id: 'figure-alt/missing',
    caption: 'Figure has no alternative text',
    status: 'failed',
    references: ['ISO 14289-1:2014, 7.3', 'Matterhorn 13-004'],
  });
  assert.equal(issueVisible(issue, { failed: true, warning: true }, ''), true);
  assert.equal(issueVisible(issue, { failed: false, warning: true }, ''), false);
  assert.equal(issueVisible(issue, { failed: true, warning: true }, 'figure'), true);
  assert.equal(issueVisible(issue, { failed: true, warning: true }, 'table'), false);
  assert.equal(issueVisible(issue, { failed: true, warning: true }, 'matterhorn 13-004'), true);
});

test('search finds the text and structure paths shown with a finding in different scripts', () => {
  const issue = partialIssue({
    id: 'figure-alt/missing',
    caption: 'Résumé',
    status: 'failed',
    occurrences: [
      { context: 'المكتبة' },
      { context: 'Ｃａｆｅ\u0301 東京', element: { path: 'Document/Table[2]/TR' } },
    ],
  });
  const filters = { failed: true, warning: true };
  for (const text of ['re\u0301sume\u0301', ' CAFÉ ', '東京', 'المكتبة', 'table[2]']) {
    assert.ok(issueVisible(issue, filters, text), text);
  }
  assert.equal(issueVisible(issue, { ...filters, failed: false }, '東京'), false);
  assert.equal(issueVisible(issue, filters, '書店'), false);
});

test('shortening occurrence labels keeps whole characters and combining sequences', () => {
  const lead = 'a'.repeat(46);
  for (const letter of ['📄', 'e\u0301', '👩🏽‍💻', 'कि']) {
    assert.equal(occurrenceDetail({ context: lead + letter + '!' }), lead + letter + '!');
    assert.equal(occurrenceDetail({ context: lead + letter + 'ab' }), lead + letter + '…');
  }
});

test('countFindingsByStatus aggregates occurrenceCount across issues', () => {
  const report = partialReport({
    document: { fileName: 'sample.pdf', pages: 1 },
    issues: [
      { id: 'A', status: 'failed', occurrenceCount: 3 },
      { id: 'B', status: 'warning', occurrences: [{ pageNumber: 1 }, { pageNumber: 1 }] },
      { id: 'C', status: 'failed', occurrenceCount: 1 },
    ],
  });
  assert.deepEqual(countFindingsByStatus(report), { failed: 4, warning: 2 });
});

test('summarizeProfiles produces expected badge states', () => {
  const report = partialReport({
    document: { fileName: 'sample.pdf', pages: 1 },
    results: {
      pdfua: { status: 'failed', counts: { passed: 10, warned: 1, failed: 2 } },
      wcag: { status: 'passed', counts: { passed: 5, warned: 0, failed: 0 } },
      quality: { status: 'warning', counts: { passed: 3, warned: 4, failed: 0 } },
    },
    issues: [],
  });
  assert.deepEqual(summarizeProfiles(report), [
    { key: 'pdfua', label: 'PDF/UA-1', badgeClass: 'badge-failed', text: '2 failed, 1 warned', warned: 1, failed: 2 },
    { key: 'wcag', label: 'WCAG', badgeClass: 'badge-passed', text: 'passed', warned: 0, failed: 0 },
    { key: 'quality', label: 'Quality', badgeClass: 'badge-warning', text: '4 warned', warned: 4, failed: 0 },
  ]);
});

test('isBoxInScope and sameGroup govern bounding-box visibility', () => {
  const a = partialIssue({ id: 'RuleA', status: 'failed' });
  const b = partialIssue({ id: 'RuleB', status: 'failed' });
  assert.equal(sameGroup(a, partialIssue({ id: 'RuleA', status: 'failed' })), true);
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
    computeComplianceScore(partialReport({
      ...base,
      results: { pdfua: { status: 'passed', counts: { passed: 42, warned: 0, failed: 0 } } },
    })),
    { percent: 100, passed: 42, warned: 0, failed: 0, tone: 'passed', profileLabel: 'PDF/UA-1', complete: true },
  );
  assert.deepEqual(
    computeComplianceScore(partialReport({
      ...base,
      results: { pdfua: { status: 'warning', counts: { passed: 42, warned: 3, failed: 0 } } },
    })),
    { percent: 100, passed: 42, warned: 3, failed: 0, tone: 'warning', profileLabel: 'PDF/UA-1', complete: true },
  );
  // Clamps to 99% when any failure remains so 100% strictly means zero failures
  assert.deepEqual(
    computeComplianceScore(partialReport({
      ...base,
      results: { pdfua: { status: 'failed', counts: { passed: 10000, warned: 0, failed: 1 } } },
    })),
    { percent: 99, passed: 10000, warned: 0, failed: 1, tone: 'failed', profileLabel: 'PDF/UA-1', complete: true },
  );
  assert.deepEqual(
    computeComplianceScore(partialReport({
      ...base,
      results: { wcag: { status: 'failed', counts: { passed: 3, warned: 1, failed: 1 } } },
    })),
    { percent: 75, passed: 3, warned: 1, failed: 1, tone: 'failed', profileLabel: 'WCAG', complete: true },
  );
});

const partlyChecked = partialReport({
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
  results: { pdfua: { status: 'not-checked', counts: { passed: 40, warned: 0, failed: 0, notChecked: 5 } } },
  issues: [],
});

test('uncheckedParts groups pages that share a reason', () => {
  assert.deepEqual(uncheckedParts(partlyChecked), [
    'Page 2: stream data ends early',
    'Pages 5–7, 9: document content limit',
    'Structure elements nested too deeply could not be checked',
  ]);
});

test('uncheckedParts is empty for a complete report and never for an incomplete one', () => {
  const document = { fileName: 'a.pdf', pages: 1 };
  assert.deepEqual(uncheckedParts(partialReport({ document, issues: [] })), []);
  assert.deepEqual(uncheckedParts(partialReport({ document, scan: { engineCompleted: true }, issues: [] })), []);
  assert.deepEqual(uncheckedParts(null), []);
  assert.deepEqual(uncheckedParts(partialReport({ document, scan: { engineCompleted: false }, issues: [] })), [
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

test('a profile that was checked completely passes when only another one was not', () => {
  const profiles = summarizeProfiles(partialReport({
    document: { fileName: 'a.pdf', pages: 1 },
    scan: { engineCompleted: false, errors: ['Page 1: Text contrast could not be checked'] },
    results: {
      pdfua: { status: 'passed', counts: { passed: 40, warned: 0, failed: 0 } },
      wcag: { status: 'not-checked', counts: { passed: 30, warned: 0, failed: 0, notChecked: 1 } },
    },
    issues: [],
  }));
  assert.deepEqual(
    profiles.map(({ text, badgeClass }) => [text, badgeClass]),
    [
      ['passed', 'badge-passed'],
      ['not fully checked', 'badge-warning'],
    ],
  );
});

test('profileLabels names the part of PDF/UA and the version of WCAG', () => {
  assert.deepEqual(profileLabels(null), { pdfua: 'PDF/UA-1', wcag: 'WCAG', quality: 'Quality' });
  const counts = { passed: 1, warned: 0, failed: 0 };
  const labels = profileLabels(partialReport({
    document: { fileName: 'a.pdf', pages: 1 },
    results: { pdfuaPart: 2, wcag: { status: 'passed', counts, version: '2.2', level: 'AA' } },
    issues: [],
  }));
  assert.deepEqual(labels, { pdfua: 'PDF/UA-2', wcag: 'WCAG 2.2 AA', quality: 'Quality' });
});

test('describeCoverage says how many criteria the rules looked at and which are left', () => {
  const counts = { passed: 1, warned: 0, failed: 0 };
  const coverage = { partlyChecked: ['1.1.1', '1.4.3'], nothingToCheck: ['1.2.1'], notChecked: ['1.4.5', '2.4.6'] };
  assert.deepEqual(
    describeCoverage(partialReport({
      document: { fileName: 'a.pdf', pages: 1 },
      results: { wcag: { status: 'passed', counts, coverage } },
      issues: [],
    })),
    {
      summary: 'Rules looked at 2 of 5 criteria, and at each of them only in part.',
      byPerson: '1.4.5, 2.4.6',
    },
  );
  assert.equal(describeCoverage(partialReport({ document: { fileName: 'a.pdf', pages: 1 }, results: {}, issues: [] })), null);
  assert.equal(describeCoverage(null), null);
});

test('what could not be checked has its own status and stays in the list', () => {
  const issue = partialIssue({ id: 'page-content/not-checked', status: 'not-checked' });
  assert.equal(statusClass(issue), 'unchecked');
  assert.equal(STATUS_LABELS[statusClass(issue)], 'Not checked');
  assert.equal(issueVisible(issue, { failed: false, warning: false }, ''), true);
  assert.equal(issueVisible(issue, { failed: true, warning: true }, 'figure'), false);
});

test('occurrenceBoxes lists the boxes of an element on all of its pages', () => {
  const bounds = { left: 0, bottom: 0, right: 10, top: 10 };
  const other = { left: 5, bottom: 5, right: 9, top: 9 };
  const element = {
    path: 'Document/Table',
    pageCount: 3,
    otherPages: [{ pageNumber: 4, bounds: other }, { pageNumber: 5 }],
  };
  assert.deepEqual(occurrenceBoxes({ pageNumber: 3, bounds, element }), [
    { pageNumber: 3, bounds },
    { pageNumber: 4, bounds: other },
  ]);
  assert.deepEqual(occurrenceBoxes({ pageNumber: 3 }), []);
  assert.deepEqual(occurrenceBoxes({}), []);
});

test('occurrenceDetail names what a finding is about', () => {
  const detail = (/** @type {string | undefined} */ context) => occurrenceDetail({ context });
  assert.equal(occurrenceDetail({ element: { path: 'Document/Table[2]/TR[5]' } }), 'Table[2]/TR[5]');
  assert.equal(occurrenceDetail({ element: { path: 'Link[1]' } }), 'Link[1]');
  assert.equal(
    occurrenceDetail({ context: 'Font Helvetica', element: { path: 'Document/P' } }),
    'Font Helvetica',
  );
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
  const element = { path: 'Document/Table[2]', objectNumber: 41, pageCount: 3 };
  assert.equal(
    occurrencePlace({ pageNumber: 3, bounds, element }),
    'Page 3 and 2 more · Document/Table[2] (object 41) · [0.0, 0.0, 10.0, 10.0]',
  );
});

test('occurrenceDetail is empty when there is nothing more to say than the contrast ratio', () => {
  assert.equal(occurrenceDetail({}), '');
  assert.equal(
    occurrenceDetail({ context: 'Contrast ratio 3.75:1 (minimum 4.5:1 for normal text, 9.0 pt)' }),
    '',
  );
});
