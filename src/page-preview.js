// Copyright 2026 Matias Miranda Noriega (NullPtrError)
// SPDX-License-Identifier: MPL-2.0

/** @typedef {import('pdfjs-dist').PDFDocumentProxy} Pdf */
/** @typedef {import('pdfjs-dist').PDFPageProxy} Page */
/** @typedef {ReturnType<Page['getViewport']>} Viewport */
/** @typedef {{ number: number, task?: ReturnType<Page['render']> }} Job */

/** @param {Page} page @param {Viewport} viewport */
function paint(page, viewport) {
  const canvas = document.createElement('canvas');
  canvas.width = viewport.width;
  canvas.height = viewport.height;
  const canvasContext = canvas.getContext('2d');
  if (!canvasContext) throw new Error('Could not create a PDF canvas.');
  return { canvas, task: page.render({ canvasContext, viewport }) };
}

/** Give layout analysis a complete page even when the preview has evicted it.
 * @param {Pdf} pdf @param {number} number @param {number} scale */
export async function renderForAnalysis(pdf, number, scale) {
  const page = await pdf.getPage(number);
  const { canvas, task } = paint(page, page.getViewport({ scale }));
  await task.promise;
  return canvas;
}

/**
 * Keep a lightweight scroll target for each page. Only the visible pages and
 * one neighbor on either side need pixels or interactive overlays.
 */
export class PagePreview {
  /** @type {Map<number, { canvas: HTMLCanvasElement, svg: SVGSVGElement, viewport: Viewport }>} */
  ready = new Map();
  /** @type {Job | null} */
  job = null;
  /** @type {{ number: number, selector: string } | null} */
  target = null;
  failed = new Set();
  scale = 1;

  /**
   * @param {Pdf} pdf
   * @param {HTMLElement} viewer
   * @param {HTMLElement} wrapper
   * @param {Viewport} first First page at scale 1
   * @param {(svg: SVGSVGElement, number: number, viewport: Viewport) => void} drawOverlay
   * @param {(error: unknown) => void} onError
   */
  constructor(pdf, viewer, wrapper, first, drawOverlay, onError) {
    this.pdf = pdf;
    this.viewer = viewer;
    this.wrapper = wrapper;
    this.drawOverlay = drawOverlay;
    this.onError = onError;
    this.first = first;
    this.setSize(wrapper, first);
    this.pages = Array.from({ length: pdf.numPages }, (_, i) => {
      const host = document.createElement('div');
      host.className = 'pdf-page-container';
      host.id = `page-container-${i + 1}`;
      return host;
    });
    const fragment = document.createDocumentFragment();
    for (const host of this.pages) fragment.append(host);
    wrapper.replaceChildren(fragment);
    viewer.scrollTo(0, 0);
    viewer.addEventListener('scroll', this.refresh, { passive: true });
  }

  setSize(host, viewport) {
    host.style.setProperty('--page-width', viewport.width + 'px');
    host.style.setProperty('--page-height', viewport.height + 'px');
  }

  dispose() {
    this.viewer.removeEventListener('scroll', this.refresh);
    this.cancel();
    for (const n of this.ready.keys()) this.release(n);
    this.wrapper.replaceChildren();
  }

  release(number) {
    const page = this.ready.get(number);
    if (!page) return;
    this.pages[number - 1].replaceChildren();
    page.canvas.width = 0;
    this.ready.delete(number);
  }

  cancel() {
    this.job?.task?.cancel();
    this.job = null;
  }

  /** First page ending below a vertical screen coordinate, numbered from 1. */
  pageAt(y) {
    let low = 0;
    let high = this.pages.length - 1;
    while (low < high) {
      const mid = Math.floor((low + high) / 2);
      if (this.pages[mid].getBoundingClientRect().bottom <= y) low = mid + 1;
      else high = mid;
    }
    return low + 1;
  }

  /** Keep the same PDF point centered through zoom and mixed page sizes. */
  preservePosition(change) {
    const frame = this.viewer.getBoundingClientRect();
    const x = frame.left + this.viewer.clientWidth / 2;
    const y = frame.top + this.viewer.clientHeight / 2;
    const host = this.pages[this.pageAt(y) - 1];
    const before = host.getBoundingClientRect();
    change();
    const after = host.getBoundingClientRect();
    this.viewer.scrollBy(
      after.left + (x - before.left) * after.width / before.width - x,
      after.top + (y - before.top) * after.height / before.height - y,
    );
  }

  setScale(scale) {
    if (this.initialized && this.scale === scale) return;
    this.cancel();
    // Only follow a selection the reader can still see. A manual scroll
    // away from it should keep the new reading position instead.
    if (this.focus && !this.target) {
      const { number, selector } = this.focus;
      const rect = this.ready.get(number)?.svg.querySelector(selector)?.getBoundingClientRect();
      const frame = this.viewer.getBoundingClientRect();
      if (rect && rect.bottom > frame.top && rect.top < frame.bottom &&
          rect.right > frame.left && rect.left < frame.right) this.target = this.focus;
    }
    for (const n of this.ready.keys()) this.release(n);
    this.failed.clear();
    const resize = () => this.wrapper.style.setProperty('--page-scale', String(scale));
    if (this.initialized) this.preservePosition(resize);
    else resize();
    this.initialized = true;
    this.scale = scale;
    if (this.target) this.goTo(this.target.number, this.target.selector);
    else this.refresh();
  }

  /** Jump immediately, then center the exact box once its overlay exists. */
  goTo(number, selector = '') {
    const host = this.pages[number - 1];
    if (!host) return;
    this.target = selector ? { number, selector } : null;
    this.focus = this.target;
    this.viewer.scrollBy(0, host.getBoundingClientRect().top - this.viewer.getBoundingClientRect().top);
    this.centerTarget(number);
    this.refresh();
  }

  centerTarget(number) {
    if (this.target?.number !== number) return;
    const svg = this.ready.get(number)?.svg;
    if (!svg) return;
    const box = svg.querySelector(this.target.selector);
    this.target = null;
    if (!box) return;
    const rect = box.getBoundingClientRect();
    const frame = this.viewer.getBoundingClientRect();
    this.viewer.scrollBy(
      rect.left - frame.left + (rect.width - this.viewer.clientWidth) / 2,
      rect.top - frame.top + (rect.height - this.viewer.clientHeight) / 2,
    );
  }

  redrawOverlays() {
    for (const [number, { svg, viewport }] of this.ready) this.drawOverlay(svg, number, viewport);
  }

  // One PDF.js task at a time. Reconsider priority after each paint, page
  // jump or scroll, so prefetch never blocks a newly visible page.
  refresh = () => {
    const frame = this.viewer.getBoundingClientRect();
    const first = this.pageAt(frame.top);
    const bottom = frame.top + this.viewer.clientHeight;
    let last = this.pageAt(bottom);
    if (last > first && this.pages[last - 1].getBoundingClientRect().top >= bottom) last--;
    if (this.target && (this.target.number < first || this.target.number > last)) this.target = null;
    for (const n of this.ready.keys()) {
      if (n < first - 1 || n > last + 1) this.release(n);
    }
    const needed = (n) => n >= 1 && n <= this.pages.length && !this.ready.has(n) && !this.failed.has(n);
    let next = this.target?.number;
    if (!next || !needed(next)) {
      next = first;
      while (next <= last && !needed(next)) next++;
      if (next > last) next = [last + 1, first - 1].find(needed);
    }
    if (this.job?.number === next) return;
    this.cancel();
    if (next) {
      this.job = { number: next };
      this.draw(this.job);
    }
  };

  /** @param {Job} job */
  async draw(job) {
    const { number } = job;
    const host = this.pages[number - 1];
    try {
      const page = await this.pdf.getPage(number);
      if (this.job !== job) return;
      const size = page.getViewport({ scale: 1 });
      if (size.width !== this.first.width || size.height !== this.first.height) {
        this.preservePosition(() => this.setSize(host, size));
      }
      const viewport = page.getViewport({ scale: this.scale });
      const { canvas, task } = paint(page, viewport);
      job.task = task;
      await task.promise;
      if (this.job !== job) return;
      canvas.className = 'pdf-page-canvas';
      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      svg.id = `overlay-page-${number}`;
      svg.setAttribute('class', 'pdf-page-overlay');
      svg.setAttribute('viewBox', `0 0 ${viewport.width} ${viewport.height}`);
      this.drawOverlay(svg, number, viewport);
      host.replaceChildren(canvas, svg);
      this.ready.set(number, { canvas, svg, viewport });
      this.centerTarget(number);
    } catch (error) {
      if (this.job !== job) return;
      this.failed.add(number);
      this.onError(error);
    } finally {
      if (this.job === job) {
        this.job = null;
        this.refresh();
      }
    }
  }
}
