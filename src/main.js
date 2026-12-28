// Copyright 2026 Matias Miranda Noriega (NullPtrError)
// SPDX-License-Identifier: MPL-2.0

import * as pdfjsLib from 'pdfjs-dist';
import pdfjsWorker from 'pdfjs-dist/build/pdf.worker.mjs?url';
import { PagePreview, renderForAnalysis } from './page-preview.js';
import { fittedInspectorZoom, nextInspectorZoom } from './inspector-zoom.js';
import {
  buildAiExportPayload,
  createWorkerClient,
  yieldToMain,
} from './wasm/worker-client.js';
import {
  AI_CLASS_META,
  AI_LAYOUT_CLASSES,
  buildHybridInputTensor,
  letterboxToPdfBounds,
  rasterizeCanvasToLetterbox,
} from './ai/layout-assist.js';
import {
  STANDARD_LABELS,
  STATUS_LABELS,
  STATUS_ORDER,
  computeComplianceScore,
  countFindingsByStatus,
  describeCoverage,
  elementName,
  escapeHtml,
  formatBounds,
  isBoxInScope,
  issueVisible,
  nextOccurrenceIndex,
  occurrenceBoxes,
  occurrenceDetail,
  occurrencePlace,
  plural,
  sameGroup,
  statusClass,
  summarizeProfiles,
  uncheckedParts,
} from './report-helpers.js';
import { exampleOf, pageOfFinding } from './finding-links.js';
import {
  buildCsvReport,
  buildFindingSummary,
  buildStandaloneHtmlReport,
  parseContrastContext,
  summarizePageHealth,
} from './report-export.js';
import {
  PAVE_LOGO_STATES,
  PAVE_STATE_META,
  buildLogoUsageSnippet,
  buildStandaloneLogoSvg,
  createPaveLogoSvg,
  normalizeLogoState,
  registerPaveLogoElement,
} from './brand/pave-logo.js';

registerPaveLogoElement();

/** @typedef {import('@nxf/pave-core').Bounds} Bounds */
/** @typedef {import('@nxf/pave-core').Issue} Issue */
/** @typedef {import('@nxf/pave-core').Occurrence} Occurrence */
/** @typedef {import('@nxf/pave-core').ScanReport} ScanReport */

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfjsWorker;

const MAX_PILLS = 60;

// Application state
let wasmReady = false;
let activeScanSeq = 0;
let rawJsonDirty = false;
const engineWorker = createWorkerClient(
  () => new Worker(new URL('./wasm/pave-worker.js', import.meta.url), { type: 'module' }),
);
/** @type {import('pdfjs-dist').PDFDocumentProxy | null} */
let currentPdfDoc = null;
/** @type {ScanReport | null} */
let currentReport = null;
let zoomScale = 1.25;
/** @type {'auto' | 'fit' | 'manual'} */
let zoomMode = 'auto';
let firstPageWidth = 0;
/** @type {Set<Issue>} In the same order as the cards in the sidebar. */
const visibleIssues = new Set();
/** @type {PagePreview | null} */
let preview = null;
/** @type {'all' | 'issue' | 'single'} */
let bboxScope = 'all';
/** @type {{ issue: Issue, occIdx: number | null, occ?: Occurrence } | null} */
let selection = null;
const searchInput = /** @type {HTMLInputElement} */ (document.getElementById('filterInput'));
const failedToggle = /** @type {HTMLInputElement} */ (document.getElementById('failedFilterToggle'));
const warningToggle = /** @type {HTMLInputElement} */ (document.getElementById('warningFilterToggle'));

// Opt-in AI Layout Assist state (worker instantiated strictly on demand)
/** @type {Worker | null} */
let aiWorker = null;
let aiReqSeq = 0;
/** @type {Map<number, { resolve: (v: any) => void, reject: (e: Error) => void }>} */
const aiPending = new Map();
/** @type {{ fileName: string, bytes: number, sha256: string, provider: string, wasmThreads: number, loadMs: number } | null} */
let aiModelInfo = null;
let aiRunning = false;
let aiOverlayVisible = true;
let aiConfidenceThreshold = 0.35;
/** @type {Set<string>} */
const aiEnabledClasses = new Set(AI_LAYOUT_CLASSES);
/** @type {Map<number, Array<import('./ai/layout-assist.js').AiLayoutDetection & { pageNumber: number }>>} */
const aiPageDetections = new Map();
/** @type {{ pageNumber: number, detIdx: number } | null} */
let aiSelectedDet = null;

const tooltip = /** @type {HTMLElement | null} */ (document.getElementById('tooltip'));
const inspectDialog = /** @type {HTMLDialogElement | null} */ (
  document.getElementById('inspectModal')
);
const brandDialog = /** @type {HTMLDialogElement | null} */ (
  document.getElementById('brandModal')
);

/**
 * Sets the live animated state of the primary brand logo (and hero logo if visible).
 * @param {import('./brand/pave-logo.js').PaveLogoState} state
 */
function setAppLogoState(state) {
  const safe = normalizeLogoState(state);
  document.getElementById('brandLogo')?.setAttribute('state', safe);
  document.getElementById('heroLogo')?.setAttribute('state', safe);
}

/**
 * Fallback light-dismiss for browsers without native `<dialog closedby="any">`.
 * @param {HTMLDialogElement | null} dialog
 */
function installDialogLightDismissFallback(dialog) {
  if (!dialog || 'closedBy' in HTMLDialogElement.prototype) return;
  /** @param {PointerEvent} e */
  const outside = (e) => {
    const r = dialog.getBoundingClientRect();
    return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
  };
  let pressedOutside = false;
  dialog.addEventListener('pointerdown', (e) => {
    pressedOutside = outside(e);
  });
  dialog.addEventListener('pointerup', (e) => {
    if (pressedOutside && outside(e)) dialog.close();
  });
}

async function initializeApp() {
  installDialogLightDismissFallback(inspectDialog);
  installDialogLightDismissFallback(brandDialog);
  setAppLogoState('loading');
  const statusEl = document.getElementById('statusSummary');
  try {
    await engineWorker.call({ type: 'init' });
    wasmReady = true;
    setAppLogoState('idle');
    if (statusEl) {
      statusEl.innerHTML = '<span class="badge badge-idle">Ready</span>';
    }
  } catch (err) {
    console.error('Failed to initialize @nxf/pave-core WebAssembly module:', err);
    setAppLogoState('error');
    if (statusEl) {
      statusEl.innerHTML = '<span class="badge badge-failed">The checker could not start. Reload this page to try again.</span>';
    }
  }
}

/** Keep one set of file controls, including the native file input, across both views. */
function showWorkspace(hasReport) {
  const start = document.getElementById('emptyHeroCard');
  const actions = document.getElementById('fileActions');
  if (hasReport) document.querySelector('.top-bar').append(actions);
  else start.querySelector('.hero-standards').before(actions);
  start.hidden = hasReport;
  document.getElementById('openAiTabBtn').setAttribute('aria-expanded', 'false');
  document.getElementById('report').hidden = !hasReport;
  document.getElementById('preview').hidden = !hasReport;
  document.getElementById('viewPdf').hidden = !hasReport;
  document.querySelectorAll('.json-actions button').forEach((button) => {
    if (button instanceof HTMLButtonElement) button.disabled = !hasReport;
  });
}

function resetDocument() {
  const previous = currentPdfDoc;
  currentPdfDoc = null;
  currentReport = null;
  selection = null;
  visibleIssues.clear();
  preview?.dispose();
  preview = null;
  zoomMode = 'auto';
  firstPageWidth = 0;
  rawJsonDirty = true;
  hideTooltip();
  inspectDialog?.close();
  resetFilters();
  setBoxScope('all');
  activateSidebarTab('violationsTab');
  for (const id of ['issueCountBadge', 'failedFilterCount', 'warningFilterCount']) {
    document.getElementById(id).textContent = '0';
  }
  for (const id of ['issueList', 'filterSummary', 'pageHealthStrip']) {
    document.getElementById(id).replaceChildren();
  }
  document.getElementById('rawJsonViewer').textContent = 'Open a PDF to see the report.';
  document.getElementById('complianceScorecard').hidden = true;
  document.getElementById('pageHealthStrip').hidden = true;
  updateSelectionInfo();
  aiPageDetections.clear();
  aiSelectedDet = null;
  if (aiModelInfo) setAiStatusHtml(`Model ready · ${escapeHtml(aiModelInfo.fileName)}`);
  renderAiDetectionList();
  updateAiControlsState();
  showWorkspace(false);
  return previous?.destroy();
}

/**
 * Claim the request before reading the file. An older read, scan or preview must
 * never replace a newer document, including when the newer one fails to open.
 * @param {string} fileName
 * @param {() => Promise<ArrayBuffer>} read
 */
async function loadAndScanPdf(fileName, read) {
  const scanSeq = ++activeScanSeq;
  let bytes;
  let elapsedTimer;
  try {
    const cleanup = resetDocument();
    setStatusMessage(`Opening ${fileName}…`, 'badge-idle');
    const [buffer] = await Promise.all([read(), cleanup, engineReady]);
    if (scanSeq !== activeScanSeq || !wasmReady) return;
    bytes = new Uint8Array(buffer);
    setAppLogoState('scanning');
    setStatusMessage(`Checking ${fileName}…`, 'badge-idle');
    const scanStart = performance.now();
    elapsedTimer = setInterval(() => {
      if (scanSeq !== activeScanSeq) return;
      const seconds = Math.floor((performance.now() - scanStart) / 1000);
      setStatusMessage(`Checking ${fileName}… ${seconds}s`, 'badge-idle');
    }, 1000);
    const workerCopy = bytes.slice();
    const res = await engineWorker.call(
      { type: 'scan', buffer: workerCopy.buffer, fileName },
      [workerCopy.buffer],
    );
    if (scanSeq !== activeScanSeq) return;

    currentReport = res.report;
    showWorkspace(true);
    updateStatusBadge(currentReport, (performance.now() - scanStart).toFixed(1));
    renderPageHealthStrip(currentReport);
    renderIssueList(currentReport);
    activateSidebarTab('violationsTab');
    document.getElementById('tab-violations').focus();
  } catch (err) {
    if (scanSeq !== activeScanSeq) return;
    setAppLogoState('error');
    setStatusMessage(`Scan failed for ${fileName}. ${err instanceof Error ? err.message : String(err)} Choose another PDF or try again.`, 'badge-failed');
    document.getElementById('pdfFileInput').focus();
    return;
  } finally {
    clearInterval(elapsedTimer);
  }

  try {
    const pdfDoc = await pdfjsLib.getDocument({ data: bytes }).promise;
    if (scanSeq !== activeScanSeq) {
      await pdfDoc.destroy();
      return;
    }
    currentPdfDoc = pdfDoc;
    showReportState(currentReport);
    const first = await pdfDoc.getPage(1);
    if (scanSeq !== activeScanSeq) return;
    const size = first.getViewport({ scale: 1 });
    firstPageWidth = size.width;
    preview = new PagePreview(pdfDoc, viewer, document.getElementById('pdfCanvasWrapper'),
      size, renderPageBoundingBoxes, showPreviewError);
    applyZoom();
    const requested = document.querySelector('#pageHealthStrip [aria-current]')?.getAttribute('data-page-target');
    if (Number(requested)) preview.goTo(Number(requested), selectedBox());
    updateAiControlsState();
  } catch (err) {
    if (scanSeq === activeScanSeq) showPreviewError(err);
  }
}

/** @param {unknown} err */
function showPreviewError(err) {
  setAppLogoState('error');
  setStatusMessage(`The report is ready, but the PDF preview failed. ${err instanceof Error ? err.message : String(err)}`, 'badge-failed');
}

/**
 * Shows with the logo if the report has failures, only warnings or unchecked parts, or neither.
 * @param {ScanReport} report
 */
function showReportState(report) {
  const counts = countFindingsByStatus(report);
  const allClear = counts.warning === 0 && uncheckedParts(report).length === 0;
  setAppLogoState(counts.failed > 0 ? 'error' : allClear ? 'success' : 'warning');
}

/**
 * Fetches one of the sample PDFs in public/samples and scans it.
 * @param {string} path
 * @param {string} fileName
 */
function loadSamplePdf(path, fileName) {
  return loadAndScanPdf(fileName, async () => {
    const resp = await fetch(path);
    if (!resp.ok) throw new Error(`Could not load the sample (HTTP ${resp.status}).`);
    return resp.arrayBuffer();
  });
}

/**
 * @param {string} message
 * @param {string} badgeClass
 */
function setStatusMessage(message, badgeClass) {
  const el = document.getElementById('statusSummary');
  if (el) {
    el.innerHTML = `<span class="badge ${badgeClass}">${escapeHtml(message)}</span>`;
  }
}

/**
 * @param {ScanReport} report
 * @param {string} durationMs
 */
function updateStatusBadge(report, durationMs) {
  const profilesHtml = summarizeProfiles(report)
    .map(
      (p) =>
        `<span class="badge ${p.badgeClass}" title="${escapeHtml(p.label)}: ${p.warned} warned, ${p.failed} failed">${escapeHtml(p.label)}: ${escapeHtml(p.text)}</span>`,
    )
    .join(' ');

  const statusEl = document.getElementById('statusSummary');
  if (statusEl) {
    statusEl.innerHTML = `
      <bdi class="document-name" title="${escapeHtml(report.document.fileName)}">${escapeHtml(report.document.fileName)}</bdi>
      ${profilesHtml}
      <span class="status-meta">${report.document.pages} page${report.document.pages === 1 ? '' : 's'} in ${escapeHtml(durationMs)}ms</span>
    `;
  }

  updateComplianceScorecard(report, durationMs);
}

const supportsCssAttrNumber =
  typeof CSS !== 'undefined' && typeof CSS.supports === 'function'
    ? CSS.supports('width: attr(value type(<number>))')
    : false;

/**
 * Updates the semantic `<progress class="progress-ring">` compliance scorecard in the sidebar.
 * @param {ScanReport} report
 * @param {string} durationMs
 */
function updateComplianceScorecard(report, durationMs) {
  const card = document.getElementById('complianceScorecard');
  const ring = /** @type {HTMLProgressElement | null} */ (document.getElementById('complianceRing'));
  const label = document.getElementById('complianceRingLabel');
  const headline = document.getElementById('scorecardHeadline');
  const submeta = document.getElementById('scorecardSubmeta');
  const profilesEl = document.getElementById('scorecardProfiles');
  if (!card || !ring || !label) return;

  const score = computeComplianceScore(report);
  card.hidden = false;
  ring.setAttribute('value', String(score.percent));
  ring.value = score.percent;
  ring.dataset.tone = score.tone;
  ring.setAttribute(
    'aria-valuetext',
    `${score.percent}% ${score.profileLabel} checks passed (${score.passed} passed, ${score.failed} failed, ${score.warned} warned)${score.complete ? '' : ', not fully checked'}`,
  );
  if (!supportsCssAttrNumber) {
    ring.style.setProperty('--value', String(score.percent));
  }
  label.textContent = `${score.percent}%`;

  if (headline) {
    headline.textContent =
      score.tone === 'passed'
        ? `${score.profileLabel} · All checks passed`
        : `${score.profileLabel} Compliance Score`;
  }
  if (submeta) {
    const pages = report.document.pages;
    submeta.textContent = `${score.passed.toLocaleString()} passed · ${score.failed.toLocaleString()} failed · ${pages}p in ${durationMs}ms`;
  }
  if (profilesEl) {
    profilesEl.innerHTML = summarizeProfiles(report)
      .map(
        (p) =>
          `<span class="scorecard-chip ${p.badgeClass}">${escapeHtml(p.label)}: ${escapeHtml(p.text)}</span>`,
      )
      .join('');
  }

  const uncheckedEl = document.getElementById('scorecardUnchecked');
  const uncheckedList = document.getElementById('scorecardUncheckedList');
  if (uncheckedEl && uncheckedList) {
    uncheckedEl.hidden = score.complete;
    uncheckedList.innerHTML = uncheckedParts(report)
      .map((part) => `<li>${escapeHtml(part)}</li>`)
      .join('');
  }

  const coverageEl = document.getElementById('scorecardCoverage');
  const coverage = describeCoverage(report);
  if (coverageEl) coverageEl.hidden = !coverage;
  if (coverage) {
    const summaryEl = document.getElementById('scorecardCoverageSummary');
    if (summaryEl) summaryEl.textContent = `${coverage.summary} A person has to judge the rest.`;
    const byPersonEl = document.getElementById('scorecardCoverageByPerson');
    if (byPersonEl) {
      byPersonEl.hidden = !coverage.byPerson;
      byPersonEl.textContent = `Nothing was checked for these criteria: ${coverage.byPerson}.`;
    }
  }
}

/**
 * Renders the horizontal scrollable page compliance map strip below the viewer toolbar.
 * @param {ScanReport} report
 */
function renderPageHealthStrip(report) {
  const strip = document.getElementById('pageHealthStrip');
  if (!strip) return;
  const summary = summarizePageHealth(report);
  if (summary.pages.length === 0) {
    strip.hidden = true;
    strip.innerHTML = '';
    return;
  }

  strip.hidden = false;
  strip.innerHTML = '';

  const label = document.createElement('span');
  label.className = 'page-strip-label';
  label.textContent = 'Pages:';
  strip.appendChild(label);

  if (summary.document.total > 0) {
    const docBtn = document.createElement('button');
    docBtn.type = 'button';
    docBtn.className = `page-health-chip tone-${summary.document.tone}`;
    docBtn.dataset.pageTarget = 'doc';
    docBtn.setAttribute('aria-label', `Document-level findings: ${countsText(summary.document)}`);
    docBtn.innerHTML = `<i class="page-chip-dot" aria-hidden="true"></i>Doc <span class="page-chip-count">${summary.document.total}</span>`;
    docBtn.addEventListener('click', () => {
      const docIssue = [...visibleIssues].find(
        (iss) =>
          (iss.documentOccurrences ?? 0) > 0 || (iss.occurrences ?? []).some((o) => !o.pageNumber),
      );
      if (docIssue) {
        const occIdx = docIssue.occurrences?.findIndex((o) => !o.pageNumber) ?? -1;
        selectOccurrence(docIssue, occIdx >= 0 ? occIdx : null, { scroll: false });
      }
      setActivePageChip('doc');
    });
    strip.appendChild(docBtn);
  }

  for (const entry of summary.pages) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `page-health-chip tone-${entry.tone}`;
    btn.dataset.pageTarget = String(entry.page);
    const desc = `Page ${entry.page}: ${countsText(entry)}`;
    btn.setAttribute('aria-label', desc);
    btn.title = desc;
    btn.innerHTML = `<i class="page-chip-dot" aria-hidden="true"></i>P.${entry.page}${entry.total > 0 ? ` <span class="page-chip-count">${entry.total}</span>` : ''}`;
    btn.addEventListener('click', () => {
      setActivePageChip(String(entry.page));
      preview?.goTo(entry.page);
    });
    strip.appendChild(btn);
  }
  setTabStop(strip, strip.querySelector('button'));
}

/**
 * Says how many findings of each status there are, for example `2 failed, 1 warning`.
 * @param {{ failed: number, unchecked: number, warning: number }} counts
 * @returns {string}
 */
function countsText({ failed, unchecked, warning }) {
  const parts = [];
  if (failed) parts.push(`${failed} failed`);
  if (unchecked) parts.push(`${unchecked} not checked`);
  if (warning) parts.push(plural(warning, 'warning'));
  return parts.join(', ') || 'passed';
}

/** @param {string | null} target */
function setActivePageChip(target) {
  document.querySelectorAll('#pageHealthStrip .page-health-chip').forEach((el) => {
    const active = target != null && /** @type {HTMLElement} */ (el).dataset.pageTarget === target;
    el.classList.toggle('active', active);
    if (active) el.setAttribute('aria-current', 'page');
    else el.removeAttribute('aria-current');
  });
}

/** @param {Issue} issue */
function statusBadgeHtml(issue) {
  const cls = statusClass(issue);
  return `<span class="status-badge status-${cls}">${STATUS_LABELS[cls] ?? escapeHtml(issue.status ?? 'info')}</span>`;
}

/** @param {Issue} issue */
function standardsChipsHtml(issue) {
  return (issue.standards ?? [])
    .map((s) => `<span class="standard-chip">${STANDARD_LABELS[s] ?? escapeHtml(s)}</span>`)
    .join('');
}

// Respect manual zoom. On opening, shrink pages to fit but do not enlarge
// small pages beyond 125% unless the reader explicitly chooses Fit width.
function fittedZoom() {
  const style = getComputedStyle(viewer);
  const width = viewer.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
  return Math.min(zoomMode === 'auto' ? 1.25 : 4, width / firstPageWidth);
}

const viewer = document.getElementById('viewerContainer');
// Fitting can remove a scrollbar. Observe the outer size so this redraw
// does not trigger a second resize during the same layout pass.
new ResizeObserver(() => {
  if (!preview) return;
  if (zoomMode !== 'manual' && fittedZoom() !== zoomScale) applyZoom();
  else preview.refresh();
}).observe(viewer, { box: 'border-box' });

function applyZoom() {
  if (!preview) return;
  if (zoomMode !== 'manual') zoomScale = fittedZoom();
  document.getElementById('zoomLevel').textContent = `${Math.round(zoomScale * 100)}%`;
  preview.setScale(zoomScale);
}

function updateAllPageBoundingBoxes() {
  preview?.redrawOverlays();
}

/**
 * @param {Element} svg
 * @param {number} pageNum
 * @param {any} viewport
 */
function renderPageBoundingBoxes(svg, pageNum, viewport) {
  svg.innerHTML = '';
  if (!currentReport?.issues) return;

  currentReport.issues.forEach((issue, issueIdx) => {
    if (!issue.occurrences || !visibleIssues.has(issue)) return;
    issue.occurrences.forEach((occ, occIdx) => {
      const place = occurrenceBoxes(occ).find((box) => box.pageNumber === pageNum);
      if (!place || !isBoxInScope(bboxScope, selection, issue, occIdx)) return;
      const { left, bottom, right, top } = place.bounds;
      const [x1, y1] = viewport.convertToViewportPoint(left, top);
      const [x2, y2] = viewport.convertToViewportPoint(right, bottom);
      const rect = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
      rect.setAttribute('x', String(Math.min(x1, x2)));
      rect.setAttribute('y', String(Math.min(y1, y2)));
      rect.setAttribute('width', String(Math.max(Math.abs(x2 - x1), 6)));
      rect.setAttribute('height', String(Math.max(Math.abs(y2 - y1), 6)));

      const selected = selection && selection.issue === issue;
      const classes = ['violation-bbox', statusClass(issue)];
      if (selected && selection.occIdx === occIdx) classes.push('highlighted');
      else if (selection && sameGroup(selection.issue, issue)) classes.push('in-selection');
      rect.setAttribute('class', classes.join(' '));
      if (occ.pageNumber === pageNum) rect.id = `box-${issueIdx}-${occIdx}`;

      const title = document.createElementNS('http://www.w3.org/2000/svg', 'title');
      title.textContent = `${STATUS_LABELS[statusClass(issue)] ?? issue.status}: ${issue.id}`;
      rect.appendChild(title);

      rect.addEventListener('mouseenter', (e) => showTooltip(e, issue, occ, place));
      rect.addEventListener('mousemove', positionTooltip);
      rect.addEventListener('mouseleave', hideTooltip);
      rect.addEventListener('click', (e) => {
        e.stopPropagation();
        selectOccurrence(issue, occIdx, { inspect: true, place });
      });
      svg.appendChild(rect);
    });
  });

  renderAiPageOverlay(svg, pageNum, viewport);
}

function selectedBox() {
  return selection?.occ ? '.highlighted' : '.in-selection';
}

/**
 * @param {Issue} issue
 * @param {number | null} occIdx
 * @param {{ inspect?: boolean, scroll?: boolean, place?: {pageNumber: number, bounds: Bounds} }} [options]
 */
function selectOccurrence(issue, occIdx, { inspect = false, scroll = true, place } = {}) {
  if (occIdx == null && issue.occurrences?.length === 1) occIdx = 0;
  if (occIdx == null && bboxScope === 'single') {
    const first = issue.occurrences?.findIndex((o) => Boolean(o.pageNumber)) ?? -1;
    occIdx = first >= 0 ? first : null;
  }
  let occ = occIdx == null ? undefined : issue.occurrences?.[occIdx];
  // A table can continue on another page. Its snippet only shows the first page.
  if (occ && place && place.pageNumber !== occ.pageNumber) {
    occ = { ...occ, ...place, snippet: undefined };
  }
  selection = { issue, occIdx, occ };
  updateAllPageBoundingBoxes();
  updateSelectionInfo();
  markSelectedCard();
  const card = document.querySelector('.issue-card.selected');
  const active = card?.querySelector('.occurrence-pill.active') ?? card;
  if (active instanceof HTMLButtonElement && document.activeElement?.closest('.occurrences-container')) {
    active.focus();
  } else if (active && !card.contains(document.activeElement)) {
    active.scrollIntoView({ block: 'nearest' });
  }
  const pageNumber = (occ ?? issue.occurrences?.find((o) => o.pageNumber))?.pageNumber;
  if (scroll && pageNumber) {
    setActivePageChip(String(pageNumber));
    preview?.goTo(pageNumber, selectedBox());
    const panel = document.getElementById('preview');
    if (!inspect && getComputedStyle(panel.parentElement).flexDirection === 'column') {
      if (!panel.contains(document.activeElement)) {
        const action = document.querySelector('#selectionActions button:not([hidden])');
        if (action instanceof HTMLButtonElement) action.focus({ preventScroll: true });
      }
      panel.scrollIntoView({ block: 'start' });
    }
  } else if (!pageNumber) {
    setActivePageChip('doc');
  }
  if (inspect && occ?.bounds) {
    openInspectModal(issue, occ);
  }
}

/** @param {number} delta */
function stepSelection(delta) {
  const issue = selection?.issue ?? visibleIssues.values().next().value;
  if (!issue) return;
  const next = nextOccurrenceIndex(issue.occurrences?.length ?? 0, selection?.occIdx ?? null, delta);
  selectOccurrence(issue, next);
}

function clearSelection() {
  const actions = document.getElementById('selectionActions');
  if (actions.contains(document.activeElement)) {
    const button = document.querySelector('.issue-card.selected .issue-header');
    const target = button instanceof HTMLElement && button.getClientRects().length ? button : viewerToolbar.querySelector('button');
    target?.focus();
  }
  selection = null;
  setActivePageChip(null);
  updateAllPageBoundingBoxes();
  updateSelectionInfo();
  markSelectedCard();
}

function updateSelectionInfo() {
  const info = document.getElementById('selectionSummary');
  const actions = document.getElementById('selectionActions');
  actions.hidden = !selection;
  if (!selection) {
    info.innerHTML = bboxScope === 'all'
      ? 'Choose a finding to see it on the page. <span class="hint">Press / to search.</span>'
      : 'Choose a finding in the report to show its boxes.';
    return;
  }
  const { issue, occIdx, occ } = selection;
  const occurrences = issue.occurrences ?? [];
  const position = occ
    ? `Occurrence ${occIdx + 1} of ${occurrences.length} · ${occurrencePlace(occ)}`
    : `${plural(issue.occurrenceCount ?? occurrences.length, 'finding')} at ${plural(occurrences.length, 'location')}`;

  info.innerHTML = `
    ${statusBadgeHtml(issue)}
    <strong>${escapeHtml(issue.id)}</strong>
    <span class="selection-caption">${escapeHtml(issue.caption ?? '')}</span>
    <span class="selection-position">${escapeHtml(position)}</span>`;
  actions.querySelectorAll('button[data-step]').forEach((button) => {
    if (button instanceof HTMLButtonElement) button.hidden = occurrences.length < 2;
  });
  actions.querySelector('button[data-action="inspect"]').toggleAttribute('hidden', !occ?.bounds);
}

document.querySelectorAll('#selectionActions [data-step]').forEach((button) => {
  button.addEventListener('click', () => stepSelection(Number(button.getAttribute('data-step'))));
});
document.querySelector('[data-action="inspect"]').addEventListener('click', () => {
  if (selection?.occ) openInspectModal(selection.issue, selection.occ);
});
document.querySelector('[data-action="clear"]').addEventListener('click', clearSelection);

/** @type {WeakMap<Element, (index: number) => void>} */
const revealLocation = new WeakMap();

function markSelectedCard() {
  document.querySelectorAll('.issue-card').forEach((card) => {
    const idx = Number(card.getAttribute('data-issue-index'));
    const active = Boolean(selection && selection.issue === currentReport?.issues?.[idx]);
    if (!active && !card.classList.contains('selected')) return;
    card.classList.toggle('selected', active);
    card.querySelector('.issue-header').setAttribute('aria-pressed', String(active));
    if (active && selection.occIdx != null) revealLocation.get(card)?.(selection.occIdx);
    card.querySelectorAll('.occurrence-pill[data-occ-idx]').forEach((pill) => {
      const selected = active && Number(pill.getAttribute('data-occ-idx')) === selection?.occIdx;
      pill.classList.toggle('active', selected);
      pill.setAttribute('aria-pressed', String(selected));
    });
  });
}

/**
 * @param {MouseEvent} e
 * @param {Issue} issue
 * @param {Occurrence} occ
 * @param {{ pageNumber: number, bounds: Bounds }} place The box under the pointer
 */
function showTooltip(e, issue, occ, place) {
  if (!tooltip) return;
  tooltip.hidden = false;
  const contrast = parseContrastContext(occ.context);
  tooltip.innerHTML = `
    <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;margin-bottom:4px;">
      <span style="font-weight:700;color:#93c5fd;">${escapeHtml(issue.id)}</span>
      ${statusBadgeHtml(issue)}
    </div>
    <div style="margin-bottom:4px;">${escapeHtml(issue.caption || '')}</div>
    ${contrast ? `<div style="margin-bottom:4px;"><span class="contrast-pill level-${contrast.level.toLowerCase()}">${escapeHtml(contrast.ratio)} · WCAG ${contrast.level}${contrast.sizePt ? ` (${escapeHtml(contrast.sizePt)})` : ''}</span></div>` : ''}
    <div style="color:#94a3b8;font-size:0.7rem;">Page ${place.pageNumber} | Bounds: ${escapeHtml(formatBounds(place.bounds))}</div>
    ${occ.context ? `<div style="color:#cbd5e1;margin-top:4px;font-style:italic;">${escapeHtml(occ.context)}</div>` : ''}
    ${occ.element ? `<div style="color:#94a3b8;margin-top:4px;overflow-wrap:anywhere;">${escapeHtml(elementName(occ))}</div>` : ''}
  `;
  positionTooltip(e);
}

/** @param {MouseEvent} e */
function positionTooltip(e) {
  if (!tooltip) return;
  tooltip.style.left = `${e.clientX + 12}px`;
  tooltip.style.top = `${e.clientY + 12}px`;
}

function hideTooltip() {
  if (tooltip) tooltip.hidden = true;
}

/** @param {Issue} issue */
function findingCount(issue) {
  return issue.occurrenceCount ?? issue.occurrences?.length ?? 0;
}

/** @param {ScanReport} report */
function renderIssueList(report) {
  const container = document.getElementById('issueList');
  if (!container) return;
  container.innerHTML = '';
  visibleIssues.clear();

  const counts = countFindingsByStatus(report);
  const failedEl = document.getElementById('failedFilterCount');
  const warnEl = document.getElementById('warningFilterCount');
  if (failedEl) failedEl.textContent = String(counts.failed);
  if (warnEl) warnEl.textContent = String(counts.warning);

  if (!report.issues || report.issues.length === 0) {
    container.innerHTML = `<div class="empty-state">${
      uncheckedParts(report).length === 0
        ? 'No accessibility issues found. All checks passed.'
        : 'No accessibility issues found in the parts that were checked.'
    }</div>`;
    return;
  }

  const statusFilter = { failed: failedToggle.checked, warning: warningToggle.checked };
  const indexed = report.issues
    .map((issue, index) => ({ issue, index }))
    .filter(({ issue }) => issueVisible(issue, statusFilter, searchInput.value))
    .sort(
      (a, b) =>
        STATUS_ORDER[statusClass(a.issue)] - STATUS_ORDER[statusClass(b.issue)] || a.index - b.index,
    );

  for (const { issue } of indexed) visibleIssues.add(issue);
  const total = report.issues.reduce((sum, issue) => sum + findingCount(issue), 0);
  const shown = indexed.reduce((sum, { issue }) => sum + findingCount(issue), 0);
  document.getElementById('issueCountBadge').textContent = shown === total ? String(total) : `${shown} of ${total}`;
  document.getElementById('filterSummary').textContent = `${shown} of ${plural(total, 'finding')} shown`;
  if (selection && !visibleIssues.has(selection.issue)) {
    selection = null;
    setActivePageChip(null);
    updateSelectionInfo();
  }
  if (!indexed.length) {
    container.innerHTML = '<div class="empty-state">No findings match the active filters.</div>';
    return;
  }

  /** @type {string | null} */
  let section = null;
  for (const { issue, index } of indexed) {
    const cls = statusClass(issue);
    if (cls !== section) {
      section = cls;
      const group = indexed.filter((e) => statusClass(e.issue) === cls);
      const findings = group.reduce((sum, { issue }) => sum + findingCount(issue), 0);
      const heading = document.createElement('div');
      heading.className = `issue-section-heading status-${cls}`;
      heading.textContent = `${cls === 'warning' ? 'Warnings' : (STATUS_LABELS[cls] ?? 'Other')} · ${plural(group.length, 'rule')} · ${plural(findings, 'finding')}`;
      container.appendChild(heading);
    }

    const card = document.createElement('div');
    card.className = `issue-card status-${cls}`;
    card.dataset.issueIndex = String(index);
    card.innerHTML = `
      <button type="button" class="issue-header" aria-pressed="false" aria-describedby="caption-${index}">
        <span class="issue-title">${statusBadgeHtml(issue)} <span class="issue-id">${escapeHtml(issue.id)}</span></span>
        <span class="issue-count status-${cls}" title="Total occurrences">${findingCount(issue)}</span>
      </button>
      <div id="caption-${index}" class="issue-caption">${escapeHtml(issue.caption ?? '')}</div>
      <a class="issue-help" target="_blank" rel="noopener" href="${escapeHtml(pageOfFinding(issue.id))}">Why it matters, and how to fix it</a>
      <div class="issue-standards">${standardsChipsHtml(issue)}</div>
      ${issue.references?.length ? `<div class="issue-references">${escapeHtml(issue.references.join(' · '))}</div>` : ''}`;

    const occurrencesDiv = document.createElement('div');
    occurrencesDiv.className = 'occurrences-container';
    occurrencesDiv.setAttribute('role', 'group');
    occurrencesDiv.setAttribute('aria-label', `Locations for ${issue.id}. Use the left and right arrow keys.`);
    enableArrowKeys(occurrencesDiv);
    const locations = issue.occurrences ?? [];
    let batchStart = -1;

    /** @param {string} label @param {number} target */
    const addPager = (label, target) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'occurrence-pill more';
      button.tabIndex = -1;
      button.textContent = label;
      button.addEventListener('click', (event) => {
        event.stopPropagation();
        showBatch(target, true);
      });
      occurrencesDiv.appendChild(button);
    };

    // A report can contain a million locations. Navigating by shortcut or PDF
    // box must reveal its location without materializing every preceding button.
    /** @param {number} target */
    const showBatch = (target, focus = false) => {
      const start = Math.floor(target / MAX_PILLS) * MAX_PILLS;
      if (start === batchStart) return;
      batchStart = start;
      const end = Math.min(start + MAX_PILLS, locations.length);
      const restore = focus || occurrencesDiv.contains(document.activeElement);
      occurrencesDiv.replaceChildren();
      if (start) addPager(`Previous ${MAX_PILLS} locations`, start - 1);
      for (let idx = start; idx < end; idx++) {
        const occ = locations[idx];
        const pill = document.createElement('button');
        pill.type = 'button';
        pill.className = 'occurrence-pill';
        pill.dataset.occIdx = String(idx);
        pill.tabIndex = idx === target ? 0 : -1;
        const selected = selection?.issue === issue && selection.occIdx === idx;
        pill.classList.toggle('active', selected);
        pill.setAttribute('aria-pressed', String(selected));
        const contrast = parseContrastContext(occ.context);
        const locText = occ.pageNumber ? `P.${occ.pageNumber}` : 'Doc';
        if (contrast) {
          pill.innerHTML = `${escapeHtml(locText)} <span class="contrast-pill level-${contrast.level.toLowerCase()}">${escapeHtml(contrast.ratio)}</span>`;
        } else {
          const detail = occurrenceDetail(occ);
          pill.innerHTML = detail ? `${escapeHtml(locText)} · <bdi>${escapeHtml(detail)}</bdi>` : locText;
        }
        pill.title = occurrencePlace(occ);
        pill.setAttribute('aria-label', `${pill.textContent} · ${idx + 1} of ${issue.occurrences.length}`);
        pill.addEventListener('click', (e) => {
          e.stopPropagation();
          selectOccurrence(issue, idx);
        });
        occurrencesDiv.appendChild(pill);
      }
      if (end < locations.length) {
        const count = Math.min(MAX_PILLS, locations.length - end);
        addPager(`Next ${plural(count, 'location')}`, end);
      }
      if (restore) {
        const current = occurrencesDiv.querySelector('[tabindex="0"]');
        if (current instanceof HTMLButtonElement) current.focus();
      }
    };
    if (locations.length > MAX_PILLS) revealLocation.set(card, showBatch);
    showBatch(selection?.issue === issue ? selection.occIdx ?? 0 : 0);
    card.append(findingCopyControl(issue), occurrencesDiv);
    card.querySelector('.issue-help')?.addEventListener('click', (e) => e.stopPropagation());
    card.addEventListener('click', () => selectOccurrence(issue, null));
    container.appendChild(card);
  }
  markSelectedCard();
}

/** @param {ScanReport} report */
function renderRawJson(report) {
  const jsonViewer = document.getElementById('rawJsonViewer');
  if (jsonViewer) {
    const code = document.createElement('code');
    code.textContent = JSON.stringify(report, null, 2);
    jsonViewer.replaceChildren(code);
    rawJsonDirty = false;
  }
}

// ==========================================================================
// Element Inspector Native Modal Dialog
// ==========================================================================

/** @type {{ issue: Issue, occ: Occurrence } | null} */
let currentInspectElement = null;
/** @type {any} */
let currentInspectRenderTask = null;
/** @type {'isolated' | 'page'} */
let inspectViewMode = 'isolated';
let inspectIsolatedZoom = 1;
let inspectPageZoom = 4;
let fitInspectPage = true;
let inspectRequest = 0;
let inspectShowOverlay = true;
let inspectInvert = false;
const inspectFitButton = document.getElementById('modalFitBtn');

function getCurrentInspectZoom() {
  return inspectViewMode === 'isolated' ? inspectIsolatedZoom : inspectPageZoom;
}

/** @param {number} val */
function setCurrentInspectZoom(val) {
  if (inspectViewMode === 'isolated') inspectIsolatedZoom = val;
  else {
    fitInspectPage = false;
    inspectPageZoom = val;
  }
  updateInspectZoomUI();
}

/** @param {Element} button @param {boolean} pressed */
function setPressed(button, pressed) {
  button.classList.toggle('active', pressed);
  button.setAttribute('aria-pressed', String(pressed));
}

function updateInspectZoomUI() {
  const current = getCurrentInspectZoom();
  const fitting = inspectViewMode === 'page' && fitInspectPage;
  inspectFitButton.hidden = inspectViewMode !== 'page';
  setPressed(inspectFitButton, fitting);
  document.querySelectorAll('.zoom-btn[data-zoom]').forEach((btn) => {
    const val = parseFloat(/** @type {HTMLElement} */ (btn).dataset.zoom ?? '1');
    setPressed(btn, !fitting && val === current);
  });
}

/** @param {number} delta */
function stepInspectZoom(delta) {
  const current = getCurrentInspectZoom();
  const next = nextInspectorZoom(current, delta);
  if (next === current) return;
  setCurrentInspectZoom(next);
  renderInspectElement();
}

/**
 * @param {Issue} issue
 * @param {Occurrence} occ
 */
function openInspectModal(issue, occ) {
  if (!occ.bounds || !currentPdfDoc || !inspectDialog) return;
  hideTooltip();
  currentInspectElement = { issue, occ };

  const snippet = occ.snippet;
  const hasSnippet = Boolean(snippet && (snippet.svg || snippet.imageData || snippet.text));
  inspectViewMode = hasSnippet ? 'isolated' : 'page';

  const isolatedBtn = /** @type {HTMLButtonElement | null} */ (
    document.getElementById('modeIsolatedBtn')
  );
  if (isolatedBtn) isolatedBtn.disabled = !hasSnippet;
  updateInspectZoomUI();

  const titleEl = document.getElementById('modalTitle');
  if (titleEl) titleEl.textContent = issue.id;
  const badgeEl = document.getElementById('modalRuleBadge');
  if (badgeEl) {
    badgeEl.textContent = STATUS_LABELS[statusClass(issue)] ?? issue.status;
    badgeEl.className = `badge badge-${statusClass(issue)}`;
  }
  const pageEl = document.getElementById('modalPageNum');
  if (pageEl) pageEl.textContent = String(occ.pageNumber ?? 'Doc');
  const boundsEl = document.getElementById('modalBounds');
  if (boundsEl) boundsEl.textContent = formatBounds(occ.bounds);
  const sizeEl = document.getElementById('modalSize');
  if (sizeEl) {
    const w = Math.abs(occ.bounds.right - occ.bounds.left);
    const h = Math.abs(occ.bounds.top - occ.bounds.bottom);
    sizeEl.textContent = `${w.toFixed(1)} × ${h.toFixed(1)} pt`;
  }
  const captionEl = document.getElementById('modalCaption');
  if (captionEl) {
    const details = [issue.caption || 'Accessibility finding', occ.context, elementName(occ)];
    captionEl.textContent = details.filter(Boolean).join(' · ');
  }

  if (!inspectDialog.open) {
    inspectDialog.showModal();
  }
  renderInspectElement();
}

// A newer zoom, mode change or close can arrive while getPage is still pending.
function cancelInspectRender() {
  currentInspectRenderTask?.cancel();
  currentInspectRenderTask = null;
  return ++inspectRequest;
}

async function renderInspectElement() {
  if (!currentInspectElement || !currentPdfDoc) return;
  const { occ } = currentInspectElement;
  const b = occ.bounds;
  if (!b) return;
  document.querySelectorAll('#inspectModal [data-mode]').forEach((button) => {
    setPressed(button, button.getAttribute('data-mode') === inspectViewMode);
  });

  const isolatedStage = document.getElementById('modalIsolatedStage');
  const canvas = /** @type {HTMLCanvasElement | null} */ (document.getElementById('inspectCanvas'));
  const overlay = document.getElementById('modalLoadingOverlay');
  if (!canvas) return;

  const request = cancelInspectRender();

  const snippet = occ.snippet;
  if (inspectViewMode === 'isolated' && snippet && isolatedStage) {
    canvas.hidden = true;
    isolatedStage.hidden = false;
    isolatedStage.classList.toggle('inverted', inspectInvert);

    const zoom = inspectIsolatedZoom || 1;
    const bw = Math.abs(b.right - b.left);
    const bh = Math.abs(b.top - b.bottom);
    let baseW = 340;
    let baseH = 260;
    if (bw > 0 && bh > 0) {
      const ratio = bw / bh;
      if (ratio >= 1) {
        baseW = 360;
        baseH = Math.max(Math.round(360 / ratio), 60);
      } else {
        baseH = 280;
        baseW = Math.max(Math.round(280 * ratio), 60);
      }
    }
    const targetW = Math.round(baseW * zoom);
    const targetH = Math.round(baseH * zoom);

    if (snippet.svg) {
      isolatedStage.innerHTML = `<div class="isolated-zoom-container" style="width:${targetW}px;height:${targetH}px;">${snippet.svg}</div>`;
    } else if (snippet.imageData) {
      isolatedStage.innerHTML = `<div class="isolated-zoom-container" style="width:${targetW}px;height:${targetH}px;"><img src="${escapeHtml(snippet.imageData)}" alt="Isolated element preview"></div>`;
    } else {
      const fontSize = Math.max(0.85, 1.8 * zoom).toFixed(2);
      const textContent = snippet.text || occ.context || 'Text';
      isolatedStage.innerHTML = `<div class="isolated-zoom-container" style="max-width:90%;"><div class="modal-isolated-text" style="font-size:${fontSize}rem;">${escapeHtml(textContent)}</div></div>`;
    }
    if (overlay) overlay.hidden = true;
    return;
  }

  if (isolatedStage) isolatedStage.hidden = true;
  canvas.hidden = false;
  if (overlay) overlay.hidden = false;

  try {
    const pageNum = occ.pageNumber || 1;
    const page = await currentPdfDoc.getPage(pageNum);
    if (request !== inspectRequest) return;
    const canvasWidth = 620;
    const canvasHeight = 420;
    canvas.width = canvasWidth;
    canvas.height = canvasHeight;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, canvasWidth, canvasHeight);

    const cx = (b.left + b.right) / 2;
    const cy = (b.bottom + b.top) / 2;
    if (fitInspectPage) {
      const unit = page.getViewport({ scale: 1 });
      const rect = unit.convertToViewportRectangle([b.left, b.bottom, b.right, b.top]);
      inspectPageZoom = fittedInspectorZoom(rect, canvasWidth, canvasHeight);
    }
    const viewport = page.getViewport({ scale: inspectPageZoom });
    const [vcx, vcy] = viewport.convertToViewportPoint(cx, cy);
    const dx = canvasWidth / 2 - vcx;
    const dy = canvasHeight / 2 - vcy;

    currentInspectRenderTask = page.render({
      canvasContext: ctx,
      viewport,
      transform: [1, 0, 0, 1, dx, dy],
      background: 'rgba(0,0,0,0)',
    });
    await currentInspectRenderTask.promise;
    if (request !== inspectRequest) return;

    if (inspectShowOverlay) {
      const [p1x, p1y] = viewport.convertToViewportPoint(b.left, b.top);
      const [p2x, p2y] = viewport.convertToViewportPoint(b.right, b.bottom);
      const rectX = Math.min(p1x + dx, p2x + dx);
      const rectY = Math.min(p1y + dy, p2y + dy);
      const rectW = Math.max(Math.abs(p2x - p1x), 3);
      const rectH = Math.max(Math.abs(p2y - p1y), 3);

      ctx.save();
      ctx.strokeStyle = '#f97316';
      ctx.lineWidth = 2.5;
      ctx.setLineDash([6, 4]);
      ctx.strokeRect(rectX, rectY, rectW, rectH);
      ctx.fillStyle = 'rgba(249, 115, 22, 0.15)';
      ctx.fillRect(rectX, rectY, rectW, rectH);
      ctx.restore();
    }
  } catch (err) {
    if (err && /** @type {any} */ (err).name === 'RenderingCancelledException') return;
    console.error('Error rendering inspect element:', err);
  } finally {
    if (request === inspectRequest) {
      currentInspectRenderTask = null;
      if (overlay) overlay.hidden = true;
    }
  }
}

// ==========================================================================
// Event wiring
// ==========================================================================

document.getElementById('pdfFileInput')?.addEventListener('change', (e) => {
  const input = /** @type {HTMLInputElement} */ (e.target);
  const file = input.files?.[0];
  input.value = '';
  if (file) loadAndScanPdf(file.name, () => file.arrayBuffer());
});

window.addEventListener('dragover', (e) => {
  e.preventDefault();
  if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
  document.getElementById('emptyHeroCard')?.classList.add('drag-active');
  document.getElementById('heroLogo')?.setAttribute('state', 'scanning');
});

window.addEventListener('dragleave', (e) => {
  if (e.relatedTarget === null) {
    document.getElementById('emptyHeroCard')?.classList.remove('drag-active');
    document.getElementById('heroLogo')?.setAttribute('state', wasmReady ? 'idle' : 'loading');
  }
});

window.addEventListener('drop', (e) => {
  e.preventDefault();
  document.getElementById('emptyHeroCard')?.classList.remove('drag-active');
  const file = e.dataTransfer?.files?.[0];
  if (file && file.name.toLowerCase().endsWith('.pdf')) {
    loadAndScanPdf(file.name, () => file.arrayBuffer());
  } else {
    document.getElementById('heroLogo')?.setAttribute('state', wasmReady ? 'idle' : 'loading');
  }
});

document.getElementById('loadCleanSampleBtn')?.addEventListener('click', () => {
  loadSamplePdf('/samples/open-day.pdf', 'open-day.pdf');
});

document.getElementById('loadIssueSampleBtn')?.addEventListener('click', () => {
  loadSamplePdf('/samples/open-day-with-problems.pdf', 'open-day-with-problems.pdf');
});

// ==========================================================================
// Interactive Brand & Kinetic Logo Showcase Modal
// ==========================================================================
/** @type {import('./brand/pave-logo.js').PaveLogoState} */
let showcaseState = 'idle';
/** @type {number | null} */
let showcaseCycleTimer = null;
let showcasePaused = false;
let showcaseMono = false;

function updateShowcaseSnippet() {
  const codeEl = document.getElementById('brandSnippetCode');
  if (codeEl) {
    codeEl.textContent = buildLogoUsageSnippet(showcaseState, {
      size: 'md',
      paused: showcasePaused,
      monochrome: showcaseMono,
    });
  }
}

/** @param {import('./brand/pave-logo.js').PaveLogoState} nextState */
function setShowcaseState(nextState) {
  showcaseState = normalizeLogoState(nextState);
  const meta = PAVE_STATE_META[showcaseState];
  document.getElementById('showcaseHeroLogo')?.setAttribute('state', showcaseState);
  document.querySelectorAll('.showcase-mirror-logo').forEach((el) => {
    el.setAttribute('state', showcaseState);
  });
  const tagEl = document.getElementById('showcaseStateTag');
  if (tagEl) tagEl.textContent = meta.label.toUpperCase();
  const descEl = document.getElementById('showcaseStateDesc');
  if (descEl) descEl.textContent = meta.summary;
  document.querySelectorAll('#brandStateGrid .state-pill').forEach((btn) => {
    const isActive = /** @type {HTMLElement} */ (btn).dataset.logoState === showcaseState;
    btn.classList.toggle('active', isActive);
    btn.setAttribute('aria-pressed', String(isActive));
  });
  updateShowcaseSnippet();
}

function stopShowcaseCycle() {
  if (showcaseCycleTimer !== null) {
    clearInterval(showcaseCycleTimer);
    showcaseCycleTimer = null;
  }
  const cycleBtn = document.getElementById('brandCycleBtn');
  if (cycleBtn) cycleBtn.textContent = 'Start Auto-Cycle';
}

document.getElementById('openBrandModalBtn')?.addEventListener('click', () => {
  if (!brandDialog) return;
  setShowcaseState(showcaseState);
  if (!brandDialog.open) brandDialog.showModal();
});

document.getElementById('brandModalCloseBtn')?.addEventListener('click', () => {
  brandDialog?.close();
});

brandDialog?.addEventListener('close', () => {
  stopShowcaseCycle();
});

document.querySelectorAll('#brandStateGrid .state-pill').forEach((btn) => {
  btn.addEventListener('click', () => {
    stopShowcaseCycle();
    setShowcaseState(/** @type {any} */ (/** @type {HTMLElement} */ (btn).dataset.logoState));
  });
});

document.querySelectorAll('[data-brand-surface]').forEach((btn) => {
  btn.addEventListener('click', () => {
    const surface = /** @type {HTMLElement} */ (btn).dataset.brandSurface ?? 'dark';
    document.querySelectorAll('[data-brand-surface]').forEach((b) => {
      const isActive = b === btn;
      b.classList.toggle('active', isActive);
      b.setAttribute('aria-pressed', String(isActive));
    });
    const stage = document.getElementById('brandShowcaseStage');
    if (stage) stage.className = `brand-stage surface-${surface}`;
    const mono = surface === 'mono';
    showcaseMono = mono;
    document.getElementById('showcaseHeroLogo')?.toggleAttribute('monochrome', mono);
    document.querySelectorAll('.showcase-mirror-logo').forEach((el) => el.toggleAttribute('monochrome', mono));
    updateShowcaseSnippet();
  });
});

document.getElementById('brandCycleBtn')?.addEventListener('click', () => {
  const cycleBtn = document.getElementById('brandCycleBtn');
  if (showcaseCycleTimer !== null) {
    stopShowcaseCycle();
    return;
  }
  if (cycleBtn) cycleBtn.textContent = 'Stop Auto-Cycle';
  showcaseCycleTimer = window.setInterval(() => {
    const idx = PAVE_LOGO_STATES.indexOf(showcaseState);
    const next = PAVE_LOGO_STATES[(idx + 1) % PAVE_LOGO_STATES.length];
    setShowcaseState(next);
  }, 2400);
});

document.getElementById('brandPauseBtn')?.addEventListener('click', () => {
  showcasePaused = !showcasePaused;
  const pauseBtn = document.getElementById('brandPauseBtn');
  if (pauseBtn) pauseBtn.textContent = showcasePaused ? 'Resume Motion' : 'Pause Motion';
  if (showcasePaused) stopShowcaseCycle();
  document.getElementById('showcaseHeroLogo')?.toggleAttribute('paused', showcasePaused);
  document.querySelectorAll('.showcase-mirror-logo').forEach((el) => el.toggleAttribute('paused', showcasePaused));
  updateShowcaseSnippet();
});

document.getElementById('brandCopySvgBtn')?.addEventListener('click', async () => {
  const btn = document.getElementById('brandCopySvgBtn');
  try {
    await navigator.clipboard.writeText(
      buildStandaloneLogoSvg(showcaseState, { monochrome: showcaseMono }),
    );
    if (btn) {
      btn.textContent = 'Copied SVG!';
      setTimeout(() => {
        btn.textContent = 'Copy SVG';
      }, 1800);
    }
  } catch (err) {
    console.error('Copy SVG failed:', err);
  }
});

document.getElementById('brandDownloadSvgBtn')?.addEventListener('click', () => {
  const svg = buildStandaloneLogoSvg(showcaseState, { monochrome: showcaseMono });
  const blob = new Blob([svg], { type: 'image/svg+xml;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `pave-keystone-${showcaseState}${showcaseMono ? '-mono' : ''}.svg`;
  a.click();
  URL.revokeObjectURL(url);
});

// Accessible Invoker-Command copy button with fallback & VoiceOver repeat guard
const copyTimers = new WeakMap();
let lastCopyAnnouncement = '';

/** @param {Issue} issue */
function findingCopyControl(issue) {
  const group = document.createElement('div');
  group.className = 'copy-control finding-copy';
  group.addEventListener('click', (event) => event.stopPropagation());
  const copy = document.createElement('button');
  copy.type = 'button';
  copy.className = 'btn btn-secondary btn-small copy-action-btn copy-finding';
  copy.textContent = 'Copy summary';
  copy.setAttribute('aria-label', `Copy summary for ${issue.id} as JSON`);
  copy.title = 'Copy rule details and up to 10 page numbers as JSON';
  const feedback = document.createElement('span');
  feedback.className = 'copy-feedback';
  feedback.setAttribute('role', 'status');
  group.append(copy, feedback);

  copy.addEventListener('click', async () => {
    const summary = buildFindingSummary(issue);
    try {
      await navigator.clipboard.writeText(summary);
      group.querySelector('textarea')?.remove();
      reportCopyOutcome(copy, true);
    } catch {
      if (!group.isConnected) return;
      reportCopyOutcome(copy, false);
      const manual = group.querySelector('textarea') ?? document.createElement('textarea');
      manual.readOnly = true;
      manual.rows = 4;
      manual.setAttribute('aria-label', `Summary for ${issue.id}. Copy the selected text manually. Escape returns to Copy summary.`);
      manual.onkeydown = (event) => {
        if (event.key !== 'Escape') return;
        event.preventDefault();
        event.stopPropagation();
        manual.remove();
        copy.focus();
      };
      manual.value = summary;
      group.appendChild(manual);
      manual.focus();
      manual.select();
    }
  });
  return group;
}

/**
 * @param {HTMLElement} button
 * @param {boolean} ok
 */
function reportCopyOutcome(button, ok) {
  const tip = button.nextElementSibling;
  clearTimeout(copyTimers.get(button));
  button.removeAttribute('data-copied');
  button.removeAttribute('data-failed');
  let message = ok ? 'Copied' : 'Copy failed';
  if (message === lastCopyAnnouncement) message += '\u00A0';
  lastCopyAnnouncement = message;
  if (tip) tip.textContent = '';
  void button.offsetWidth;
  button.setAttribute(ok ? 'data-copied' : 'data-failed', '');
  requestAnimationFrame(() => {
    if (tip) tip.textContent = message;
  });
  copyTimers.set(
    button,
    setTimeout(() => {
      button.removeAttribute('data-copied');
      button.removeAttribute('data-failed');
      if (tip) tip.textContent = '';
    }, 2000),
  );
}

/**
 * @param {HTMLElement} button
 * @param {HTMLElement} target
 */
async function handleCopyCommand(button, target) {
  const text = target.matches('input, textarea')
    ? /** @type {HTMLInputElement} */ (target).value
    : (target.innerText || target.textContent || '').trim();
  if (!text) return;
  try {
    await navigator.clipboard.writeText(text);
    reportCopyOutcome(button, true);
  } catch {
    reportCopyOutcome(button, false);
  }
}

if ('CommandEvent' in window) {
  document.addEventListener(
    'command',
    (event) => {
      const cmdEvent = /** @type {any} */ (event);
      if (typeof cmdEvent.command === 'string' && cmdEvent.command.startsWith('--copy')) {
        if (cmdEvent.source instanceof HTMLElement && cmdEvent.target instanceof HTMLElement) {
          handleCopyCommand(cmdEvent.source, cmdEvent.target);
        }
      }
    },
    true,
  );
} else {
  document.addEventListener('click', (event) => {
    if (event.defaultPrevented) return;
    const targetEl = event.target instanceof Element ? event.target : null;
    const button = targetEl?.closest('button[command^="--copy"]');
    if (!(button instanceof HTMLElement)) return;
    const targetId = button.getAttribute('commandfor');
    const target = targetId ? document.getElementById(targetId) : null;
    if (target) handleCopyCommand(button, target);
  });
}

// A single Tab stop per group. Arrow keys follow the visual order, including RTL.
/** @param {Element} group @param {EventTarget} active */
function setTabStop(group, active) {
  group.querySelectorAll('button').forEach((button) => {
    button.tabIndex = button === active ? 0 : -1;
  });
}

/** @param {HTMLElement} group */
function enableArrowKeys(group) {
  group.addEventListener('focusin', (event) => setTabStop(group, event.target));
  group.addEventListener('keydown', onGroupKey);
}

function onGroupKey(event) {
  if (event.isComposing || event.altKey || event.ctrlKey || event.metaKey) return;
  const buttons = Array.from(event.currentTarget.querySelectorAll('button'));
  const index = buttons.indexOf(event.target);
  if (index < 0) return;
  const forward = getComputedStyle(event.currentTarget).direction === 'rtl' ? -1 : 1;
  let next;
  if (event.key === 'Home') next = 0;
  else if (event.key === 'End') next = buttons.length - 1;
  else if (event.key === 'ArrowRight') next = index + forward;
  else if (event.key === 'ArrowLeft') next = index - forward;
  else return;
  event.preventDefault();
  buttons[(next + buttons.length) % buttons.length].focus();
}

const tabList = document.querySelector('.sidebar-tabs');
tabList.addEventListener('keydown', onGroupKey);
tabList.addEventListener('focusin', (event) => {
  if (event.target instanceof HTMLButtonElement) activateSidebarTab(event.target.dataset.tab);
});

const viewerToolbar = document.getElementById('viewerToolbar');
enableArrowKeys(document.getElementById('pageHealthStrip'));
if (viewerToolbar && !('focusGroup' in HTMLElement.prototype)) {
  setTabStop(viewerToolbar, viewerToolbar.querySelector('button'));
  enableArrowKeys(viewerToolbar);
}

// Keyboard shortcuts for rapid accessibility triage (skipped inside form inputs & open modals)
document.addEventListener('keydown', (e) => {
  if (e.isComposing || e.metaKey || e.ctrlKey || e.altKey || !currentReport) return;
  if (inspectDialog?.open || brandDialog?.open) return;
  const target = e.target instanceof HTMLElement ? e.target : null;
  if (target && (target.matches('input, textarea, select') || target.isContentEditable)) return;

  if (e.key === '/') {
    e.preventDefault();
    activateSidebarTab('violationsTab');
    searchInput.focus();
    searchInput.select();
  } else if (e.key === ']' || e.key === '[') {
    if (!currentReport?.issues?.length) return;
    e.preventDefault();
    stepSelection(e.key === ']' ? 1 : -1);
  } else if (e.key === 'Escape' && selection) {
    e.preventDefault();
    clearSelection();
  } else if ((e.key === '+' || e.key === '=') && currentPdfDoc) {
    e.preventDefault();
    document.getElementById('zoomInBtn')?.click();
  } else if (e.key === '-' && currentPdfDoc) {
    e.preventDefault();
    document.getElementById('zoomOutBtn')?.click();
  } else if (e.key === '0' && currentPdfDoc) {
    e.preventDefault();
    document.getElementById('zoomFitBtn')?.click();
  }
});

/** @param {'all' | 'issue' | 'single'} scope */
function setBoxScope(scope) {
  bboxScope = scope;
  document.querySelectorAll('[data-bbox-scope]').forEach((button) => {
    setPressed(button, button.getAttribute('data-bbox-scope') === scope);
  });
}

document.querySelectorAll('[data-bbox-scope]').forEach((btn) => {
  btn.addEventListener('click', () => {
    const scope = /** @type {'all' | 'issue' | 'single'} */ (
      /** @type {HTMLElement} */ (btn).dataset.bboxScope ?? 'all'
    );
    setBoxScope(scope);
    if (scope === 'single' && selection && selection.occIdx == null) {
      const first = selection.issue.occurrences?.findIndex((o) => Boolean(o.pageNumber)) ?? -1;
      if (first >= 0) {
        selectOccurrence(selection.issue, first);
        return;
      }
    }
    updateAllPageBoundingBoxes();
    updateSelectionInfo();
  });
});

function refreshFilters() {
  document.getElementById('clearFiltersBtn').hidden = !searchInput.value && failedToggle.checked && warningToggle.checked;
  if (currentReport) renderIssueList(currentReport);
  updateAllPageBoundingBoxes();
}

function resetFilters() {
  searchInput.value = '';
  failedToggle.checked = true;
  warningToggle.checked = true;
  refreshFilters();
}

document.getElementById('clearFiltersBtn').addEventListener('click', () => {
  resetFilters();
  searchInput.focus();
});

searchInput.addEventListener('input', refreshFilters);
failedToggle.addEventListener('change', refreshFilters);
warningToggle.addEventListener('change', refreshFilters);

function activateSidebarTab(targetId) {
  document.querySelectorAll('.tab-btn').forEach((b) => {
    const active = /** @type {HTMLElement} */ (b).dataset.tab === targetId;
    b.classList.toggle('active', active);
    b.setAttribute('aria-selected', String(active));
    b.setAttribute('tabindex', active ? '0' : '-1');
  });
  document.querySelectorAll('.tab-content').forEach((panel) => {
    const active = panel.id === targetId;
    panel.classList.toggle('active', active);
    /** @type {HTMLElement} */ (panel).hidden = !active;
  });
  if (targetId === 'rawJsonTab' && rawJsonDirty && currentReport) {
    renderRawJson(currentReport);
  }
}

document.querySelectorAll('.tab-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    const targetId = /** @type {HTMLElement} */ (btn).dataset.tab;
    if (targetId) activateSidebarTab(targetId);
  });
});

document.getElementById('openAiTabBtn')?.addEventListener('click', () => {
  const report = document.getElementById('report');
  report.hidden = !report.hidden;
  document.getElementById('openAiTabBtn').setAttribute('aria-expanded', String(!report.hidden));
  if (!report.hidden) {
    activateSidebarTab('aiLayoutTab');
    document.getElementById('tab-ai-layout').focus();
  }
});

// ==========================================================================
// Opt-In Clean-Room AI Layout Assist (Dedicated Module Worker)
// ==========================================================================

function ensureAiWorker() {
  if (!aiWorker) {
    aiWorker = new Worker(new URL('./ai/ai-worker.js', import.meta.url), { type: 'module' });
    aiWorker.addEventListener('message', (event) => {
      const msg = event.data;
      if (!msg || typeof msg.id !== 'number') return;
      const entry = aiPending.get(msg.id);
      if (!entry) return;
      aiPending.delete(msg.id);
      if (msg.type === 'error') {
        entry.reject(new Error(msg.message || 'AI layout worker error'));
      } else {
        entry.resolve(msg);
      }
    });
    aiWorker.addEventListener('error', (err) => {
      for (const [, pending] of aiPending) {
        pending.reject(new Error(err.message || 'AI layout worker crashed'));
      }
      aiPending.clear();
    });
  }
  return aiWorker;
}

/**
 * Sends a command to the dedicated AI module worker with optional transferable buffers.
 * @param {any} payload
 * @param {Transferable[]} [transfer]
 */
function callAiWorker(payload, transfer = []) {
  const worker = ensureAiWorker();
  const id = ++aiReqSeq;
  return new Promise((resolve, reject) => {
    aiPending.set(id, { resolve, reject });
    worker.postMessage({ ...payload, id }, transfer);
  });
}

function updateAiControlsState() {
  const runBtn = /** @type {HTMLButtonElement | null} */ (document.getElementById('aiRunPagesBtn'));
  if (runBtn) {
    runBtn.disabled = !aiModelInfo || !preview || aiRunning;
    runBtn.textContent = aiRunning ? 'Analyzing…' : 'Analyze PDF Pages';
  }
  const exportBtn = /** @type {HTMLButtonElement | null} */ (
    document.getElementById('aiExportJsonBtn')
  );
  if (exportBtn) {
    exportBtn.disabled = !aiModelInfo || aiPageDetections.size === 0 || aiRunning;
  }
}

/** @param {string} html */
function setAiStatusHtml(html) {
  const el = document.getElementById('aiModelStatus');
  if (el) el.innerHTML = html;
}

function getFilteredAiDetections() {
  /** @type {Array<{ pageNumber: number, detIdx: number, det: import('./ai/layout-assist.js').AiLayoutDetection & { pageNumber: number } }>} */
  const items = [];
  const pages = [...aiPageDetections.keys()].sort((a, b) => a - b);
  for (const pageNumber of pages) {
    const list = aiPageDetections.get(pageNumber) ?? [];
    list.forEach((det, detIdx) => {
      if (det.score >= aiConfidenceThreshold && aiEnabledClasses.has(det.label)) {
        items.push({ pageNumber, detIdx, det });
      }
    });
  }
  return items;
}

function renderAiClassFilters() {
  const container = document.getElementById('aiClassFilters');
  if (!container) return;
  /** @type {Record<string, number>} */
  const counts = {};
  for (const list of aiPageDetections.values()) {
    for (const det of list) {
      if (det.score >= aiConfidenceThreshold) {
        counts[det.label] = (counts[det.label] ?? 0) + 1;
      }
    }
  }
  container.innerHTML = '';
  for (const cls of AI_LAYOUT_CLASSES) {
    const meta = AI_CLASS_META[cls];
    const active = aiEnabledClasses.has(cls);
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `ai-class-chip${active ? ' active' : ''}`;
    btn.dataset.aiClass = cls;
    btn.setAttribute('aria-pressed', String(active));
    btn.innerHTML = `<i class="ai-swatch" style="background:${meta.color}" aria-hidden="true"></i>${escapeHtml(cls)} <span class="ai-chip-count">${counts[cls] ?? 0}</span>`;
    btn.addEventListener('click', () => {
      if (aiEnabledClasses.has(cls)) aiEnabledClasses.delete(cls);
      else aiEnabledClasses.add(cls);
      renderAiClassFilters();
      renderAiDetectionList();
      updateAllPageBoundingBoxes();
    });
    container.appendChild(btn);
  }
}

/**
 * Renders AI layout boxes onto a page's SVG overlay when `aiOverlayVisible` is enabled.
 * @param {Element} svg
 * @param {number} pageNum
 * @param {any} viewport
 */
function renderAiPageOverlay(svg, pageNum, viewport) {
  if (!aiOverlayVisible) return;
  const list = aiPageDetections.get(pageNum);
  if (!list || list.length === 0) return;

  const group = document.createElementNS('http://www.w3.org/2000/svg', 'g');
  group.setAttribute('class', 'ai-overlay-group');

  list.forEach((det, detIdx) => {
    if (det.score < aiConfidenceThreshold || !aiEnabledClasses.has(det.label) || !det.bounds) {
      return;
    }
    const meta = AI_CLASS_META[det.label] ?? AI_CLASS_META.P;
    const { left, bottom, right, top } = det.bounds;
    const [x1, y1] = viewport.convertToViewportPoint(left, top);
    const [x2, y2] = viewport.convertToViewportPoint(right, bottom);
    const rx = Math.min(x1, x2);
    const ry = Math.min(y1, y2);
    const rw = Math.max(Math.abs(x2 - x1), 8);
    const rh = Math.max(Math.abs(y2 - y1), 8);
    const isSel = aiSelectedDet?.pageNumber === pageNum && aiSelectedDet?.detIdx === detIdx;

    const rect = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
    rect.setAttribute('x', String(rx));
    rect.setAttribute('y', String(ry));
    rect.setAttribute('width', String(rw));
    rect.setAttribute('height', String(rh));
    rect.setAttribute('class', `ai-layout-bbox${isSel ? ' selected' : ''}`);
    rect.setAttribute('stroke', meta.color);
    rect.setAttribute('fill', meta.fill);
    if (meta.dash) rect.setAttribute('stroke-dasharray', meta.dash);
    rect.id = `ai-box-${pageNum}-${detIdx}`;

    const title = document.createElementNS('http://www.w3.org/2000/svg', 'title');
    title.textContent = `AI ${det.label} (${meta.label}) · ${(det.score * 100).toFixed(0)}%`;
    rect.appendChild(title);

    rect.addEventListener('click', (e) => {
      e.stopPropagation();
      aiSelectedDet = { pageNumber: pageNum, detIdx };
      renderAiDetectionList();
      updateAllPageBoundingBoxes();
    });
    group.appendChild(rect);

    // Compact semantic pill label in the top-left corner of the box (WCAG 1.4.1 non-color cue)
    const tagText = `${det.label} ${Math.round(det.score * 100)}%`;
    const tagW = Math.max(38, tagText.length * 6.2 + 8);
    const tagBg = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
    tagBg.setAttribute('x', String(rx));
    tagBg.setAttribute('y', String(Math.max(0, ry - 15)));
    tagBg.setAttribute('width', String(tagW));
    tagBg.setAttribute('height', '15');
    tagBg.setAttribute('rx', '3');
    tagBg.setAttribute('fill', meta.color);
    tagBg.setAttribute('class', 'ai-layout-tag-bg');
    group.appendChild(tagBg);

    const tagLabel = document.createElementNS('http://www.w3.org/2000/svg', 'text');
    tagLabel.setAttribute('x', String(rx + 4));
    tagLabel.setAttribute('y', String(Math.max(11, ry - 4)));
    tagLabel.setAttribute('class', 'ai-layout-tag-text');
    tagLabel.textContent = tagText;
    group.appendChild(tagLabel);
  });

  svg.appendChild(group);
}

function renderAiDetectionList() {
  const listEl = document.getElementById('aiDetectionList');
  const badgeEl = document.getElementById('aiDetCountBadge');
  const items = getFilteredAiDetections();
  if (badgeEl) badgeEl.textContent = String(items.length);
  renderAiClassFilters();
  if (!listEl) return;

  if (aiPageDetections.size === 0) {
    listEl.innerHTML = aiModelInfo
      ? '<div class="empty-state">Model ready. Open a PDF and click <strong>Analyze PDF Pages</strong> to run local AI layout detection.</div>'
      : '<div class="empty-state">Load a clean-room <code>.onnx</code> model and scan a PDF to inspect detected headings, paragraphs, lists, tables, figures, captions, TOCs, and footnotes.</div>';
    return;
  }

  if (items.length === 0) {
    listEl.innerHTML = '<div class="empty-state">No AI layout blocks above the active threshold and class filter.</div>';
    return;
  }

  listEl.innerHTML = '';
  for (const { pageNumber, detIdx, det } of items) {
    const meta = AI_CLASS_META[det.label] ?? AI_CLASS_META.P;
    const isSel = aiSelectedDet?.pageNumber === pageNumMatch(aiSelectedDet, pageNumber) && aiSelectedDet?.detIdx === detIdx;
    const card = document.createElement('button');
    card.type = 'button';
    card.className = `ai-det-card${isSel ? ' selected' : ''}`;
    card.innerHTML = `
      <span class="ai-det-header">
        <span class="ai-det-badge" style="border-color:${meta.color};color:${meta.color}">${escapeHtml(det.label)}</span>
        <span class="ai-det-name">${escapeHtml(meta.label)}</span>
        <span class="ai-det-score">${(det.score * 100).toFixed(0)}%</span>
      </span>
      <span class="ai-det-meta">Page ${pageNumber} · ${escapeHtml(formatBounds(det.bounds))}</span>
    `;
    card.addEventListener('click', () => {
      aiSelectedDet = { pageNumber, detIdx };
      renderAiDetectionList();
      updateAllPageBoundingBoxes();
      setActivePageChip(String(pageNumber));
      preview?.goTo(pageNumber, `#ai-box-${pageNumber}-${detIdx}`);
      viewer.scrollIntoView({ block: 'nearest' });
    });
    listEl.appendChild(card);
  }
}

/**
 * @param {{ pageNumber: number, detIdx: number } | null} sel
 * @param {number} pageNumber
 */
function pageNumMatch(sel, pageNumber) {
  return sel && sel.pageNumber === pageNumber ? pageNumber : -1;
}

/** @param {File} file */
async function loadAiOnnxModelFile(file) {
  const prevState = document.getElementById('brandLogo')?.getAttribute('state') ?? 'idle';
  setAppLogoState('ai');
  setAiStatusHtml(`Loading <strong>${escapeHtml(file.name)}</strong> (${(file.size / (1024 * 1024)).toFixed(2)} MiB)…`);
  try {
    const buffer = await file.arrayBuffer();
    const res = await callAiWorker({ type: 'load', buffer, fileName: file.name }, [buffer]);
    aiModelInfo = {
      fileName: res.fileName,
      bytes: res.bytes,
      sha256: res.sha256,
      provider: res.provider,
      wasmThreads: res.wasmThreads,
      loadMs: res.loadMs,
    };
    setAiStatusHtml(
      `<strong>${escapeHtml(aiModelInfo.fileName)}</strong> · ${(aiModelInfo.bytes / (1024 * 1024)).toFixed(2)} MiB · ` +
        `${escapeHtml(aiModelInfo.provider.toUpperCase())} (${aiModelInfo.wasmThreads}T) · ` +
        `loaded in ${aiModelInfo.loadMs}ms` +
        (aiModelInfo.sha256 ? `<br><span class="ai-sha">SHA-256: ${escapeHtml(aiModelInfo.sha256.slice(0, 16))}…</span>` : ''),
    );
    updateAiControlsState();
    renderAiDetectionList();
  } catch (err) {
    console.error('AI model load failed:', err);
    aiModelInfo = null;
    setAiStatusHtml(`<span class="ai-err">Model load failed: ${escapeHtml(err instanceof Error ? err.message : String(err))}</span>`);
    updateAiControlsState();
  } finally {
    setAppLogoState(/** @type {any} */ (prevState));
  }
}

async function runAiLayoutOnCurrentPdf() {
  if (!aiModelInfo || !currentPdfDoc || !preview || aiRunning) return;
  const scanSeq = activeScanSeq;
  const pdf = currentPdfDoc;
  const scale = zoomScale;
  aiRunning = true;
  aiPageDetections.clear();
  aiSelectedDet = null;
  updateAiControlsState();
  setAppLogoState('ai');

  const totalPages = pdf.numPages;
  let totalInferMs = 0;
  let totalBlocks = 0;
  try {
    setAiStatusHtml(
      `<strong>${escapeHtml(aiModelInfo.fileName)}</strong> · extracting PAVE page leaves in worker…`,
    );
    const leavesRes = await engineWorker.call({
      type: 'extract-leaves',
      pageIndex: undefined,
      maxPages: totalPages,
    });
    if (scanSeq !== activeScanSeq) return;
    const allPagesLeaves = new Map(
      (leavesRes.leavesDoc?.pages ?? []).map((/** @type {any} */ p, /** @type {number} */ idx) => [
        typeof p.page === 'number' ? p.page : typeof p.pageIndex === 'number' ? p.pageIndex : idx,
        p,
      ]),
    );

    for (let pageNum = 1; pageNum <= totalPages; pageNum++) {
      setAiStatusHtml(
        `<strong>${escapeHtml(aiModelInfo.fileName)}</strong> · analyzing page ${pageNum}/${totalPages}…`,
      );
      await yieldToMain();
      if (scanSeq !== activeScanSeq) return;
      const pageLeaves = allPagesLeaves.get(pageNum - 1);
      if (!pageLeaves) throw new Error(`Missing layout input for page ${pageNum}.`);
      // Pin the input scale for the entire run, including pages outside the viewport.
      const cached = preview.scale === scale && preview.ready.get(pageNum);
      const canvas = cached ? cached.canvas : await renderForAnalysis(pdf, pageNum, scale);
      if (scanSeq !== activeScanSeq) return;

      const { rgba, letterbox } = rasterizeCanvasToLetterbox(canvas);
      if (!cached) canvas.width = 0;
      const tensor = buildHybridInputTensor(rgba, pageLeaves, letterbox);
      const res = await callAiWorker(
        {
          type: 'infer',
          pageNumber: pageNum,
          tensor,
          scoreThresh: 0.15,
        },
        [tensor.buffer],
      );
      if (scanSeq !== activeScanSeq) return;
      totalInferMs += Number(res.inferMs || 0);
      const mapped = (res.detections ?? []).map((/** @type {any} */ d) => ({
        ...d,
        pageNumber: pageNum,
        bounds: letterboxToPdfBounds(d.letterbox, letterbox, pageLeaves.cropBox, pageLeaves.rotation ?? 0),
      }));
      totalBlocks += mapped.length;
      aiPageDetections.set(pageNum, mapped);
      const mounted = preview.ready.get(pageNum);
      if (mounted) renderPageBoundingBoxes(mounted.svg, pageNum, mounted.viewport);
    }

    const avgMs = (totalInferMs / Math.max(1, totalPages)).toFixed(1);
    setAiStatusHtml(
      `<strong>${escapeHtml(aiModelInfo.fileName)}</strong> · ${totalPages} page${totalPages === 1 ? '' : 's'} analyzed · ` +
        `avg <strong>${avgMs}ms/page</strong> (${aiModelInfo.provider.toUpperCase()} ${aiModelInfo.wasmThreads}T) · ` +
        `${totalBlocks} raw candidates`,
    );
    renderAiDetectionList();
  } catch (err) {
    if (scanSeq !== activeScanSeq) return;
    console.error('AI layout inference failed:', err);
    setAiStatusHtml(
      `<span class="ai-err">Inference failed: ${escapeHtml(err instanceof Error ? err.message : String(err))}</span>`,
    );
  } finally {
    aiRunning = false;
    updateAiControlsState();
    if (scanSeq === activeScanSeq && currentReport) showReportState(currentReport);
  }
}

document.getElementById('aiModelFileInput')?.addEventListener('change', async (e) => {
  const input = /** @type {HTMLInputElement} */ (e.target);
  const file = input.files?.[0];
  if (!file) return;
  await loadAiOnnxModelFile(file);
});

document.getElementById('aiRunPagesBtn')?.addEventListener('click', () => {
  runAiLayoutOnCurrentPdf();
});

document.getElementById('aiExportJsonBtn')?.addEventListener('click', () => {
  if (!aiModelInfo || aiPageDetections.size === 0) return;
  const pdfName = currentReport?.document?.fileName || 'document.pdf';
  const payload = buildAiExportPayload(
    aiModelInfo,
    pdfName,
    aiConfidenceThreshold,
    aiEnabledClasses,
    aiPageDetections,
  );
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${pdfName}.ai-layout.json`;
  a.click();
  URL.revokeObjectURL(url);
});

document.getElementById('aiOverlayToggle')?.addEventListener('change', (e) => {
  aiOverlayVisible = /** @type {HTMLInputElement} */ (e.target).checked;
  updateAllPageBoundingBoxes();
});

document.getElementById('aiThresholdSlider')?.addEventListener('input', (e) => {
  aiConfidenceThreshold = parseFloat(/** @type {HTMLInputElement} */ (e.target).value);
  const out = document.getElementById('aiThresholdValue');
  if (out) out.textContent = `${Math.round(aiConfidenceThreshold * 100)}%`;
  renderAiDetectionList();
  updateAllPageBoundingBoxes();
});

renderAiClassFilters();

const copyJsonBtn = document.getElementById('copyJsonBtn');
copyJsonBtn?.addEventListener('click', async () => {
  if (!currentReport) return;
  try {
    await navigator.clipboard.writeText(JSON.stringify(currentReport, null, 2));
    copyJsonBtn.textContent = 'Copied!';
    setTimeout(() => {
      copyJsonBtn.textContent = 'Copy JSON';
    }, 1800);
  } catch (err) {
    console.error('Clipboard copy failed:', err);
  }
});

/**
 * Downloads generated report text as a local file.
 * @param {string} content
 * @param {string} mimeType
 * @param {string} fileName
 */
function triggerTextDownload(content, mimeType, fileName) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  a.click();
  URL.revokeObjectURL(url);
}

document.getElementById('downloadJsonBtn')?.addEventListener('click', () => {
  if (!currentReport) return;
  triggerTextDownload(
    JSON.stringify(currentReport, null, 2),
    'application/json;charset=utf-8',
    `${currentReport.document.fileName}.report.json`,
  );
});

document.querySelectorAll('[data-export-format]').forEach((btn) => {
  btn.addEventListener('click', () => {
    if (!currentReport) return;
    const fmt = /** @type {HTMLElement} */ (btn).dataset.exportFormat;
    const baseName = currentReport.document.fileName || 'document.pdf';
    if (fmt === 'html') {
      triggerTextDownload(
        buildStandaloneHtmlReport(currentReport),
        'text/html;charset=utf-8',
        `${baseName}.report.html`,
      );
    } else if (fmt === 'csv') {
      triggerTextDownload(
        buildCsvReport(currentReport),
        'text/csv;charset=utf-8',
        `${baseName}.report.csv`,
      );
    }
  });
});

/** @param {number} delta */
function changeZoom(delta) {
  if (!currentPdfDoc) return;
  zoomMode = delta === 0 ? 'fit' : 'manual';
  if (delta) zoomScale = Math.min(4, Math.max(0.1, zoomScale + delta));
  applyZoom();
}

document.getElementById('zoomInBtn')?.addEventListener('click', () => changeZoom(0.25));
document.getElementById('zoomOutBtn')?.addEventListener('click', () => changeZoom(-0.25));
document.getElementById('zoomFitBtn')?.addEventListener('click', () => changeZoom(0));

document.getElementById('modalCloseBtn')?.addEventListener('click', () => {
  inspectDialog?.close();
});

inspectDialog?.addEventListener('close', () => {
  inspectDialog.returnValue = '';
  if (inspectDialog.open) return;
  cancelInspectRender();
  currentInspectElement = null;
});

document.getElementById('modeIsolatedBtn')?.addEventListener('click', () => {
  const snippet = currentInspectElement?.occ.snippet;
  if (!snippet || !(snippet.svg || snippet.imageData || snippet.text)) return;
  inspectViewMode = 'isolated';
  updateInspectZoomUI();
  renderInspectElement();
});

document.getElementById('modePageBtn')?.addEventListener('click', () => {
  inspectViewMode = 'page';
  updateInspectZoomUI();
  renderInspectElement();
});

document.querySelectorAll('.bg-toggle-btn').forEach((btn) => {
  setPressed(btn, btn.classList.contains('active'));
  btn.addEventListener('click', () => {
    document.querySelectorAll('.bg-toggle-btn').forEach((b) => setPressed(b, b === btn));
    const bg = /** @type {HTMLElement} */ (btn).dataset.bg ?? 'dark';
    const stage = document.getElementById('modalCanvasStage');
    if (stage) stage.className = `modal-canvas-stage bg-${bg}`;
  });
});

document.querySelectorAll('.zoom-btn[data-zoom]').forEach((btn) => {
  btn.addEventListener('click', () => {
    const val = parseFloat(/** @type {HTMLElement} */ (btn).dataset.zoom ?? '1');
    if (!Number.isNaN(val)) {
      setCurrentInspectZoom(val);
      renderInspectElement();
    }
  });
});

inspectFitButton.addEventListener('click', () => {
  fitInspectPage = true;
  updateInspectZoomUI();
  renderInspectElement();
});

document.getElementById('modalZoomOutBtn')?.addEventListener('click', () => stepInspectZoom(-1));
document.getElementById('modalZoomInBtn')?.addEventListener('click', () => stepInspectZoom(1));

document.getElementById('modalCanvasStage')?.addEventListener(
  'wheel',
  (e) => {
    if (e.ctrlKey || e.metaKey) {
      e.preventDefault();
      stepInspectZoom(e.deltaY < 0 ? 1 : -1);
    }
  },
  { passive: false },
);

document.getElementById('modalShowOverlay')?.addEventListener('change', (e) => {
  inspectShowOverlay = /** @type {HTMLInputElement} */ (e.target).checked;
  renderInspectElement();
});

document.getElementById('modalInvertColors')?.addEventListener('change', (e) => {
  inspectInvert = /** @type {HTMLInputElement} */ (e.target).checked;
  document.getElementById('inspectCanvas')?.classList.toggle('inverted', inspectInvert);
  document.getElementById('modalIsolatedStage')?.classList.toggle('inverted', inspectInvert);
});

showWorkspace(false);
const engineReady = initializeApp();
engineReady.then(() => {
  const example = exampleOf(location.search);
  if (wasmReady && example && !activeScanSeq) loadSamplePdf(example.address, example.fileName);
});
