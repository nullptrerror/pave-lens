// Copyright 2026 Matias Miranda Noriega (NullPtrError)
// SPDX-License-Identifier: MPL-2.0

import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildCsvReport,
  buildStandaloneHtmlReport,
  escapeCsvCell,
  formatIssuePages,
  parseContrastContext,
  summarizePageHealth,
} from '../src/report-export.js';
import { partialReport } from './partial.js';

const sampleReport = partialReport({
  document: { fileName: 'demo<script>.pdf', pages: 3 },
  scan: { durationSeconds: 0.0425 },
  results: {
    pdfua: { status: 'failed', counts: { passed: 28, warned: 1, failed: 2 } },
    wcag: { status: 'failed', counts: { passed: 25, warned: 1, failed: 2 } },
    quality: { status: 'passed', counts: { passed: 4, warned: 0, failed: 0 } },
  },
  issues: [
    {
      id: 'text-contrast/below-aaa',
      caption: 'Enhanced contrast warning',
      status: 'warning',
      standards: ['wcag'],
      occurrenceCount: 1,
      pages: { '2': 1 },
      occurrences: [
        {
          pageNumber: 2,
          context: 'Contrast ratio 4.85:1 (enhanced 7.0:1 recommended for normal text, 6.0 pt)',
        },
      ],
    },
    {
      id: 'figure-alt/missing',
      caption: '=HYPERLINK("https://evil.example","Alt missing")',
      status: 'failed',
      standards: ['pdfua', 'wcag'],
      references: ['ISO 14289-1:2014, 7.3', 'Matterhorn 13-004'],
      occurrenceCount: 2,
      pages: { '1': 1 },
      documentOccurrences: 1,
      occurrences: [
        { pageNumber: 1, context: 'Figure on page 1' },
        { context: 'Document-level summary' },
      ],
    },
  ],
});

test('summarizePageHealth counts by status for each page and for the document', () => {
  const summary = summarizePageHealth(sampleReport);
  assert.equal(summary.pages.length, 3);
  assert.deepEqual(summary.pages[0], { page: 1, failed: 1, unchecked: 0, warning: 0, total: 1, tone: 'failed' });
  assert.deepEqual(summary.pages[1], { page: 2, failed: 0, unchecked: 0, warning: 1, total: 1, tone: 'warning' });
  assert.deepEqual(summary.pages[2], { page: 3, failed: 0, unchecked: 0, warning: 0, total: 0, tone: 'passed' });
  assert.deepEqual(summary.document, { failed: 1, unchecked: 0, warning: 0, total: 1, tone: 'failed' });
});

test('summarizePageHealth does not call a page clean that was not fully checked', () => {
  const summary = summarizePageHealth(
    partialReport({
      document: { fileName: 'a.pdf', pages: 2 },
      issues: [
        { id: 'page-content/not-checked', status: 'not-checked', pages: { 2: 1 }, occurrences: [{ pageNumber: 2 }] },
        { id: 'page-tree/not-checked', status: 'not-checked', documentOccurrences: 1, occurrences: [{}] },
      ],
    }),
  );
  assert.equal(summary.pages[0].tone, 'passed');
  assert.deepEqual(summary.pages[1], { page: 2, failed: 0, unchecked: 1, warning: 0, total: 1, tone: 'unchecked' });
  assert.deepEqual(summary.document, { failed: 0, unchecked: 1, warning: 0, total: 1, tone: 'unchecked' });
});

test('summarizePageHealth falls back to occurrences when pages map is absent', () => {
  const summary = summarizePageHealth(partialReport({
    document: { fileName: 'occ.pdf', pages: 2 },
    issues: [
      {
        id: 'figure-alt/missing',
        status: 'failed',
        occurrences: [{ pageNumber: 2 }, { pageNumber: 2 }, {}],
      },
    ],
  }));
  assert.equal(summary.pages[0].tone, 'passed');
  assert.equal(summary.pages[1].failed, 2);
  assert.equal(summary.pages[1].tone, 'failed');
  assert.equal(summary.document.failed, 1);
});

test('parseContrastContext extracts AA failure and AAA warning ratios', () => {
  assert.deepEqual(
    parseContrastContext('Contrast ratio 3.75:1 (minimum 4.5:1 for normal text, 9.0 pt)'),
    { ratio: '3.75:1', threshold: '4.5:1', level: 'AA', sizePt: '9.0pt' },
  );
  assert.deepEqual(
    parseContrastContext('Contrast ratio 4.85:1 (enhanced 7.0:1 recommended for normal text, 6.0 pt)'),
    { ratio: '4.85:1', threshold: '7.0:1', level: 'AAA', sizePt: '6.0pt' },
  );
  assert.equal(parseContrastContext('Catalog /MarkInfo /Marked is missing'), null);
  assert.equal(parseContrastContext(null), null);
});

test('escapeCsvCell neutralizes spreadsheet formulas and quotes RFC 4180 fields', () => {
  assert.equal(escapeCsvCell('=1+1'), "'=1+1");
  assert.equal(escapeCsvCell('+cmd'), "'+cmd");
  assert.equal(escapeCsvCell('-2+3'), "'-2+3");
  assert.equal(escapeCsvCell('@SUM(A1)'), "'@SUM(A1)");
  assert.equal(escapeCsvCell('hello, "world"'), '"hello, ""world"""');
  assert.equal(escapeCsvCell('plain text'), 'plain text');
});

test('buildCsvReport sorts failed before warning and escapes formulas', () => {
  const csv = buildCsvReport(sampleReport);
  const lines = csv.trim().split('\r\n');
  assert.equal(lines.length, 3);
  assert.equal(lines[0], 'rule_id,status,standards,caption,occurrence_count,pages,sample_context,references');
  assert.match(lines[1], /"ISO 14289-1:2014, 7\.3; Matterhorn 13-004"$/);
  assert.match(lines[2], /,$/);
  assert.match(lines[1], /^figure-alt\/missing,failed,PDF\/UA; WCAG,"'=HYPERLINK/);
  assert.match(lines[2], /^text-contrast\/below-aaa,warning,WCAG/);
});

test('formatIssuePages formats combined document and page lists', () => {
  assert.equal(formatIssuePages(sampleReport.issues[1]), 'Document; 1');
  assert.equal(formatIssuePages(sampleReport.issues[0]), '2');
});

test('buildStandaloneHtmlReport escapes untrusted text and emits accessible dark/light markup', () => {
  const html = buildStandaloneHtmlReport(sampleReport, { generatedAt: '2026-12-20T07:00:00Z' });
  assert.ok(html.includes('<meta name="color-scheme" content="light dark">'));
  assert.ok(html.includes('role="region" aria-labelledby="findings-table-caption"'));
  assert.ok(html.includes('@container (width < 600px)'));
  assert.ok(html.includes('demo&lt;script&gt;.pdf'));
  assert.ok(!html.includes('demo<script>.pdf'));
  assert.ok(html.includes('figure-alt/missing'));
  assert.ok(html.includes('93% PDF/UA-1'));
  assert.ok(html.includes('ISO 14289-1:2014, 7.3; Matterhorn 13-004'));
  assert.ok(!html.includes('Not fully checked'));
});

test('buildStandaloneHtmlReport handles clean zero-issue reports', () => {
  const html = buildStandaloneHtmlReport(
    partialReport({
      document: { fileName: 'clean.pdf', pages: 1 },
      results: { pdfua: { status: 'passed', counts: { passed: 12, warned: 0, failed: 0 } } },
      issues: [],
    }),
    { generatedAt: '2026-12-20T07:00:00Z' },
  );
  assert.ok(html.includes('100% PDF/UA-1'));
  assert.ok(html.includes('No accessibility issues found. All checks passed.'));
});

test('buildStandaloneHtmlReport says when a document was not fully checked', () => {
  const html = buildStandaloneHtmlReport(
    partialReport({
      document: { fileName: 'damaged.pdf', pages: 4 },
      scan: { engineCompleted: false, errors: ['Page 3: <b>stream</b> ends early'] },
      results: { pdfua: { status: 'not-checked', counts: { passed: 12, warned: 0, failed: 0, notChecked: 1 } } },
      issues: [],
    }),
    { generatedAt: '2026-12-20T07:00:00Z' },
  );
  assert.ok(html.includes('Not fully checked'));
  assert.ok(html.includes('Page 3: &lt;b&gt;stream&lt;/b&gt; ends early'));
  assert.ok(!html.includes('100% PDF/UA-1'));
  assert.ok(!html.includes('All checks passed'));
});

test('exports name the element of a finding without context, and put unchecked parts after failures', () => {
  const report = partialReport({
    document: { fileName: 'a.pdf', pages: 2 },
    issues: [
      { id: 'table/no-headers', status: 'warning', occurrences: [{ pageNumber: 1 }] },
      { id: 'page-content/not-checked', status: 'not-checked', occurrences: [{ pageNumber: 2 }] },
      {
        id: 'figure-alt/missing',
        status: 'failed',
        occurrences: [{ pageNumber: 1, element: { path: 'Document/Figure', objectNumber: 12 } }],
      },
    ],
  });
  const lines = buildCsvReport(report).trim().split('\r\n');
  assert.deepEqual(
    lines.slice(1).map((line) => line.split(',')[0]),
    ['figure-alt/missing', 'page-content/not-checked', 'table/no-headers'],
  );
  assert.match(lines[1], /Document\/Figure \(object 12\)/);
  assert.ok(buildStandaloneHtmlReport(report).includes('Document/Figure (object 12)'));
});

test('buildStandaloneHtmlReport names the standards and says what the WCAG result covers', () => {
  const counts = { passed: 12, warned: 0, failed: 0 };
  const coverage = { partlyChecked: ['1.1.1'], nothingToCheck: [], notChecked: ['1.4.5'] };
  const html = buildStandaloneHtmlReport(partialReport({
    document: { fileName: 'a.pdf', pages: 1 },
    results: {
      pdfuaPart: 2,
      pdfua: { status: 'passed', counts },
      wcag: { status: 'passed', counts, version: '2.2', level: 'AA', coverage },
    },
    issues: [],
  }));
  assert.ok(html.includes('PDF/UA-2'));
  assert.ok(html.includes('WCAG 2.2 AA'));
  assert.ok(html.includes('Rules looked at 1 of 2 criteria'));
  assert.ok(html.includes('Nothing was checked for these criteria: 1.4.5.'));
});
