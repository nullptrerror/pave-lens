// Copyright 2026 Matias Miranda Noriega (NullPtrError)
// SPDX-License-Identifier: MPL-2.0

import * as pdfjsLib from 'pdfjs-dist';
import pdfjsWorker from 'pdfjs-dist/build/pdf.worker.mjs?url';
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
const INSPECT_ZOOM_LEVELS = [0.25, 0.5, 1, 2, 4, 8, 16];

// Application state
let wasmReady = false;
let activeScanSeq = 0;
let rawJsonDirty = false;
const engineWorker = createWorkerClient(
  () => new Worker(new URL('./wasm/pave-worker.js', import.meta.url), { type: 'module' }),
);
/** @type {Uint8Array | null} */
let currentPdfBytes = null;
/** @type {import('pdfjs-dist').PDFDocumentProxy | null} */
let currentPdfDoc = null;
/** @type {ScanReport | null} */
let currentReport = null;
let zoomScale = 1.25;
/** @type {Map<number, any>} */
const pageViewports = new Map();
/** @type {'all' | 'issue' | 'single'} */
let bboxScope = 'all';
/** @type {{ issue: Issue, occIdx: number | null } | null} */
let selection = null;
const statusFilter = { failed: true, warning: true };
let issueFilterText = '';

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
      statusEl.innerHTML = '<span class="badge badge-idle">Engine Ready</span>';
    }
  } catch (err) {
    console.error('Failed to initialize @nxf/pave-core WebAssembly module:', err);
    setAppLogoState('error');
    if (statusEl) {
      statusEl.innerHTML = '<span class="badge badge-failed">Engine Init Error</span>';
    }
  }
}

/**
 * Loads raw PDF bytes, runs the PAVE WebAssembly scan in a dedicated Web Worker
 * (keeping the UI and animated brand logo responsive at 60 FPS), and renders pages via PDF.js.
 * @param {Uint8Array} bytes
 * @param {string} fileName
 */
async function loadAndScanPdf(bytes, fileName) {
  if (!wasmReady) {
    setStatusMessage('Engine is still initializing…', 'badge-idle');
    return;
  }

  const scanSeq = ++activeScanSeq;
  selection = null;
  currentReport = null;
  rawJsonDirty = true;
  currentPdfBytes = bytes.slice();
  aiPageDetections.clear();
  aiSelectedDet = null;
  renderAiDetectionList();
  updateAiControlsState();
  const stripEl = document.getElementById('pageHealthStrip');
  if (stripEl) {
    stripEl.hidden = true;
    stripEl.innerHTML = '';
  }
  hideTooltip();
  setAppLogoState('scanning');
  setStatusMessage(`Scanning ${fileName}…`, 'badge-idle');

  const scanStart = performance.now();
  const elapsedTimer = setInterval(() => {
    if (scanSeq !== activeScanSeq) return;
    const elapsedSec = ((performance.now() - scanStart) / 1000).toFixed(1);
    setStatusMessage(`Scanning ${fileName}… ${elapsedSec}s`, 'badge-idle');
  }, 150);

  try {
    const workerCopy = bytes.slice();
    const res = await engineWorker.call(
      { type: 'scan', buffer: workerCopy.buffer, fileName },
      [workerCopy.buffer],
    );
    clearInterval(elapsedTimer);
    if (scanSeq !== activeScanSeq) return;

    currentReport = res.report;
    const scanDuration = (performance.now() - scanStart).toFixed(1);
    updateStatusBadge(currentReport, scanDuration);
    renderPageHealthStrip(currentReport);
    renderIssueList(currentReport);
    const rawTab = document.getElementById('rawJsonTab');
    if (rawTab && !rawTab.hidden) {
      renderRawJson(currentReport);
    }
    updateSelectionInfo();
  } catch (err) {
    clearInterval(elapsedTimer);
    if (scanSeq !== activeScanSeq) return;
    console.error('PAVE scan error:', err);
    setAppLogoState('error');
    setStatusMessage(`Scan failed: ${err instanceof Error ? err.message : String(err)}`, 'badge-failed');
    return;
  }

  try {
    if (currentPdfDoc) {
      await currentPdfDoc.destroy();
    }
    const pdfDoc = await pdfjsLib.getDocument({ data: bytes.slice() }).promise;
    if (scanSeq !== activeScanSeq) {
      await pdfDoc.destroy();
      return;
    }
    currentPdfDoc = pdfDoc;
    await renderAllPages();
    if (scanSeq !== activeScanSeq) return;
    updateAiControlsState();
    showReportState(currentReport);
  } catch (err) {
    if (scanSeq !== activeScanSeq) return;
    console.error('PDF.js render error:', err);
    setAppLogoState('error');
    setStatusMessage(`PDF render error: ${err instanceof Error ? err.message : String(err)}`, 'badge-failed');
  }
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
async function loadSamplePdf(path, fileName) {
  try {
    setStatusMessage(`Loading ${fileName}…`, 'badge-idle');
    const resp = await fetch(path);
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    const bytes = new Uint8Array(await resp.arrayBuffer());
    await loadAndScanPdf(bytes, fileName);
  } catch (err) {
    console.error('Sample load error:', err);
    setStatusMessage(`Could not load sample: ${err instanceof Error ? err.message : String(err)}`, 'badge-failed');
  }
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
      ${profilesHtml}
      <span class="status-meta">${report.document.pages} page${report.document.pages === 1 ? '' : 's'} in ${escapeHtml(durationMs)}ms</span>
    `;
  }

  const badgeEl = document.getElementById('issueCountBadge');
  if (badgeEl) {
    badgeEl.textContent = String(report.issues.length);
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
      const docIssue = currentReport?.issues?.find(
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
      document
        .getElementById(`page-container-${entry.page}`)
        ?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      setActivePageChip(String(entry.page));
    });
    strip.appendChild(btn);
  }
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

async function renderAllPages() {
  const container = document.getElementById('pdfCanvasWrapper');
  if (!container || !currentPdfDoc) return;
  container.innerHTML = '';
  pageViewports.clear();

  for (let pageNum = 1; pageNum <= currentPdfDoc.numPages; pageNum++) {
    const page = await currentPdfDoc.getPage(pageNum);
    const viewport = page.getViewport({ scale: zoomScale });
    pageViewports.set(pageNum, viewport);

    const pageContainer = document.createElement('div');
    pageContainer.className = 'pdf-page-container';
    pageContainer.id = `page-container-${pageNum}`;
    pageContainer.style.width = `${viewport.width}px`;
    pageContainer.style.height = `${viewport.height}px`;

    const canvas = document.createElement('canvas');
    canvas.className = 'pdf-page-canvas';
    canvas.width = viewport.width;
    canvas.height = viewport.height;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      await page.render({ canvasContext: ctx, viewport }).promise;
    }

    const svgOverlay = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svgOverlay.setAttribute('class', 'pdf-page-overlay');
    svgOverlay.setAttribute('viewBox', `0 0 ${viewport.width} ${viewport.height}`);
    svgOverlay.id = `overlay-page-${pageNum}`;

    renderPageBoundingBoxes(svgOverlay, pageNum, viewport);

    pageContainer.appendChild(canvas);
    pageContainer.appendChild(svgOverlay);
    container.appendChild(pageContainer);
  }
}

function updateAllPageBoundingBoxes() {
  if (!currentPdfDoc) return;
  for (let pageNum = 1; pageNum <= currentPdfDoc.numPages; pageNum++) {
    const svg = document.getElementById(`overlay-page-${pageNum}`);
    const viewport = pageViewports.get(pageNum);
    if (svg && viewport) {
      renderPageBoundingBoxes(svg, pageNum, viewport);
    }
  }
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
    if (!issue.occurrences || !issueVisible(issue, statusFilter, issueFilterText)) return;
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
        selectOccurrence(issue, occIdx, { inspect: true });
      });
      svg.appendChild(rect);
    });
  });

  renderAiPageOverlay(svg, pageNum, viewport);
}

/**
 * @param {Issue} issue
 * @param {number | null} occIdx
 * @param {{ inspect?: boolean, scroll?: boolean }} [options]
 */
function selectOccurrence(issue, occIdx, { inspect = false, scroll = true } = {}) {
  if (occIdx == null && bboxScope === 'single') {
    const first = issue.occurrences?.findIndex((o) => Boolean(o.pageNumber)) ?? -1;
    occIdx = first >= 0 ? first : null;
  }
  selection = { issue, occIdx };
  updateAllPageBoundingBoxes();
  updateSelectionInfo();
  markSelectedCard();
  const occ =
    occIdx != null ? issue.occurrences?.[occIdx] : issue.occurrences?.find((o) => Boolean(o.pageNumber));
  if (scroll && occ?.pageNumber) {
    setActivePageChip(String(occ.pageNumber));
    const issueIdx = currentReport?.issues?.indexOf(issue) ?? -1;
    const box = occIdx != null && issueIdx >= 0 ? document.getElementById(`box-${issueIdx}-${occIdx}`) : null;
    const target = box || document.getElementById(`page-container-${occ.pageNumber}`);
    target?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }
  if (inspect && occ?.bounds) {
    openInspectModal(issue, occ);
  }
}

/** @param {number} delta */
function stepSelection(delta) {
  if (!selection) return;
  const occurrences = selection.issue.occurrences ?? [];
  const next = nextOccurrenceIndex(occurrences.length, selection.occIdx, delta);
  if (next != null) {
    selectOccurrence(selection.issue, next);
  }
}

function clearSelection() {
  selection = null;
  updateAllPageBoundingBoxes();
  updateSelectionInfo();
  markSelectedCard();
}

function updateSelectionInfo() {
  const info = document.getElementById('activeSelectionInfo');
  if (!info) return;
  if (!selection) {
    info.innerHTML =
      bboxScope === 'all'
        ? 'Click a finding or bounding box to select it. <span class="hint">Red = failed, amber = warning, grey = not checked.</span>'
        : `Select a finding in the list or click a box to show ${bboxScope === 'issue' ? 'its boxes' : 'one box'}.`;
    return;
  }
  const { issue, occIdx } = selection;
  const occurrences = issue.occurrences ?? [];
  const occ = occIdx != null ? occurrences[occIdx] : null;
  const position = occ
    ? `Occurrence ${occIdx + 1} of ${occurrences.length} · ${occurrencePlace(occ)}`
    : `${issue.occurrenceCount ?? occurrences.length} findings at ${occurrences.length} locations`;

  info.innerHTML = `
    <span class="badge badge-pave engine-badge">PAVE</span>
    ${statusBadgeHtml(issue)}
    <strong>${escapeHtml(issue.id)}</strong>
    <span class="selection-caption">${escapeHtml(issue.caption ?? '')}</span>
    <span class="selection-position">${escapeHtml(position)}</span>
    <span class="selection-actions">
      <button type="button" class="tool-btn" data-step="-1" aria-label="Previous occurrence" title="Previous occurrence">◀</button>
      <button type="button" class="tool-btn" data-step="1" aria-label="Next occurrence" title="Next occurrence">▶</button>
      ${occ?.bounds ? '<button type="button" class="tool-btn" data-action="inspect">Inspect</button>' : ''}
      <button type="button" class="tool-btn" data-action="clear" aria-label="Clear selection" title="Clear selection">✕</button>
    </span>`;

  info.querySelectorAll('[data-step]').forEach((btn) =>
    btn.addEventListener('click', () => stepSelection(Number(/** @type {HTMLElement} */ (btn).dataset.step))),
  );
  info.querySelector('[data-action="inspect"]')?.addEventListener('click', () => {
    if (occ) openInspectModal(issue, occ);
  });
  info.querySelector('[data-action="clear"]')?.addEventListener('click', clearSelection);
}

function markSelectedCard() {
  document.querySelectorAll('.issue-card').forEach((card) => {
    const idx = Number(/** @type {HTMLElement} */ (card).dataset.issueIndex);
    const issue = currentReport?.issues?.[idx];
    const active = Boolean(selection && sameGroup(selection.issue, issue));
    card.classList.toggle('selected', active);
    if (active) {
      card.querySelectorAll('.occurrence-pill').forEach((pill) => {
        const pillIdx = Number(/** @type {HTMLElement} */ (pill).dataset.occIdx);
        pill.classList.toggle('active', pillIdx === selection?.occIdx);
      });
    }
  });
  document.querySelector('.issue-card.selected')?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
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

/** @param {ScanReport} report */
function renderIssueList(report) {
  const container = document.getElementById('issueList');
  if (!container) return;
  container.innerHTML = '';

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

  const indexed = report.issues
    .map((issue, index) => ({ issue, index }))
    .filter(({ issue }) => issueVisible(issue, statusFilter, issueFilterText))
    .sort(
      (a, b) =>
        STATUS_ORDER[statusClass(a.issue)] - STATUS_ORDER[statusClass(b.issue)] || a.index - b.index,
    );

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
      const findings = group.reduce(
        (sum, e) => sum + (e.issue.occurrenceCount ?? e.issue.occurrences?.length ?? 0),
        0,
      );
      const heading = document.createElement('div');
      heading.className = `issue-section-heading status-${cls}`;
      heading.textContent = `${cls === 'warning' ? 'Warnings' : (STATUS_LABELS[cls] ?? 'Other')} · ${plural(group.length, 'rule')} · ${plural(findings, 'finding')}`;
      container.appendChild(heading);
    }

    const card = document.createElement('div');
    card.className = `issue-card status-${cls}`;
    card.dataset.issueIndex = String(index);
    card.innerHTML = `
      <div class="issue-header">
        <span class="issue-title">${statusBadgeHtml(issue)} <span class="issue-id">${escapeHtml(issue.id)}</span></span>
        <span class="issue-count status-${cls}" title="Total occurrences">${issue.occurrenceCount ?? issue.occurrences?.length ?? 0}</span>
      </div>
      <div class="issue-caption">${escapeHtml(issue.caption ?? '')}</div>
      <a class="issue-help" target="_blank" rel="noopener" href="${escapeHtml(pageOfFinding(issue.id))}">Why it matters, and how to fix it</a>
      <div class="issue-standards">${standardsChipsHtml(issue)}</div>
      ${issue.references?.length ? `<div class="issue-references">${escapeHtml(issue.references.join(' · '))}</div>` : ''}`;

    const occurrencesDiv = document.createElement('div');
    occurrencesDiv.className = 'occurrences-container';
    /** @param {number} limit */
    const addPills = (limit) => {
      occurrencesDiv.innerHTML = '';
      (issue.occurrences ?? []).slice(0, limit).forEach((occ, idx) => {
        const pill = document.createElement('button');
        pill.type = 'button';
        pill.className = 'occurrence-pill';
        pill.dataset.occIdx = String(idx);
        const contrast = parseContrastContext(occ.context);
        const locText = occ.pageNumber ? `P.${occ.pageNumber}` : 'Doc';
        if (contrast) {
          pill.innerHTML = `${escapeHtml(locText)} <span class="contrast-pill level-${contrast.level.toLowerCase()}">${escapeHtml(contrast.ratio)}</span>`;
        } else {
          const detail = occurrenceDetail(occ);
          pill.textContent = detail ? `${locText} · ${detail}` : locText;
        }
        pill.title = occurrencePlace(occ);
        pill.addEventListener('click', (e) => {
          e.stopPropagation();
          selectOccurrence(issue, idx);
        });
        occurrencesDiv.appendChild(pill);
      });
      const rest = (issue.occurrences?.length ?? 0) - limit;
      if (rest > 0) {
        const more = document.createElement('button');
        more.type = 'button';
        more.className = 'occurrence-pill more';
        more.textContent = `+${rest} more`;
        more.addEventListener('click', (e) => {
          e.stopPropagation();
          addPills(Infinity);
          markSelectedCard();
        });
        occurrencesDiv.appendChild(more);
      }
    };
    addPills(MAX_PILLS);
    card.appendChild(occurrencesDiv);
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
let inspectShowOverlay = true;
let inspectInvert = false;

function getCurrentInspectZoom() {
  return inspectViewMode === 'isolated' ? inspectIsolatedZoom : inspectPageZoom;
}

/** @param {number} val */
function setCurrentInspectZoom(val) {
  if (inspectViewMode === 'isolated') inspectIsolatedZoom = val;
  else inspectPageZoom = val;
  updateInspectZoomUI();
}

function updateInspectZoomUI() {
  const current = getCurrentInspectZoom();
  document.querySelectorAll('.zoom-btn[data-zoom]').forEach((btn) => {
    const val = parseFloat(/** @type {HTMLElement} */ (btn).dataset.zoom ?? '1');
    btn.classList.toggle('active', Math.abs(val - current) < 0.01);
  });
}

/** @param {number} delta */
function stepInspectZoom(delta) {
  const current = getCurrentInspectZoom();
  let idx = INSPECT_ZOOM_LEVELS.findIndex((v) => Math.abs(v - current) < 0.01);
  if (idx === -1) idx = 2;
  const next = Math.max(0, Math.min(INSPECT_ZOOM_LEVELS.length - 1, idx + delta));
  setCurrentInspectZoom(INSPECT_ZOOM_LEVELS[next]);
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
  if (isolatedBtn) {
    isolatedBtn.disabled = !hasSnippet;
    isolatedBtn.classList.toggle('active', inspectViewMode === 'isolated');
  }
  document.getElementById('modePageBtn')?.classList.toggle('active', inspectViewMode === 'page');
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

async function renderInspectElement() {
  if (!currentInspectElement || !currentPdfDoc) return;
  const { occ } = currentInspectElement;
  const b = occ.bounds;
  if (!b) return;

  const isolatedStage = document.getElementById('modalIsolatedStage');
  const canvas = /** @type {HTMLCanvasElement | null} */ (document.getElementById('inspectCanvas'));
  const overlay = document.getElementById('modalLoadingOverlay');
  if (!canvas) return;

  if (currentInspectRenderTask) {
    try {
      currentInspectRenderTask.cancel();
    } catch {
      // ignore cancellation error
    }
    currentInspectRenderTask = null;
  }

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
    const canvasWidth = 620;
    const canvasHeight = 420;
    canvas.width = canvasWidth;
    canvas.height = canvasHeight;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, canvasWidth, canvasHeight);

    const cx = (b.left + b.right) / 2;
    const cy = (b.bottom + b.top) / 2;
    const viewport = page.getViewport({ scale: inspectPageZoom || 4 });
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
    currentInspectRenderTask = null;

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
    if (overlay) overlay.hidden = true;
  }
}

// ==========================================================================
// Event wiring
// ==========================================================================

document.getElementById('pdfFileInput')?.addEventListener('change', async (e) => {
  const input = /** @type {HTMLInputElement} */ (e.target);
  const file = input.files?.[0];
  if (!file) return;
  const bytes = new Uint8Array(await file.arrayBuffer());
  await loadAndScanPdf(bytes, file.name);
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

window.addEventListener('drop', async (e) => {
  e.preventDefault();
  document.getElementById('emptyHeroCard')?.classList.remove('drag-active');
  const file = e.dataTransfer?.files?.[0];
  if (file && file.name.toLowerCase().endsWith('.pdf')) {
    const bytes = new Uint8Array(await file.arrayBuffer());
    await loadAndScanPdf(bytes, file.name);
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

document.getElementById('heroCleanSampleBtn')?.addEventListener('click', () => {
  loadSamplePdf('/samples/open-day.pdf', 'open-day.pdf');
});

document.getElementById('heroIssueSampleBtn')?.addEventListener('click', () => {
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

// Roving-tabindex toolbar fallback when native focusgroup is unavailable
const viewerToolbar = document.getElementById('viewerToolbar');
if (viewerToolbar && !('focusGroup' in HTMLElement.prototype)) {
  /** @returns {HTMLButtonElement[]} */
  const toolbarButtons = () =>
    Array.from(viewerToolbar.querySelectorAll('button')).filter(
      (b) => !b.closest('#activeSelectionInfo'),
    );
  const initBtns = toolbarButtons();
  initBtns.forEach((b, i) => {
    b.tabIndex = i === 0 ? 0 : -1;
  });
  viewerToolbar.addEventListener('focusin', (e) => {
    const btns = toolbarButtons();
    if (e.target instanceof HTMLButtonElement && btns.includes(e.target)) {
      btns.forEach((b) => {
        b.tabIndex = b === e.target ? 0 : -1;
      });
    }
  });
  viewerToolbar.addEventListener('keydown', (e) => {
    const btns = toolbarButtons();
    const idx = e.target instanceof HTMLButtonElement ? btns.indexOf(e.target) : -1;
    if (idx < 0) return;
    const rtl = getComputedStyle(viewerToolbar).direction === 'rtl';
    let nextIdx = -1;
    if (e.key === 'ArrowRight') nextIdx = (idx + (rtl ? -1 : 1) + btns.length) % btns.length;
    else if (e.key === 'ArrowLeft') nextIdx = (idx + (rtl ? 1 : -1) + btns.length) % btns.length;
    else if (e.key === 'Home') nextIdx = 0;
    else if (e.key === 'End') nextIdx = btns.length - 1;
    if (nextIdx >= 0) {
      e.preventDefault();
      btns[nextIdx].focus();
    }
  });
}

// Keyboard shortcuts for rapid accessibility triage (skipped inside form inputs & open modals)
document.addEventListener('keydown', (e) => {
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  if (inspectDialog?.open || brandDialog?.open) return;
  const target = e.target instanceof HTMLElement ? e.target : null;
  if (target && (target.matches('input, textarea, select') || target.isContentEditable)) return;

  if (e.key === '/') {
    e.preventDefault();
    activateSidebarTab('violationsTab');
    const input = /** @type {HTMLInputElement | null} */ (document.getElementById('filterInput'));
    input?.focus();
    input?.select();
  } else if (e.key === ']' || e.key === '[') {
    if (!currentReport?.issues?.length) return;
    e.preventDefault();
    if (!selection) {
      const firstVisible = currentReport.issues.find((iss) =>
        issueVisible(iss, statusFilter, issueFilterText),
      );
      if (firstVisible) selectOccurrence(firstVisible, 0);
    } else {
      stepSelection(e.key === ']' ? 1 : -1);
    }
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

document.querySelectorAll('[data-bbox-scope]').forEach((btn) => {
  btn.addEventListener('click', () => {
    const scope = /** @type {'all' | 'issue' | 'single'} */ (
      /** @type {HTMLElement} */ (btn).dataset.bboxScope ?? 'all'
    );
    bboxScope = scope;
    document.querySelectorAll('[data-bbox-scope]').forEach((b) => {
      const active = /** @type {HTMLElement} */ (b).dataset.bboxScope === scope;
      b.classList.toggle('active', active);
      b.setAttribute('aria-pressed', String(active));
    });
    if (scope === 'single' && selection && selection.occIdx == null) {
      const first = selection.issue.occurrences?.findIndex((o) => Boolean(o.pageNumber)) ?? -1;
      if (first >= 0) selection = { ...selection, occIdx: first };
    }
    updateAllPageBoundingBoxes();
    updateSelectionInfo();
  });
});

function refreshFilters() {
  if (currentReport) renderIssueList(currentReport);
  updateAllPageBoundingBoxes();
}

document.getElementById('filterInput')?.addEventListener('input', (e) => {
  issueFilterText = /** @type {HTMLInputElement} */ (e.target).value;
  refreshFilters();
});

for (const cls of /** @type {const} */ (['failed', 'warning'])) {
  document.getElementById(`${cls}FilterToggle`)?.addEventListener('change', (e) => {
    statusFilter[cls] = /** @type {HTMLInputElement} */ (e.target).checked;
    refreshFilters();
  });
}

function activateSidebarTab(targetId) {
  document.querySelectorAll('.tab-btn').forEach((b) => {
    const active = /** @type {HTMLElement} */ (b).dataset.tab === targetId;
    b.classList.toggle('active', active);
    b.setAttribute('aria-selected', String(active));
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
  activateSidebarTab('aiLayoutTab');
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
    runBtn.disabled = !aiModelInfo || !currentPdfDoc || !currentPdfBytes || aiRunning;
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
      const target =
        document.getElementById(`ai-box-${pageNumber}-${detIdx}`) ||
        document.getElementById(`page-container-${pageNumber}`);
      target?.scrollIntoView({ behavior: 'smooth', block: 'center' });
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
  if (!aiModelInfo || !currentPdfDoc || !currentPdfBytes || aiRunning) return;
  aiRunning = true;
  aiPageDetections.clear();
  aiSelectedDet = null;
  updateAiControlsState();
  setAppLogoState('ai');

  const totalPages = currentPdfDoc.numPages;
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
      const pageEl = document.getElementById(`page-container-${pageNum}`);
      const canvas = /** @type {HTMLCanvasElement | null} */ (pageEl?.querySelector('canvas') ?? null);
      if (!canvas) continue;

      const pageLeaves = allPagesLeaves.get(pageNum - 1);
      if (!pageLeaves) continue;

      const { rgba, letterbox } = rasterizeCanvasToLetterbox(canvas);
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
      totalInferMs += Number(res.inferMs || 0);
      const mapped = (res.detections ?? []).map((/** @type {any} */ d) => ({
        ...d,
        pageNumber: pageNum,
        bounds: letterboxToPdfBounds(d.letterbox, letterbox, pageLeaves.cropBox, pageLeaves.rotation ?? 0),
      }));
      totalBlocks += mapped.length;
      aiPageDetections.set(pageNum, mapped);
      const svg = document.getElementById(`overlay-page-${pageNum}`);
      const vp = pageViewports.get(pageNum);
      if (svg && vp) renderPageBoundingBoxes(svg, pageNum, vp);
    }

    const avgMs = (totalInferMs / Math.max(1, totalPages)).toFixed(1);
    setAiStatusHtml(
      `<strong>${escapeHtml(aiModelInfo.fileName)}</strong> · ${totalPages} page${totalPages === 1 ? '' : 's'} analyzed · ` +
        `avg <strong>${avgMs}ms/page</strong> (${aiModelInfo.provider.toUpperCase()} ${aiModelInfo.wasmThreads}T) · ` +
        `${totalBlocks} raw candidates`,
    );
    renderAiDetectionList();
  } catch (err) {
    console.error('AI layout inference failed:', err);
    setAiStatusHtml(
      `<span class="ai-err">Inference failed: ${escapeHtml(err instanceof Error ? err.message : String(err))}</span>`,
    );
  } finally {
    aiRunning = false;
    updateAiControlsState();
    if (currentReport) {
      showReportState(currentReport);
    } else {
      setAppLogoState('idle');
    }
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

document.getElementById('zoomInBtn')?.addEventListener('click', () => {
  zoomScale = Math.min(4.0, zoomScale + 0.25);
  const el = document.getElementById('zoomLevel');
  if (el) el.textContent = `${Math.round(zoomScale * 100)}%`;
  if (currentPdfDoc) renderAllPages();
});

document.getElementById('zoomOutBtn')?.addEventListener('click', () => {
  if (zoomScale > 0.5) {
    zoomScale = Math.max(0.5, zoomScale - 0.25);
    const el = document.getElementById('zoomLevel');
    if (el) el.textContent = `${Math.round(zoomScale * 100)}%`;
    if (currentPdfDoc) renderAllPages();
  }
});

document.getElementById('zoomFitBtn')?.addEventListener('click', () => {
  zoomScale = 1.25;
  const el = document.getElementById('zoomLevel');
  if (el) el.textContent = '125%';
  if (currentPdfDoc) renderAllPages();
});

document.getElementById('modalCloseBtn')?.addEventListener('click', () => {
  inspectDialog?.close();
});

inspectDialog?.addEventListener('close', () => {
  inspectDialog.returnValue = '';
  if (currentInspectRenderTask) {
    try {
      currentInspectRenderTask.cancel();
    } catch {
      // ignore
    }
    currentInspectRenderTask = null;
  }
  currentInspectElement = null;
});

document.getElementById('modeIsolatedBtn')?.addEventListener('click', () => {
  const snippet = currentInspectElement?.occ.snippet;
  if (!snippet || !(snippet.svg || snippet.imageData || snippet.text)) return;
  inspectViewMode = 'isolated';
  document.getElementById('modeIsolatedBtn')?.classList.add('active');
  document.getElementById('modePageBtn')?.classList.remove('active');
  updateInspectZoomUI();
  renderInspectElement();
});

document.getElementById('modePageBtn')?.addEventListener('click', () => {
  inspectViewMode = 'page';
  document.getElementById('modePageBtn')?.classList.add('active');
  document.getElementById('modeIsolatedBtn')?.classList.remove('active');
  updateInspectZoomUI();
  renderInspectElement();
});

document.querySelectorAll('.bg-toggle-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.bg-toggle-btn').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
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

initializeApp().then(() => {
  const example = exampleOf(location.search);
  if (wasmReady && example) loadSamplePdf(example.address, example.fileName);
});
